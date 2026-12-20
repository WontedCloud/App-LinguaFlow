/**
 * syncOutboxRepository.js
 * Repositorio persistente para la cola de sincronización saliente (sync_outbox).
 * Garantiza op_id único, device_seq monotónico y conservación de payload en reintentos.
 */

export class SyncOutboxRepository {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  userDb(userId) {
    return this.sqlite.getUserDbName(userId);
  }

  /**
   * Inserta una operación pendiente en sync_outbox (debe ejecutarse dentro de la misma
   * transacción SQLite que la mutación local).
   */
  async enqueue(userId, {
    opId,
    attemptId = null,
    deviceId,
    deviceSeq,
    operationType,
    payload,
    clientTimestamp = new Date().toISOString()
  }) {
    const now = new Date().toISOString();
    const payloadJson = JSON.stringify(payload ?? {});

    await this.sqlite.run(
      this.userDb(userId),
      `INSERT INTO sync_outbox
         (op_id, device_id, device_seq, operation_type, attempt_id, payload_json, client_timestamp, status, retry_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
      [
        opId,
        deviceId,
        Number(deviceSeq),
        operationType,
        attemptId,
        payloadJson,
        clientTimestamp,
        now
      ]
    );
  }

  /**
   * Obtiene hasta `limit` operaciones pendientes o con error reintentable ordenadas por device_seq ASC.
   */
  async getPendingBatch(userId, limit = 50, maxRetries = 8) {
    const safeLimit = Math.max(1, Math.min(50, Number(limit)));
    return await this.sqlite.query(
      this.userDb(userId),
      `SELECT id, op_id, device_id, device_seq, operation_type, attempt_id, payload_json, client_timestamp, status, retry_count, last_error, created_at
       FROM sync_outbox
       WHERE status IN ('pending', 'retryable_error') AND retry_count < ?
       ORDER BY device_seq ASC
       LIMIT ?`,
      [Number(maxRetries), safeLimit]
    );
  }

  async getPendingCount(userId) {
    const rows = await this.sqlite.query(
      this.userDb(userId),
      `SELECT COUNT(*) AS total FROM sync_outbox WHERE status IN ('pending', 'retryable_error')`
    );
    return Number(rows[0]?.total ?? 0);
  }

  async getConflictCount(userId) {
    const rows = await this.sqlite.query(
      this.userDb(userId),
      `SELECT COUNT(*) AS total FROM sync_outbox WHERE status IN ('rejected_conflict', 'permanent_error')`
    );
    return Number(rows[0]?.total ?? 0);
  }

  async markSynced(userId, opId) {
    await this.sqlite.run(
      this.userDb(userId),
      `UPDATE sync_outbox SET status = 'synced', last_error = NULL WHERE op_id = ?`,
      [opId]
    );
  }

  async markConflict(userId, opId, errorMsg) {
    await this.sqlite.run(
      this.userDb(userId),
      `UPDATE sync_outbox SET status = 'rejected_conflict', last_error = ? WHERE op_id = ?`,
      [String(errorMsg || 'conflict'), opId]
    );
  }

  async markRetryableError(userId, opId, errorMsg) {
    await this.sqlite.run(
      this.userDb(userId),
      `UPDATE sync_outbox SET status = 'retryable_error', retry_count = retry_count + 1, last_error = ? WHERE op_id = ?`,
      [String(errorMsg || 'transient_error'), opId]
    );
  }

  async markPermanentError(userId, opId, errorMsg) {
    await this.sqlite.run(
      this.userDb(userId),
      `UPDATE sync_outbox SET status = 'permanent_error', last_error = ? WHERE op_id = ?`,
      [String(errorMsg || 'permanent_error'), opId]
    );
  }
}
