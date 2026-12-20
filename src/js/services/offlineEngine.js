/**
 * offlineEngine.js
 * Port exacto de ValidationEngineService.php y SpacedRepetitionService.php a JavaScript
 * para práctica offline provisional. El backend PHP sigue siendo la autoridad definitiva.
 */
import { TextNormalizer } from '../utils/textNormalizer.js';

export const SRS_CONSTANTS = {
  MIN_EASINESS_FACTOR: 1.30,
  DEFAULT_EASINESS_FACTOR: 2.50,
  THRESHOLD_FAST_MS: 5000,
  THRESHOLD_NORMAL_MS: 12000,
  THRESHOLD_TYPO_FAST_MS: 8000,
  THRESHOLD_INCORRECT_ATTEMPT_MS: 15000
};

export function normalizeValidationText(str) {
  let clean = String(str ?? '').trim().toLowerCase();
  clean = clean.replace(/^[.,!¡?¿;:_"']+|[.,!¡?¿;:_"']+$/g, '');
  clean = clean.replace(/\s+/g, ' ');
  return clean.trim();
}

export function stripSpanishAccents(str) {
  return String(str ?? '')
    .replace(/[áÁ]/g, 'a')
    .replace(/[éÉ]/g, 'e')
    .replace(/[íÍ]/g, 'i')
    .replace(/[óÓ]/g, 'o')
    .replace(/[úÚüÜ]/g, 'u');
}

function isAdjacentTransposition(a, b) {
  if (a.length !== b.length || a.length < 2) return false;
  const diffs = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      diffs.push(i);
    }
  }
  if (diffs.length !== 2) return false;
  const [i, j] = diffs;
  return (j === i + 1) && (a[i] === b[j]) && (a[j] === b[i]);
}

function utf8ByteLevenshtein(a, b) {
  const enc = new TextEncoder();
  const s1 = enc.encode(a || '');
  const s2 = enc.encode(b || '');
  const m = s1.length;
  const n = s2.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}
function getPrimaryTranslation(translations) {
  if (!Array.isArray(translations) || translations.length === 0) return null;
  return translations.find(tr => Boolean(tr.es_principal)) || translations[0];
}

function getAlternativeList(translations, excludeTerm = null) {
  return (translations || [])
    .filter(tr => tr.termino && tr.termino !== excludeTerm);
}

/**
 * Equivalente exacto de ValidationEngineService::validate($userInput, $translations)
 */
export function validateAnswerOffline(userInput, translations, strictAccents = false) {
  const rawInput = String(userInput ?? '').trim();
  const normalizedInput = normalizeValidationText(rawInput);

  if (normalizedInput === '') {
    const primary = getPrimaryTranslation(translations);
    const primaryTerm = primary?.termino ?? '';
    return {
      status: 'incorrect',
      is_valid: false,
      matched_answer: primaryTerm,
      primary_answer: primaryTerm,
      alternative_answers: getAlternativeList(translations),
      explanation: 'No se ingresó ninguna respuesta.',
      distance: 999,
      similarity: 0
    };
  }

  if (!Array.isArray(translations) || translations.length === 0) {
    return {
      status: 'incorrect',
      is_valid: false,
      matched_answer: '',
      primary_answer: '',
      alternative_answers: [],
      explanation: 'No hay traducciones registradas para validar.',
      distance: 999,
      similarity: 0
    };
  }

  const primary = getPrimaryTranslation(translations);
  const primaryTerm = primary?.termino ?? '';
  const normalizedPrimary = normalizeValidationText(primaryTerm);

  // 1. Coincidencia exacta con traducción principal
  if (normalizedInput === normalizedPrimary) {
    return {
      status: 'correct',
      is_valid: true,
      matched_answer: primaryTerm,
      primary_answer: primaryTerm,
      alternative_answers: getAlternativeList(translations, primaryTerm),
      explanation: null,
      distance: 0,
      similarity: 100
    };
  }

  // 2. Coincidencia exacta con traducciones alternativas
  for (const tr of translations) {
    const term = tr.termino ?? '';
    const norm = normalizeValidationText(term);
    if (normalizedInput === norm) {
      const isPrimary = Boolean(tr.es_principal);
      return {
        status: isPrimary ? 'correct' : 'alternative',
        is_valid: true,
        matched_answer: term,
        primary_answer: primaryTerm,
        alternative_answers: getAlternativeList(translations, term),
        explanation: !isPrimary
          ? `Traducción alternativa válida${tr.contexto ? ` (${tr.contexto})` : ''}. La traducción principal es: "${primaryTerm}".`
          : null,
        distance: 0,
        similarity: 100
      };
    }
  }

  // 3. Coincidencia ignorando tildes (preservando ñ)
  const inputNoAccents = stripSpanishAccents(normalizedInput);
  for (const tr of translations) {
    const term = tr.termino ?? '';
    const normNoAccents = stripSpanishAccents(normalizeValidationText(term));
    if (inputNoAccents === normNoAccents) {
      if (strictAccents) {
        return {
          status: 'minor_typo',
          is_valid: false,
          matched_answer: term,
          primary_answer: primaryTerm,
          alternative_answers: getAlternativeList(translations, term),
          explanation: `Cuidado con la tilde: la forma correcta es "${term}".`,
          distance: 1,
          similarity: 95
        };
      }
      const isPrimary = Boolean(tr.es_principal);
      return {
        status: isPrimary ? 'correct' : 'alternative',
        is_valid: true,
        matched_answer: term,
        primary_answer: primaryTerm,
        alternative_answers: getAlternativeList(translations, term),
        explanation: `¡Correcto! Recuerda colocar la tilde ortográfica: "${term}".`,
        distance: 0,
        similarity: 98
      };
    }
  }

  // 4 & 5. Levenshtein y rechazo de coincidencias parciales engañosas
  let bestMatch = null;
  let bestDist = 999;
  let bestSimilarity = 0;

  for (const tr of translations) {
    const term = tr.termino ?? '';
    const norm = normalizeValidationText(term);
    const dist = utf8ByteLevenshtein(normalizedInput, norm);
    const maxLen = Math.max(normalizedInput.length, norm.length);
    const sim = maxLen > 0 ? Math.round((1 - dist / maxLen) * 100) : 0;

    if (dist < bestDist) {
      bestDist = dist;
      bestSimilarity = sim;
      bestMatch = tr;
    }
  }

  if (bestMatch !== null) {
    const targetTerm = bestMatch.termino ?? '';
    const targetNorm = normalizeValidationText(targetTerm);
    const lenDiff = Math.abs(normalizedInput.length - targetNorm.length);

    let isEligibleTypo = false;
    if (lenDiff > 1) {
      isEligibleTypo = false;
    } else if (lenDiff === 1) {
      isEligibleTypo = (bestDist === 1);
    } else if (lenDiff === 0) {
      if (bestDist === 1) {
        isEligibleTypo = true;
      } else if (bestDist === 2) {
        isEligibleTypo = isAdjacentTransposition(normalizedInput, targetNorm);
      }
    }

    if (isEligibleTypo) {
      return {
        status: 'minor_typo',
        is_valid: false,
        matched_answer: targetTerm,
        primary_answer: primaryTerm,
        alternative_answers: getAlternativeList(translations, targetTerm),
        explanation: TextNormalizer.explainTypo(rawInput, targetTerm) || `Casi exacto: se esperaba "${targetTerm}".`,
        distance: bestDist,
        similarity: bestSimilarity
      };
    }
  }

  return {
    status: 'incorrect',
    is_valid: false,
    matched_answer: primaryTerm,
    primary_answer: primaryTerm,
    alternative_answers: getAlternativeList(translations, primaryTerm),
    explanation: `La respuesta correcta es: "${primaryTerm}".`,
    distance: bestDist,
    similarity: bestSimilarity
  };
}

