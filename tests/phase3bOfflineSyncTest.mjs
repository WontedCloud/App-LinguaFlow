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
import { validateAnswerOffline } from '../src/js/services/offlineEngine.js';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf_phase3b_'));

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
    console.error(`  ✗ [FAIL] ${name} -> ${err.message}`);
  }
}

console.log('========================================================================');
console.log(' LinguaFlowMobile - SUITE DE PRUEBAS FASE 3B (Offline & SyncManager)');
console.log('========================================================================\n');

// 1. Equivalencia con casos de referencia compartidos
await runTest('1. Equivalencia del validador offline contra validation_reference_cases.json', async () => {
  const cases = JSON.parse(fs.readFileSync(new URL('./fixtures/validation_reference_cases.json', import.meta.url), 'utf8'));
  for (const c of cases) {
    const res = validateAnswerOffline(c.input, c.translations);
    assert.equal(res.status, c.expected_status, `Caso ${c.name}: esperado ${c.expected_status}, obtenido ${res.status}`);
    assert.equal(res.is_valid, c.expected_valid, `Caso ${c.name}: is_valid`);
  }
});

let sqlite = new SqliteClient(createNodeSqliteDriver(testDir));
await sqlite.openCatalogDb();
const catDb = sqlite.getCatalogDbName();

// Poblar catálogo local con 12 palabras para practicar
await sqlite.transaction(catDb, async () => {
  await sqlite.run(catDb, "INSERT INTO niveles (id, codigo, nombre) VALUES (1, 'A1', 'Principiante')");
  await sqlite.run(catDb, "INSERT INTO categorias_gramaticales (id, codigo, nombre_es, nombre_en) VALUES (1, 'noun', 'Sustantivo', 'Noun')");
  for (let i = 1; i <= 12; i++) {
    await sqlite.run(
      catDb,
      `INSERT INTO palabras (id, termino, termino_normalizado, idioma, categoria_id, nivel_id, frecuencia_uso)
       VALUES (?, ?, ?, 'en', 1, 1, ?)`,
      [i, `word_${i}`, `word_${i}`, 100 - i]
    );
    await sqlite.run(
      catDb,
      `INSERT INTO traducciones (palabra_origen_id, termino_destino, tipo_relacion, es_principal)
       VALUES (?, ?, 'traduccion_valida', 1)`,
      [i, `palabra_${i}`]
    );
  }
});

let devSeq = new DeviceSequenceService(sqlite);
let outbox = new SyncOutboxRepository(sqlite);
let bridge = new LocalDataBridge(sqlite, outbox, devSeq);

// 2. device_id persistente y secuencia monotónica
let persistentDeviceId = '';
await runTest('2. device_id persistente por instalación y secuencia monotónica device_seq', async () => {
  persistentDeviceId = await devSeq.getOrCreateDeviceId();
  const secondRead = await devSeq.getOrCreateDeviceId();
  assert.equal(persistentDeviceId, secondRead);
  assert.ok(persistentDeviceId.startsWith('android_'));
});

