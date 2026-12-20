/**
 * expressLockView.js
 * Interfaz independiente tipo pantalla de desbloqueo para Express Lock Lesson
 * y controlador de la sección de configuración en Ajustes.
 */
import { AudioPlayer } from './audio.js';
import { UiFeedback } from '../utils/uiFeedback.js';

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDuration(ms) {
  const secs = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return mins > 0 ? `${mins}m ${String(rem).padStart(2, '0')}s` : `${secs}s`;
}

export class ExpressLockView {
  constructor({ expressLockService, reminderService = null, localCatalogRepo, outboxRepo, syncManager, onExitToDashboard }) {
    this.service = expressLockService;
    this.reminderService = reminderService;
    this.catalogRepo = localCatalogRepo;
    this.outboxRepo = outboxRepo;
    this.syncManager = syncManager;
    this.onExitToDashboard = onExitToDashboard;

    this.activeUserId = null;
    this.session = null;
    this.currentIndex = 0;
    this.startedAt = 0;
    this.questionStartedAt = 0;
    this.answeredCurrent = false;
    this.isSavingSettings = false;
    this.stats = {
      completed: 0,
      correct: 0,
      incorrect: 0,
      unsure: 0
    };
  }

  get screenEl() {
    return document.getElementById('express-lock-screen');
  }

  get bodyEl() {
    return document.getElementById('express-stage-body');
  }

  get progressLabelEl() {
    return document.getElementById('express-progress-label');
  }

  get metaLabelEl() {
    return document.getElementById('express-meta-label');
  }

  get progressBarEl() {
    return document.getElementById('express-progress-bar');
  }

  bindEvents() {
    const skipBtn = document.getElementById('btn-express-skip');
    if (skipBtn && !skipBtn.dataset.bound) {
      skipBtn.dataset.bound = '1';
      skipBtn.addEventListener('click', () => this.skipAndExit());
    }
  }

  async openLesson(userId, { configOverride = null } = {}) {
    this.bindEvents();
    this.activeUserId = Number(userId);
    if (!this.activeUserId || !this.screenEl || !this.bodyEl) return false;

    const session = await this.service.buildLessonSession(this.activeUserId, configOverride);
    this.session = session;
    this.currentIndex = 0;
    this.startedAt = Date.now();
    this.answeredCurrent = false;
    this.stats = { completed: 0, correct: 0, incorrect: 0, unsure: 0 };

    this.screenEl.classList.remove('hidden');

    if (session.questions.length === 0) {
      this.renderEmptyState();
      return true;
    }

    if (session.insufficientWords) {
      this.renderInsufficientNotice();
      return true;
    }

    this.renderCurrentQuestion();
    return true;
  }

  closeScreen() {
    AudioPlayer.stopActivePlayback();
    this.screenEl?.classList.add('hidden');
  }

  skipAndExit() {
    this.service.skipLesson(this.activeUserId);
    this.closeScreen();
    if (typeof this.onExitToDashboard === 'function') {
      this.onExitToDashboard();
    }
  }

  renderEmptyState() {
    if (this.progressLabelEl) this.progressLabelEl.textContent = '0 / 0';
    if (this.metaLabelEl) this.metaLabelEl.textContent = 'Sin palabras disponibles';
    if (this.progressBarEl) this.progressBarEl.style.width = '0%';

    this.bodyEl.innerHTML = `
      <div class="rounded-3xl bg-white/5 border border-purple-400/30 p-6 text-center space-y-4 shadow-2xl">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-2xl">🔓</div>
        <h3 class="text-lg font-extrabold text-white">No hay palabras disponibles</h3>
        <p class="text-sm text-purple-100/80">
          La combinación actual de filtros no encontró palabras en tu catálogo local. Puedes ajustar los filtros en Ajustes o continuar directamente al Dashboard.
        </p>
        <button type="button" id="btn-express-empty-continue" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-purple-600 to-amber-500 text-white font-bold text-sm shadow-lg">
          Continuar al Dashboard
        </button>
      </div>
    `;
    document.getElementById('btn-express-empty-continue')?.addEventListener('click', () => {
      this.skipAndExit();
    });
  }

