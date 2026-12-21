/**
 * localDataBridge.js
 * Capa unificada Local-First (Fase 3B):
 * Lee catálogo y estado del usuario desde SQLite y registra mutaciones offline
 * atómicamente en SQLite + sync_outbox usando device_id y device_seq monotónica.
 */
import { LocalCatalogRepository, LocalUserRepository } from '../repositories/localRepositories.js';
import { LocalProgressRepository } from '../repositories/localProgressRepository.js';
import {
  validateAnswerOffline,
  calculateSrsQuality,
  calculateNextReviewOffline
} from './offlineEngine.js';

function generateUuid(prefix) {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
}

export class LocalDataBridge {
  constructor(sqliteClient, outboxRepo, deviceSeqService) {
    this.sqlite = sqliteClient;
    this.outbox = outboxRepo;
    this.deviceSeq = deviceSeqService;
    this.catalogRepo = new LocalCatalogRepository(sqliteClient);
    this.userRepo = new LocalUserRepository(sqliteClient);
    this.progressRepo = new LocalProgressRepository(sqliteClient);
  }

  async ensureUserDb(userId) {
    await this.sqlite.openCatalogDb();
    if (userId) {
      await this.sqlite.openUserDb(userId);
    }
  }

  async getNextExerciseWord(userId, {
    mode = 'random',
    level = 'all',
    lastId = null,
    wordId = null,
    category = 'all',
    reviewSet = ''
  } = {}) {
    await this.ensureUserDb(userId);
    const catDb = this.sqlite.getCatalogDbName();

    let pickedWordId = null;

    if (wordId && Number(wordId) > 0) {
      pickedWordId = Number(wordId);
    } else {
      const where = ['EXISTS (SELECT 1 FROM traducciones t WHERE t.palabra_origen_id = p.id AND t.tipo_relacion IN ("traduccion_valida", "equivalente_contextual"))'];
      const params = [];

      if (mode === 'es_en') {
        where.push('p.idioma = ?');
        params.push('es');
      } else if (mode === 'en_es') {
        where.push('p.idioma = ?');
        params.push('en');
      }

      if (level !== 'all') {
        where.push('n.codigo = ?');
        params.push(level);
      }
      if (category && category !== 'all') {
        where.push('cg.codigo = ?');
        params.push(category);
      }
      if (lastId && Number(lastId) > 0) {
        where.push('p.id != ?');
        params.push(Number(lastId));
      }

      const candidates = await this.sqlite.query(
        catDb,
        `SELECT p.id FROM palabras p
         INNER JOIN niveles n ON n.id = p.nivel_id
         INNER JOIN categorias_gramaticales cg ON cg.id = p.categoria_id
         WHERE ${where.join(' AND ')}
         ORDER BY p.frecuencia_uso DESC, p.id ASC
         LIMIT 100`,
        params
      );

      let poolIds = candidates.map(c => Number(c.id));

      if (userId && poolIds.length > 0) {
        const userDb = this.sqlite.getUserDbName(userId);
        if (reviewSet === 'favorites') {
          const favs = await this.sqlite.query(userDb, 'SELECT palabra_id FROM palabras_favoritas');
          const favSet = new Set(favs.map(f => Number(f.palabra_id)));
          poolIds = poolIds.filter(id => favSet.has(id));
        } else if (reviewSet === 'por_aprender') {
          const pd = await this.sqlite.query(userDb, "SELECT palabra_id FROM diccionario_personal WHERE estado_lista = 'por_aprender'");
          const pdSet = new Set(pd.map(r => Number(r.palabra_id)));
          poolIds = poolIds.filter(id => pdSet.has(id));
        } else if (reviewSet === 'dominadas') {
          const dom = await this.sqlite.query(userDb, "SELECT palabra_id FROM progreso_palabras WHERE estado_dominio = 'dominado'");
          const domSet = new Set(dom.map(r => Number(r.palabra_id)));
          poolIds = poolIds.filter(id => domSet.has(id));
        } else {
          // Prioridad SM-2: palabras con proximo_repaso vencido
          const nowStr = new Date().toISOString().slice(0, 19).replace('T', ' ');
          const dueRows = await this.sqlite.query(
            userDb,
            'SELECT palabra_id FROM progreso_palabras WHERE proximo_repaso <= ? ORDER BY proximo_repaso ASC',
            [nowStr]
          );
          const poolSet = new Set(poolIds);
          const dueMatch = dueRows.map(r => Number(r.palabra_id)).find(id => poolSet.has(id));
          if (dueMatch) {
            pickedWordId = dueMatch;
          }
        }
      }

      if (!pickedWordId && poolIds.length > 0) {
        pickedWordId = poolIds[Math.floor(Math.random() * poolIds.length)];
      }
    }

    if (!pickedWordId) {
      return null;
    }

    const word = await this.catalogRepo.getWordById(pickedWordId);
    if (!word) return null;

    let isFav = false;
    if (userId) {
      const favCheck = await this.sqlite.query(
        this.sqlite.getUserDbName(userId),
        'SELECT 1 FROM palabras_favoritas WHERE palabra_id = ? LIMIT 1',
        [pickedWordId]
      );
      isFav = favCheck.length > 0;
    }

    const validTranslations = (word.traducciones || []).filter(
      tr => tr.termino && ['traduccion_valida', 'equivalente_contextual'].includes(tr.tipo_relacion || 'traduccion_valida')
    );
    const effectiveTranslations = validTranslations.length > 0 ? validTranslations : (word.traducciones || []);
    const primary = effectiveTranslations.find(t => Boolean(t.es_principal)) || effectiveTranslations[0];
    const direction = word.idioma === 'es' ? 'es_en' : 'en_es';

    return {
      ...word,
      es_favorito: isFav,
      promptTerm: word.termino,
      promptLang: word.idioma,
      targetLang: word.idioma === 'en' ? 'es' : 'en',
      primaryAnswer: primary?.termino ?? '',
      validAnswers: effectiveTranslations.map(t => t.termino).filter(Boolean),
      direction,
      attempt_id: generateUuid('att')
    };
  }

