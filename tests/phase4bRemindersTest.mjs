import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { SqliteClient } from '../src/js/db/sqliteClient.js';
import { ExpressLockRepository } from '../src/js/repositories/expressLockRepository.js';
import {
  ExpressReminderService,
  EXPRESS_REMINDER_TITLE,
  EXPRESS_REMINDER_BODY,
  EXPRESS_REMINDER_BASE_ID
} from '../src/js/services/expressReminderService.js';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf_phase4b_'));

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

function createMockNotificationsPlugin() {
  let perm = 'prompt';
  let requestCalls = 0;
  const pending = new Map();
  const channels = [];
  const listeners = new Map();

  return {
    setPermission(state) { perm = state; },
    getRequestCalls() { return requestCalls; },
    resetRequestCalls() { requestCalls = 0; },
    async createChannel(ch) { channels.push(ch); },
    async checkPermissions() { return { display: perm }; },
    async requestPermissions() {
      requestCalls++;
      if (perm === 'prompt') perm = 'granted';
      return { display: perm };
    },
    async getPending() { return { notifications: Array.from(pending.values()) }; },
    async schedule({ notifications }) {
      for (const n of notifications) {
        pending.set(Number(n.id), n);
      }
      return { notifications: notifications.map(n => ({ id: n.id })) };
    },
    async cancel({ notifications }) {
      for (const n of notifications) {
        pending.delete(Number(n.id));
      }
    },
    async addListener(eventName, cb) {
      listeners.set(eventName, cb);
      return { remove: () => listeners.delete(eventName) };
    },
    emitTap(notification) {
      const cb = listeners.get('localNotificationActionPerformed');
      if (cb) cb({ actionId: 'tap', notification });
    },
    getChannels() { return channels; }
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

console.log('========================================================================');
console.log(' LinguaFlowMobile - SUITE DE PRUEBAS FASE 4B (Recordatorios Locales)');
console.log('========================================================================\n');

const sqlite = new SqliteClient(createNodeSqliteDriver(testDir));
const repo = new ExpressLockRepository(sqlite);
const mockPlugin = createMockNotificationsPlugin();
const reminderService = new ExpressReminderService(repo, mockPlugin);

await runTest('1. Recordatorios desactivados por defecto y sin permisos sin consentimiento', async () => {
  const cfg = await repo.getConfig(501);
  assert.equal(cfg.remindersEnabled, false);
  const res = await reminderService.syncScheduleFromConfig(501, cfg, { requestPermissionIfNeeded: false });
  assert.equal(res.status, 'disabled');
  assert.equal((await reminderService.getPendingExpressReminders()).length, 0);
});

await runTest('2. Permiso denegado rechaza programación sin duplicados', async () => {
  mockPlugin.setPermission('denied');
  await repo.saveConfig(501, { enabled: true, remindersEnabled: true, reminderTime: '08:30', reminderDays: [2, 4] });
  const res = await reminderService.syncScheduleFromConfig(501, null, { requestPermissionIfNeeded: true });
  assert.equal(res.status, 'permission_denied');
  assert.equal((await reminderService.getPendingExpressReminders()).length, 0);
});

await runTest('3. Programación con permiso concedido, contenido genérico e IDs estables sin SCHEDULE_EXACT_ALARM', async () => {
  mockPlugin.setPermission('prompt');
  const cfg = await repo.saveConfig(501, { enabled: true, remindersEnabled: true, reminderTime: '09:15', reminderDays: [2, 4, 6] });
  const res = await reminderService.syncScheduleFromConfig(501, cfg, { requestPermissionIfNeeded: true });
  assert.equal(res.status, 'scheduled');
  assert.equal(res.scheduled, 3);

  const pending = await reminderService.getPendingExpressReminders();
  assert.equal(pending.length, 3);
  for (const n of pending) {
    assert.equal(n.title, EXPRESS_REMINDER_TITLE);
    assert.equal(n.body, EXPRESS_REMINDER_BODY);
    assert.equal(n.isExactNotification, false);
    assert.equal(n.isExactMandatory, false);
    assert.equal(n.schedule.allowWhileIdle, false);
    assert.equal(n.schedule.on.hour, 9);
    assert.equal(n.schedule.on.minute, 15);
    assert.ok(n.id >= EXPRESS_REMINDER_BASE_ID + 1 && n.id <= EXPRESS_REMINDER_BASE_ID + 7);
    assert.equal(n.extra.action, 'express_lock_lesson');
  }
  assert.equal(mockPlugin.getRequestCalls(), 1);
  // Si ya está concedido, no vuelve a llamar a requestPermissions()
  await reminderService.requestPermission();
  assert.equal(mockPlugin.getRequestCalls(), 1);
  assert.equal(mockPlugin.getChannels()[0].visibility, 0);
});

await runTest('4. Modificación de horario y días reemplaza sin duplicados', async () => {
  const cfg2 = await repo.saveConfig(501, { reminderTime: '20:45', reminderDays: [3, 5] });
  await reminderService.syncScheduleFromConfig(501, cfg2);
  const pending = await reminderService.getPendingExpressReminders();
  assert.equal(pending.length, 2);
  assert.deepEqual(pending.map(n => n.id).sort((a, b) => a - b), [4103, 4105]);
  assert.equal(pending[0].schedule.on.hour, 20);
  assert.equal(pending[0].schedule.on.minute, 45);
});

await runTest('5. Reconciliación ante cambio de zona horaria y desactivación', async () => {
  // Simular cambio de zona horaria almacenada
  await repo.saveConfig(501, { reminderTimezone: 'UTC/Simulated_Old' });
  const rec = await reminderService.reconcile(501);
  assert.equal(rec.action, 'rescheduled');
  assert.equal(rec.tzChanged, true);

  // Desactivar Express Lock -> cancela recordatorios en reconcile
  await repo.saveConfig(501, { enabled: false });
  const recDisabled = await reminderService.reconcile(501);
  assert.equal(recDisabled.action, 'cancelled_disabled');
  assert.equal((await reminderService.getPendingExpressReminders()).length, 0);
});

await runTest('6. Tap en notificación dispara apertura directa de Express Lock', async () => {
  let tapped = false;
  await reminderService.registerTapListener(() => { tapped = true; });
  mockPlugin.emitTap({ id: 4103, extra: { action: 'express_lock_lesson' } });
  assert.equal(tapped, true);
  assert.equal(reminderService.consumePendingTapLaunch(), true);
  assert.equal(reminderService.consumePendingTapLaunch(), false);
});

await sqlite.closeAll();

console.log('\n========================================================================');
console.log(' RESULTADOS FINALES FASE 4B:');
console.log(`   Pruebas Aprobadas: ${passed} / ${passed + failed}`);
console.log(`   Pruebas Fallidas:  ${failed}`);
console.log('========================================================================');

if (failed > 0) process.exit(1);
