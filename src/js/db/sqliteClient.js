/**
 * sqliteClient.js
 * Administrador de conexiones SQLite / SQLCipher para LinguaFlowMobile (Fase 3C):
 * - Base compartida de catálogo: linguaflow_catalog (sin cifrado para búsquedas rápidas)
 * - Base privada aislada por cuenta: linguaflow_user_<userId> (cifrada con SQLCipher en Android)
 *
 * Soporta migración segura y recuperable de bases existentes sin cifrar -> SQLCipher
 * con respaldo JSON previo, verificación PRAGMA integrity_check y conteo de registros.
 */
import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { CATALOG_MIGRATIONS, USER_MIGRATIONS } from './migrations.js';

export class SqliteClient {
  constructor(customDriver = null) {
    this.customDriver = customDriver;
    this.sqliteConnection = customDriver ? null : new SQLiteConnection(CapacitorSQLite);
    this.connections = new Map();
    this.openingPromises = new Map();
    this.activeUserId = null;
  }

  isNativeSupported() {
    if (this.customDriver) return true;
    return Capacitor.isNativePlatform();
  }

  getCatalogDbName() {
    return 'linguaflow_catalog';
  }

  getUserDbName(userId) {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) {
      throw new Error('Identificador de usuario inválido para base de datos privada.');
    }
    return `linguaflow_user_${uid}`;
  }

  /**
   * Genera y almacena una clave aleatoria de 256 bits en el almacenamiento seguro del plugin SQLite
   * únicamente si aún no existe. Nunca se guarda en JS ni se registra en logs ni se borra en logout.
   */
  async ensureEncryptionSecret() {
    if (this.customDriver || !Capacitor.isNativePlatform()) {
      return;
    }

    const stored = await this.sqliteConnection.isSecretStored();
    if (stored?.result) {
      return;
    }

    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const passphrase = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    await this.sqliteConnection.setEncryptionSecret(passphrase);
  }

  async openCatalogDb() {
    return await this.openDatabase(this.getCatalogDbName(), CATALOG_MIGRATIONS, { encrypt: false });
  }

  async openUserDb(userId, { allowUnencryptedFallback = false } = {}) {
    const uid = Number(userId);
    if (this.activeUserId !== null && this.activeUserId !== uid) {
      await this.closeUserDb();
    }
    const dbName = this.getUserDbName(uid);
    const useSqlCipher = !this.customDriver && Capacitor.isNativePlatform();
    let db;
    try {
      db = await this.openDatabase(dbName, USER_MIGRATIONS, { encrypt: useSqlCipher });
    } catch (err) {
      if (useSqlCipher && allowUnencryptedFallback) {
        console.warn('[SqliteClient] Fallback sin SQLCipher para cuenta local:', err?.message || err);
        db = await this.openDatabase(dbName, USER_MIGRATIONS, { encrypt: false });
      } else {
        throw err;
      }
    }
    this.activeUserId = uid;
    return db;
  }

  async closeUserDb() {
    if (this.activeUserId === null) return;
    const dbName = this.getUserDbName(this.activeUserId);
    await this.closeDatabase(dbName);
    this.activeUserId = null;
  }

  async openDatabase(dbName, migrations, { encrypt = false } = {}) {
    if (this.connections.has(dbName)) {
      const existing = this.connections.get(dbName);
      if (this.customDriver) {
        return existing;
      }
      try {
        const isConn = (await this.sqliteConnection.isConnection(dbName, false))?.result;
        const isOpen = isConn ? (await existing.isDBOpen())?.result : false;
        if (isConn && isOpen) {
          return existing;
        }
      } catch {
        // Conexión nativa cerrada o inconsistente: limpiar y reabrir
      }
      this.connections.delete(dbName);
    }

    if (this.openingPromises.has(dbName)) {
      return await this.openingPromises.get(dbName);
    }

    const openPromise = (async () => {
      if (!this.isNativeSupported()) {
        throw new Error('SQLite nativo no disponible fuera de Capacitor Android sin driver de pruebas.');
      }

      let db;
      if (this.customDriver) {
        db = await this.customDriver.open(dbName);
      } else if (encrypt) {
        await this.ensureEncryptionSecret();
        db = await this.openOrMigrateEncryptedDatabase(dbName);
      } else {
        await this.sqliteConnection.checkConnectionsConsistency().catch(() => {});
        const isConn = (await this.sqliteConnection.isConnection(dbName, false))?.result;
        if (isConn) {
          db = await this.sqliteConnection.retrieveConnection(dbName, false);
        } else {
          db = await this.sqliteConnection.createConnection(dbName, false, 'no-encryption', 1, false);
        }
        const openRes = await db.isDBOpen().catch(() => ({ result: false }));
        if (!openRes?.result) {
          await db.open();
        }
      }

      await this.runRaw(db, 'PRAGMA foreign_keys = ON;');
      await this.applyMigrations(db, migrations);

      this.connections.set(dbName, db);
      return db;
    })();

    this.openingPromises.set(dbName, openPromise);
    try {
      return await openPromise;
    } finally {
      this.openingPromises.delete(dbName);
    }
  }

  /**
   * Abre una base privada con SQLCipher. Si ya existía sin cifrar (Fase 3A/3B),
   * crea respaldo verificable, cifra in-place con mode='encryption', verifica integridad
   * y conteos, y restaura el respaldo si ocurriese algún fallo.
   */
  async openOrMigrateEncryptedDatabase(dbName) {
    const listRes = await this.sqliteConnection.getDatabaseList().catch(() => ({ values: [] }));
    const existingList = Array.isArray(listRes?.values) ? listRes.values : [];
    const existsOnDisk = existingList.some(
      n => String(n).replace(/(SQLite)?\.db$/i, '') === dbName
    );

    let isEncrypted = false;
    if (existsOnDisk) {
      const encCheck = await this.sqliteConnection.isDatabaseEncrypted(dbName).catch(() => ({ result: false }));
      isEncrypted = Boolean(encCheck?.result);
    }

    if (existsOnDisk && !isEncrypted) {
      // Migración segura y recuperable de base existente sin cifrar -> SQLCipher
      await this.closeAll();

      const tempConn = await this.sqliteConnection.createConnection(dbName, false, 'no-encryption', 1, false);
      await tempConn.open();
      const preCounts = await this.captureUserTableCounts(tempConn);
      const backupExport = await tempConn.exportToJson('full', false);
      await this.sqliteConnection.closeConnection(dbName, false);

      try {
        if (!backupExport?.export) {
          throw new Error('No se pudo exportar el respaldo previo al cifrado.');
        }

        // Eliminar el archivo sin cifrar únicamente tras confirmar el respaldo en memoria
        const delConn = await this.sqliteConnection.createConnection(dbName, false, 'no-encryption', 1, false);
        await delConn.delete();
        await this.sqliteConnection.closeConnection(dbName, false);

        // Recrear la base cifrada con SQLCipher importando el respaldo completo
        const encryptedPayload = { ...backupExport.export, encrypted: true, overwrite: true };
        const impRes = await this.sqliteConnection.importFromJson(JSON.stringify(encryptedPayload));
        if ((impRes?.changes?.changes ?? -1) < 0) {
          throw new Error('importFromJson falló al crear la base cifrada.');
        }

        const verifyEnc = await this.sqliteConnection.isDatabaseEncrypted(dbName);
        if (!verifyEnc?.result) {
          throw new Error('La base de datos no quedó marcada como cifrada tras la migración.');
        }

        const secretConn = await this.sqliteConnection.createConnection(dbName, true, 'secret', 1, false);
        await secretConn.open();

        await this.verifyIntegrityCheck(secretConn);
        const postCounts = await this.captureUserTableCounts(secretConn);
        for (const [tbl, cnt] of Object.entries(preCounts)) {
          if (postCounts[tbl] !== cnt) {
            throw new Error(`Discrepancia de registros en ${tbl} tras cifrado (${postCounts[tbl]} vs ${cnt}).`);
          }
        }
        return secretConn;
      } catch (err) {
        // Restauración automática desde el respaldo JSON si falló el cifrado
        try {
          await this.sqliteConnection.closeConnection(dbName, false).catch(() => {});
          if (backupExport?.export) {
            const restorePayload = { ...backupExport.export, encrypted: false };
            await this.sqliteConnection.importFromJson(JSON.stringify(restorePayload));
          }
        } catch (_) {
          // Ignorar fallo secundario
        }
        throw err;
      }
    }

    // Base nueva o ya cifrada: abrir con mode='secret'
    const ret = await this.sqliteConnection.checkConnectionsConsistency().catch(() => ({ result: false }));
    const isConn = (await this.sqliteConnection.isConnection(dbName, false).catch(() => ({ result: false })))?.result;
    let db;
    if (ret?.result && isConn) {
      db = await this.sqliteConnection.retrieveConnection(dbName, false);
    } else {
      db = await this.sqliteConnection.createConnection(dbName, true, 'secret', 1, false);
    }
    const openRes = await db.isDBOpen().catch(() => ({ result: false }));
    if (!openRes?.result) {
      await db.open();
    }
    if (existsOnDisk) {
      await this.verifyIntegrityCheck(db);
    }
    return db;
  }

  async verifyIntegrityCheck(db) {
    const res = await this.queryRaw(db, 'PRAGMA integrity_check;');
    const status = String(res?.[0]?.integrity_check || '').toLowerCase();
    if (status !== 'ok') {
      throw new Error(`PRAGMA integrity_check falló: ${status}`);
    }
    return status;
  }

  async captureUserTableCounts(db) {
    const tables = ['progreso_palabras', 'palabras_favoritas', 'diccionario_personal', 'sync_outbox'];
    const counts = {};
    for (const tbl of tables) {
      const exists = await this.queryRaw(db, "SELECT name FROM sqlite_master WHERE type='table' AND name=?", [tbl]);
      if (exists.length > 0) {
        const row = await this.queryRaw(db, `SELECT COUNT(*) AS c FROM ${tbl}`);
        counts[tbl] = Number(row[0]?.c ?? 0);
      }
    }
    return counts;
  }

  async closeDatabase(dbName) {
    if (!this.connections.has(dbName)) return;
    const db = this.connections.get(dbName);
    try {
      if (this.customDriver) {
        await this.customDriver.close(dbName);
      } else {
        await this.sqliteConnection.closeConnection(dbName, false);
      }
    } finally {
      this.connections.delete(dbName);
    }
  }

  async closeAll() {
    const names = Array.from(this.connections.keys());
    for (const name of names) {
      await this.closeDatabase(name);
    }
    this.activeUserId = null;
  }

  async applyMigrations(db, migrations) {
    await this.runRaw(db, `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = await this.queryRaw(db, 'SELECT version FROM schema_migrations ORDER BY version ASC');
    const appliedSet = new Set(appliedRows.map(r => Number(r.version)));

    for (const mig of migrations) {
      if (appliedSet.has(mig.version)) {
        continue;
      }
      await this.transactionRaw(db, async () => {
        for (const stmt of mig.statements) {
          await this.runRaw(db, stmt);
        }
        await this.runRaw(
          db,
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
          [mig.version, mig.name, new Date().toISOString()]
        );
      });
    }
  }

  async query(dbName, sql, params = []) {
    const db = this.connections.get(dbName);
    if (!db) throw new Error(`Base de datos SQLite no abierta: ${dbName}`);
    return await this.queryRaw(db, sql, params);
  }

  async run(dbName, sql, params = []) {
    const db = this.connections.get(dbName);
    if (!db) throw new Error(`Base de datos SQLite no abierta: ${dbName}`);
    return await this.runRaw(db, sql, params);
  }

  async transaction(dbName, fn) {
    const db = this.connections.get(dbName);
    if (!db) throw new Error(`Base de datos SQLite no abierta: ${dbName}`);
    return await this.transactionRaw(db, fn);
  }

  async queryRaw(db, sql, params = []) {
    if (this.customDriver) {
      return await db.query(sql, params);
    }
    const res = await db.query(sql, params);
    return Array.isArray(res?.values) ? res.values : [];
  }

  async runRaw(db, sql, params = []) {
    if (this.customDriver) {
      return await db.run(sql, params);
    }
    if (!params || params.length === 0) {
      return await db.execute(sql, false);
    }
    return await db.run(sql, params, false);
  }

  async transactionRaw(db, fn) {
    if (this.customDriver) {
      return await db.transaction(fn);
    }
    await db.beginTransaction();
    try {
      const result = await fn();
      await db.commitTransaction();
      return result;
    } catch (err) {
      await db.rollbackTransaction();
      throw err;
    }
  }
}
