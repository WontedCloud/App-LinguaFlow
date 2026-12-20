import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SqliteClient } from '../src/js/db/sqliteClient.js';
import { DeviceSequenceService } from '../src/js/services/deviceSequenceService.js';
import { SyncOutboxRepository } from '../src/js/repositories/syncOutboxRepository.js';
import { LocalDataBridge } from '../src/js/services/localDataBridge.js';
import { SyncManager } from '../src/js/services/syncManager.js';
import { ExpressLockRepository } from '../src/js/repositories/expressLockRepository.js';
import { ExpressLockService } from '../src/js/services/expressLockService.js';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf_phase4a_'));

function createNodeSqliteDriver(baseDir) {
  const handles = new Map();
  return {
    async open(dbName) {
      const db = new DatabaseSync(path.join(baseDir, `${dbName}.sqlite`));
      handles.set(dbName, db);
      return {
        async query(sql, params = []) {
          return db.prepare(sql).all(...params);
        },
        async run(sql, params = []) {
          if (!params || params.length === 0) {
            db.exec(sql);
            return { changes: 0 };
          }
          return db.prepare(sql).run(...params);
        },
        async transaction(fn) {
          db.exec('BEGIN IMMEDIATE');
          try {
            const res = await fn();
            db.exec('COMMIT');
            return res;
          } catch (err) {
            db.exec('ROLLBACK');
            throw err;
          }
        }
      };
    },
    async close(dbName) {
      const db = handles.get(dbName);
      if (db) {
        db.close();
        handles.delete(dbName);
      }
    }
  };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ [FAIL] ${name}`);
    console.error(err);
  }
}

async function seedCatalog(sqlite) {
  await sqlite.openCatalogDb();
  const catDb = sqlite.getCatalogDbName();

  await sqlite.run(catDb, "INSERT OR IGNORE INTO niveles (id, codigo, nombre) VALUES (1, 'A1', 'Principiante'), (2, 'A2', 'Elemental'), (3, 'B1', 'Intermedio'), (4, 'B2', 'Intermedio Alto')");
  await sqlite.run(catDb, "INSERT OR IGNORE INTO categorias_gramaticales (id, codigo, nombre_es, nombre_en) VALUES (1, 'sustantivo', 'Sustantivos', 'Nouns'), (2, 'verbo', 'Verbos', 'Verbs'), (3, 'adjetivo', 'Adjetivos', 'Adjectives'), (4, 'adverbio', 'Adverbios', 'Adverbs')");

  const words = [
    [1, 'house', 'house', 'en', 1, 1, 'casa', 100],
    [2, 'run', 'run', 'en', 2, 1, 'correr', 95],
    [3, 'bright', 'bright', 'en', 3, 2, 'brillante', 90],
    [4, 'quickly', 'quickly', 'en', 4, 2, 'rapidamente', 85],
    [5, 'reliable', 'reliable', 'en', 3, 3, 'confiable', 80],
    [6, 'libro', 'libro', 'es', 1, 1, 'book', 75],
    [7, 'caminar', 'caminar', 'es', 2, 2, 'walk', 70],
    [8, 'silencioso', 'silencioso', 'es', 3, 4, 'silent', 65]
  ];

  for (const [id, term, norm, lang, catId, lvlId, trans, freq] of words) {
    await sqlite.run(
      catDb,
      'INSERT OR IGNORE INTO palabras (id, termino, termino_normalizado, idioma, categoria_id, nivel_id, frecuencia_uso) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, term, norm, lang, catId, lvlId, freq]
    );
    await sqlite.run(
      catDb,
      "INSERT OR IGNORE INTO traducciones (id, palabra_origen_id, termino_destino, tipo_relacion, es_principal, prioridad) VALUES (?, ?, ?, 'traduccion_valida', 1, 1)",
      [id, id, trans]
    );
  }
}

console.log('========================================================================');
console.log(' LinguaFlowMobile - SUITE DE PRUEBAS FASE 4A (Express Lock Lesson)');
console.log('========================================================================\n');

const driver = createNodeSqliteDriver(testDir);
const sqlite = new SqliteClient(driver);
await seedCatalog(sqlite);

const deviceSeq = new DeviceSequenceService(sqlite);
const outboxRepo = new SyncOutboxRepository(sqlite);
const localBridge = new LocalDataBridge(sqlite, outboxRepo, deviceSeq);
const expressRepo = new ExpressLockRepository(sqlite);

const syncedBatches = [];
const mockApi = {
  isAuthenticated: true,
  accessToken: 'mock_token',
  async syncBatch({ operations: ops = [] } = {}) {
    syncedBatches.push(ops);
    return {
      results: ops.map(op => ({
        op_id: op.op_id,
        status: 'applied',
        updated_progress: op.operation_type === 'exercise_attempt'
          ? {
            palabra_id: op.payload.word_id,
            repeticiones: 1,
            factor_facilidad: 2.5,
            intervalo_dias: 1,
            ultimo_repaso: '2026-12-15 12:00:00',
            proximo_repaso: '2026-12-16 12:00:00',
            aciertos_consecutivos: 1,
            fallos_acumulados: 0,
            estado_dominio: 'aprendizaje'
          }
          : null
      }))
    };
  }
};
const syncManager = new SyncManager(sqlite, outboxRepo, deviceSeq, mockApi);
const expressService = new ExpressLockService(sqlite, expressRepo, localBridge, syncManager);

await runTest('1 & 2 & 7. Activación/desactivación, cantidades personalizadas y persistencia de filtros', async () => {
  await expressService.saveConfig(101, {
    enabled: true,
    questionPreset: 'custom',
    questionCount: 3,
    categories: ['adjetivo', 'verbo'],
    levels: ['A1', 'A2', 'B1'],
    learningStates: ['por_aprender'],
    selectionMode: 'random',
    direction: 'en_es'
  });

  const cfg = await expressService.getConfig(101);
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.questionPreset, 'custom');
  assert.equal(cfg.questionCount, 3);
  assert.deepEqual(cfg.categories, ['adjetivo', 'verbo']);
  assert.deepEqual(cfg.levels, ['A1', 'A2', 'B1']);
  assert.deepEqual(cfg.learningStates, ['por_aprender']);
  assert.equal(cfg.direction, 'en_es');

  const disabled = await expressService.saveConfig(101, { enabled: false });
  assert.equal(disabled.enabled, false);
  await expressService.saveConfig(101, { enabled: true });
});

await runTest('3 & 4 & 5 & 6. Selección por categorías, CEFR, estado, combinación y aviso sin inventar', async () => {
  // Sembrar progreso distinto para usuario 101: palabra 2 en aprendizaje con errores, palabra 3 dominada
  const uDb = sqlite.getUserDbName(101);
  await sqlite.openUserDb(101);
  await sqlite.run(
    uDb,
    `INSERT OR REPLACE INTO progreso_palabras (palabra_id, repeticiones, factor_facilidad, intervalo_dias, proximo_repaso, aciertos_consecutivos, fallos_acumulados, estado_dominio)
     VALUES (2, 1, 2.3, 1, '2026-12-10 10:00:00', 0, 4, 'aprendizaje'),
            (3, 5, 2.7, 30, '2027-01-20 10:00:00', 5, 0, 'dominado')`
  );

  // Filtro por estado 'en_aprendizaje' + categoría 'verbo' + nivel 'A1' -> solo palabra 2 ('run')
  const sessionAprendizaje = await expressService.buildLessonSession(101, {
    enabled: true,
    questionPreset: '5',
    questionCount: 5,
    categories: ['verbo'],
    levels: ['A1'],
    learningStates: ['en_aprendizaje'],
    selectionMode: 'most_errors',
    direction: 'en_es'
  });
  assert.equal(sessionAprendizaje.availableCount, 1);
  assert.equal(sessionAprendizaje.insufficientWords, true);
  assert.equal(sessionAprendizaje.questions.length, 1);
  assert.equal(sessionAprendizaje.questions[0].termino, 'run');
  assert.ok(sessionAprendizaje.questions[0].options.includes('correr'));

  // Filtro por estado 'dominadas' -> solo palabra 3 ('bright')
  const sessionDominadas = await expressService.buildLessonSession(101, {
    enabled: true,
    questionPreset: '5',
    questionCount: 5,
    categories: [],
    levels: [],
    learningStates: ['dominadas'],
    selectionMode: 'random',
    direction: 'ambas'
  });
  assert.equal(sessionDominadas.availableCount, 1);
  assert.equal(sessionDominadas.questions[0].termino, 'bright');

  // Filtro por dirección Español -> Inglés
  const sessionEsEn = await expressService.buildLessonSession(101, {
    enabled: true,
    questionPreset: '5',
    questionCount: 5,
    categories: [],
    levels: [],
    learningStates: [],
    selectionMode: 'random',
    direction: 'es_en'
  });
  assert.equal(sessionEsEn.questions.every(q => q.idioma === 'es' && q.direction === 'es_en'), true);
});

await runTest('8 & 9 & 10 & 12. Práctica offline, validación, registro SQLite y botón "No estoy seguro"', async () => {
  const session = await expressService.buildLessonSession(101, {
    enabled: true,
    questionPreset: 'custom',
    questionCount: 2,
    categories: [],
    levels: ['A1'],
    learningStates: ['por_aprender'],
    selectionMode: 'random',
    direction: 'en_es'
  });
  assert.equal(session.questions.length, 1); // palabra 1 ('house')
  const q1 = session.questions[0];

  const ansRes = await expressService.submitAnswer(101, q1, q1.primaryAnswer, 1800);
  assert.equal(ansRes.is_valid, true);
  assert.equal(ansRes.offline, true);

  // Evento "No estoy seguro" sobre palabra 4 ('quickly')
  const unsureSession = await expressService.buildLessonSession(101, {
    enabled: true,
    questionPreset: 'custom',
    questionCount: 1,
    categories: ['adverbio'],
    levels: ['A2'],
    learningStates: [],
    selectionMode: 'random',
    direction: 'en_es'
  });
  const qUnsure = unsureSession.questions[0];
  const unsureRes = await expressService.submitUnsure(101, qUnsure, 1200);
  assert.equal(unsureRes.status, 'unsure');
  assert.equal(unsureRes.counted_as_error, false);

  const uDb = sqlite.getUserDbName(101);
  const progRow = await sqlite.query(uDb, 'SELECT * FROM progreso_palabras WHERE palabra_id = ?', [q1.wordId]);
  assert.equal(progRow.length, 1);
  assert.equal(progRow[0].repeticiones, 1);

  // "No estoy seguro" no crea progreso SM-2
  const unsureProg = await sqlite.query(uDb, 'SELECT * FROM progreso_palabras WHERE palabra_id = ?', [qUnsure.wordId]);
  assert.equal(unsureProg.length, 0);

  const pendingCount = await outboxRepo.getPendingCount(101);
  assert.equal(pendingCount, 2);
});

await runTest('11 & 13 & 14. Sincronización posterior, Saltar práctica y no repetir indefinidamente', async () => {
  assert.equal(await expressService.shouldShowOnLaunch(101), true);
  await expressService.finishLesson(101);
  // Al finalizar, no debe repetirse indefinidamente en el mismo lanzamiento
  assert.equal(await expressService.shouldShowOnLaunch(101), false);

  // Esperar sincronización en background y verificar outbox vacío
  syncManager.isOnline = true;
  await new Promise(r => setTimeout(r, 50));
  await syncManager.syncNow(101);
  assert.equal(await outboxRepo.getPendingCount(101), 0);
  assert.ok(syncedBatches.length >= 1);

  // Probar skipLesson en lanzamiento nuevo
  expressService.resetLaunchState();
  assert.equal(await expressService.shouldShowOnLaunch(101), true);
  expressService.skipLesson(101);
  assert.equal(await expressService.shouldShowOnLaunch(101), false);
});

await runTest('15 & 16. Recuperación tras reiniciar la app y aislamiento estricto entre usuarios', async () => {
  await sqlite.closeAll();

  // Simular reapertura completa con nuevas instancias
  const sqlite2 = new SqliteClient(createNodeSqliteDriver(testDir));
  await sqlite2.openCatalogDb();
  const repo2 = new ExpressLockRepository(sqlite2);
  const bridge2 = new LocalDataBridge(sqlite2, new SyncOutboxRepository(sqlite2), new DeviceSequenceService(sqlite2));
  const service2 = new ExpressLockService(sqlite2, repo2, bridge2, null);

  const cfg101 = await service2.getConfig(101);
  assert.equal(cfg101.enabled, true);
  assert.equal(cfg101.direction, 'en_es');

  // Usuario 202 tiene su propia base privada y configuración por defecto desactivada
  const cfg202 = await service2.getConfig(202);
  assert.equal(cfg202.enabled, false);
  assert.equal(await service2.shouldShowOnLaunch(202), false);

  const uDb202 = sqlite2.getUserDbName(202);
  const prog202 = await sqlite2.query(uDb202, 'SELECT * FROM progreso_palabras');
  assert.equal(prog202.length, 0);

  await sqlite2.closeAll();
});

console.log('\n========================================================================');
console.log(' RESULTADOS FINALES FASE 4A:');
console.log(`   Pruebas Aprobadas: ${passed} / ${passed + failed}`);
console.log(`   Pruebas Fallidas:  ${failed}`);
console.log('========================================================================');

if (failed > 0) process.exit(1);
