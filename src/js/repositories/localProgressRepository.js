/**
 * localProgressRepository.js
 * Repositorio de perfil y estadísticas reales calculadas desde SQLite cifrado
 * para el modo offline (Fase 5 / Prompt 29). No inventa datos históricos ni métricas.
 */
export class LocalProgressRepository {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  userDb(userId) {
    return this.sqlite.getUserDbName(userId);
  }

  catalogDb() {
    return this.sqlite.getCatalogDbName();
  }

  async getProfileSummary(userId) {
    const db = this.userDb(userId);
    const profRows = await this.sqlite.query(db, "SELECT valor FROM sync_metadata WHERE clave = 'user_profile' LIMIT 1");
    let user = null;
    if (profRows.length > 0) {
      try {
        user = JSON.parse(profRows[0].valor);
      } catch {
        user = null;
      }
    }

    const prefRows = await this.sqlite.query(
      db,
      'SELECT meta_diaria, racha_actual, record_racha, fecha_ultima_actividad FROM preferencias_aprendizaje WHERE usuario_id = ? LIMIT 1',
      [Number(userId)]
    );
    const pref = prefRows[0] || null;
    const todayIso = new Date().toISOString().slice(0, 10);
    const lastDate = pref?.fecha_ultima_actividad ? String(pref.fecha_ultima_actividad).slice(0, 10) : null;
    const practicedToday = Boolean(lastDate && lastDate === todayIso);

    const outboxRows = await this.sqlite.query(
      db,
      "SELECT COUNT(*) AS total FROM sync_outbox WHERE status != 'synced'"
    );
    const pendingSyncOps = Number(outboxRows[0]?.total ?? 0);

    const target = Number(pref?.meta_diaria ?? 20);
    return {
      offline_mode: true,
      pending_sync_ops: pendingSyncOps,
      user: user ? { ...user } : null,
      streak: pref
        ? {
            current_streak: Number(pref.racha_actual ?? 0),
            record_streak: Number(pref.record_racha ?? 0),
            practiced_today: practicedToday
          }
        : null,
      daily_goal: pref
        ? {
            target,
            practiced_today: null,
            remaining: null,
            percentage: null,
            completed: false,
            requires_connection: true
          }
        : null
    };
  }

  async getOverview(userId) {
    const db = this.userDb(userId);
    const nowIso = new Date().toISOString();

    const progRows = await this.sqlite.query(
      db,
      `SELECT
         COUNT(*) AS total_words,
         SUM(CASE WHEN estado_dominio = 'dominado' THEN 1 ELSE 0 END) AS mastered_words,
         SUM(CASE WHEN estado_dominio IN ('aprendizaje', 'repaso', 'en_aprendizaje', 'aprendiendo') THEN 1 ELSE 0 END) AS learning_words,
         SUM(CASE WHEN proximo_repaso <= ? THEN 1 ELSE 0 END) AS review_pending,
         SUM(COALESCE(repeticiones, 0)) AS total_reps,
         SUM(COALESCE(fallos_acumulados, 0)) AS total_fails
       FROM progreso_palabras`,
      [nowIso]
    );
    const p = progRows[0] || {};

    const dictRows = await this.sqlite.query(
      db,
      "SELECT COUNT(*) AS pending_learn FROM diccionario_personal WHERE estado_lista = 'por_aprender'"
    );
    const outboxRows = await this.sqlite.query(
      db,
      "SELECT COUNT(*) AS total FROM sync_outbox WHERE status != 'synced'"
    );
    const prefRows = await this.sqlite.query(
      db,
      'SELECT racha_actual, record_racha, fecha_ultima_actividad FROM preferencias_aprendizaje WHERE usuario_id = ? LIMIT 1',
      [Number(userId)]
    );
    const pref = prefRows[0] || null;

    const totalReps = Number(p.total_reps ?? 0);
    const totalFails = Number(p.total_fails ?? 0);
    const totalAnswers = totalReps + totalFails;
    const accuracyRate = totalAnswers > 0 ? Math.round((totalReps / totalAnswers) * 100) : null;

    return {
      offline_mode: true,
      pendingSyncOps: Number(outboxRows[0]?.total ?? 0),
      masteredWords: Number(p.mastered_words ?? 0),
      learningWords: Number(p.learning_words ?? 0),
      pendingToLearnWords: Number(dictRows[0]?.pending_learn ?? 0),
      reviewPending: Number(p.review_pending ?? 0),
      totalAnswers,
      accuracyRate,
      avgResponseTimeSec: null,
      responseBreakdown: null,
      streak: pref
        ? {
            current_streak: Number(pref.racha_actual ?? 0),
            record_streak: Number(pref.record_racha ?? 0)
          }
        : null
    };
  }

  async getAchievements(userId) {
    const db = this.userDb(userId);
    const catDb = this.catalogDb();
    const unlockedRows = await this.sqlite.query(
      db,
      'SELECT logro_id, codigo, desbloqueado_en, notificado_en FROM logros_usuario'
    );
    const unlockedMap = new Map(unlockedRows.map(r => [Number(r.logro_id), r]));

    let catalogLogros = [];
    try {
      catalogLogros = await this.sqlite.query(
        catDb,
        'SELECT id, codigo, titulo, descripcion, icono, categoria FROM logros ORDER BY id ASC'
      );
    } catch {
      catalogLogros = [];
    }

    const achievements = catalogLogros.map(l => {
      const u = unlockedMap.get(Number(l.id));
      return {
        ...l,
        unlocked: Boolean(u),
        desbloqueado_en: u?.desbloqueado_en ?? null
      };
    });

    return { offline_mode: true, achievements };
  }
}
