import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SqliteClient } from '../src/js/db/sqliteClient.js';
import { SecureTokenService } from '../src/js/services/secureTokenService.js';
import { InitialSyncService } from '../src/js/services/initialSyncService.js';
import { LocalCatalogRepository, LocalUserRepository } from '../src/js/repositories/localRepositories.js';
import { resolveApiConfig } from '../src/js/config/networkConfig.js';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf_phase3a_'));

/**
 * Adaptador de pruebas sobre node:sqlite (archivos reales en disco) compatible con SqliteClient.
 */
function createNodeSqliteDriver(baseDir) {
  const handles = new Map();
  return {
    async open(dbName) {
      const filePath = path.join(baseDir, `${dbName}.sqlite`);
      const db = new DatabaseSync(filePath);
      handles.set(dbName, db);
      return {
        async query(sql, params = []) {
          const stmt = db.prepare(sql);
          return stmt.all(...params);
        },
        async run(sql, params = []) {
          if (!params || params.length === 0) {
            db.exec(sql);
            return { changes: 0 };
          }
          const stmt = db.prepare(sql);
          return stmt.run(...params);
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
console.log(' LinguaFlowMobile - SUITE DE PRUEBAS FASE 3A (SQLite & Secure Storage)');
console.log('========================================================================\n');

const driver = createNodeSqliteDriver(testDir);
let sqlite = new SqliteClient(driver);

// 1. Creación de SQLite y 2. Migraciones y reapertura de la base
await runTest('1. Creación de SQLite y migraciones versionadas', async () => {
  await sqlite.openCatalogDb();
  const migs = await sqlite.query(sqlite.getCatalogDbName(), 'SELECT version, name FROM schema_migrations');
  assert.equal(migs.length, 1);
  assert.equal(migs[0].version, 1);
});

await runTest('2. Reapertura de SQLite conserva migraciones sin re-aplicar', async () => {
  await sqlite.closeAll();
  sqlite = new SqliteClient(createNodeSqliteDriver(testDir));
  await sqlite.openCatalogDb();
  const migs = await sqlite.query(sqlite.getCatalogDbName(), 'SELECT version FROM schema_migrations');
  assert.equal(migs.length, 1);
});

// Mock de API fiel al contrato real de Fase 1B (para probar paginación, interrupción y reanudación)
function createFakeSyncApi({ failOnSecondPage = false } = {}) {
  let page2FailedOnce = false;
  return {
    async syncCatalog({ cursor = 0, afterId = 0 }) {
      if (cursor === 0 && afterId === 0) {
        return {
          server_time: '2026-12-15T20:00:00+00:00',
          mode: 'initial',
          cursor: 0,
          snapshot_cursor: 5,
          next_after_id: 2,
          next_cursor: 0,
          has_more: true,
          reference_tables: {
            niveles: [{ id: 1, codigo: 'A1', nombre: 'Principiante', descripcion: null }],
            categorias_gramaticales: [{ id: 1, codigo: 'verb', nombre_es: 'Verbo', nombre_en: 'Verb' }],
            logros: [{ id: 1, codigo: 'first_session', titulo: 'Primer Paso', descripcion: 'Primera sesión', icono: '🌱', categoria: 'constancia', criterio_tipo: 'first_session', criterio_valor: 1 }]
          },
          upserts: {
            words: [
              {
                id: 1, termino: 'aprender', idioma: 'es', categoria_id: 1, nivel_id: 1,
                pronunciacion_ipa: '/a.pɾenˈdeɾ/', frecuencia_uso: 10,
                traducciones: [{ termino: 'learn', es_principal: 1, tipo_relacion: 'traduccion_valida' }],
                ejemplos: [{ oracion_en: 'I learn fast.', oracion_es: 'Aprendo rápido.' }],
                detalles: { infinitivo: 'aprender' },
                acepciones: [], relaciones_lexicas: [],
                formas_flexionadas: [{ id: 10, forma: 'aprendió', idioma: 'es', lema_palabra_id: 1, rasgos_morfologicos: 'pret', es_homografo: 0 }]
              },
              {
                id: 2, termino: 'correr', idioma: 'es', categoria_id: 1, nivel_id: 1,
                pronunciacion_ipa: '/koˈreɾ/', frecuencia_uso: 9,
                traducciones: [{ termino: 'run', es_principal: 1, tipo_relacion: 'traduccion_valida' }],
                ejemplos: [], detalles: {}, acepciones: [], relaciones_lexicas: [], formas_flexionadas: []
              }
            ]
          },
          deletes: { words: [] }
        };
      }
      if (cursor === 0 && afterId === 2) {
        if (failOnSecondPage && !page2FailedOnce) {
          page2FailedOnce = true;
          throw new Error('Interrupción de red simulada en página 2');
        }
        return {
          server_time: '2026-12-15T20:00:05+00:00',
          mode: 'initial',
          cursor: 0,
          snapshot_cursor: 5,
          next_after_id: 3,
          next_cursor: 5,
          has_more: false,
          upserts: {
            words: [
              {
                id: 3, termino: 'año', idioma: 'es', categoria_id: 1, nivel_id: 1,
                frecuencia_uso: 8,
                traducciones: [{ termino: 'year', es_principal: 1, tipo_relacion: 'traduccion_valida' }],
                ejemplos: [], detalles: {}, acepciones: [], relaciones_lexicas: [], formas_flexionadas: []
              }
            ]
          },
          deletes: { words: [] }
        };
      }
      if (cursor === 5) {
        return {
          server_time: '2026-12-15T20:00:10+00:00',
          mode: 'incremental',
          cursor: 5,
          next_cursor: 6,
          has_more: false,
          upserts: { words: [] },
          deletes: { words: [] }
        };
      }
      return { server_time: '2026-12-15T20:00:15+00:00', mode: 'incremental', cursor, next_cursor: cursor, has_more: false, upserts: { words: [] }, deletes: { words: [] } };
    },
    async syncUserState({ cursor = 0 }) {
      return {
        server_time: '2026-12-15T20:00:20+00:00',
        mode: cursor === 0 ? 'initial' : 'incremental',
        cursor,
        next_cursor: 12,
        has_more: false,
        preferences: { meta_diaria: 25, tema_visual: 'ocean', idioma_interfaz: 'es' },
        upserts: {
          progress: [{ palabra_id: 1, repeticiones: 2, factor_facilidad: 2.6, intervalo_dias: 6, proximo_repaso: '2026-12-21 10:00:00', aciertos_consecutivos: 2, fallos_acumulados: 0, estado_dominio: 'repaso' }],
          favorites: [{ palabra_id: 1, notas_personales: 'Prioridad', creado_en: '2026-12-15 10:00:00' }],
          personal_dictionary: [{ palabra_id: 2, origen: 'no_estoy_seguro', estado_lista: 'por_aprender', veces_duda: 1 }],
          achievements: [{ logro_id: 1, codigo: 'first_session', desbloqueado_en: '2026-12-15 10:00:00' }]
        },
        deletes: { progress: [], favorites: [], personal_dictionary: [], achievements: [] }
      };
    }
  };
}

// 5. Descarga interrumpida y reanudación + 4. Descarga paginada completa + 3. Inserción y consulta del catálogo
const interruptedApi = createFakeSyncApi({ failOnSecondPage: true });
const syncService = new InitialSyncService(sqlite, interruptedApi);

await runTest('5. Descarga interrumpida no marca completa y guarda progreso parcial', async () => {
  await assert.rejects(async () => {
    await syncService.syncCatalog({ limit: 2 });
  }, /Interrupción de red/);

  const completeFlag = await syncService.getMeta(sqlite.getCatalogDbName(), 'catalog_init_complete', '0');
  const savedAfterId = await syncService.getMeta(sqlite.getCatalogDbName(), 'catalog_init_after_id', '0');
  assert.equal(completeFlag, '0');
  assert.equal(savedAfterId, '2');
});

await runTest('4. Reanudación completa paginación sin duplicados y fija cursor final', async () => {
  const progressEvents = [];
  const res = await syncService.syncCatalog({
    limit: 2,
    onProgress: (ev) => progressEvents.push(ev)
  });
  assert.equal(res.completed, true);
  assert.equal(res.cursor, 6);
  const completeFlag = await syncService.getMeta(sqlite.getCatalogDbName(), 'catalog_init_complete', '0');
  assert.equal(completeFlag, '1');
  assert.ok(progressEvents.length >= 1);

  const countRows = await sqlite.query(sqlite.getCatalogDbName(), 'SELECT COUNT(*) AS c FROM palabras');
  assert.equal(Number(countRows[0].c), 3);
});

// 6. Descarga del estado del usuario + 7. Aislamiento entre cuentas
await runTest('6. Descarga del estado del usuario autenticado y cursor guardado', async () => {
  const res = await syncService.syncUserState(101);
  assert.equal(res.completed, true);
  assert.equal(res.cursor, 12);
});

await runTest('7. Aislamiento estricto entre cuentas (usuario 101 vs usuario 202)', async () => {
  await sqlite.openUserDb(202);
  const user202Favs = await sqlite.query(sqlite.getUserDbName(202), 'SELECT * FROM palabras_favoritas');
  assert.equal(user202Favs.length, 0);

  // Reabrir usuario 101 conserva sus datos intactos
  await sqlite.openUserDb(101);
  const user101Favs = await sqlite.query(sqlite.getUserDbName(101), 'SELECT * FROM palabras_favoritas');
  assert.equal(user101Favs.length, 1);
});

// 8. Recuperación del token seguro y 9. Expiración de credenciales
await runTest('8. Recuperación del token seguro mediante adaptador nativo simulado', async () => {
  const backing = new Map();
  const mockNativeStorage = {
    async set({ key, value }) { backing.set(key, value); },
    async get({ key }) { return { value: backing.get(key) ?? null }; },
    async remove({ key }) { backing.delete(key); }
  };
  const sec = new SecureTokenService(mockNativeStorage);
  await sec.saveSession({ token: 'lf_mob_test_token_123456', userId: 101, expiresAt: '2027-01-15T00:00:00Z' });
  const restored = await sec.getSession();
  assert.equal(restored.token, 'lf_mob_test_token_123456');
  assert.equal(restored.userId, 101);
  assert.equal(sec.isExpiredLocally(restored.expiresAt), false);
});

await runTest('9. Expiración de credenciales limpia token pero conserva progreso local en SQLite', async () => {
  const backing = new Map();
  const mockNativeStorage = {
    async set({ key, value }) { backing.set(key, value); },
    async get({ key }) { return { value: backing.get(key) ?? null }; },
    async remove({ key }) { backing.delete(key); }
  };
  const sec = new SecureTokenService(mockNativeStorage);
  await sec.saveSession({ token: 'lf_mob_expired', userId: 101, expiresAt: '2020-01-01T00:00:00Z' });
  const restored = await sec.getSession();
  assert.equal(sec.isExpiredLocally(restored.expiresAt), true);
  await sec.clearSession();
  assert.equal(await sec.getSession(), null);

  // El progreso del usuario 101 en SQLite sigue intacto
  await sqlite.openUserDb(101);
  const prog = await sqlite.query(sqlite.getUserDbName(101), 'SELECT * FROM progreso_palabras');
  assert.equal(prog.length, 1);
});

// 10. Persistencia después de cerrar y abrir la aplicación + 11. Repositorios locales
await runTest('10 & 11. Persistencia tras cerrar/reabrir y repositorios locales SQLite', async () => {
  await sqlite.closeAll();
  const reopenedSqlite = new SqliteClient(createNodeSqliteDriver(testDir));
  await reopenedSqlite.openCatalogDb();
  await reopenedSqlite.openUserDb(101);

  const catRepo = new LocalCatalogRepository(reopenedSqlite);
  const usrRepo = new LocalUserRepository(reopenedSqlite);

  assert.equal(await catRepo.getCatalogCount(), 3);
  assert.equal((await catRepo.getLevels()).length, 1);
  assert.equal((await catRepo.getCategories()).length, 1);

  // Búsqueda por forma flexionada ("aprendió" -> lema "aprender")
  const searchFlex = await catRepo.searchWords({ q: 'aprendio' });
  assert.equal(searchFlex.length, 1);
  assert.equal(searchFlex[0].termino, 'aprender');

  const fullWord = await catRepo.getWordById(1);
  assert.equal(fullWord.traducciones[0].termino, 'learn');
  assert.equal(fullWord.ejemplos[0].oracion_en, 'I learn fast.');

  const favs = await usrRepo.getFavorites(101);
  assert.equal(favs.length, 1);
  assert.equal(favs[0].word.termino, 'aprender');

  const pers = await usrRepo.getPersonalDictionary(101);
  assert.equal(pers.length, 1);

  const prefs = await usrRepo.getPreferences(101);
  assert.equal(prefs.meta_diaria, 25);

  const progSummary = await usrRepo.getProgressSummary(101);
  assert.equal(Number(progSummary.total_words), 1);

  const achs = await usrRepo.getAchievements(101);
  assert.equal(achs.length, 1);
  assert.equal(achs[0].unlocked, true);

  await reopenedSqlite.closeAll();
});

// Validación de configuración de red por entorno
await runTest('12. Configuración de red separa emulador, teléfono físico y producción HTTPS', async () => {
  assert.equal(resolveApiConfig({ VITE_APP_TARGET: 'emulator', VITE_API_BASE_URL: 'http://10.0.2.2:8000' }).allowCleartext, true);
  assert.throws(() => resolveApiConfig({ VITE_APP_TARGET: 'device', VITE_API_BASE_URL: 'http://10.0.2.2:8000' }));
  assert.throws(() => resolveApiConfig({ VITE_APP_TARGET: 'production', PROD: true, VITE_API_BASE_URL: 'http://api.ejemplo.com' }));
  assert.equal(resolveApiConfig({ VITE_APP_TARGET: 'production', PROD: true, VITE_API_BASE_URL: 'https://api.ejemplo.com' }).allowCleartext, false);
});

fs.rmSync(testDir, { recursive: true, force: true });

console.log('\n========================================================================');
console.log(` RESULTADOS FINALES FASE 3A:`);
console.log(`   Pruebas Aprobadas: ${passed} / ${passed + failed}`);
console.log(`   Pruebas Fallidas:  ${failed}`);
console.log('========================================================================');

if (failed > 0) {
  process.exit(1);
}
