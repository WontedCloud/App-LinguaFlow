/**
 * TextNormalizer.js
 * Utilidades de normalización lingüística, cálculo de distancia de edición y detección pedagógica de typos.
 */
export const TextNormalizer = {
  /**
   * Limpia y normaliza texto: minúsculas, espacios colapsados, remoción de puntuación final
   */
  normalize(str) {
    if (!str) return '';
    return str
      .toLowerCase()
      .trim()
      .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"']/g, '') // Remueve signos de puntuación
      .replace(/\s+/g, ' '); // Colapsa espacios múltiples
  },

  /**
   * Remueve tildes y diacríticos preservando la ñ
   */
  stripDiacritics(str) {
    if (!str) return '';
    return str
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, function (match) {
        // Preserva la virgulilla de la ñ si se descompuso
        return match === '\u0303' ? '\u0303' : '';
      })
      .normalize('NFC');
  },

  /**
   * Calcula la distancia de edición de Levenshtein
   */
  levenshtein(a, b) {
    const s1 = a || '';
    const s2 = b || '';
    const m = s1.length;
    const n = s2.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;

    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,      // Eliminación
          dp[i][j - 1] + 1,      // Inserción
          dp[i - 1][j - 1] + cost // Sustitución
        );
      }
    }
    return dp[m][n];
  },

  /**
   * Porcentaje de similitud (0 a 100)
   */
  similarity(a, b) {
    const s1 = this.normalize(a);
    const s2 = this.normalize(b);
    if (s1 === s2) return 100;
    const maxLen = Math.max(s1.length, s2.length);
    if (maxLen === 0) return 100;
    const dist = this.levenshtein(s1, s2);
    return Math.max(0, Math.round((1 - dist / maxLen) * 100));
  },

  /**
   * Genera un mensaje didáctico explicando el error ortográfico
   */
  explainTypo(inputRaw, targetRaw) {
    const input = this.normalize(inputRaw);
    const target = this.normalize(targetRaw);
    const dist = this.levenshtein(input, target);

    if (dist === 0) return null;

    // Caso 1: Omisión de una letra (target es 1 caracter más largo)
    if (target.length - input.length === 1) {
      for (let i = 0; i < target.length; i++) {
        const candidate = target.slice(0, i) + target.slice(i + 1);
        if (candidate === input) {
          return `Omitiste la letra "${target[i]}" en "${target}".`;
        }
      }
    }

    // Caso 2: Letra sobrante (input es 1 caracter más largo)
    if (input.length - target.length === 1) {
      for (let i = 0; i < input.length; i++) {
        const candidate = input.slice(0, i) + input.slice(i + 1);
        if (candidate === target) {
          return `Sobra la letra "${input[i]}" en tu respuesta.`;
        }
      }
    }

    // Caso 3: Letras adyacentes invertidas (transposición)
    if (input.length === target.length) {
      for (let i = 0; i < input.length - 1; i++) {
        const swapped = input.slice(0, i) + input[i + 1] + input[i] + input.slice(i + 2);
        if (swapped === target) {
          return `Invertiste el orden de las letras "${input[i]}${input[i+1]}". Debe ser "${target[i]}${target[i+1]}".`;
        }
      }
    }

    // Caso 4: Sustitución de letra
    if (input.length === target.length && dist === 1) {
      for (let i = 0; i < input.length; i++) {
        if (input[i] !== target[i]) {
          return `Escribiste "${input[i]}" en lugar de "${target[i]}".`;
        }
      }
    }

    return `Revisa la ortografía: escribiste "${inputRaw}", la forma correcta es "${targetRaw}".`;
  }
};

