/**
 * exercise.js
 * Orquestador principal de la pantalla de ejercicios y práctica interactiva (Fase 9):
 * - Integrado con ValidationEngineService y SpacedRepetitionService (SM-2) intactos.
 * - Botón "No estoy seguro" no destructivo (guarda en diccionario personal sin contar como error ni alterar EF/intervalos).
 * - Reproducción multilingüe coherente con el idioma real del término y de la respuesta correcta.
 * - Soporte de colas personalizadas del Centro de Repaso y práctica focalizada desde Mi Diccionario.
 * - Integrado con AchievementsNotifier e I18n.
 */
import { ApiClient } from './api.js';
import { TextNormalizer } from '../utils/textNormalizer.js';
import { UiFeedback } from '../utils/uiFeedback.js';
import { GrammarCardRenderer } from './grammarCard.js';
import { AudioPlayer } from './audio.js';
import { AchievementsNotifier } from './achievementsNotifier.js';
import { I18n } from './i18n.js';

export const ExerciseManager = {
  state: {
    currentWord: null,
    mode: 'random', // 'es_en', 'en_es', 'random'
    level: 'all',   // 'all', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'
    startTime: 0,
    answered: false,
    customQueue: null, // { wordIds: [], index: 0, direction: 'random', singleWord: false }
    sessionStats: {
      total: 0,
      correct: 0,
      errors: 0,
      streak: 0,
      totalTimeMs: 0
    }
  },

  elements: {},

  init() {
    this.cacheElements();
    this.bindEvents();
    this.loadNextWord();
  },

  cacheElements() {
    this.elements = {
      container: document.getElementById('exercise-container'),
      modeSelector: document.getElementById('exercise-mode'),
      levelSelector: document.getElementById('exercise-level'),

      customBanner: document.getElementById('custom-review-banner'),
      customBannerText: document.getElementById('custom-review-banner-text'),
      btnExitCustomReview: document.getElementById('btn-exit-custom-review'),

      streakBadge: document.getElementById('session-streak'),
      accuracyBadge: document.getElementById('session-accuracy'),
      totalCountBadge: document.getElementById('session-total'),

      promptCard: document.getElementById('exercise-prompt-card'),
      promptLangLabel: document.getElementById('prompt-lang-label'),
      promptTerm: document.getElementById('prompt-term'),
      promptCategory: document.getElementById('prompt-category'),
      promptLevel: document.getElementById('prompt-level'),
      btnPromptAudio: document.getElementById('btn-prompt-audio'),

      answerForm: document.getElementById('exercise-form'),
      answerInput: document.getElementById('exercise-input'),
      btnSubmit: document.getElementById('btn-submit-answer'),
      btnSkip: document.getElementById('btn-skip-word'),

      feedbackPanel: document.getElementById('exercise-feedback-panel'),
      grammarCardContainer: document.getElementById('exercise-grammar-container'),
      actionNextContainer: document.getElementById('exercise-next-container'),
      btnNextWord: document.getElementById('btn-next-word')
    };
  },

  bindEvents() {
    if (!this.elements.answerForm) return;

    if (this.elements.modeSelector) {
      this.elements.modeSelector.addEventListener('change', (e) => {
        this.state.mode = e.target.value;
        this.clearCustomQueue();
        this.loadNextWord();
      });
    }

    if (this.elements.levelSelector) {
      this.elements.levelSelector.addEventListener('change', (e) => {
        this.state.level = e.target.value;
        this.clearCustomQueue();
        this.loadNextWord();
      });
    }

    this.elements.btnExitCustomReview?.addEventListener('click', () => {
      this.clearCustomQueue();
      this.loadNextWord();
    });

    this.elements.answerForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!this.state.answered) {
        await this.handleAnswerSubmit();
      }
    });

    // Botón "No estoy seguro" (Fase 9 — nunca penaliza SM-2 ni precisión)
    if (this.elements.btnSkip) {
      this.elements.btnSkip.addEventListener('click', async () => {
        if (!this.state.answered) {
          await this.handleUnsure();
        }
      });
    }

    // Botón manual de pronunciación del término actual en su idioma real
    if (this.elements.btnPromptAudio) {
      this.elements.btnPromptAudio.addEventListener('click', () => {
        if (this.state.currentWord) {
          const w = this.state.currentWord;
          const nativeUrl = this.resolveRecordedAudioForWord(w, w.promptLang);
          AudioPlayer.play(
            nativeUrl,
            w.promptTerm,
            w.promptLang,
            this.elements.btnPromptAudio,
            { audioLang: w.promptLang }
          );
        }
      });
    }

    if (this.elements.btnNextWord) {
      this.elements.btnNextWord.addEventListener('click', () => {
        this.advanceAfterFeedback();
      });
    }

    document.addEventListener('keydown', (e) => {
      const practiceSection = document.getElementById('view-practicar');
      if (practiceSection?.classList.contains('hidden')) return;

      if (this.state.answered && e.key === 'Enter' && !e.repeat) {
        if (document.activeElement?.tagName !== 'TEXTAREA') {
          e.preventDefault();
          this.advanceAfterFeedback();
        }
      }
    });

    window.addEventListener('i18n:changed', () => {
      this.refreshPromptLabelsLanguage();
      this.updateCustomBannerUI();
    });
  },

  /**
   * Inicia una sesión personalizada desde el Centro de Repaso reutilizando el mismo motor de ejercicios.
   */
  startCustomReviewSession({ wordIds = [], direction = 'random', singleWord = false } = {}) {
    if (!Array.isArray(wordIds) || wordIds.length === 0) return;
    this.state.customQueue = {
      wordIds: wordIds.map(Number).filter(Boolean),
      index: 0,
      direction,
      singleWord
    };
    this.updateCustomBannerUI();
    this.loadNextWord();
  },

  startSingleWordPractice(wordId) {
    if (!wordId) return;
    this.startCustomReviewSession({
      wordIds: [Number(wordId)],
      direction: 'random',
      singleWord: true
    });
  },

  clearCustomQueue() {
    this.state.customQueue = null;
    this.updateCustomBannerUI();
  },

  updateCustomBannerUI() {
    const q = this.state.customQueue;
    if (!this.elements.customBanner || !this.elements.customBannerText) return;

    if (!q || !q.wordIds?.length) {
      this.elements.customBanner.classList.add('hidden');
      return;
    }

    this.elements.customBanner.classList.remove('hidden');
    if (q.singleWord) {
      this.elements.customBannerText.textContent = I18n.t('practice.single_word_banner');
    } else {
      this.elements.customBannerText.textContent = I18n.t('practice.custom_session_banner', {
        current: Math.min(q.index + 1, q.wordIds.length),
        total: q.wordIds.length
      });
    }
  },

  advanceAfterFeedback() {
    const q = this.state.customQueue;
    if (q && Array.isArray(q.wordIds)) {
      if (q.index + 1 < q.wordIds.length) {
        q.index += 1;
        this.updateCustomBannerUI();
        this.loadNextWord();
        return;
      }
      const totalDone = q.wordIds.length;
      const wasSingle = q.singleWord;
      this.clearCustomQueue();
      if (!wasSingle) {
        UiFeedback.toast(I18n.t('practice.custom_session_done', { total: totalDone }), 'success');
      }
    }
    this.loadNextWord();
  },

  /**
   * Devuelve una URL de audio HTTPS únicamente si pertenece exactamente al idioma solicitado.
   */
  resolveRecordedAudioForWord(wordObj, expectedLang) {
    if (!wordObj) return null;
    const wordLang = String(wordObj.idioma || wordObj.promptLang || '').toLowerCase();
    if (wordLang !== expectedLang) {
      return null;
    }
    const candidate = wordObj.audio_url || (expectedLang === 'en' ? wordObj.external_enrichment?.audio_url : null) || null;
    return (typeof candidate === 'string' && candidate.startsWith('https://')) ? candidate : null;
  },

  /**
   * Busca si la respuesta acertada dispone de audio grabado HTTPS propio en su idioma destino.
   */
  resolveTargetAnswerAudioUrl(wordObj, matchedTerm, targetLang) {
    if (!wordObj || !matchedTerm) return null;
    const normMatch = TextNormalizer.normalize(matchedTerm);
    const translations = Array.isArray(wordObj.traducciones) ? wordObj.traducciones : [];
    for (const tr of translations) {
      if (
        String(tr.idioma || '').toLowerCase() === targetLang
        && TextNormalizer.normalize(tr.termino || '') === normMatch
        && typeof tr.destino_audio_url === 'string'
        && tr.destino_audio_url.startsWith('https://')
      ) {
        return tr.destino_audio_url;
      }
    }
    return null;
  },

  refreshPromptLabelsLanguage() {
    const w = this.state.currentWord;
    if (!w || !this.elements.promptLangLabel) return;
    this.elements.promptLangLabel.textContent = w.promptLang === 'en'
      ? I18n.t('practice.dir_en_es')
      : I18n.t('practice.dir_es_en');

    const catCode = (w.categoria_codigo || '').toLowerCase();
    if (this.elements.promptCategory && catCode) {
      this.elements.promptCategory.textContent = I18n.currentLang === 'en'
        ? (w.categoria_nombre_en || I18n.translateCategory(catCode))
        : (w.categoria_nombre || I18n.translateCategory(catCode));
    }
  },

  async loadNextWord() {
    this.resetExerciseUI();

    const q = this.state.customQueue;
    let wordData = null;

    try {
      if (q && q.wordIds?.length > 0) {
        const targetWordId = q.wordIds[q.index];
        wordData = await ApiClient.getNextExerciseWord(q.direction || this.state.mode, 'all', null, {
          wordId: targetWordId
        });
      } else {
        const lastId = this.state.currentWord?.id || null;
        wordData = await ApiClient.getNextExerciseWord(this.state.mode, this.state.level, lastId);
      }
    } catch (e) {
      this.clearCustomQueue();
      wordData = await ApiClient.getNextExerciseWord(this.state.mode, this.state.level, null);
    }

    if (!wordData) {
      UiFeedback.toast(I18n.t('practice.no_words_filter'), 'warning');
      return;
    }

    this.state.currentWord = wordData;
    this.state.startTime = Date.now();
    this.state.answered = false;

    this.elements.promptTerm.textContent = wordData.promptTerm;
    this.refreshPromptLabelsLanguage();
    this.elements.promptLevel.textContent = wordData.nivel_codigo || 'A1';

    this.elements.promptCategory.className = `text-xs uppercase font-semibold px-2.5 py-0.5 rounded-full ${GrammarCardRenderer.getBadgeClass(wordData.categoria_codigo)}`;
    this.elements.promptLevel.className = `text-xs font-semibold px-2 py-0.5 rounded-full ${GrammarCardRenderer.getCefrClass(wordData.nivel_codigo)}`;

    setTimeout(() => {
      const isTouch = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
      const practiceSection = document.getElementById('view-practicar');
      if (!isTouch && !practiceSection?.classList.contains('hidden')) {
        this.elements.answerInput?.focus();
      }
    }, 50);

    // Locución multilingüe automática al mostrar la palabra (español en voz española; inglés en voz inglesa)
    const practiceVisible = !document.getElementById('view-practicar')?.classList.contains('hidden');
    if (practiceVisible) {
      const nativeUrl = this.resolveRecordedAudioForWord(wordData, wordData.promptLang);
      AudioPlayer.playAutoPrompt({
        text: wordData.promptTerm,
        lang: wordData.promptLang,
        audioUrl: nativeUrl,
        audioLang: wordData.promptLang,
        token: `prompt:${wordData.attempt_id || wordData.id}:${wordData.promptTerm}`
      });
    }
  },

  async handleAnswerSubmit() {
    const rawInput = this.elements.answerInput.value.trim();
    if (!rawInput) {
      UiFeedback.shake(this.elements.answerInput);
      return;
    }

    const elapsedMs = Date.now() - this.state.startTime;
    this.state.answered = true;

    this.elements.answerInput.disabled = true;
    this.elements.btnSubmit.classList.add('hidden');
    if (this.elements.btnSkip) this.elements.btnSkip.classList.add('hidden');

    const current = this.state.currentWord;
    let evaluation = null;

    try {
      const result = await ApiClient.submitAnswer({
        word_id: current.id,
        user_answer: rawInput,
        direction: current.direction || 'es_en',
        time_ms: elapsedMs,
        attempt_id: current.attempt_id || null
      });

      if (result && result.status) {
        evaluation = {
          status: result.status,
          isCorrect: result.is_correct,
          matchedAnswer: result.matched_answer,
          primaryAnswer: result.primary_answer,
          alternativeAnswers: result.alternative_answers || [],
          explanation: result.explanation,
          srs: result.srs || null
        };

        if (result.word) {
          this.state.currentWord = {
            ...this.state.currentWord,
            ...result.word
          };
        }

        if (result.gamification?.streak?.current_streak !== undefined) {
          const navStreak = document.getElementById('nav-streak-counter');
          const days = Number(result.gamification.streak.current_streak) || 0;
          if (navStreak) {
            navStreak.textContent = I18n.t(days === 1 ? 'nav.streak_day' : 'nav.streak_days', { count: days });
          }
        }

        const pendingBadges = result.gamification?.pending_achievements?.length
          ? result.gamification.pending_achievements
          : (result.gamification?.new_achievements || []);
        if (pendingBadges.length > 0) {
          AchievementsNotifier.enqueue(pendingBadges);
        }
      }
    } catch (err) {
      console.warn('Fallo en conexión backend, usando evaluación local de contingencia:', err);
    }

    if (!evaluation) {
      evaluation = this.evaluateLocalFallback(rawInput);
    }

    this.updateStats(evaluation, elapsedMs);
    this.showFeedback(evaluation, rawInput);
    this.showGrammarCard();

    this.elements.actionNextContainer.classList.remove('hidden');
    this.elements.btnNextWord.focus();

    // Al responder correctamente o con traducción alternativa válida, pronunciar la respuesta en su idioma real
    if (evaluation.status === 'correct' || evaluation.status === 'alternative') {
      const targetLang = current.targetLang === 'es' ? 'es' : 'en';
      const answerToSpeak = evaluation.matchedAnswer || evaluation.primaryAnswer || '';
      if (answerToSpeak) {
        const answerAudioUrl = this.resolveTargetAnswerAudioUrl(this.state.currentWord, answerToSpeak, targetLang);
        AudioPlayer.playAutoCorrectAnswer({
          text: answerToSpeak,
          lang: targetLang,
          audioUrl: answerAudioUrl,
          audioLang: targetLang,
          token: `ans:${current.attempt_id || current.id}:${answerToSpeak}`
        });
      }
    }
  },

  /**
   * Comportamiento no penalizador del botón "No estoy seguro" (Fase 9):
   * Guarda la palabra en el diccionario personal como "por_aprender", revela la traducción correcta,
   * NO incrementa errores, NO reduce precisión y NO altera EF ni intervalos SM-2.
   */
  async handleUnsure() {
    this.elements.answerInput.value = '';
    const elapsedMs = Date.now() - this.state.startTime;
    this.state.answered = true;

    this.elements.answerInput.disabled = true;
    this.elements.answerInput.classList.add('is-unsure');
    this.elements.btnSubmit.classList.add('hidden');
    if (this.elements.btnSkip) this.elements.btnSkip.classList.add('hidden');

    const current = this.state.currentWord;
    let unsureEval = null;

    if (ApiClient.isAuthenticated) {
      try {
        const res = await ApiClient.submitUnsure({
          word_id: current.id,
          direction: current.direction || 'es_en',
          time_ms: elapsedMs,
          attempt_id: current.attempt_id || `att_local_${Date.now()}`
        });

        if (res && res.status === 'unsure') {
          if (res.word) {
            this.state.currentWord = {
              ...this.state.currentWord,
              ...res.word,
              en_diccionario_personal: true,
              estado_diccionario_personal: 'por_aprender'
            };
          }
          unsureEval = {
            status: 'unsure',
            isCorrect: false,
            primaryAnswer: res.primary_answer || current.primaryAnswer || current.validAnswers?.[0] || '',
            alternativeAnswers: res.alternative_answers || [],
            noticeMessage: I18n.t('practice.unsure_saved_notice'),
            srs: res.srs || null
          };
        }
      } catch (err) {
        console.warn('Error registrando evento No estoy seguro:', err);
      }
    }

    if (!unsureEval) {
      unsureEval = {
        status: 'unsure',
        isCorrect: false,
        primaryAnswer: current.primaryAnswer || current.validAnswers?.[0] || '',
        alternativeAnswers: [],
        noticeMessage: ApiClient.isAuthenticated
          ? I18n.t('practice.unsure_saved_notice')
          : I18n.t('practice.unsure_guest_notice'),
        srs: null
      };
    }

    // IMPORTANTE: No se llama a updateStats() para no incluir la duda en el denominador ni sumar errores
    this.showFeedback(unsureEval, '');
    this.showGrammarCard();

    this.elements.actionNextContainer.classList.remove('hidden');
    this.elements.btnNextWord.focus();
  },

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  showFeedback(evaluation, userInput) {
    const panel = this.elements.feedbackPanel;
    panel.classList.remove(
      'hidden',
      'bg-emerald-50', 'border-emerald-200',
      'bg-indigo-50', 'border-indigo-200',
      'bg-amber-50', 'border-amber-200',
      'bg-rose-50', 'border-rose-200',
      'bg-sky-50', 'border-sky-200'
    );

    const safeMatched = this.escapeHtml(evaluation.matchedAnswer || '');
    const safePrimary = this.escapeHtml(evaluation.primaryAnswer || evaluation.matchedAnswer || '');
    const safeExplanation = evaluation.explanation ? this.escapeHtml(evaluation.explanation) : '';

    const srsInfo = evaluation.srs ? `
      <div class="mt-2.5 pt-2 border-t border-current/15 flex flex-wrap items-center gap-3 text-[11px] font-semibold opacity-90">
        <span>${this.escapeHtml(I18n.t('practice.srs_interval', { days: Number(evaluation.srs.intervalo_dias) || 0 }))}</span>
        <span>•</span>
        <span>${this.escapeHtml(I18n.t('practice.srs_mastery'))} <span class="capitalize">${this.escapeHtml(evaluation.srs.estado_dominio)}</span></span>
        <span>•</span>
        <span>${this.escapeHtml(I18n.t('practice.srs_consecutive', { count: Number(evaluation.srs.aciertos_consecutivos) || 0 }))}</span>
      </div>
    ` : '';

    if (evaluation.status === 'unsure') {
      const otherAlts = (evaluation.alternativeAnswers || [])
        .map(a => a.termino || a)
        .filter(Boolean)
        .map(t => this.escapeHtml(t));

      panel.className = 'mt-5 p-4 rounded-2xl border bg-sky-50 border-sky-200 text-sky-950 animate-slide-down';
      panel.innerHTML = `
        <div class="flex items-start gap-3">
          <div class="w-8 h-8 rounded-full bg-sky-600 text-white flex items-center justify-center font-bold text-base shadow-sm shrink-0">
            📘
          </div>
          <div>
            <h4 class="font-bold text-base text-sky-900">${this.escapeHtml(I18n.t('practice.feedback_unsure_title'))}</h4>
            <p class="text-sm text-sky-900 mt-1">
              ${this.escapeHtml(I18n.t('practice.feedback_wrong_correct_is'))}
              <strong class="underline font-extrabold text-base">${safePrimary}</strong>
              ${otherAlts.length > 0 ? `<span class="text-xs text-sky-700"> (${otherAlts.join(', ')})</span>` : ''}
            </p>
            <p class="text-xs font-semibold text-sky-800 mt-1.5 leading-relaxed">${this.escapeHtml(evaluation.noticeMessage || I18n.t('practice.unsure_saved_notice'))}</p>
          </div>
        </div>
      `;
      return;
    }

    if (evaluation.status === 'correct') {
      UiFeedback.setInputState(this.elements.answerInput, 'correct');
      UiFeedback.successPop(panel);

      const otherAnswers = (evaluation.alternativeAnswers || [])
        .map(a => a.termino || a)
        .filter(t => TextNormalizer.normalize(t) !== TextNormalizer.normalize(userInput))
        .map(t => this.escapeHtml(t));

      const othersHtml = otherAnswers.length > 0 ? `
        <div class="mt-2 text-xs text-emerald-700">
          <span class="font-semibold">${this.escapeHtml(I18n.t('practice.feedback_other_valid'))}</span> ${otherAnswers.join(', ')}
        </div>
      ` : '';

      panel.className = 'mt-5 p-4 rounded-2xl border bg-emerald-50 border-emerald-200 text-emerald-900 animate-slide-down';
      panel.innerHTML = `
        <div class="flex items-center gap-3">
          <div class="w-8 h-8 rounded-full bg-emerald-500 text-white flex items-center justify-center font-bold text-lg shadow-sm">
            ✓
          </div>
          <div>
            <h4 class="font-bold text-base text-emerald-800">${this.escapeHtml(I18n.t('practice.feedback_correct_title'))}</h4>
            <p class="text-xs text-emerald-700">${this.escapeHtml(I18n.t('practice.feedback_correct_desc'))}</p>
          </div>
        </div>
        ${othersHtml}
        ${srsInfo}
      `;
    } else if (evaluation.status === 'alternative') {
      UiFeedback.setInputState(this.elements.answerInput, 'correct');
      UiFeedback.successPop(panel);

      panel.className = 'mt-5 p-4 rounded-2xl border bg-indigo-50 border-indigo-200 text-indigo-950 animate-slide-down';
      panel.innerHTML = `
        <div class="flex items-start gap-3">
          <div class="w-8 h-8 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-lg shadow-sm flex-shrink-0">
            ✓
          </div>
          <div>
            <h4 class="font-bold text-base text-indigo-900">${this.escapeHtml(I18n.t('practice.feedback_alt_title'))}</h4>
            <p class="text-xs text-indigo-800 mt-0.5">${this.escapeHtml(I18n.t('practice.feedback_alt_you_wrote'))} "<strong class="underline font-bold">${safeMatched}</strong>".</p>
            <p class="text-xs text-indigo-700 mt-1">${this.escapeHtml(I18n.t('practice.feedback_alt_primary'))} <strong class="font-bold text-indigo-900">${safePrimary}</strong>.</p>
          </div>
        </div>
        ${srsInfo}
      `;
    } else if (evaluation.status === 'minor_typo') {
      UiFeedback.setInputState(this.elements.answerInput, 'warning');
      panel.className = 'mt-5 p-4 rounded-2xl border bg-amber-50 border-amber-200 text-amber-900 animate-slide-down';
      panel.innerHTML = `
        <div class="flex items-start gap-3">
          <div class="w-8 h-8 rounded-full bg-amber-500 text-white flex items-center justify-center font-bold text-lg shadow-sm flex-shrink-0">
            !
          </div>
          <div>
            <h4 class="font-bold text-base text-amber-900">${this.escapeHtml(I18n.t('practice.feedback_typo_title'))}</h4>
            <p class="text-sm text-amber-800 mt-0.5">${safeExplanation || `${this.escapeHtml(I18n.t('practice.feedback_typo_correct_is'))} <strong class="underline">${safeMatched}</strong>`}</p>
            <p class="text-xs text-amber-700 mt-1">${this.escapeHtml(I18n.t('practice.feedback_typo_note'))}</p>
          </div>
        </div>
        ${srsInfo}
      `;
    } else {
      UiFeedback.setInputState(this.elements.answerInput, 'incorrect');
      UiFeedback.shake(this.elements.container);
      panel.className = 'mt-5 p-4 rounded-2xl border bg-rose-50 border-rose-200 text-rose-900 animate-slide-down';
      panel.innerHTML = `
        <div class="flex items-start gap-3">
          <div class="w-8 h-8 rounded-full bg-rose-500 text-white flex items-center justify-center font-bold text-lg shadow-sm flex-shrink-0">
            ✕
          </div>
          <div>
            <h4 class="font-bold text-base text-rose-900">${this.escapeHtml(I18n.t('practice.feedback_wrong_title'))}</h4>
            <p class="text-sm text-rose-800 mt-0.5">${this.escapeHtml(I18n.t('practice.feedback_wrong_correct_is'))} <strong class="underline font-bold text-base">${safePrimary}</strong></p>
            <p class="text-xs text-rose-700 mt-1">${this.escapeHtml(I18n.t('practice.feedback_wrong_note'))}</p>
          </div>
        </div>
        ${srsInfo}
      `;
    }
  },

  showGrammarCard() {
    const container = this.elements.grammarCardContainer;
    container.innerHTML = GrammarCardRenderer.render(this.state.currentWord);
    container.classList.remove('hidden');
    GrammarCardRenderer.attachEvents(container, async (wordId, isFav) => {
      if (!ApiClient.isAuthenticated) {
        UiFeedback.toast(I18n.t('favorites.login_required_toast'), 'info');
        window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
        return;
      }
      this.state.currentWord.es_favorito = isFav;
      try {
        await ApiClient.toggleFavorite(wordId);
        UiFeedback.toast(isFav ? I18n.t('favorites.added_toast') : I18n.t('favorites.removed_toast'), isFav ? 'success' : 'info');
      } catch (err) {
        UiFeedback.toast(err.message, 'error');
      }
    });
  },

  /**
   * Precisión de sesión: solo respuestas exactas y alternativas válidas cuentan en el numerador completo
   * (coherente con las métricas individuales e históricas).
   */
  updateStats(evaluation, elapsedMs) {
    const stats = this.state.sessionStats;
    stats.total++;
    stats.totalTimeMs += elapsedMs;

    if (evaluation.status === 'correct' || evaluation.status === 'alternative') {
      stats.correct++;
      stats.streak++;
    } else if (evaluation.status === 'minor_typo') {
      // No rompe racha de ánimo local, pero no suma acierto completo
    } else {
      stats.errors++;
      stats.streak = 0;
    }

    const accuracy = stats.total > 0 ? Math.round((stats.correct / stats.total) * 100) : 100;

    if (this.elements.streakBadge) this.elements.streakBadge.textContent = `${stats.streak} 🔥`;
    if (this.elements.accuracyBadge) this.elements.accuracyBadge.textContent = `${accuracy}%`;
    if (this.elements.totalCountBadge) this.elements.totalCountBadge.textContent = `${stats.total}`;
  },

  evaluateLocalFallback(rawInput) {
    const current = this.state.currentWord;
    const normalizedInput = TextNormalizer.normalize(rawInput);
    const validAnswers = (current.validAnswers || []).map(a => TextNormalizer.normalize(a));
    const primary = validAnswers[0] || '';

    if (normalizedInput === primary) {
      return {
        status: 'correct',
        isCorrect: true,
        matchedAnswer: primary,
        primaryAnswer: primary,
        alternativeAnswers: validAnswers.slice(1).map(t => ({ termino: t })),
        explanation: null
      };
    }

    const altIndex = validAnswers.indexOf(normalizedInput);
    if (altIndex > 0) {
      return {
        status: 'alternative',
        isCorrect: true,
        matchedAnswer: validAnswers[altIndex],
        primaryAnswer: primary,
        alternativeAnswers: validAnswers.filter((_, i) => i !== altIndex).map(t => ({ termino: t })),
        explanation: null
      };
    }

    for (const target of validAnswers) {
      const dist = TextNormalizer.levenshtein(normalizedInput, target);
      const sim = TextNormalizer.similarity(normalizedInput, target);
      if ((target.length <= 4 && dist === 1) || (target.length > 4 && dist <= 2 && sim >= 75)) {
        return {
          status: 'minor_typo',
          isCorrect: false,
          matchedAnswer: target,
          primaryAnswer: primary,
          alternativeAnswers: validAnswers.filter(t => t !== target).map(t => ({ termino: t })),
          explanation: TextNormalizer.explainTypo(rawInput, target)
        };
      }
    }

    return {
      status: 'incorrect',
      isCorrect: false,
      matchedAnswer: primary,
      primaryAnswer: primary,
      alternativeAnswers: validAnswers.slice(1).map(t => ({ termino: t })),
      explanation: null
    };
  },

  resetExerciseUI() {
    this.elements.answerInput.value = '';
    this.elements.answerInput.disabled = false;
    this.elements.answerInput.classList.remove('is-unsure');
    UiFeedback.setInputState(this.elements.answerInput, 'reset');

    this.elements.feedbackPanel.classList.add('hidden');
    this.elements.feedbackPanel.innerHTML = '';

    this.elements.grammarCardContainer.classList.add('hidden');
    this.elements.grammarCardContainer.innerHTML = '';

    this.elements.actionNextContainer.classList.add('hidden');
    this.elements.btnSubmit.classList.remove('hidden');
    if (this.elements.btnSkip) this.elements.btnSkip.classList.remove('hidden');
  }
};