  /**
   * Valida y persiste un intento de práctica offline + cola sync_outbox en una transacción atómica.
   */
  async submitExerciseAttempt(userId, { wordId, userAnswer, direction, timeMs = 0, attemptId = null }) {
    await this.ensureUserDb(userId);
    const word = await this.catalogRepo.getWordById(wordId);
    if (!word) {
      throw new Error('Palabra no encontrada en catálogo local.');
    }

    const validTranslations = (word.traducciones || []).filter(
      tr => tr.termino && ['traduccion_valida', 'equivalente_contextual'].includes(tr.tipo_relacion || 'traduccion_valida')
    );
    const validation = validateAnswerOffline(userAnswer, validTranslations.length > 0 ? validTranslations : word.traducciones);
    const quality = calculateSrsQuality(validation.status, timeMs);

    const effectiveAttemptId = attemptId || generateUuid('att');
    const opId = generateUuid('op');
    const deviceId = await this.deviceSeq.getOrCreateDeviceId();
    const userDb = this.sqlite.getUserDbName(userId);
    const clientTimestamp = new Date().toISOString();

    let updatedSrs = null;

    await this.sqlite.transaction(userDb, async () => {
      const existingProgRows = await this.sqlite.query(
        userDb,
        'SELECT * FROM progreso_palabras WHERE palabra_id = ? LIMIT 1',
        [Number(wordId)]
      );
      const currentProgress = existingProgRows[0] ?? {
        palabra_id: Number(wordId),
        repeticiones: 0,
        factor_facilidad: 2.50,
        intervalo_dias: 0,
        aciertos_consecutivos: 0,
        fallos_acumulados: 0
      };

      updatedSrs = calculateNextReviewOffline(currentProgress, quality);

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
          Number(wordId),
          updatedSrs.repeticiones,
          updatedSrs.factor_facilidad,
          updatedSrs.intervalo_dias,
          updatedSrs.ultimo_repaso,
          updatedSrs.proximo_repaso,
          updatedSrs.aciertos_consecutivos,
          updatedSrs.fallos_acumulados,
          updatedSrs.estado_dominio
        ]
      );

      const seq = await this.deviceSeq.nextDeviceSeq(userId, deviceId);
      await this.outbox.enqueue(userId, {
        opId,
        attemptId: effectiveAttemptId,
        deviceId,
        deviceSeq: seq,
        operationType: 'exercise_attempt',
        clientTimestamp,
        payload: {
          word_id: Number(wordId),
          user_answer: String(userAnswer ?? '').trim(),
          direction: direction === 'en_es' ? 'en_es' : 'es_en',
          time_ms: Math.max(0, Number(timeMs) || 0)
        }
      });
    });

    return {
      ...validation,
      quality,
      srs: updatedSrs,
      word,
      offline: true,
      attempt_id: effectiveAttemptId,
      op_id: opId
    };
  }

  /**
   * Registra evento "No estoy seguro" localmente sin alterar SM-2 ni precisión.
   */
  async submitUnsure(userId, { wordId, direction, timeMs = 0, attemptId = null }) {
    await this.ensureUserDb(userId);
    const word = await this.catalogRepo.getWordById(wordId);
    if (!word) {
      throw new Error('Palabra no encontrada en catálogo local.');
    }

    const effectiveAttemptId = attemptId || generateUuid('att');
    const opId = generateUuid('op');
    const deviceId = await this.deviceSeq.getOrCreateDeviceId();
    const userDb = this.sqlite.getUserDbName(userId);
    const clientTimestamp = new Date().toISOString();
    const nowSql = clientTimestamp.slice(0, 19).replace('T', ' ');

    await this.sqlite.transaction(userDb, async () => {
      await this.sqlite.run(
        userDb,
        `INSERT INTO diccionario_personal (palabra_id, origen, estado_lista, veces_duda, ultima_duda_en, creado_en, actualizado_en)
         VALUES (?, 'no_estoy_seguro', 'por_aprender', 1, ?, ?, ?)
         ON CONFLICT(palabra_id) DO UPDATE SET
           origen = 'no_estoy_seguro',
           estado_lista = 'por_aprender',
           veces_duda = veces_duda + 1,
           ultima_duda_en = excluded.ultima_duda_en,
           actualizado_en = excluded.actualizado_en`,
        [Number(wordId), nowSql, nowSql, nowSql]
      );

      const seq = await this.deviceSeq.nextDeviceSeq(userId, deviceId);
      await this.outbox.enqueue(userId, {
        opId,
        attemptId: effectiveAttemptId,
        deviceId,
        deviceSeq: seq,
        operationType: 'exercise_unsure',
        clientTimestamp,
        payload: {
          word_id: Number(wordId),
          direction: direction === 'en_es' ? 'en_es' : 'es_en',
          time_ms: Math.max(0, Number(timeMs) || 0)
        }
      });
    });

    const validTranslations = (word.traducciones || []).filter(
      tr => tr.termino && ['traduccion_valida', 'equivalente_contextual'].includes(tr.tipo_relacion || 'traduccion_valida')
    );
    const primary = (validTranslations.find(t => Boolean(t.es_principal)) || validTranslations[0])?.termino ?? '';

    return {
      status: 'unsure',
      is_correct: false,
      counted_as_error: false,
      saved_to_personal_dictionary: true,
      personal_state: 'por_aprender',
      primary_answer: primary,
      alternative_answers: validTranslations.filter(t => t.termino !== primary),
      word,
      offline: true,
      attempt_id: effectiveAttemptId,
      op_id: opId
    };
  }

  async setFavorite(userId, wordId, isFavorite) {
    await this.ensureUserDb(userId);
    const opId = generateUuid('op');
    const deviceId = await this.deviceSeq.getOrCreateDeviceId();
    const userDb = this.sqlite.getUserDbName(userId);
    const clientTimestamp = new Date().toISOString();

    await this.sqlite.transaction(userDb, async () => {
      if (isFavorite) {
        await this.sqlite.run(
          userDb,
          'INSERT OR IGNORE INTO palabras_favoritas (palabra_id, creado_en) VALUES (?, ?)',
          [Number(wordId), clientTimestamp.slice(0, 19).replace('T', ' ')]
        );
      } else {
        await this.sqlite.run(
          userDb,
          'DELETE FROM palabras_favoritas WHERE palabra_id = ?',
          [Number(wordId)]
        );
      }

      const seq = await this.deviceSeq.nextDeviceSeq(userId, deviceId);
      await this.outbox.enqueue(userId, {
        opId,
        deviceId,
        deviceSeq: seq,
        operationType: 'favorite_set',
        clientTimestamp,
        payload: { word_id: Number(wordId), is_favorite: Boolean(isFavorite) }
      });
    });

    return { word_id: Number(wordId), is_favorite: Boolean(isFavorite), op_id: opId };
  }

  async setPersonalDictionary(userId, wordId, action) {
    await this.ensureUserDb(userId);
    const opId = generateUuid('op');
    const deviceId = await this.deviceSeq.getOrCreateDeviceId();
    const userDb = this.sqlite.getUserDbName(userId);
    const clientTimestamp = new Date().toISOString();
    const nowSql = clientTimestamp.slice(0, 19).replace('T', ' ');

    await this.sqlite.transaction(userDb, async () => {
      if (action === 'save') {
        await this.sqlite.run(
          userDb,
          `INSERT INTO diccionario_personal (palabra_id, origen, estado_lista, creado_en, actualizado_en)
           VALUES (?, 'guardado_manual', 'por_aprender', ?, ?)
           ON CONFLICT(palabra_id) DO UPDATE SET actualizado_en = excluded.actualizado_en`,
          [Number(wordId), nowSql, nowSql]
        );
      } else {
        await this.sqlite.run(
          userDb,
          'DELETE FROM diccionario_personal WHERE palabra_id = ?',
          [Number(wordId)]
        );
      }

      const seq = await this.deviceSeq.nextDeviceSeq(userId, deviceId);
      await this.outbox.enqueue(userId, {
        opId,
        deviceId,
        deviceSeq: seq,
        operationType: 'personal_dictionary_set',
        clientTimestamp,
        payload: { word_id: Number(wordId), action }
      });
    });

    return { word_id: Number(wordId), action, op_id: opId };
  }

  async updatePreferences(userId, prefs) {
    await this.ensureUserDb(userId);
    const opId = generateUuid('op');
    const deviceId = await this.deviceSeq.getOrCreateDeviceId();
    const userDb = this.sqlite.getUserDbName(userId);
    const clientTimestamp = new Date().toISOString();

    await this.sqlite.transaction(userDb, async () => {
      const current = (await this.userRepo.getPreferences(userId)) || {};
      const merged = { ...current, ...prefs };
      await this.sqlite.run(
        userDb,
        `INSERT INTO preferencias_aprendizaje
           (usuario_id, meta_diaria, direccion_ejercicios, acento_preferido, variante_espanol,
            velocidad_audio, duracion_sesion_minutos, idioma_interfaz, tema_visual,
            voz_automatica, leer_palabra_al_aparecer, leer_respuesta_correcta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(usuario_id) DO UPDATE SET
           meta_diaria = excluded.meta_diaria,
           direccion_ejercicios = excluded.direccion_ejercicios,
           acento_preferido = excluded.acento_preferido,
           variante_espanol = excluded.variante_espanol,
           velocidad_audio = excluded.velocidad_audio,
           duracion_sesion_minutos = excluded.duracion_sesion_minutos,
           idioma_interfaz = excluded.idioma_interfaz,
           tema_visual = excluded.tema_visual,
           voz_automatica = excluded.voz_automatica,
           leer_palabra_al_aparecer = excluded.leer_palabra_al_aparecer,
           leer_respuesta_correcta = excluded.leer_respuesta_correcta`,
        [
          Number(userId),
          Number(merged.meta_diaria ?? 20),
          merged.direccion_ejercicios ?? 'ambas',
          merged.acento_preferido ?? 'en-US',
          merged.variante_espanol ?? 'es-ES',
          Number(merged.velocidad_audio ?? 0.85),
          Number(merged.duracion_sesion_minutos ?? 10),
          merged.idioma_interfaz ?? 'es',
          merged.tema_visual ?? 'light',
          merged.voz_automatica ? 1 : 0,
          merged.leer_palabra_al_aparecer ? 1 : 0,
          merged.leer_respuesta_correcta ? 1 : 0
        ]
      );

      const seq = await this.deviceSeq.nextDeviceSeq(userId, deviceId);
      await this.outbox.enqueue(userId, {
        opId,
        deviceId,
        deviceSeq: seq,
        operationType: 'preferences_update',
        clientTimestamp,
        payload: prefs
      });
    });

    return { updated: true, op_id: opId };
  }

  /**
   * Migra progreso, favoritos, diccionario personal y outbox pendiente desde una cuenta local offline
   * hacia la cuenta real del servidor cuando se vincula por primera vez.
   */
  async migrateLocalUserToServerUser(oldLocalUserId, newServerUserId) {
    const oldId = Number(oldLocalUserId);
    const newId = Number(newServerUserId);
    if (!oldId || !newId || oldId === newId) return { migrated: false };

    await this.sqlite.openUserDb(oldId);
    const oldDb = this.sqlite.getUserDbName(oldId);

    const progressRows = await this.sqlite.query(oldDb, 'SELECT * FROM progreso_palabras').catch(() => []);
    const favRows = await this.sqlite.query(oldDb, 'SELECT * FROM palabras_favoritas').catch(() => []);
    const dictRows = await this.sqlite.query(oldDb, 'SELECT * FROM diccionario_personal').catch(() => []);
    const pendingOutbox = await this.sqlite.query(
      oldDb,
      "SELECT * FROM sync_outbox WHERE status IN ('pending', 'retryable_error') ORDER BY device_seq ASC, id ASC"
    ).catch(() => []);

    await this.sqlite.openUserDb(newId);
    const newDb = this.sqlite.getUserDbName(newId);

    await this.sqlite.transaction(newDb, async () => {
      for (const p of progressRows) {
        await this.sqlite.run(
          newDb,
          `INSERT OR IGNORE INTO progreso_palabras
           (usuario_id, palabra_id, repeticiones, factor_facilidad, intervalo_dias,
            aciertos_consecutivos, fallos_acumulados, total_respuestas, total_aciertos,
            ultimo_repaso, proximo_repaso, estado_dominio)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId,
            Number(p.palabra_id),
            Number(p.repeticiones ?? 0),
            Number(p.factor_facilidad ?? 2.5),
            Number(p.intervalo_dias ?? 0),
            Number(p.aciertos_consecutivos ?? 0),
            Number(p.fallos_acumulados ?? 0),
            Number(p.total_respuestas ?? 0),
            Number(p.total_aciertos ?? 0),
            p.ultimo_repaso ?? null,
            p.proximo_repaso ?? null,
            p.estado_dominio ?? 'aprendiendo'
          ]
        );
      }

      for (const f of favRows) {
        await this.sqlite.run(
          newDb,
          'INSERT OR IGNORE INTO palabras_favoritas (usuario_id, palabra_id, fecha_agregado) VALUES (?, ?, ?)',
          [newId, Number(f.palabra_id), f.fecha_agregado ?? new Date().toISOString()]
        );
      }

      for (const d of dictRows) {
        await this.sqlite.run(
          newDb,
          'INSERT OR IGNORE INTO diccionario_personal (usuario_id, palabra_id, estado_lista, notas_personales, fecha_agregado) VALUES (?, ?, ?, ?, ?)',
          [newId, Number(d.palabra_id), d.estado_lista ?? 'por_aprender', d.notas_personales ?? null, d.fecha_agregado ?? new Date().toISOString()]
        );
      }

      for (const op of pendingOutbox) {
        const deviceId = op.device_id || (await this.deviceSeq.getOrCreateDeviceId());
        const seq = await this.deviceSeq.nextDeviceSeq(newId, deviceId);
        let payload = {};
        try {
          payload = JSON.parse(op.payload_json || '{}');
        } catch {
          payload = {};
        }
        await this.outbox.enqueue(newId, {
          opId: op.op_id,
          attemptId: op.attempt_id || null,
          deviceId,
          deviceSeq: seq,
          operationType: op.operation_type,
          clientTimestamp: op.client_timestamp || new Date().toISOString(),
          payload
        });
      }
    });

    return {
      migrated: true,
      progressCount: progressRows.length,
      outboxCount: pendingOutbox.length
    };
  }
}
