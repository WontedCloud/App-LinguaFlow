/**
 * dashboard.js
 * Módulo de la pantalla de inicio personalizada del estudiante (Fase 6 / internacionalizado en Fase 9)
 * Presenta estado real: racha, meta diaria, repasos pendientes, recomendaciones pedagógicas e insignias.
 */
import { ApiClient } from './api.js';
import { AchievementsNotifier } from './achievementsNotifier.js';
import { I18n } from './i18n.js';

export const DashboardView = {
  profile: null,
  overview: null,
  recommendations: [],
  achievements: [],

  async render(containerId = 'dashboard-container') {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = `
      <div class="py-12 text-center text-slate-400">
        <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600 mb-3"></div>
        <p class="text-sm font-medium">${this.escapeHtml(I18n.t('dashboard.loading'))}</p>
      </div>
    `;

    try {
      const [profileData, overviewData, recsData, achievementsData] = await Promise.all([
        ApiClient.getLearningProfile(),
        ApiClient.getProgressOverview(),
        ApiClient.getLearningRecommendations(3),
        ApiClient.getLearningAchievements()
      ]);

      this.profile = profileData || {};
      this.overview = overviewData || {};
      this.recommendations = recsData?.recommendations || [];
      this.achievements = achievementsData?.achievements || [];

      if (Array.isArray(this.profile.pending_achievements) && this.profile.pending_achievements.length > 0) {
        AchievementsNotifier.enqueue(this.profile.pending_achievements);
      }

      this.renderContent(container);
    } catch (e) {
      console.error('Error cargando dashboard:', e);
      container.innerHTML = `
        <div class="p-6 bg-rose-50 border border-rose-200 rounded-2xl text-rose-800 text-center">
          <p class="font-bold">${this.escapeHtml(I18n.t('dashboard.load_error'))}</p>
          <p class="text-xs mt-1 text-rose-600">${this.escapeHtml(e.message)}</p>
          <a href="#practicar" class="mt-4 inline-block px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-semibold">
            ${this.escapeHtml(I18n.t('dashboard.go_practice'))}
          </a>
        </div>
      `;
    }
  },

  renderContent(container) {
    if (!container) container = document.getElementById('dashboard-container');
    if (!container) return;

    const user = this.profile?.user || ApiClient.currentUser || { nombre: 'Estudiante', nivel_actual: 'A1' };
    const isOfflineMode = Boolean(this.profile?.offline_mode || this.overview?.offline_mode);
    const pendingSyncOps = Number(this.overview?.pendingSyncOps ?? this.profile?.pending_sync_ops ?? 0);
    const streak = this.profile?.streak || { current_streak: 0, record_streak: 0, practiced_today: false };
    const dailyGoal = this.profile?.daily_goal || { target: 20, practiced_today: 0, remaining: 20, percentage: 0, completed: false };
    const dailyPct = dailyGoal.percentage !== null && dailyGoal.percentage !== undefined ? dailyGoal.percentage : 0;
    const remainingWords = dailyGoal.remaining !== null && dailyGoal.remaining !== undefined
      ? dailyGoal.remaining
      : Math.max(0, (dailyGoal.target || 20) - (dailyGoal.practiced_today || 0));
    const ov = this.overview || {};
    const reviewPending = ov.reviewPending || 0;
    const masteredWords = ov.masteredWords || 0;
    const learningWords = ov.learningWords || 0;
    const pendingLearnWords = ov.pendingToLearnWords || 0;
    const primaryRec = this.recommendations[0] || null;
    const unlockedAchievementsCount = this.achievements.filter(a => a.unlocked).length;
    const firstName = (user.nombre || 'Estudiante').split(' ')[0];

    container.innerHTML = `
      <div class="space-y-5 animate-slide-down pb-4">

        <!-- 1. Hero Banner Táctil (Material 3 Expressive) -->
        <div class="relative overflow-hidden rounded-3xl p-6 text-white shadow-xl stagger-card stagger-1"
             style="background: linear-gradient(135deg, var(--primary) 0%, #4338ca 60%, #1e1b4b 100%);">
          <div class="relative z-10 flex flex-col gap-5">
            <div class="inline-flex flex-wrap items-center gap-2 bg-white/10 backdrop-blur-md px-3.5 py-1.5 rounded-full text-xs font-semibold text-indigo-100 border border-white/15 self-start">
              <span class="w-2 h-2 rounded-full ${streak.practiced_today ? 'bg-emerald-400' : 'bg-amber-400'} animate-pulse"></span>
              <span>${ApiClient.isAuthenticated
                ? `${this.escapeHtml(I18n.t('dashboard.current_level'))} <strong class="text-white">${this.escapeHtml(user.nivel_actual || 'A1')}</strong>`
                : this.escapeHtml(I18n.t('dashboard.guest_mode'))}</span>
              <span>•</span>
              <span>${this.escapeHtml(ApiClient.isAuthenticated
                ? (isOfflineMode
                    ? `Modo sin conexión${pendingSyncOps > 0 ? ` • ${pendingSyncOps} por sincronizar` : ''}`
                    : (streak.practiced_today ? I18n.t('dashboard.today_done') : I18n.t('dashboard.today_pending')))
                : I18n.t('dashboard.guest_cta_hint'))}</span>
            </div>

            <div>
              <h1 class="text-2xl sm:text-3xl font-black tracking-tight leading-tight text-white">
                ${this.escapeHtml(I18n.t('dashboard.greeting', { name: firstName }))}
              </h1>
              <p class="text-indigo-100 text-sm mt-2 leading-relaxed">
                ${reviewPending > 0
                  ? this.escapeHtml(I18n.t('dashboard.pending_reviews_msg', { count: reviewPending }))
                  : this.escapeHtml(I18n.t('dashboard.up_to_date_msg', { target: dailyGoal.target }))}
              </p>
            </div>

            <div class="flex flex-col sm:flex-row gap-3 pt-1">
              <a href="#practicar" class="min-h-[48px] px-6 py-3.5 bg-white text-indigo-700 hover:bg-indigo-50 font-extrabold text-sm rounded-2xl transition-all shadow-lg active:scale-95 flex items-center justify-center gap-2">
                <span>${this.escapeHtml(I18n.t('dashboard.continue_practice'))}</span>
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M14 5l7 7m0 0l-7 7m7-7H3" />
                </svg>
              </a>
              <a href="#progreso" class="min-h-[48px] px-5 py-3.5 bg-white/15 hover:bg-white/25 text-white font-bold text-sm rounded-2xl transition-all border border-white/20 flex items-center justify-center">
                ${this.escapeHtml(I18n.t('dashboard.view_progress'))}
              </a>
              ${!ApiClient.isAuthenticated ? `
                <button type="button" id="btn-dash-auth" class="min-h-[48px] px-5 py-3.5 bg-emerald-500 hover:bg-emerald-600 text-white font-bold text-sm rounded-2xl transition-all shadow-md flex items-center justify-center">
                  ${this.escapeHtml(I18n.t('dashboard.create_or_login'))}
                </button>
              ` : ''}
            </div>
          </div>
          <div class="absolute -right-12 -bottom-12 w-56 h-56 bg-indigo-400/20 rounded-full blur-3xl pointer-events-none"></div>
          <div class="absolute right-1/4 -top-12 w-40 h-40 bg-emerald-400/15 rounded-full blur-2xl pointer-events-none"></div>
        </div>

        <!-- 2. Métricas Diarias (Meta, Racha, SM-2) -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-4">

          <!-- Meta Diaria -->
          <div class="lf-dash-card rounded-3xl p-5 flex flex-col justify-between stagger-card stagger-2">
            <div>
              <div class="flex items-center justify-between mb-3">
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-lg font-bold" style="background-color: var(--surface-alt); color: var(--primary);">
                  🎯
                </div>
                <span class="text-xs font-extrabold px-2.5 py-1 rounded-full"
                      style="background-color: var(--surface-alt); color: ${dailyGoal.completed ? 'var(--success)' : 'var(--primary)'};">
                  ${dailyGoal.requires_connection ? 'Offline' : (dailyGoal.completed ? this.escapeHtml(I18n.t('dashboard.goal_reached')) : `${dailyPct}%`)}
                </span>
              </div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.daily_goal_title'))}</h3>
              <p class="text-xs mt-1" style="color: var(--text-muted);">
                ${dailyGoal.requires_connection
                  ? `Meta configurada: ${dailyGoal.target} palabras/día (conteo diario requiere conexión)`
                  : this.escapeHtml(I18n.t('dashboard.daily_goal_desc', { done: dailyGoal.practiced_today, target: dailyGoal.target }))}
              </p>
            </div>

            <div class="mt-4">
              <div class="w-full rounded-full h-2.5 overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-2.5 rounded-full progress-fill-animated" style="width: ${dailyPct}%; background-color: ${dailyGoal.completed ? 'var(--success)' : 'var(--primary)'};"></div>
              </div>
              <p class="text-[11px] mt-2 font-medium" style="color: var(--text-muted);">
                ${dailyGoal.requires_connection
                  ? `${masteredWords} dominadas • ${learningWords} en aprendizaje • ${pendingLearnWords} por aprender`
                  : this.escapeHtml(dailyGoal.completed
                    ? I18n.t('dashboard.daily_goal_completed_msg')
                    : I18n.t('dashboard.daily_goal_remaining_msg', { remaining: remainingWords }))}
              </p>
            </div>
          </div>

          <!-- Racha de Días Consecutivos -->
          <div class="lf-dash-card rounded-3xl p-5 flex flex-col justify-between stagger-card stagger-3">
            <div>
              <div class="flex items-center justify-between mb-3">
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-lg font-bold" style="background-color: var(--surface-alt);">
                  🔥
                </div>
                <span class="text-xs font-bold px-2.5 py-1 rounded-full" style="background-color: var(--surface-alt); color: var(--text-muted);">
                  ${this.escapeHtml(I18n.t('dashboard.streak_record', { days: streak.record_streak }))}
                </span>
              </div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.streak_title', { days: streak.current_streak }))}</h3>
              <p class="text-xs mt-1" style="color: var(--text-muted);">
                ${this.escapeHtml(streak.practiced_today ? I18n.t('dashboard.streak_done_msg') : I18n.t('dashboard.streak_pending_msg'))}
              </p>
            </div>
            <div class="mt-4 pt-3 flex items-center justify-between text-xs font-semibold" style="border-top: 1px solid var(--border);">
              <span style="color: var(--text-muted);">${this.escapeHtml(streak.practiced_today ? I18n.t('dashboard.streak_active_badge') : I18n.t('dashboard.streak_pending_badge'))}</span>
              <a href="#practicar" class="font-bold py-1 px-2 rounded-lg" style="color: var(--primary);">${this.escapeHtml(I18n.t('dashboard.practice_link'))}</a>
            </div>
          </div>

          <!-- Repasos Pendientes SM-2 -->
          <div class="lf-dash-card rounded-3xl p-5 flex flex-col justify-between stagger-card stagger-4">
            <div>
              <div class="flex items-center justify-between mb-3">
                <div class="w-10 h-10 rounded-xl flex items-center justify-center text-lg font-bold" style="background-color: var(--surface-alt);">
                  ⏰
                </div>
                <span class="text-xs font-extrabold px-2.5 py-1 rounded-full" style="background-color: var(--surface-alt); color: var(--primary);">
                  SM-2
                </span>
              </div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.reviews_today_title', { count: reviewPending }))}</h3>
              <p class="text-xs mt-1" style="color: var(--text-muted);">
                ${this.escapeHtml(reviewPending > 0 ? I18n.t('dashboard.reviews_today_pending') : I18n.t('dashboard.reviews_today_clear'))}
              </p>
            </div>
            <div class="mt-4 pt-3 flex items-center justify-between text-xs font-semibold" style="border-top: 1px solid var(--border);">
              <span style="color: var(--text-muted);">${this.escapeHtml(I18n.t('dashboard.mastered_count', { count: masteredWords }))}</span>
              <button type="button" id="btn-dash-review-center" class="font-bold py-1 px-2 rounded-lg" style="color: var(--primary);">${this.escapeHtml(I18n.t('dashboard.review_link'))}</button>
            </div>
          </div>

        </div>

        <!-- 3. Recomendación Pedagógica Adaptativa -->
        ${primaryRec ? `
          <div class="rounded-3xl p-6 text-white shadow-lg border stagger-card stagger-5"
               style="background: linear-gradient(135deg, #1e1b4b 0%, #312e81 100%); border-color: rgba(255,255,255,0.12);">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div class="flex items-center gap-2">
                <span class="text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full ${
                  primaryRec.priority === 'alta' ? 'bg-rose-500/25 text-rose-200 border border-rose-400/30' : 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/30'
                }">
                  ${this.escapeHtml(primaryRec.priority === 'alta' ? I18n.t('dashboard.rec_high_priority') : I18n.t('dashboard.rec_suggested'))}
                </span>
                <span class="text-xs text-slate-300">${this.escapeHtml(I18n.t('dashboard.rec_adaptive_label'))}</span>
              </div>
              <span class="text-xs font-semibold text-indigo-200">${this.escapeHtml(I18n.t('dashboard.rec_target', { count: primaryRec.suggested_count }))}</span>
            </div>

            <h3 class="text-xl font-black tracking-tight text-white mb-1.5">
              ${this.escapeHtml(primaryRec.title)}
            </h3>

            <p class="text-sm text-slate-200 leading-relaxed mb-4">
              ${this.escapeHtml(primaryRec.description)}
            </p>

            <div class="p-3 bg-white/10 rounded-2xl border border-white/10 text-xs text-indigo-100 mb-5 flex items-start gap-2">
              <span class="font-bold">${this.escapeHtml(I18n.t('dashboard.rec_reason_label'))}</span>
              <span>${this.escapeHtml(primaryRec.reason)}</span>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <a href="#practicar" class="min-h-[48px] px-6 py-3 bg-indigo-500 hover:bg-indigo-600 text-white font-bold rounded-2xl text-sm transition-all shadow-sm flex items-center justify-center">
                ${this.escapeHtml(I18n.t('dashboard.rec_start_btn'))}
              </a>
              <a href="#progreso" class="min-h-[48px] px-4 py-3 text-xs font-bold text-indigo-200 hover:text-white transition-colors flex items-center">
                ${this.escapeHtml(I18n.t('dashboard.rec_view_all'))}
              </a>
            </div>
          </div>
        ` : ''}

        <!-- 4. Logros Táctiles y Herramientas Rápidas -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">

          <div class="lg:col-span-1 lf-dash-card rounded-3xl p-5 flex flex-col justify-between stagger-card stagger-5">
            <div>
              <div class="flex items-center justify-between mb-3">
                <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.badges_title'))}</h3>
                <span class="text-xs font-extrabold px-2.5 py-1 rounded-full" style="background-color: var(--surface-alt); color: var(--primary);">
                  ${unlockedAchievementsCount} / ${this.achievements.length}
                </span>
              </div>
              <p class="text-xs mb-3" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('dashboard.badges_desc'))}</p>

              <div class="grid grid-cols-4 gap-2.5">
                ${this.achievements.slice(0, 8).map((ach, idx) => {
                  const tr = I18n.translateAchievement(ach);
                  return `
                    <button type="button"
                      class="lf-achievement-badge aspect-square min-h-[48px] rounded-2xl p-2 flex items-center justify-center text-2xl border transition-all ${
                        ach.unlocked ? '' : 'grayscale opacity-45'
                      }"
                      style="background-color: var(--surface-alt); border-color: ${ach.unlocked ? 'var(--primary)' : 'var(--border)'};"
                      data-ach-title="${this.escapeHtml(tr.title)}"
                      data-ach-desc="${this.escapeHtml(tr.desc)}"
                      data-ach-unlocked="${ach.unlocked ? '1' : '0'}"
                      aria-pressed="${idx === 0 ? 'true' : 'false'}"
                      aria-label="${this.escapeHtml(tr.title)}">
                      ${this.escapeHtml(ach.icono || '🎯')}
                    </button>
                  `;
                }).join('')}
              </div>

              <div id="achievement-detail-box" class="mt-3 p-3 rounded-2xl text-xs" style="background-color: var(--surface-alt); border: 1px solid var(--border);">
                <p id="achievement-detail-title" class="font-bold" style="color: var(--text);">Toca una insignia para ver su detalle</p>
                <p id="achievement-detail-status" class="mt-0.5" style="color: var(--text-muted);">Desbloquea logros practicando cada día.</p>
              </div>
            </div>

            <div class="mt-4 pt-3 text-right" style="border-top: 1px solid var(--border);">
              <a href="#progreso" class="text-xs font-bold" style="color: var(--primary);">
                ${this.escapeHtml(I18n.t('dashboard.badges_view_all'))}
              </a>
            </div>
          </div>

          <div class="lg:col-span-2 lf-dash-card rounded-3xl p-5 flex flex-col justify-between stagger-card stagger-6">
            <div>
              <h3 class="text-base font-extrabold mb-3" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.tools_title'))}</h3>
              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <a href="#diccionario" class="lf-dash-card-alt min-h-[48px] p-4 rounded-2xl transition-all block">
                  <div class="text-xl mb-1.5" aria-hidden="true">📖</div>
                  <h4 class="text-sm font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.tools_dict_title'))}</h4>
                  <p class="text-xs mt-1" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('dashboard.tools_dict_desc'))}</p>
                </a>

                <a href="#favoritos" class="lf-dash-card-alt min-h-[48px] p-4 rounded-2xl transition-all block">
                  <div class="text-xl mb-1.5" aria-hidden="true">⭐</div>
                  <h4 class="text-sm font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.tools_fav_title'))}</h4>
                  <p class="text-xs mt-1" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('dashboard.tools_fav_desc'))}</p>
                </a>

                <a href="#configuracion" class="lf-dash-card-alt min-h-[48px] p-4 rounded-2xl transition-all block">
                  <div class="text-xl mb-1.5" aria-hidden="true">🎨</div>
                  <h4 class="text-sm font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('dashboard.tools_settings_title'))}</h4>
                  <p class="text-xs mt-1" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('dashboard.tools_settings_desc'))}</p>
                </a>
              </div>
            </div>
          </div>

        </div>

      </div>
    `;

    container.querySelector('#btn-dash-auth')?.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'register' } }));
    });

    container.querySelector('#btn-dash-review-center')?.addEventListener('click', () => {
      window.location.hash = '#diccionario';
      setTimeout(() => document.getElementById('tab-btn-dict-review')?.click(), 60);
    });

    const detailTitle = container.querySelector('#achievement-detail-title');
    const detailStatus = container.querySelector('#achievement-detail-status');
    const achButtons = container.querySelectorAll('.lf-achievement-badge');
    achButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        achButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
        btn.setAttribute('aria-pressed', 'true');
        const title = btn.getAttribute('data-ach-title') || '';
        const desc = btn.getAttribute('data-ach-desc') || '';
        const unlocked = btn.getAttribute('data-ach-unlocked') === '1';
        if (detailTitle) detailTitle.textContent = `${title} ${unlocked ? '✅' : '🔒'}`;
        if (detailStatus) detailStatus.textContent = desc;
      });
    });
  },

  escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
};
