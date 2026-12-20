/**
 * syncManager.js
 * Motor de sincronización bidireccional (Fase 3B):
 * - Detecta conectividad mediante @capacitor/network
 * - Escucha reanudación en primer plano mediante @capacitor/app
 * - Envía lotes de máximo 50 operaciones desde sync_outbox a POST /api/sync/batch
 * - Reconcilia updated_progress en SQLite (autoridad definitiva del servidor)
 * - Clasifica resultados (applied, already_synced, rejected_conflict, retryable, permanent)
 * - Aplica backoff exponencial sin bloquear la interfaz
 */
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { App } from '@capacitor/app';

export class SyncManager {
  constructor(sqliteClient, outboxRepo, deviceSeqService, apiClient, initialSyncService) {
    this.sqlite = sqliteClient;
    this.outbox = outboxRepo;
    this.deviceSeq = deviceSeqService;
    this.api = apiClient;
    this.initialSync = initialSyncService;

    this.isSyncing = false;
    this.isOnline = true;
    this.backoffAttempt = 0;
    this.retryTimer = null;
    this.listenersAttached = false;
  }

  emitStatus(detail) {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent('sync:status', { detail }));
    }
  }

  async startListeners(getActiveUserId) {
    if (this.listenersAttached || !Capacitor.isNativePlatform()) {
      return;
    }
    this.listenersAttached = true;

    try {
      const status = await Network.getStatus();
      this.isOnline = Boolean(status.connected);
    } catch (e) {
      this.isOnline = true;
    }

    Network.addListener('networkStatusChange', (status) => {
      const wasOffline = !this.isOnline;
      this.isOnline = Boolean(status.connected);
      this.emitStatus({ state: this.isOnline ? 'online' : 'offline' });

      if (this.isOnline && wasOffline) {
        const uid = getActiveUserId();
        if (uid) {
          this.syncNow(uid).catch(() => {});
        }
      }
    });

    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive && this.isOnline) {
        const uid = getActiveUserId();
        if (uid) {
          this.syncNow(uid).catch(() => {});
        }
      }
    });
  }

  /**
   * Ejecuta un ciclo completo de Push (sync_outbox -> POST /api/sync/batch) y Pull incremental.
   */
  async syncNow(userId) {
    if (!userId || !this.api.accessToken || this.isSyncing || !this.isOnline) {
      return { skipped: true };
    }

    this.isSyncing = true;
    this.emitStatus({ state: 'syncing' });

    let totalApplied = 0;
    let totalAlreadySynced = 0;
    let totalConflicts = 0;
    let totalRetryable = 0;
    let totalPermanentErrors = 0;

    try {
      await this.sqlite.openUserDb(userId);
      const deviceId = await this.deviceSeq.getOrCreateDeviceId();

      // 1. Push por lotes de máximo 50 operaciones
      while (true) {
        const pending = await this.outbox.getPendingBatch(userId, 50);
        if (pending.length === 0) {
          break;
        }

        const operations = pending.map(row => {
          let parsedPayload = {};
          try {
            parsedPayload = JSON.parse(row.payload_json);
          } catch (e) {
            parsedPayload = {};
          }
          const op = {
            op_id: row.op_id,
            device_seq: Number(row.device_seq),
            type: row.operation_type,
            client_timestamp: row.client_timestamp || row.created_at,
            payload: parsedPayload
          };
          if (row.attempt_id) {
            op.attempt_id = row.attempt_id;
          }
          return op;
        });

        const response = await this.api.syncBatch({ deviceId, operations });
        const results = Array.isArray(response?.results) ? response.results : [];

        for (const r of results) {
          const opId = r.op_id;
          if (!opId) continue;

          if (r.status === 'applied') {
            await this.outbox.markSynced(userId, opId);
            totalApplied++;
          } else if (r.status === 'already_synced') {
            await this.outbox.markSynced(userId, opId);
            totalAlreadySynced++;
          } else if (r.status === 'rejected_conflict') {
            await this.outbox.markConflict(userId, opId, r.error || 'rejected_conflict');
            totalConflicts++;
          } else if (r.status === 'error') {
            if (r.retryable) {
              await this.outbox.markRetryableError(userId, opId, r.error || 'transient_error');
              totalRetryable++;
            } else {
              await this.outbox.markPermanentError(userId, opId, r.error || 'permanent_error');
              totalPermanentErrors++;
            }
          }
        }

        // Conciliar updated_progress autoritativo del servidor en SQLite
        const updatedProgress = Array.isArray(response?.updated_progress) ? response.updated_progress : [];
        if (updatedProgress.length > 0) {
          const userDb = this.sqlite.getUserDbName(userId);
          await this.sqlite.transaction(userDb, async () => {
            for (const prog of updatedProgress) {
              await this.sqlite.run(
                userDb,
                `INSERT INTO progreso_palabras
                   (palabra_id, repeticiones, factor_facilidad, intervalo_dias, ultimo_repaso, proximo_repaso, aciertos_consecutivos, fallos_acumulados, estado_dominio)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(palabra_id) DO UPDATE SET
                   repeticiones = excluded.repeticiones,
                   factor_facilidad = excluded.factor_facilidad,
                   intervalo_dias = excluded.intervalo_dias,
                   ultimo_repaso = excluded.ultimo_repaso,
                   proximo_repaso = excluded.proximo_repaso,
                   aciertos_consecutivos = excluded.aciertos_consecutivos,
                   fallos_acumulados = excluded.fallos_acumulados,
                   estado_dominio = excluded.estado_dominio`,
                [
                  Number(prog.palabra_id),
                  Number(prog.repeticiones ?? 0),
                  Number(prog.factor_facilidad ?? 2.5),
                  Number(prog.intervalo_dias ?? 0),
                  prog.ultimo_repaso ?? null,
                  prog.proximo_repaso ?? new Date().toISOString(),
                  Number(prog.aciertos_consecutivos ?? 0),
                  Number(prog.fallos_acumulados ?? 0),
                  prog.estado_dominio ?? 'nuevo'
                ]
              );
            }
          });
        }

        // Si hubo errores reintentables en este lote, detener bucle y programar backoff
        if (totalRetryable > 0 || pending.length < 50) {
          break;
        }
      }

      // 2. Pull incremental si corresponde
      if (this.initialSync && totalRetryable === 0) {
        await this.initialSync.syncUserState(userId).catch(() => {});
      }

      if (totalRetryable > 0) {
        this.scheduleBackoff(userId);
      } else {
        this.backoffAttempt = 0;
      }

      const pendingLeft = await this.outbox.getPendingCount(userId);
      const conflictCount = await this.outbox.getConflictCount(userId);
      this.emitStatus({
        state: pendingLeft > 0 ? 'pending' : 'synced',
        pendingCount: pendingLeft,
        conflictCount
      });

      return {
        applied: totalApplied,
        alreadySynced: totalAlreadySynced,
        conflicts: totalConflicts,
        retryable: totalRetryable,
        permanentErrors: totalPermanentErrors,
        pendingLeft
      };
    } catch (err) {
      if (err?.status === 401) {
        // Token expirado/revocado: conservar sync_outbox y solicitar reautenticación
        this.emitStatus({ state: 'auth_required' });
        return { authRequired: true };
      }
      this.scheduleBackoff(userId);
      this.emitStatus({ state: 'error', message: err?.message || 'Error de sincronización' });
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  scheduleBackoff(userId) {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
    this.backoffAttempt = Math.min(6, this.backoffAttempt + 1);
    const delayMs = Math.min(60000, 1000 * Math.pow(2, this.backoffAttempt));
    this.retryTimer = setTimeout(() => {
      if (this.isOnline && this.api.accessToken) {
        this.syncNow(userId).catch(() => {});
      }
    }, delayMs);
  }
}