  renderInsufficientNotice() {
    const total = this.session.questions.length;
    const requested = this.session.requestedCount;
    if (this.progressLabelEl) this.progressLabelEl.textContent = `0 / ${total}`;
    if (this.metaLabelEl) this.metaLabelEl.textContent = `Disponibles: ${total}`;
    if (this.progressBarEl) this.progressBarEl.style.width = '0%';

    this.bodyEl.innerHTML = `
      <div class="rounded-3xl bg-white/5 border border-amber-400/40 p-6 text-center space-y-4 shadow-2xl">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center text-2xl">⚡</div>
        <h3 class="text-lg font-extrabold text-white">Menos palabras disponibles</h3>
        <p class="text-sm text-purple-100/85">
          Configuraste <strong class="text-amber-300">${requested}</strong> preguntas, pero solo hay <strong class="text-amber-300">${total}</strong> palabras disponibles para esta combinación de filtros.
        </p>
        <div class="space-y-2.5 pt-2">
          <button type="button" id="btn-express-start-reduced" class="w-full py-3.5 rounded-2xl bg-gradient-to-r from-purple-600 to-amber-500 text-white font-bold text-sm shadow-lg">
            Practicar ${total} palabra${total === 1 ? '' : 's'}
          </button>
          <button type="button" id="btn-express-notice-skip" class="w-full py-3 rounded-2xl bg-white/10 hover:bg-white/15 text-slate-200 font-semibold text-xs border border-white/10">
            Saltar al Dashboard
          </button>
        </div>
      </div>
    `;
    document.getElementById('btn-express-start-reduced')?.addEventListener('click', () => {
      this.startedAt = Date.now();
      this.renderCurrentQuestion();
    });
    document.getElementById('btn-express-notice-skip')?.addEventListener('click', () => {
      this.skipAndExit();
    });
  }

