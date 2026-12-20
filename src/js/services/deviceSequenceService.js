/**
 * deviceSequenceService.js
 * Gestiona un device_id persistente por instalación y secuencia monotónica
 * device_seq por (usuario_id, device_id) dentro de SQLite.
 */

export class DeviceSequenceService {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  /**
   * Obtiene o genera una única vez el device_id persistente de la instalación.
   */
  async getOrCreateDeviceId() {
    await this.sqlite.openCatalogDb();
    const dbName = this.sqlite.getCatalogDbName();

    const rows = await this.sqlite.query(
      dbName,
      'SELECT valor FROM sync_metadata WHERE clave = ? LIMIT 1',
      ['installation_device_id']
    );
    if (rows.length > 0 && rows[0].valor) {
      return String(rows[0].valor);
    }

    const generated = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? `android_${crypto.randomUUID()}`
      : `android_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

    await this.sqlite.run(
      dbName,
      `INSERT INTO sync_metadata (clave, valor, actualizado_en)
       VALUES (?, ?, ?)
       ON CONFLICT(clave) DO NOTHING`,
      ['installation_device_id', generated, new Date().toISOString()]
    );

    const check = await this.sqlite.query(
      dbName,
      'SELECT valor FROM sync_metadata WHERE clave = ? LIMIT 1',
      ['installation_device_id']
    );
    return check[0]?.valor ? String(check[0].valor) : generated;
  }

  /**
   * Genera y persiste el siguiente device_seq monotónico (1, 2, 3...) para el usuario y dispositivo.
   * Debe invocarse dentro de una transacción activa en la base del usuario.
   */
  async nextDeviceSeq(userId, deviceId) {
    const dbName = this.sqlite.getUserDbName(userId);
    const metaKey = `device_seq_${deviceId}`;

    const rows = await this.sqlite.query(
      dbName,
      'SELECT valor FROM sync_metadata WHERE clave = ? LIMIT 1',
      [metaKey]
    );
    const current = rows.length > 0 ? (Number(rows[0].valor) || 0) : 0;
    const next = current + 1;

    await this.sqlite.run(
      dbName,
      `INSERT INTO sync_metadata (clave, valor, actualizado_en)
       VALUES (?, ?, ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`,
      [metaKey, String(next), new Date().toISOString()]
    );

    return next;
  }
}
