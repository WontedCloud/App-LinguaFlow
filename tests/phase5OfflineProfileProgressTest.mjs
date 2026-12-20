/**
 * phase5OfflineProfileProgressTest.mjs
 * Pruebas automatizadas de Persistencia del Perfil y Progreso Offline (Prompt 29)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SqliteClient } from '../src/js/db/sqliteClient.js';
import { InitialSyncService } from '../src/js/services/initialSyncService.js';
import { LocalUserRepository } from '../src/js/repositories/localRepositories.js';
import { LocalProgressRepository } from '../src/js/repositories/localProgressRepository.js';
import { SyncOutboxRepository } from '../src/js/repositories/syncOutboxRepository.js';
import { DeviceSequenceService } from '../src/js/services/deviceSequenceService.js';
import { LocalDataBridge } from '../src/js/services/localDataBridge.js';

function createNodeSqliteDriver(baseDir) {
  const handles = new Map();
  return {
    async open(dbName) {
      const dbPath = path.join(baseDir, `${dbName}.db`);
      const db = new DatabaseSync(dbPath);
      const handle = {
        async query(sql, params = []) {
          return db.prepare(sql).all(...params);
        },
        async run(sql, params = []) {
          return db.prepare(sql).run(...params);
        },
        async transaction(fn) {
          db.exec('BEGIN IMMEDIATE');
          try {
            const r = await fn();
            db.exec('COMMIT');
            return r;
          } catch (e) {
            db.exec('ROLLBACK');
            throw e;
          }
        }
      };
      handles.set(dbName, { db, handle });
      return handle;
    },
    async close(dbName) {
      const entry = handles.get(dbName);
      if (entry) {
        entry.db.close();
        handles.delete(dbName);
      }
    }
  };
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf_phase5_profile_'));

async function run() {
  console.log('========================================================================');
  console.log(' LinguaFlowMobile - SUITE DE PRUEBAS PERFIL Y PROGRESO OFFLINE');
  console.log('========================================================================\n');

  const sqlite = new SqliteClient(createNodeSqliteDriver(tmpDir));
  const userRepo = new LocalUserRepository(sqlite);
  const progressRepo = new LocalProgressRepository(sqlite);
  const outboxRepo = new SyncOutboxRepository(sqlite);
  const seqService = new DeviceSequenceService(sqlite);
  const bridge = new LocalDataBridge(sqlite, outboxRepo, seqService);

  const mockApi = {
    async syncCatalog() {
      return {
        snapshot_cursor: 10,
        has_more: false,
        next_after_id: 1,
        reference_tables: {
          niveles: [{ id: 2, codigo: 'B1', nombre: 'Intermedio', orden: 3 }],
          categorias_gramaticales: [{ id: 1, codigo: 'noun', nombre_es: 'Sustantivo', nombre_en: 'Noun' }],
          logros: [{ id: 1, codigo: 'first_word', titulo: 'Primera palabra', descripcion: 'Completa 1 palabra', icono: '🎯', categoria: 'inicio', criterio_tipo: 'words', criterio_valor: 1 }]
        },
        upserts: {
          words: [{
            id: 11,
            termino: 'equipaje',
            idioma: 'es',
            categoria_id: 1,
            nivel_id: 2,
            estado_nivel: 'verificado',
            frecuencia_uso: 85,
            traducciones: [],
            acepciones: [],
            ejemplos: [],
            detalles_gramaticales: [],
            relaciones_lexicas: [],
            formas_flexionadas: []
          }, {
            id: 10,
            termino: 'luggage',
            idioma: 'en',
            categoria_id: 1,
            nivel_id: 2,
            estado_nivel: 'verificado',
            frecuencia_uso: 90,
            traducciones: [{ palabra_destino_id: 11, termino: 'equipaje', tipo_relacion: 'traduccion_valida', es_principal: 1, prioridad: 1 }],
            acepciones: [],
            ejemplos: [],
            detalles_gramaticales: [],
            relaciones_lexicas: [],
            formas_flexionadas: []
          }]
        }
      };
    },
    async syncUserState() {
      return {
        next_cursor: 5,
        user: {
          id: 205,
          nombre: 'Diana Orellana',
          email: 'dianaorellana@gmail.com',
          nivel_actual: 'B1'
        },
        preferences: {
          meta_diaria: 25,
          direccion_ejercicios: 'ambas',
          racha_actual: 4,
          record_racha: 7,
          fecha_ultima_actividad: new Date().toISOString().slice(0, 10)
        },
        upserts: {
          progress: [{
            palabra_id: 10,
            repeticiones: 2,
            factor_facilidad: 2.5,
            intervalo_dias: 6,
            ultimo_repaso: new Date().toISOString(),
            proximo_repaso: '2020-01-01T00:00:00Z',
            aciertos_consecutivos: 2,
            fallos_acumulados: 1,
            estado_dominio: 'aprendizaje'
          }],
          personal_dictionary: [{
            palabra_id: 10,
            origen: 'guardado_manual',
            estado_lista: 'por_aprender',
            veces_duda: 0
          }],
          achievements: [{ logro_id: 1, codigo: 'first_word', desbloqueado_en: new Date().toISOString() }]
        },
        deletes: {}
      };
    }
  };

  const syncSvc = new InitialSyncService(sqlite, mockApi);
  await syncSvc.syncCatalog();
  await syncSvc.syncUserState(205);
  await syncSvc.verifyAndMarkOfflineReady(205);

  // 1 & 2. Perfil descargado y recuperado sin sobrescribir con Estudiante/A1
  await userRepo.saveUserProfile({ id: 205, nombre: 'Estudiante', nivel_actual: 'B1' });
  const prof = await progressRepo.getProfileSummary(205);
  assert.equal(prof.user.nombre, 'Diana Orellana');
  assert.equal(prof.user.nivel_actual, 'B1');
  assert.equal(prof.streak.current_streak, 4);
  assert.equal(prof.daily_goal.target, 25);
  console.log('  ✓ [PASS] 1 & 2. Perfil persistido y protegido contra sobrescritura');

  // 3. Progreso calculado desde SQLite
  const ovBefore = await progressRepo.getOverview(205);
  assert.equal(ovBefore.learningWords, 1);
  assert.equal(ovBefore.pendingToLearnWords, 1);
  assert.equal(ovBefore.reviewPending, 1);
  assert.equal(ovBefore.totalAnswers, 3); // 2 reps + 1 fail
  assert.equal(ovBefore.accuracyRate, 67);
  assert.equal(ovBefore.pendingSyncOps, 0);
  console.log('  ✓ [PASS] 3. Estadísticas offline calculadas desde SQLite');

  // 4. Registrar respuesta offline y verificar reflejo sin doble conteo
  await bridge.submitExerciseAttempt(205, {
    wordId: 10,
    userAnswer: 'equipaje',
    mode: 'en_es',
    responseTimeMs: 1200
  });
  const ovAfter = await progressRepo.getOverview(205);
  assert.equal(ovAfter.totalAnswers, 4);
  assert.equal(ovAfter.pendingSyncOps, 1);
  console.log('  ✓ [PASS] 4. Respuesta offline actualiza estadísticas y outbox sin doble conteo');

  // 5. Reapertura tras cierre completo
  await sqlite.closeAll();
  const sqlite2 = new SqliteClient(createNodeSqliteDriver(tmpDir));
  await sqlite2.openCatalogDb();
  await sqlite2.openUserDb(205);
  const progressRepo2 = new LocalProgressRepository(sqlite2);
  const prof2 = await progressRepo2.getProfileSummary(205);
  const ov2 = await progressRepo2.getOverview(205);
  assert.equal(prof2.user.nombre, 'Diana Orellana');
  assert.equal(prof2.user.nivel_actual, 'B1');
  assert.equal(ov2.totalAnswers, 4);
  assert.equal(ov2.pendingSyncOps, 1);
  await sqlite2.closeAll();
  console.log('  ✓ [PASS] 5. Cierre y reapertura en frío conserva perfil y progreso');

  console.log('\n========================================================================');
  console.log(' RESULTADOS FINALES: 5 / 5 PRUEBAS APROBADAS');
  console.log('========================================================================');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
}).finally(() => {
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
});