  renderCurrentQuestion() {
    const questions = this.session?.questions || [];
    if (this.currentIndex >= questions.length) {
      this.renderSummary();
      return;
    }

    const q = questions[this.currentIndex];
    this.answeredCurrent = false;
    this.questionStartedAt = Date.now();

    const total = questions.length;
    const pct = Math.round((this.currentIndex / total) * 100);
    if (this.progressLabelEl) this.progressLabelEl.textContent = `${this.currentIndex + 1} / ${total}`;
    if (this.metaLabelEl) {
      this.metaLabelEl.textContent = [q.nivel_codigo, q.categoria_nombre].filter(Boolean).join(' · ');
    }
    if (this.progressBarEl) this.progressBarEl.style.width = `${pct}%`;

    const directionLabel = q.direction === 'es_en' ? 'Español ➔ Inglés' : 'Inglés ➔ Español';

    const optionsHtml = q.options.map((opt, idx) => `
      <button type="button"
        data-express-option="${idx}"
        class="express-option-btn w-full min-h-[48px] text-left px-4 py-3 rounded-2xl bg-white/10 hover:bg-purple-500/25 border border-white/15 text-sm font-bold text-white transition-all active:scale-[0.98]">
        ${escapeHtml(opt)}
      </button>
    `).join('');

    this.bodyEl.innerHTML = `
      <div class="stagger-card stagger-2 rounded-3xl bg-[#261D33]/95 border border-purple-400/25 p-5 sm:p-6 space-y-5 shadow-2xl">
        <div class="flex items-center justify-between gap-2 text-[11px] font-bold uppercase tracking-wider text-purple-200/85">
          <span class="px-3 py-1 rounded-full bg-purple-500/25 border border-purple-400/35">${escapeHtml(directionLabel)}</span>
          <button type="button" id="btn-express-audio" aria-label="Escuchar pronunciación" class="min-h-[48px] inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 font-bold active:scale-95 transition-transform">
            <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
            </svg>
            <span>Escuchar</span>
          </button>
        </div>

        <div class="rounded-2xl bg-[#2E223D] border border-purple-400/20 px-4 py-5 text-center space-y-1.5">
          <p class="text-3xl sm:text-4xl font-black tracking-tight text-white">${escapeHtml(q.termino)}</p>
          ${q.pronunciacion_ipa ? `<p class="text-xs text-purple-200/75 font-mono">/${escapeHtml(q.pronunciacion_ipa)}/</p>` : ''}
        </div>

        <div id="express-options-list" class="space-y-2.5">
          ${optionsHtml}
        </div>

        <div id="express-feedback-box" class="hidden rounded-2xl p-4 text-sm space-y-2"></div>

        <div class="pt-1 flex items-center justify-between gap-3">
          <button type="button" id="btn-express-unsure" class="min-h-[48px] px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-xs font-bold text-slate-200 border border-white/15 active:scale-95 transition-transform">
            No estoy seguro
          </button>
          <button type="button" id="btn-express-next" class="hidden min-h-[48px] flex-1 py-3 rounded-2xl bg-gradient-to-r from-[#6E44C8] to-[#F59E0B] text-white font-bold text-sm shadow-lg active:scale-95 transition-transform">
            Continuar ➔
          </button>
        </div>
      </div>
    `;

    document.getElementById('btn-express-audio')?.addEventListener('click', () => {
      AudioPlayer.play(null, q.termino, q.idioma);
    });

    if (AudioPlayer.autoVoice && AudioPlayer.readPromptOnAppear) {
      AudioPlayer.play(null, q.termino, q.idioma);
    }

    document.querySelectorAll('.express-option-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (this.answeredCurrent) return;
        const idx = Number(btn.getAttribute('data-express-option'));
        const chosen = q.options[idx];
        await this.handleAnswer(q, chosen, btn);
      });
    });

    document.getElementById('btn-express-unsure')?.addEventListener('click', async () => {
      if (this.answeredCurrent) return;
      await this.handleUnsure(q);
    });

    document.getElementById('btn-express-next')?.addEventListener('click', () => {
      this.currentIndex += 1;
      this.renderCurrentQuestion();
    });
  }

  lockQuestionControls() {
    this.answeredCurrent = true;
    document.querySelectorAll('.express-option-btn').forEach(b => {
      b.disabled = true;
      b.classList.add('opacity-80', 'cursor-default');
    });
    document.getElementById('btn-express-unsure')?.classList.add('hidden');
    document.getElementById('btn-express-next')?.classList.remove('hidden');
  }

  async handleAnswer(question, chosen, clickedBtn) {
    this.lockQuestionControls();
    const timeMs = Date.now() - this.questionStartedAt;
    const res = await this.service.submitAnswer(this.activeUserId, question, chosen, timeMs);

    this.stats.completed += 1;
    const isValid = Boolean(res?.is_valid);
    if (isValid) {
      this.stats.correct += 1;
      clickedBtn.classList.remove('bg-white/10', 'border-white/15');
      clickedBtn.classList.add('bg-emerald-500/25', 'border-emerald-400', 'text-emerald-100');
    } else {
      this.stats.incorrect += 1;
      clickedBtn.classList.remove('bg-white/10', 'border-white/15');
      clickedBtn.classList.add('bg-rose-500/25', 'border-rose-400', 'text-rose-100');
    }

    const fb = document.getElementById('express-feedback-box');
    if (fb) {
      fb.classList.remove('hidden');
      fb.className = isValid
        ? 'rounded-2xl p-4 text-sm space-y-1 bg-emerald-500/15 border border-emerald-400/40 text-emerald-100'
        : 'rounded-2xl p-4 text-sm space-y-1 bg-rose-500/15 border border-rose-400/40 text-rose-100';
      fb.innerHTML = `
        <p class="font-extrabold">${isValid ? '¡Correcto!' : 'Respuesta incorrecta'}</p>
        <p class="text-xs opacity-90">Traducción principal: <strong>${escapeHtml(res?.primary_answer || question.primaryAnswer)}</strong></p>
      `;
    }

    if (AudioPlayer.autoVoice && AudioPlayer.readCorrectAnswer) {
      AudioPlayer.play(null, res?.primary_answer || question.primaryAnswer, question.targetLang);
    }
  }

  async handleUnsure(question) {
    this.lockQuestionControls();
    const timeMs = Date.now() - this.questionStartedAt;
    const res = await this.service.submitUnsure(this.activeUserId, question, timeMs);

    this.stats.completed += 1;
    this.stats.unsure += 1;

    const fb = document.getElementById('express-feedback-box');
    if (fb) {
      fb.classList.remove('hidden');
      fb.className = 'rounded-2xl p-4 text-sm space-y-1 bg-amber-500/15 border border-amber-400/40 text-amber-100';
      fb.innerHTML = `
        <p class="font-extrabold">Guardada en "Por aprender"</p>
        <p class="text-xs opacity-90">No cuenta como error. Traducción: <strong>${escapeHtml(res?.primary_answer || question.primaryAnswer)}</strong></p>
      `;
    }
  }

  async renderSummary() {
    const durationMs = Date.now() - this.startedAt;
    const total = this.session?.questions?.length || 0;
    if (this.progressLabelEl) this.progressLabelEl.textContent = `${total} / ${total}`;
    if (this.progressBarEl) this.progressBarEl.style.width = '100%';
    if (this.metaLabelEl) this.metaLabelEl.textContent = 'Lección completada';

    await this.service.finishLesson(this.activeUserId);

    let pendingCount = 0;
    try {
      pendingCount = await this.outboxRepo.getPendingCount(this.activeUserId);
    } catch {
      pendingCount = 0;
    }
    const syncText = pendingCount > 0
      ? `Pendiente de sincronizar (${pendingCount})`
      : 'Sincronizado / Listo';

    this.bodyEl.innerHTML = `
      <div class="stagger-card stagger-2 rounded-3xl bg-[#261D33]/95 border border-purple-400/30 p-6 space-y-5 shadow-2xl text-center">
        <div class="w-14 h-14 mx-auto rounded-2xl bg-gradient-to-br from-[#6E44C8] to-[#F59E0B] flex items-center justify-center text-2xl shadow-lg">✨</div>
        <div>
          <h3 class="text-xl font-black text-white">¡Express Lock completado!</h3>
          <p class="text-xs text-purple-200/80 mt-1">Resumen de tu sesión</p>
        </div>

        <div class="grid grid-cols-2 gap-2.5 text-left">
          <div class="p-3.5 rounded-2xl bg-[#2E223D] border border-white/10">
            <span class="block text-[11px] text-slate-300">Completadas</span>
            <span class="text-xl font-black text-white tabular-nums">${this.stats.completed}</span>
          </div>
          <div class="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-400/35">
            <span class="block text-[11px] text-emerald-200">Correctas</span>
            <span class="text-xl font-black text-emerald-300 tabular-nums">${this.stats.correct}</span>
          </div>
          <div class="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-400/35">
            <span class="block text-[11px] text-rose-200">Incorrectas</span>
            <span class="text-xl font-black text-rose-300 tabular-nums">${this.stats.incorrect}</span>
          </div>
          <div class="p-3.5 rounded-2xl bg-amber-500/15 border border-amber-400/35">
            <span class="block text-[11px] text-amber-200">No estoy seguro</span>
            <span class="text-xl font-black text-amber-300 tabular-nums">${this.stats.unsure}</span>
          </div>
        </div>

        <div class="rounded-2xl bg-[#2E223D] border border-white/10 p-3.5 flex items-center justify-between text-xs">
          <span class="text-slate-300">Duración: <strong class="text-white">${formatDuration(durationMs)}</strong></span>
          <span class="text-purple-200 font-semibold">${escapeHtml(syncText)}</span>
        </div>

        <button type="button" id="btn-express-done" class="w-full min-h-[52px] py-3.5 rounded-2xl bg-gradient-to-r from-[#6E44C8] to-[#F59E0B] text-white font-bold text-sm shadow-lg active:scale-95 transition-transform">
          Ir al Dashboard
        </button>
      </div>
    `;

    document.getElementById('btn-express-done')?.addEventListener('click', () => {
      this.closeScreen();
      if (typeof this.onExitToDashboard === 'function') {
        this.onExitToDashboard();
      }
    });
  }

  /**
   * Renderiza categorías en Ajustes y enlaza controles de configuración de Express Lock Lesson.
   */
  async populateSettings(userId) {
    const enabledEl = document.getElementById('express-lock-enabled');
    const presetEl = document.getElementById('express-lock-preset');
    const customWrap = document.getElementById('express-lock-custom-wrap');
    const customCountEl = document.getElementById('express-lock-custom-count');
    const selectionEl = document.getElementById('express-lock-selection');
    const directionEl = document.getElementById('express-lock-direction');
    const categoriesBox = document.getElementById('express-lock-categories');
    const remEnabledEl = document.getElementById('express-lock-reminders-enabled');
    const remTimeEl = document.getElementById('express-lock-reminder-time');

    let categories = [];
    try {
      await this.localBridge?.ensureUserDb?.(userId);
      categories = await this.catalogRepo.getCategories();
    } catch {
      categories = [];
    }
    if (!Array.isArray(categories) || categories.length === 0) {
      categories = [
        { codigo: 'adjetivo', nombre_es: 'Adjetivos' },
        { codigo: 'verbo', nombre_es: 'Verbos' },
        { codigo: 'sustantivo', nombre_es: 'Sustantivos' },
        { codigo: 'adverbio', nombre_es: 'Adverbios' }
      ];
    }

    if (categoriesBox) {
      categoriesBox.innerHTML = categories.map(cat => `
        <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold cursor-pointer">
          <input type="checkbox" value="${escapeHtml(cat.codigo)}" class="express-cat-cb accent-purple-600" />
          ${escapeHtml(cat.nombre_es || cat.codigo)}
        </label>
      `).join('');
    }

    const config = userId
      ? await this.service.getConfig(userId)
      : {
        enabled: false,
        questionPreset: '5',
        questionCount: 5,
        categories: [],
        levels: [],
        learningStates: [],
        selectionMode: 'random',
        direction: 'ambas',
        remindersEnabled: false,
        reminderTime: '09:00',
        reminderDays: [2, 3, 4, 5, 6]
      };

    if (enabledEl) enabledEl.checked = Boolean(config.enabled);
    if (presetEl) presetEl.value = config.questionPreset || '5';
    if (customCountEl) customCountEl.value = config.questionCount || 5;
    if (customWrap) customWrap.classList.toggle('hidden', (config.questionPreset || '5') !== 'custom');
    if (selectionEl) selectionEl.value = config.selectionMode || 'random';
    if (directionEl) directionEl.value = config.direction || 'ambas';
    if (remEnabledEl) remEnabledEl.checked = Boolean(config.remindersEnabled);
    if (remTimeEl) remTimeEl.value = config.reminderTime || '09:00';

    document.querySelectorAll('.express-level-cb').forEach(cb => {
      cb.checked = (config.levels || []).includes(cb.value);
    });
    document.querySelectorAll('.express-state-cb').forEach(cb => {
      cb.checked = (config.learningStates || []).includes(cb.value);
    });
    document.querySelectorAll('.express-cat-cb').forEach(cb => {
      cb.checked = (config.categories || []).includes(cb.value);
    });
    document.querySelectorAll('.express-day-cb').forEach(cb => {
      cb.checked = (config.reminderDays || []).includes(Number(cb.value));
    });

    this.bindSettingsEvents(userId);
    this.renderRemindersNotice(userId, config);
    await this.refreshAvailabilityBanner(userId);
    await this.refreshPermissionBanner();
  }

  readSettingsFromDom() {
    const preset = document.getElementById('express-lock-preset')?.value || '5';
    const customVal = Number(document.getElementById('express-lock-custom-count')?.value || 5);
    const questionCount = preset === 'custom' ? Math.max(1, Math.min(100, Math.floor(customVal || 5))) : Number(preset);

    return {
      enabled: Boolean(document.getElementById('express-lock-enabled')?.checked),
      questionPreset: preset,
      questionCount,
      selectionMode: document.getElementById('express-lock-selection')?.value || 'random',
      direction: document.getElementById('express-lock-direction')?.value || 'ambas',
      levels: Array.from(document.querySelectorAll('.express-level-cb:checked')).map(c => c.value),
      learningStates: Array.from(document.querySelectorAll('.express-state-cb:checked')).map(c => c.value),
      categories: Array.from(document.querySelectorAll('.express-cat-cb:checked')).map(c => c.value),
      remindersEnabled: Boolean(document.getElementById('express-lock-reminders-enabled')?.checked),
      reminderTime: document.getElementById('express-lock-reminder-time')?.value || '09:00',
      reminderDays: Array.from(document.querySelectorAll('.express-day-cb:checked')).map(c => Number(c.value))
    };
  }

  async refreshPermissionBanner() {
    const statusEl = document.getElementById('express-lock-perm-status');
    const helpEl = document.getElementById('express-lock-perm-help');
    if (!statusEl || !this.reminderService) return;

    const status = await this.reminderService.checkPermissionStatus();
    if (status === 'granted') {
      const pending = await this.reminderService.getPendingExpressReminders();
      statusEl.textContent = `Permiso de notificaciones: Concedido (${pending.length} recordatorio(s) programado(s))`;
      statusEl.className = 'text-[11px] font-semibold text-emerald-700';
      helpEl?.classList.add('hidden');
    } else if (status === 'denied') {
      statusEl.textContent = 'Permiso de notificaciones: Denegado';
      statusEl.className = 'text-[11px] font-semibold text-rose-700';
      helpEl?.classList.remove('hidden');
    } else if (status === 'unavailable') {
      statusEl.textContent = 'Notificaciones nativas disponibles en dispositivo Android.';
      statusEl.className = 'text-[11px] font-semibold text-slate-500';
      helpEl?.classList.add('hidden');
    } else {
      statusEl.textContent = 'Permiso de notificaciones: Pendiente de autorización';
      statusEl.className = 'text-[11px] font-semibold text-amber-700';
      helpEl?.classList.add('hidden');
    }
  }

  async refreshAvailabilityBanner(userId) {
    const banner = document.getElementById('express-lock-availability');
    if (!banner) return;
    if (!userId) {
      banner.classList.add('hidden');
      return;
    }

    try {
      const draft = this.readSettingsFromDom();
      const avail = await this.service.checkAvailability(userId, draft);
      banner.classList.remove('hidden');

      if (avail.sufficient) {
        banner.className = 'rounded-xl px-3.5 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800';
        banner.innerHTML = `<span>Disponibles: <strong>${avail.totalAvailable}</strong> palabras para esta combinación.</span>`;
      } else {
        banner.className = 'rounded-xl px-3.5 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 text-amber-900';
        banner.innerHTML = `
          <span>Solo hay <strong>${avail.totalAvailable}</strong> palabras disponibles (solicitadas: ${avail.requested}).</span>
          ${avail.totalAvailable > 0 ? `<button type="button" id="btn-express-reduce-count" class="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold text-[11px]">Reducir a ${avail.totalAvailable}</button>` : ''}
        `;
        document.getElementById('btn-express-reduce-count')?.addEventListener('click', async () => {
          const presetEl = document.getElementById('express-lock-preset');
          const customWrap = document.getElementById('express-lock-custom-wrap');
          const customEl = document.getElementById('express-lock-custom-count');
          if (presetEl) presetEl.value = 'custom';
          customWrap?.classList.remove('hidden');
          if (customEl) customEl.value = String(avail.totalAvailable);
          await this.saveSettingsFromDom(userId);
        });
      }
    } catch {
      banner.classList.add('hidden');
    }
  }

  renderRemindersNotice(userId, config, { triedWithoutExpress = false } = {}) {
    const noticeEl = document.getElementById('express-lock-reminders-notice');
    if (!noticeEl) return;

    if (triedWithoutExpress) {
      noticeEl.classList.remove('hidden');
      noticeEl.innerHTML = `
        <p class="font-semibold">Para activar los recordatorios, primero habilita <strong>Express Lock Lesson</strong>.</p>
        <button type="button" id="btn-express-enable-from-notice" class="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold text-[11px]">
          Habilitar Express Lock Lesson
        </button>
      `;
      document.getElementById('btn-express-enable-from-notice')?.addEventListener('click', async () => {
        const enabledCb = document.getElementById('express-lock-enabled');
        const remCb = document.getElementById('express-lock-reminders-enabled');
        if (enabledCb) enabledCb.checked = true;
        if (remCb) remCb.checked = true;
        await this.saveSettingsFromDom(userId, { requestPermissionIfNeeded: true });
      });
      return;
    }

    if (config && !config.enabled && config.remindersEnabled) {
      noticeEl.classList.remove('hidden');
      noticeEl.innerHTML = `
        <p class="font-semibold">Express Lock Lesson está desactivado: los recordatorios quedan <strong>suspendidos</strong> y no se enviarán notificaciones.</p>
        <button type="button" id="btn-express-disable-reminders-notice" class="px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-800 text-white font-bold text-[11px]">
          Desactivar recordatorios
        </button>
      `;
      document.getElementById('btn-express-disable-reminders-notice')?.addEventListener('click', async () => {
        const remCb = document.getElementById('express-lock-reminders-enabled');
        if (remCb) remCb.checked = false;
        await this.saveSettingsFromDom(userId, { requestPermissionIfNeeded: false });
      });
      return;
    }

    noticeEl.classList.add('hidden');
    noticeEl.innerHTML = '';
  }

  async saveSettingsFromDom(userId, { requestPermissionIfNeeded = false } = {}) {
    if (!userId || this.isSavingSettings) return null;
    this.isSavingSettings = true;
    try {
      const draft = this.readSettingsFromDom();
      const remCb = document.getElementById('express-lock-reminders-enabled');
      let permissionBlockedMsg = null;
      let permissionBlockedLevel = 'warning';

      // Obtener autorización de Android ANTES de persistir remindersEnabled=true en SQLite
      if (draft.enabled && draft.remindersEnabled && this.reminderService) {
        try {
          let perm = await this.reminderService.checkPermissionStatus();
          if (perm === 'prompt' && requestPermissionIfNeeded) {
            perm = await this.reminderService.requestPermission();
          }
          if (perm !== 'granted') {
            draft.remindersEnabled = false;
            if (remCb) remCb.checked = false;
            if (perm === 'unavailable') {
              permissionBlockedMsg = 'Las notificaciones locales solo están disponibles en Android.';
              permissionBlockedLevel = 'info';
            } else {
              permissionBlockedMsg = 'Permiso de notificaciones denegado. Revisa las instrucciones en Ajustes.';
            }
          }
        } catch {
          draft.remindersEnabled = false;
          if (remCb) remCb.checked = false;
          permissionBlockedMsg = 'No se pudo verificar el permiso de notificaciones. Inténtalo nuevamente.';
          permissionBlockedLevel = 'error';
        }
      }

      const saved = await this.service.saveConfig(userId, draft);
      if (this.reminderService) {
        const syncRes = await this.reminderService.syncScheduleFromConfig(userId, saved, {
          requestPermissionIfNeeded: false
        });
        if (permissionBlockedMsg) {
          UiFeedback.toast(permissionBlockedMsg, permissionBlockedLevel);
        } else if (syncRes.status === 'scheduled' && requestPermissionIfNeeded) {
          UiFeedback.toast(`Recordatorios programados (${syncRes.scheduled} día(s)).`, 'success');
        }
        await this.refreshPermissionBanner();
      }
      this.renderRemindersNotice(userId, saved);
      await this.refreshAvailabilityBanner(userId);
      return saved;
    } finally {
      this.isSavingSettings = false;
    }
  }

  bindSettingsEvents(userId) {
    const section = document.getElementById('settings-express-lock-section');
    if (!section) return;

    section.onchange = async (ev) => {
      if (this.isSavingSettings) return;
      if (ev.target?.id === 'express-lock-preset') {
        const customWrap = document.getElementById('express-lock-custom-wrap');
        customWrap?.classList.toggle('hidden', ev.target.value !== 'custom');
      }
      const enablingReminders = ev.target?.id === 'express-lock-reminders-enabled' && ev.target.checked;
      if (enablingReminders) {
        if (!userId) {
          ev.target.checked = false;
          UiFeedback.toast('Inicia sesión para activar los recordatorios.', 'info');
          return;
        }
        const enabledCb = document.getElementById('express-lock-enabled');
        if (!enabledCb?.checked) {
          ev.target.checked = false;
          this.renderRemindersNotice(userId, this.readSettingsFromDom(), { triedWithoutExpress: true });
          UiFeedback.toast('Habilita primero Express Lock Lesson para activar recordatorios.', 'info');
          return;
        }
      }
      if (userId) {
        await this.saveSettingsFromDom(userId, { requestPermissionIfNeeded: enablingReminders });
      }
    };

    const reqPermBtn = document.getElementById('btn-express-request-perm');
    if (reqPermBtn) {
      reqPermBtn.onclick = async () => {
        if (!this.reminderService || this.isSavingSettings) return;
        const current = await this.reminderService.checkPermissionStatus();
        if (current === 'granted') {
          await this.refreshPermissionBanner();
          UiFeedback.toast('El permiso de notificaciones ya está concedido.', 'success');
          return;
        }
        if (current === 'denied') {
          await this.refreshPermissionBanner();
          UiFeedback.toast('Permiso denegado. Habilítalo en Ajustes del sistema > Aplicaciones > LinguaFlow > Notificaciones.', 'warning');
          return;
        }
        if (current === 'unavailable') {
          await this.refreshPermissionBanner();
          UiFeedback.toast('Las notificaciones nativas solo están disponibles en Android.', 'info');
          return;
        }

        UiFeedback.toast('LinguaFlow usa notificaciones locales genéricas para recordarte practicar desde la pantalla de bloqueo.', 'info');
        await this.reminderService.requestPermission();
        if (userId) {
          await this.saveSettingsFromDom(userId, { requestPermissionIfNeeded: false });
        } else {
          await this.refreshPermissionBanner();
        }
      };
    }

    const cancelRemBtn = document.getElementById('btn-express-cancel-reminders');
    if (cancelRemBtn) {
      cancelRemBtn.onclick = async () => {
        if (!this.reminderService) return;
        await this.reminderService.cancelAllAndDisable(userId);
        const remCb = document.getElementById('express-lock-reminders-enabled');
        if (remCb) remCb.checked = false;
        await this.refreshPermissionBanner();
        UiFeedback.toast('Recordatorios de Express Lock cancelados.', 'info');
      };
    }

    const testBtn = document.getElementById('btn-test-express-lock');
    if (testBtn) {
      testBtn.onclick = async () => {
        if (!userId) {
          UiFeedback.toast('Inicia sesión para probar Express Lock Lesson.', 'info');
          return;
        }
        const saved = await this.saveSettingsFromDom(userId);
        await this.openLesson(userId, { configOverride: saved });
      };
    }
  }
}