// 3. Practicar 10 palabras offline + 2 eventos "No estoy seguro"
await runTest('3. Práctica offline de 10 palabras y 2 eventos "No estoy seguro" en SQLite', async () => {
  for (let i = 1; i <= 10; i++) {
    const res = await bridge.submitExerciseAttempt(501, {
      wordId: i,
      userAnswer: `palabra_${i}`,
      direction: 'en_es',
      timeMs: 2500
    });
    assert.equal(res.status, 'correct');
    assert.equal(res.srs.repeticiones, 1);
  }
  for (let i = 11; i <= 12; i++) {
    const res = await bridge.submitUnsure(501, {
      wordId: i,
      direction: 'en_es',
      timeMs: 3000
    });
    assert.equal(res.status, 'unsure');
    assert.equal(res.counted_as_error, false);
  }

  // Verificar que los eventos unsure NO crearon progreso SM-2
  const progCount = await sqlite.query(sqlite.getUserDbName(501), 'SELECT COUNT(*) AS c FROM progreso_palabras');
  assert.equal(Number(progCount[0].c), 10);

  const pending = await outbox.getPendingBatch(501, 50);
  assert.equal(pending.length, 12);
  assert.deepEqual(pending.map(p => Number(p.device_seq)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

// 4. Cerrar completamente y reabrir sin internet: progreso y outbox persisten
await runTest('4. Persistencia de progreso local y sync_outbox tras cierre completo sin red', async () => {
  await sqlite.closeAll();
  sqlite = new SqliteClient(createNodeSqliteDriver(testDir));
  devSeq = new DeviceSequenceService(sqlite);
  outbox = new SyncOutboxRepository(sqlite);
  bridge = new LocalDataBridge(sqlite, outbox, devSeq);

  assert.equal(await devSeq.getOrCreateDeviceId(), persistentDeviceId);
  await sqlite.openUserDb(501);
  const prog = await sqlite.query(sqlite.getUserDbName(501), 'SELECT COUNT(*) AS c FROM progreso_palabras');
  assert.equal(Number(prog[0].c), 10);
  assert.equal(await outbox.getPendingCount(501), 12);
});

// 5. SyncManager: envío en lote, error parcial sin bloquear otras ops, reintento idempotente y conciliación SM-2
await runTest('5. SyncManager procesa lote, maneja error parcial, reintenta y concilia updated_progress', async () => {
  // Añadir una operación #13 con error permanente simulado
  await bridge.setFavorite(501, 1, true);

  let callCount = 0;
  const fakeApi = {
    accessToken: 'lf_mob_test_sync',
    async syncBatch({ deviceId, operations }) {
      callCount++;
      assert.equal(deviceId, persistentDeviceId);
      assert.ok(operations.length <= 50);

      if (callCount === 1) {
        // Simular: 12 primeras applied, #13 error permanente, y updated_progress autoritativo para palabra 1
        return {
          results: operations.map((op, idx) => {
            if (idx === 12) {
              return { op_id: op.op_id, status: 'error', error: 'word_not_found', retryable: false };
            }
            return { op_id: op.op_id, status: 'applied', retryable: false };
          }),
          updated_progress: [
            {
              palabra_id: 1,
              repeticiones: 2,
              factor_facilidad: 2.65,
              intervalo_dias: 6,
              ultimo_repaso: '2026-12-15 18:00:00',
              proximo_repaso: '2026-12-21 18:00:00',
              aciertos_consecutivos: 2,
              fallos_acumulados: 0,
              estado_dominio: 'repaso'
            }
          ]
        };
      }
      return { results: [], updated_progress: [] };
    },
    async syncUserState() {
      return { next_cursor: 1, upserts: {}, deletes: {} };
    }
  };

  const syncMgr = new SyncManager(sqlite, outbox, devSeq, fakeApi, null);
  const res = await syncMgr.syncNow(501);

  assert.equal(res.applied, 12);
  assert.equal(res.permanentErrors, 1);
  assert.equal(await outbox.getPendingCount(501), 0);
  assert.equal(await outbox.getConflictCount(501), 1);

  // Verificar conciliación de updated_progress en SQLite
  const p1 = await sqlite.query(sqlite.getUserDbName(501), 'SELECT repeticiones, factor_facilidad, intervalo_dias, estado_dominio FROM progreso_palabras WHERE palabra_id = 1');
  assert.equal(Number(p1[0].repeticiones), 2);
  assert.equal(Number(p1[0].factor_facilidad), 2.65);
  assert.equal(p1[0].estado_dominio, 'repaso');
});

// 6. Aislamiento entre cuentas al cambiar de usuario
await runTest('6. Cambio de usuario aísla bases privadas y conserva cola del usuario anterior', async () => {
  await sqlite.openUserDb(502);
  const u502Prog = await sqlite.query(sqlite.getUserDbName(502), 'SELECT COUNT(*) AS c FROM progreso_palabras');
  assert.equal(Number(u502Prog[0].c), 0);

  await sqlite.openUserDb(501);
  const u501Prog = await sqlite.query(sqlite.getUserDbName(501), 'SELECT COUNT(*) AS c FROM progreso_palabras');
  assert.equal(Number(u501Prog[0].c), 10);
  await sqlite.closeAll();
});

fs.rmSync(testDir, { recursive: true, force: true });

console.log('\n========================================================================');
console.log(` RESULTADOS FINALES FASE 3B:`);
console.log(`   Pruebas Aprobadas: ${passed} / ${passed + failed}`);
console.log(`   Pruebas Fallidas:  ${failed}`);
console.log('========================================================================');

if (failed > 0) {
  process.exit(1);
}