/**
 * Equivalente exacto de SpacedRepetitionService::calculateQuality($status, $timeMs)
 */
export function calculateSrsQuality(status, timeMs = 0) {
  if (status === 'correct' || status === 'alternative') {
    if (timeMs > 0 && timeMs <= SRS_CONSTANTS.THRESHOLD_FAST_MS) return 5;
    if ((timeMs > SRS_CONSTANTS.THRESHOLD_FAST_MS && timeMs <= SRS_CONSTANTS.THRESHOLD_NORMAL_MS) || timeMs <= 0) return 4;
    return 3;
  }
  if (status === 'minor_typo') {
    return (timeMs > 0 && timeMs <= SRS_CONSTANTS.THRESHOLD_TYPO_FAST_MS) ? 3 : 2;
  }
  return (timeMs > 0 && timeMs <= SRS_CONSTANTS.THRESHOLD_INCORRECT_ATTEMPT_MS) ? 1 : 0;
}

/**
 * Equivalente exacto de SpacedRepetitionService::calculateNextReview($progress, $quality)
 */
export function calculateNextReviewOffline(progress, quality) {
  const q = Math.max(0, Math.min(5, Number(quality)));
  const ef = Number(progress?.factor_facilidad ?? SRS_CONSTANTS.DEFAULT_EASINESS_FACTOR);
  const reps = Number(progress?.repeticiones ?? 0);
  const consecutive = Number(progress?.aciertos_consecutivos ?? 0);
  const failures = Number(progress?.fallos_acumulados ?? 0);

  let newEf = ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02));
  newEf = Math.max(SRS_CONSTANTS.MIN_EASINESS_FACTOR, Math.round(newEf * 100) / 100);

  let newReps, newConsecutive, newFailures, intervalDays, domainState;

  if (q < 3) {
    newReps = 0;
    newConsecutive = 0;
    newFailures = failures + 1;
    intervalDays = 1;
    domainState = newFailures >= 2 ? 'aprendizaje' : 'repaso';
  } else {
    newReps = reps + 1;
    newConsecutive = consecutive + 1;
    newFailures = failures;

    if (newReps === 1) {
      intervalDays = 1;
    } else if (newReps === 2) {
      intervalDays = 6;
    } else {
      const prevInterval = Math.max(1, Number(progress?.intervalo_dias ?? 1));
      intervalDays = Math.round(prevInterval * newEf);
    }

    if (newConsecutive >= 4 && intervalDays >= 14) {
      domainState = 'dominado';
    } else if (newConsecutive >= 2 || intervalDays >= 6) {
      domainState = 'repaso';
    } else {
      domainState = 'aprendizaje';
    }
  }

  const now = new Date();
  const nextDate = new Date(now.getTime() + intervalDays * 86400 * 1000);

  return {
    palabra_id: Number(progress?.palabra_id),
    repeticiones: newReps,
    factor_facilidad: newEf,
    intervalo_dias: intervalDays,
    ultimo_repaso: now.toISOString().slice(0, 19).replace('T', ' '),
    proximo_repaso: nextDate.toISOString().slice(0, 19).replace('T', ' '),
    aciertos_consecutivos: newConsecutive,
    fallos_acumulados: newFailures,
    estado_dominio: domainState
  };
}
