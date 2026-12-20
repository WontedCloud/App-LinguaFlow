/**
 * expressReminderService.js
 * Gestión de recordatorios locales offline para Express Lock Lesson
 * mediante @capacitor/local-notifications.
 *
 * - Notificaciones locales inexactas (isExactNotification: false, allowWhileIdle: false).
 * - Sin SCHEDULE_EXACT_ALARM, sin changeExactNotificationSetting(), sin full-screen intents.
 * - Máquina de estados de permiso: granted | prompt | denied | unavailable.
 * - Serialización de operaciones para evitar bucles o reprogramaciones concurrentes.
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

export const EXPRESS_REMINDER_CHANNEL_ID = 'linguaflow_express_reminders';
export const EXPRESS_REMINDER_BASE_ID = 4100; // 4101 (Dom) .. 4107 (Sáb)
export const EXPRESS_REMINDER_TITLE = 'LinguaFlow · Lección express';
export const EXPRESS_REMINDER_BODY = '¡Es hora de practicar inglés!';

export const PERMISSION_STATE = {
  GRANTED: 'granted',
  PROMPT: 'prompt',
  DENIED: 'denied',
  UNAVAILABLE: 'unavailable'
};

export function normalizePermissionState(raw) {
  if (raw === 'granted') return PERMISSION_STATE.GRANTED;
  if (raw === 'denied') return PERMISSION_STATE.DENIED;
  if (raw === 'prompt' || raw === 'prompt-with-rationale') return PERMISSION_STATE.PROMPT;
  return PERMISSION_STATE.UNAVAILABLE;
}

export function getAllReminderIds() {
  return [1, 2, 3, 4, 5, 6, 7].map(d => EXPRESS_REMINDER_BASE_ID + d);
}

export function getCurrentTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
}

export class ExpressReminderService {
  constructor(expressLockRepo, customPlugin = null) {
    this.repo = expressLockRepo;
    this.plugin = customPlugin || LocalNotifications;
    this.isNative = Boolean(customPlugin) || Capacitor.isNativePlatform();
    this.channelCreated = false;
    this.listenerHandle = null;
    this.pendingTapLaunch = false;
    this.permissionRequestPromise = null;
    this.syncQueue = Promise.resolve();
    this.lastPermissionState = this.isNative ? PERMISSION_STATE.PROMPT : PERMISSION_STATE.UNAVAILABLE;
  }

  logTransition(event, details = {}) {
    try {
      console.info(`[ExpressReminder] ${event}`, JSON.stringify(details));
    } catch {
      // Ignorar errores de consola
    }
  }

  withSyncLock(fn) {
    const next = this.syncQueue.then(fn, fn);
    this.syncQueue = next.catch(() => {});
    return next;
  }

  async ensureChannel() {
    if (!this.isNative || this.channelCreated) return;
    if (typeof this.plugin.createChannel === 'function') {
      try {
        await this.plugin.createChannel({
          id: EXPRESS_REMINDER_CHANNEL_ID,
          name: 'Recordatorios Express Lock',
          description: 'Recordatorios locales para practicar vocabulario con Express Lock Lesson',
          importance: 3, // DEFAULT
          visibility: 0  // PRIVATE: respeta ocultar contenido sensible en pantalla bloqueada
        });
      } catch (err) {
        this.logTransition('channel_error', { message: err?.message || 'unknown' });
      }
    }
    this.channelCreated = true;
  }

  async checkPermissionStatus() {
    if (!this.isNative) {
      this.lastPermissionState = PERMISSION_STATE.UNAVAILABLE;
      return PERMISSION_STATE.UNAVAILABLE;
    }
    try {
      const res = await this.plugin.checkPermissions();
      const state = normalizePermissionState(res?.display);
      this.lastPermissionState = state;
      return state;
    } catch {
      this.lastPermissionState = PERMISSION_STATE.UNAVAILABLE;
      return PERMISSION_STATE.UNAVAILABLE;
    }
  }

  /**
   * Solicita POST_NOTIFICATIONS una sola vez cuando el estado es 'prompt'
   * y únicamente por interacción explícita del usuario.
   */
  async requestPermission() {
    if (!this.isNative) {
      return PERMISSION_STATE.UNAVAILABLE;
    }
    if (this.permissionRequestPromise) {
      return await this.permissionRequestPromise;
    }

    this.permissionRequestPromise = (async () => {
      const current = await this.checkPermissionStatus();
      if (current !== PERMISSION_STATE.PROMPT) {
        this.logTransition('permission_skip_request', { state: current });
        return current;
      }

      try {
        this.logTransition('permission_request_start', { from: current });
        const res = await this.plugin.requestPermissions();
        const next = normalizePermissionState(res?.display);
        this.lastPermissionState = next;
        this.logTransition('permission_request_result', { state: next });
        return next;
      } catch (err) {
        this.lastPermissionState = PERMISSION_STATE.DENIED;
        this.logTransition('permission_request_error', { message: err?.message || 'unknown' });
        return PERMISSION_STATE.DENIED;
      } finally {
        this.permissionRequestPromise = null;
      }
    })();

    return await this.permissionRequestPromise;
  }

  async getPendingExpressReminders() {
    if (!this.isNative) return [];
    try {
      const res = await this.plugin.getPending();
      const ids = new Set(getAllReminderIds());
      return (res?.notifications || []).filter(n => ids.has(Number(n.id)));
    } catch {
      return [];
    }
  }

  async cancelScheduledReminders() {
    if (!this.isNative) return { cancelled: 0 };
    const allIds = getAllReminderIds().map(id => ({ id }));
    try {
      await this.plugin.cancel({ notifications: allIds });
    } catch {
      // Ignorar si no había pendientes
    }
    return { cancelled: allIds.length };
  }

  buildWeeklyNotifications(config) {
    const [hourStr, minStr] = String(config.reminderTime || '09:00').split(':');
    const hour = Math.max(0, Math.min(23, Number(hourStr) || 9));
    const minute = Math.max(0, Math.min(59, Number(minStr) || 0));

    return config.reminderDays.map((weekday) => ({
      id: EXPRESS_REMINDER_BASE_ID + Number(weekday),
      title: EXPRESS_REMINDER_TITLE,
      body: EXPRESS_REMINDER_BODY,
      channelId: EXPRESS_REMINDER_CHANNEL_ID,
      isExactNotification: false,
      isExactMandatory: false,
      schedule: {
        on: {
          weekday: Number(weekday),
          hour,
          minute
        },
        allowWhileIdle: false
      },
      extra: {
        action: 'express_lock_lesson'
      }
    }));
  }

  async applyWeeklySchedule(userId, config) {
    await this.ensureChannel();
    await this.cancelScheduledReminders();
    const notifications = this.buildWeeklyNotifications(config);
    await this.plugin.schedule({ notifications });

    const tz = getCurrentTimezone();
    if (userId && tz !== config.reminderTimezone) {
      await this.repo.saveConfig(userId, { ...config, reminderTimezone: tz });
    }
    return { scheduled: notifications.length, timezone: tz };
  }

  /**
   * Reprograma los recordatorios semanales inexactos (IDs estables 4101..4107) sin duplicados.
   */
  async syncScheduleFromConfig(userId, configOverride = null, { requestPermissionIfNeeded = false } = {}) {
    return await this.withSyncLock(async () => {
      const config = configOverride || (userId ? await this.repo.getConfig(userId) : null);

      if (!config || !config.enabled || !config.remindersEnabled || !Array.isArray(config.reminderDays) || config.reminderDays.length === 0) {
        await this.cancelScheduledReminders();
        const reason = !config?.enabled ? 'express_disabled' : 'reminders_disabled';
        this.logTransition('schedule_cancelled', { reason });
        return { scheduled: 0, status: 'disabled', reason };
      }

      if (!this.isNative) {
        this.logTransition('schedule_unavailable', { state: PERMISSION_STATE.UNAVAILABLE });
        return { scheduled: 0, status: 'unavailable', permission: PERMISSION_STATE.UNAVAILABLE };
      }

      let perm = await this.checkPermissionStatus();
      if (perm === PERMISSION_STATE.PROMPT && requestPermissionIfNeeded) {
        perm = await this.requestPermission();
      }

      if (perm !== PERMISSION_STATE.GRANTED) {
        await this.cancelScheduledReminders();
        this.logTransition('schedule_blocked_permission', { permission: perm });
        return {
          scheduled: 0,
          status: perm === PERMISSION_STATE.UNAVAILABLE ? 'unavailable' : 'permission_denied',
          permission: perm
        };
      }

      const { scheduled, timezone } = await this.applyWeeklySchedule(userId, config);
      this.logTransition('schedule_applied', { scheduled, timezone });
      return { scheduled, status: 'scheduled', permission: perm, timezone };
    });
  }

  /**
   * Reconcilia recordatorios al iniciar o volver a primer plano sin solicitar permisos.
   */
  async reconcile(userId) {
    return await this.withSyncLock(async () => {
      if (!userId) {
        await this.cancelScheduledReminders();
        return { action: 'cleared_no_user' };
      }

      const config = await this.repo.getConfig(userId);
      if (!config.enabled || !config.remindersEnabled || config.reminderDays.length === 0) {
        await this.cancelScheduledReminders();
        return { action: 'cancelled_disabled' };
      }

      const perm = await this.checkPermissionStatus();
      if (perm !== PERMISSION_STATE.GRANTED) {
        await this.cancelScheduledReminders();
        return { action: 'cancelled_no_permission', permission: perm };
      }

      const currentTz = getCurrentTimezone();
      const pending = await this.getPendingExpressReminders();
      const pendingIds = new Set(pending.map(p => Number(p.id)));
      const expectedIds = config.reminderDays.map(d => EXPRESS_REMINDER_BASE_ID + Number(d));
      const mismatch = pendingIds.size !== expectedIds.length || expectedIds.some(id => !pendingIds.has(id));
      const tzChanged = Boolean(currentTz && currentTz !== config.reminderTimezone);

      if (mismatch || tzChanged) {
        const { scheduled } = await this.applyWeeklySchedule(userId, config);
        this.logTransition('reconcile_rescheduled', { scheduled, tzChanged, mismatch });
        return { action: 'rescheduled', tzChanged, mismatch, scheduled };
      }

      return { action: 'ok', scheduled: pending.length };
    });
  }

  async cancelAllAndDisable(userId) {
    return await this.withSyncLock(async () => {
      await this.cancelScheduledReminders();
      if (userId) {
        await this.repo.saveConfig(userId, { remindersEnabled: false });
      }
      this.logTransition('reminders_disabled_explicitly', {});
      return { cancelled: true };
    });
  }

  async registerTapListener(onTapExpressLock) {
    if (!this.isNative || this.listenerHandle) return;
    if (typeof this.plugin.addListener !== 'function') return;

    this.listenerHandle = await this.plugin.addListener('localNotificationActionPerformed', (event) => {
      const notif = event?.notification;
      const nid = Number(notif?.id || 0);
      const isExpress = notif?.extra?.action === 'express_lock_lesson'
        || (nid >= EXPRESS_REMINDER_BASE_ID + 1 && nid <= EXPRESS_REMINDER_BASE_ID + 7);
      if (!isExpress) return;

      this.pendingTapLaunch = true;
      if (typeof onTapExpressLock === 'function') {
        onTapExpressLock(event);
      }
    });
  }

  consumePendingTapLaunch() {
    const val = this.pendingTapLaunch;
    this.pendingTapLaunch = false;
    return val;
  }
}
