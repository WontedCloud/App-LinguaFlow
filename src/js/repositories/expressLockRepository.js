/**
 * expressLockRepository.js
 * Persistencia privada por usuario en SQLite (linguaflow_user_<userId>)
 * para la configuración de Express Lock Lesson.
 */

export const DEFAULT_EXPRESS_LOCK_CONFIG = {
  enabled: false,
  questionCount: 5,
  questionPreset: '5',
  categories: [],
  levels: [],
  learningStates: [],
  selectionMode: 'random',
  direction: 'ambas',
  lastCompletedAt: null,
  remindersEnabled: false,
  reminderTime: '09:00',
  reminderDays: [2, 3, 4, 5, 6],
  reminderTimezone: ''
};

const VALID_PRESETS = new Set(['5', '10', '15', '20', 'custom']);
const VALID_SELECTION_MODES = new Set(['random', 'most_errors', 'due_review']);
const VALID_DIRECTIONS = new Set(['en_es', 'es_en', 'ambas']);
const VALID_LEARNING_STATES = new Set(['por_aprender', 'en_aprendizaje', 'dominadas']);

function safeParseArray(raw) {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function normalizeExpressLockConfig(input = {}) {
  const rawPreset = String(input.questionPreset ?? input.question_preset ?? '5');
  const questionPreset = VALID_PRESETS.has(rawPreset) ? rawPreset : '5';

  let questionCount = Number(input.questionCount ?? input.question_count ?? 5);
  if (!Number.isFinite(questionCount) || questionCount < 1) {
    questionCount = 5;
  }
  questionCount = Math.min(100, Math.max(1, Math.floor(questionCount)));
  if (questionPreset !== 'custom') {
    questionCount = Number(questionPreset);
  }

  const categories = [...new Set(
    safeParseArray(input.categories ?? input.categories_json)
      .map(c => String(c || '').trim())
      .filter(Boolean)
  )];

  const levels = [...new Set(
    safeParseArray(input.levels ?? input.levels_json)
      .map(l => String(l || '').trim().toUpperCase())
      .filter(Boolean)
  )];

  const learningStates = [...new Set(
    safeParseArray(input.learningStates ?? input.learning_states_json)
      .map(s => String(s || '').trim())
      .filter(s => VALID_LEARNING_STATES.has(s))
  )];

  const rawSelection = String(input.selectionMode ?? input.selection_mode ?? 'random');
  const selectionMode = VALID_SELECTION_MODES.has(rawSelection) ? rawSelection : 'random';

  const rawDirection = String(input.direction ?? 'ambas');
  const direction = VALID_DIRECTIONS.has(rawDirection) ? rawDirection : 'ambas';

  const rawTime = String(input.reminderTime ?? input.reminder_time ?? '09:00').trim();
  const reminderTime = /^\d{2}:\d{2}$/.test(rawTime) ? rawTime : '09:00';

  const reminderDays = [...new Set(
    safeParseArray(input.reminderDays ?? input.reminder_days_json ?? [2, 3, 4, 5, 6])
      .map(d => Number(d))
      .filter(d => Number.isInteger(d) && d >= 1 && d <= 7)
  )].sort((a, b) => a - b);

  const reminderTimezone = String(input.reminderTimezone ?? input.reminder_timezone ?? '').trim();

  return {
    enabled: Boolean(input.enabled),
    questionCount,
    questionPreset,
    categories,
    levels,
    learningStates,
    selectionMode,
    direction,
    lastCompletedAt: input.lastCompletedAt ?? input.last_completed_at ?? null,
    remindersEnabled: Boolean(input.remindersEnabled ?? input.reminders_enabled ?? false),
    reminderTime,
    reminderDays,
    reminderTimezone
  };
}

export class ExpressLockRepository {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  userDb(userId) {
    return this.sqlite.getUserDbName(userId);
  }

  async getConfig(userId) {
    const uid = Number(userId);
    if (!uid) return { ...DEFAULT_EXPRESS_LOCK_CONFIG };

    await this.sqlite.openUserDb(uid);
    const rows = await this.sqlite.query(
      this.userDb(uid),
      'SELECT * FROM express_lock_config WHERE usuario_id = ? LIMIT 1',
      [uid]
    );
    if (rows.length === 0) {
      return { ...DEFAULT_EXPRESS_LOCK_CONFIG };
    }
    return normalizeExpressLockConfig(rows[0]);
  }

  async saveConfig(userId, configInput) {
    const uid = Number(userId);
    if (!uid) {
      throw new Error('Se requiere usuario autenticado para guardar la configuración de Express Lock Lesson.');
    }
    await this.sqlite.openUserDb(uid);
    const existing = await this.getConfig(uid);
    const merged = normalizeExpressLockConfig({
      ...existing,
      ...configInput,
      lastCompletedAt: configInput?.lastCompletedAt !== undefined
        ? configInput.lastCompletedAt
        : existing.lastCompletedAt
    });
    const nowIso = new Date().toISOString();

    await this.sqlite.run(
      this.userDb(uid),
      `INSERT INTO express_lock_config
         (usuario_id, enabled, question_count, question_preset, categories_json, levels_json,
          learning_states_json, selection_mode, direction, last_completed_at,
          reminders_enabled, reminder_time, reminder_days_json, reminder_timezone, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(usuario_id) DO UPDATE SET
         enabled = excluded.enabled,
         question_count = excluded.question_count,
         question_preset = excluded.question_preset,
         categories_json = excluded.categories_json,
         levels_json = excluded.levels_json,
         learning_states_json = excluded.learning_states_json,
         selection_mode = excluded.selection_mode,
         direction = excluded.direction,
         last_completed_at = excluded.last_completed_at,
         reminders_enabled = excluded.reminders_enabled,
         reminder_time = excluded.reminder_time,
         reminder_days_json = excluded.reminder_days_json,
         reminder_timezone = excluded.reminder_timezone,
         updated_at = excluded.updated_at`,
      [
        uid,
        merged.enabled ? 1 : 0,
        merged.questionCount,
        merged.questionPreset,
        JSON.stringify(merged.categories),
        JSON.stringify(merged.levels),
        JSON.stringify(merged.learningStates),
        merged.selectionMode,
        merged.direction,
        merged.lastCompletedAt,
        merged.remindersEnabled ? 1 : 0,
        merged.reminderTime,
        JSON.stringify(merged.reminderDays),
        merged.reminderTimezone,
        nowIso
      ]
    );

    return merged;
  }

  async markCompleted(userId, completedAt = new Date().toISOString()) {
    const uid = Number(userId);
    if (!uid) return null;
    const current = await this.getConfig(uid);
    return await this.saveConfig(uid, { ...current, lastCompletedAt: completedAt });
  }
}
