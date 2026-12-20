/**
 * expressLockService.js
 * Servicio de selección, validación y registro de lecciones para Express Lock Lesson.
 * Reutiliza LocalCatalogRepository, LocalUserRepository, LocalDataBridge y offlineEngine.js.
 */
import { normalizeExpressLockConfig } from '../repositories/expressLockRepository.js';

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function classifyLearningState(progRow, personalRow) {
  const dominio = progRow?.estado_dominio || null;
  const lista = personalRow?.estado_lista || null;

  if (dominio === 'dominado') {
    return 'dominadas';
  }
  if (dominio === 'aprendizaje' || dominio === 'repaso') {
    return 'en_aprendizaje';
  }
  if (!progRow || dominio === 'nuevo' || lista === 'por_aprender') {
    return 'por_aprender';
  }
  return 'por_aprender';
}

export class ExpressLockService {
  constructor(sqliteClient, expressLockRepo, localBridge, syncManager = null) {
    this.sqlite = sqliteClient;
    this.repo = expressLockRepo;
    this.localBridge = localBridge;
    this.syncManager = syncManager;
    this.handledUsersInLaunch = new Set();
  }

  markHandledInLaunch(userId) {
    if (userId) {
      this.handledUsersInLaunch.add(Number(userId));
    }
  }

  hasHandledInLaunch(userId) {
    return Boolean(userId && this.handledUsersInLaunch.has(Number(userId)));
  }

  resetLaunchState() {
    this.handledUsersInLaunch.clear();
  }

  async getConfig(userId) {
    return await this.repo.getConfig(userId);
  }

  async saveConfig(userId, configInput) {
    return await this.repo.saveConfig(userId, configInput);
  }

  /**
   * Consulta palabras candidatas del catálogo local aplicando todos los filtros configurados.
   */
  async queryMatchingCandidates(userId, configInput = null) {
    await this.localBridge.ensureUserDb(userId);
    const config = configInput
      ? normalizeExpressLockConfig(configInput)
      : await this.repo.getConfig(userId);

    const catDb = this.sqlite.getCatalogDbName();
    const userDb = this.sqlite.getUserDbName(userId);

    const where = [
      "EXISTS (SELECT 1 FROM traducciones t WHERE t.palabra_origen_id = p.id AND t.tipo_relacion IN ('traduccion_valida', 'equivalente_contextual'))"
    ];
    const params = [];

    if (config.direction === 'en_es') {
      where.push("p.idioma = 'en'");
    } else if (config.direction === 'es_en') {
      where.push("p.idioma = 'es'");
    }

    if (config.levels.length > 0) {
      const ph = config.levels.map(() => '?').join(',');
      where.push(`n.codigo IN (${ph})`);
      params.push(...config.levels);
    }

    if (config.categories.length > 0) {
      const ph = config.categories.map(() => '?').join(',');
      where.push(`cg.codigo IN (${ph})`);
      params.push(...config.categories);
    }

    const catalogRows = await this.sqlite.query(
      catDb,
      `SELECT p.id, p.termino, p.idioma, p.frecuencia_uso,
              n.codigo AS nivel_codigo, cg.codigo AS categoria_codigo
       FROM palabras p
       INNER JOIN niveles n ON n.id = p.nivel_id
       INNER JOIN categorias_gramaticales cg ON cg.id = p.categoria_id
       WHERE ${where.join(' AND ')}
       ORDER BY p.frecuencia_uso DESC, p.id ASC`,
      params
    );

    const progRows = await this.sqlite.query(
      userDb,
      'SELECT palabra_id, repeticiones, fallos_acumulados, proximo_repaso, estado_dominio FROM progreso_palabras'
    );
    const personalRows = await this.sqlite.query(
      userDb,
      'SELECT palabra_id, estado_lista FROM diccionario_personal'
    );

    const progMap = new Map(progRows.map(r => [Number(r.palabra_id), r]));
    const personalMap = new Map(personalRows.map(r => [Number(r.palabra_id), r]));

    let filtered = catalogRows.filter(row => {
      if (config.learningStates.length === 0) return true;
      const state = classifyLearningState(
        progMap.get(Number(row.id)),
        personalMap.get(Number(row.id))
      );
      return config.learningStates.includes(state);
    });

    const nowSql = new Date().toISOString().slice(0, 19).replace('T', ' ');

    if (config.selectionMode === 'most_errors') {
      filtered = shuffleArray(filtered).sort((a, b) => {
        const errA = Number(progMap.get(Number(a.id))?.fallos_acumulados ?? 0);
        const errB = Number(progMap.get(Number(b.id))?.fallos_acumulados ?? 0);
        return errB - errA;
      });
    } else if (config.selectionMode === 'due_review') {
      const due = [];
      const notDue = [];
      for (const row of filtered) {
        const prog = progMap.get(Number(row.id));
        if (prog && prog.proximo_repaso && prog.proximo_repaso <= nowSql) {
          due.push({ row, proximo: prog.proximo_repaso });
        } else {
          notDue.push(row);
        }
      }
      due.sort((a, b) => String(a.proximo).localeCompare(String(b.proximo)));
      filtered = [...due.map(d => d.row), ...shuffleArray(notDue)];
    } else {
      filtered = shuffleArray(filtered);
    }

    return { config, candidates: filtered };
  }

