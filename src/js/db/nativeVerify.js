/**
 * nativeVerify.js
 * Verificación nativa de Etapa 1 sobre Android real/emulador usando
 * @capacitor-community/sqlite y @capgo/capacitor-secure-storage.
 */
import { Capacitor } from '@capacitor/core';

export async function runNativeStage1Verification(sqliteClient, secureTokenService) {
  if (!Capacitor.isNativePlatform()) {
    return;
  }

  try {
    await sqliteClient.openCatalogDb();
    const catDb = sqliteClient.getCatalogDbName();

    // Comprobar si ya existe la fila de Pass 1 (indica que estamos en Pass 2 tras force-stop)
    const existing = await sqliteClient.query(catDb, 'SELECT id, termino FROM palabras WHERE id = ?', [999999]);

    if (existing.length === 0) {
      // PASS 1: Creación, inserción, consulta, actualización, aislamiento y Secure Storage
      await sqliteClient.run(
        catDb,
        'INSERT OR REPLACE INTO niveles (id, codigo, nombre) VALUES (?, ?, ?)',
        [999, 'T1', 'Test Level']
      );
      await sqliteClient.run(
        catDb,
        'INSERT OR REPLACE INTO categorias_gramaticales (id, codigo, nombre_es, nombre_en) VALUES (?, ?, ?, ?)',
        [999, 'test_cat', 'Prueba', 'Test']
      );
      await sqliteClient.run(
        catDb,
        `INSERT INTO palabras (id, termino, termino_normalizado, idioma, categoria_id, nivel_id)
         VALUES (?, ?, ?, 'en', ?, ?)`,
        [999999, 'native_probe', 'native_probe', 999, 999]
      );

      const inserted = await sqliteClient.query(catDb, 'SELECT termino FROM palabras WHERE id = ?', [999999]);
      if (inserted[0]?.termino !== 'native_probe') {
        throw new Error('SQLite insert/select falló');
      }

      await sqliteClient.run(catDb, 'UPDATE palabras SET termino = ? WHERE id = ?', ['native_probe_updated', 999999]);
      const updated = await sqliteClient.query(catDb, 'SELECT termino FROM palabras WHERE id = ?', [999999]);
      if (updated[0]?.termino !== 'native_probe_updated') {
        throw new Error('SQLite update/select falló');
      }

      // Aislamiento entre cuentas 901 y 902
      await sqliteClient.openUserDb(901);
      await sqliteClient.run(
        sqliteClient.getUserDbName(901),
        'INSERT OR REPLACE INTO palabras_favoritas (palabra_id, notas_personales) VALUES (?, ?)',
        [999999, 'persist_probe']
      );
      await sqliteClient.openUserDb(902);
      const user902Favs = await sqliteClient.query(sqliteClient.getUserDbName(902), 'SELECT * FROM palabras_favoritas');
      if (user902Favs.length !== 0) {
        throw new Error('Fallo de aislamiento entre cuentas en SQLite nativo');
      }
      await sqliteClient.closeUserDb();

      // Secure Storage (Android Keystore)
      await secureTokenService.saveSession({
        token: 'lf_mob_native_verify_token',
        userId: 901,
        expiresAt: '2027-01-01T00:00:00Z'
      });
      const secRead = await secureTokenService.getSession();
      if (!secRead || secRead.token !== 'lf_mob_native_verify_token' || secRead.userId !== 901) {
        throw new Error('SecureStorage set/get falló');
      }

      console.log('[LF_NATIVE_VERIFY_PASS1] OK');
    } else {
      // PASS 2: Tras cierre completo (force-stop) y reapertura
      if (existing[0]?.termino !== 'native_probe_updated') {
        throw new Error('Datos de catálogo no sobrevivieron al cierre completo');
      }

      await sqliteClient.openUserDb(901);
      const user901Favs = await sqliteClient.query(
        sqliteClient.getUserDbName(901),
        'SELECT palabra_id FROM palabras_favoritas WHERE palabra_id = ?',
        [999999]
      );
      if (user901Favs.length !== 1) {
        throw new Error('Datos privados de usuario no sobrevivieron al cierre completo');
      }

      const recovered = await secureTokenService.getSession();
      if (!recovered || recovered.token !== 'lf_mob_native_verify_token' || recovered.userId !== 901) {
        throw new Error('Credenciales en SecureStorage no sobrevivieron al cierre completo');
      }

      // Limpieza de datos de verificación
      await sqliteClient.run(sqliteClient.getUserDbName(901), 'DELETE FROM palabras_favoritas WHERE palabra_id = ?', [999999]);
      await sqliteClient.closeUserDb();
      await sqliteClient.run(catDb, 'DELETE FROM palabras WHERE id = ?', [999999]);
      await sqliteClient.run(catDb, 'DELETE FROM categorias_gramaticales WHERE id = ?', [999]);
      await sqliteClient.run(catDb, 'DELETE FROM niveles WHERE id = ?', [999]);
      await secureTokenService.clearSession();

      console.log('[LF_NATIVE_VERIFY_PASS2] OK');
    }
  } catch (err) {
    console.error('[LF_NATIVE_VERIFY_ERROR]', err?.message || err);
  }
}