  async checkAvailability(userId, configInput = null) {
    const { config, candidates } = await this.queryMatchingCandidates(userId, configInput);
    return {
      requested: config.questionCount,
      totalAvailable: candidates.length,
      sufficient: candidates.length >= config.questionCount
    };
  }

  /**
   * Construye las preguntas reales de la lección a partir del catálogo SQLite.
   */
  async buildLessonSession(userId, configInput = null) {
    const { config, candidates } = await this.queryMatchingCandidates(userId, configInput);
    const totalAvailable = candidates.length;
    const targetCount = Math.min(config.questionCount, totalAvailable);
    const selectedRows = candidates.slice(0, targetCount);

    const catDb = this.sqlite.getCatalogDbName();
    // Pool de traducciones reales del catálogo por idioma origen para generar distractores sin inventar datos
    const distractorRows = await this.sqlite.query(
      catDb,
      `SELECT DISTINCT p.idioma, t.termino_destino AS termino
       FROM traducciones t
       INNER JOIN palabras p ON p.id = t.palabra_origen_id
       WHERE t.tipo_relacion IN ('traduccion_valida', 'equivalente_contextual')
         AND TRIM(t.termino_destino) != ''
       LIMIT 300`
    );

    const distractorsByLang = { en: [], es: [] };
    for (const d of distractorRows) {
      if (d.idioma === 'en' || d.idioma === 'es') {
        distractorsByLang[d.idioma].push(String(d.termino).trim());
      }
    }

    const questions = [];
    for (const row of selectedRows) {
      const word = await this.localBridge.catalogRepo.getWordById(row.id);
      if (!word) continue;

      const validTranslations = (word.traducciones || []).filter(
        tr => tr.termino && ['traduccion_valida', 'equivalente_contextual'].includes(tr.tipo_relacion || 'traduccion_valida')
      );
      const effective = validTranslations.length > 0 ? validTranslations : (word.traducciones || []);
      const primary = (effective.find(t => Boolean(t.es_principal)) || effective[0])?.termino ?? '';
      if (!primary) continue;

      const validLowerSet = new Set(effective.map(t => String(t.termino).trim().toLowerCase()));
      const distractorPool = shuffleArray(distractorsByLang[word.idioma] || [])
        .filter(term => !validLowerSet.has(term.toLowerCase()));

      const uniqueDistractors = [];
      const seenOptionLower = new Set([primary.trim().toLowerCase()]);
      for (const term of distractorPool) {
        const lower = term.toLowerCase();
        if (!seenOptionLower.has(lower)) {
          seenOptionLower.add(lower);
          uniqueDistractors.push(term);
        }
        if (uniqueDistractors.length >= 3) break;
      }

      const options = shuffleArray([primary, ...uniqueDistractors]);
      questions.push({
        wordId: Number(word.id),
        termino: word.termino,
        idioma: word.idioma,
        targetLang: word.idioma === 'en' ? 'es' : 'en',
        direction: word.idioma === 'es' ? 'es_en' : 'en_es',
        pronunciacion_ipa: word.pronunciacion_ipa || '',
        nivel_codigo: word.nivel_codigo || '',
        categoria_codigo: word.categoria_codigo || '',
        categoria_nombre: word.categoria_nombre || '',
        primaryAnswer: primary,
        options,
        ejemplos: word.ejemplos || []
      });
    }

    return {
      config,
      requestedCount: config.questionCount,
      availableCount: totalAvailable,
      insufficientWords: totalAvailable < config.questionCount,
      questions
    };
  }

  async submitAnswer(userId, question, chosenAnswer, timeMs = 0) {
    return await this.localBridge.submitExerciseAttempt(userId, {
      wordId: question.wordId,
      userAnswer: chosenAnswer,
      direction: question.direction,
      timeMs
    });
  }

  async submitUnsure(userId, question, timeMs = 0) {
    return await this.localBridge.submitUnsure(userId, {
      wordId: question.wordId,
      direction: question.direction,
      timeMs
    });
  }

  async finishLesson(userId) {
    this.markHandledInLaunch(userId);
    await this.repo.markCompleted(userId);
    if (this.syncManager) {
      // Sincronización en segundo plano sin bloquear la interfaz
      this.syncManager.syncNow(userId).catch(() => {});
    }
  }

  skipLesson(userId) {
    this.markHandledInLaunch(userId);
  }

  async shouldShowOnLaunch(userId) {
    if (!userId || this.hasHandledInLaunch(userId)) {
      return false;
    }
    const config = await this.repo.getConfig(userId);
    return Boolean(config?.enabled);
  }
}
