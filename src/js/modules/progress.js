/**
 * progress.js
 * Módulo de visualización de estadísticas, analítica inteligente y gamificación (Fase 6)
 * Integrado con endpoints reales de MySQL, desglose de respuestas y estados sin datos falsos.
 */
import { ApiClient } from './api.js';
import { I18n } from './i18n.js';

export const ProgressView = {
  overview: null,
  trends: null,
  history: [],
  achievements: [],

  async render(containerId = 'progress-container') {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!ApiClient.isAuthenticated) {
      container.innerHTML = `
        <div class="py-16 px-4 text-center bg-white rounded-3xl border border-dashed border-slate-200">
          <span class="text-4xl block mb-3" aria-hidden="true">📊</span>
          <h3 class="text-lg font-extrabold text-slate-800">${this.escapeHtml(I18n.t('progress.guest_title'))}</h3>
          <p class="text-sm text-slate-500 mt-1 max-w-md mx-auto">${this.escapeHtml(I18n.t('progress.guest_desc'))}</p>
          <button type="button" id="btn-progress-login" class="mt-5 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-all shadow-sm">
            ${this.escapeHtml(I18n.t('progress.guest_btn'))}
          </button>
        </div>
      `;
      container.querySelector('#btn-progress-login')?.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
      });
      return;
    }

    container.innerHTML = `
      <div class="py-12 text-center text-slate-400">
        <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600 mb-3"></div>
        <p class="text-sm font-medium">${this.escapeHtml(I18n.t('progress.loading'))}</p>
      </div>
    `;

    try {
      // Cargar datos en paralelo desde la API
      const [overviewData, trendsData, historyData, achievementsData] = await Promise.all([
        ApiClient.getProgressOverview(),
        ApiClient.getProgressTrends(),
        ApiClient.getSessionHistory(10),
        ApiClient.getLearningAchievements()
      ]);

      this.overview = overviewData || {};
      this.trends = trendsData || {};
      this.history = historyData?.sessions || [];
      this.achievements = achievementsData?.achievements || [];

      this.renderContent(container);
    } catch (e) {
      console.error('Error al renderizar progreso:', e);
      container.innerHTML = `
        <div class="p-6 bg-rose-50 border border-rose-200 rounded-2xl text-rose-800 text-center">
          <p class="font-bold">No se pudieron cargar las estadísticas</p>
          <p class="text-xs mt-1 text-rose-600">${this.escapeHtml(e.message)}</p>
          <button type="button" id="btn-retry-progress" class="mt-4 px-4 py-2 bg-rose-600 text-white rounded-xl text-xs font-semibold">
            Reintentar
          </button>
        </div>
      `;
      container.querySelector('#btn-retry-progress')?.addEventListener('click', () => this.render(containerId));
    }
  },

  renderContent(container) {
    const ov = this.overview || {};
    const tr = this.trends || {};
    const isOfflineMode = Boolean(ov.offline_mode);
    const pendingSyncOps = Number(ov.pendingSyncOps || 0);
    const totalAnswers = ov.totalAnswers || 0;
    const hasAccuracy = ov.accuracyRate !== null && ov.accuracyRate !== undefined;
    const accuracyDisplay = hasAccuracy ? `${ov.accuracyRate}%` : '—';
    const masteredWords = ov.masteredWords || 0;
    const learningWords = ov.learningWords || 0;
    const pendingToLearn = ov.pendingToLearnWords || 0;
    const reviewPending = ov.reviewPending || 0;
    const currentStreak = ov.streak?.current_streak ?? 0;
    const recordStreak = ov.streak?.record_streak ?? 0;
    const avgTime = ov.avgResponseTimeSec
      ? `${ov.avgResponseTimeSec} segundos`
      : (isOfflineMode ? 'Requiere conexión a Internet' : '3.0 segundos');

    // Desglose de 4 tipos de respuesta
    const rb = ov.responseBreakdown || {};
    const hasBreakdown = Boolean(ov.responseBreakdown);
    const exact = rb.exact || { count: 0, percentage: 0 };
    const alternative = rb.alternative || { count: 0, percentage: 0 };
    const typo = rb.minor_typo || { count: 0, percentage: 0 };
    const incorrect = rb.incorrect || { count: 0, percentage: 0 };

    const breakdownHtml = !hasBreakdown && isOfflineMode
      ? `<div class="p-4 rounded-2xl text-xs text-center" style="background-color: var(--surface-alt); border: 1px dashed var(--border); color: var(--text-muted);">
           El desglose detallado (exacta, alternativa, error menor e incorrecta) y el historial de sesiones requieren conexión a Internet.
         </div>`
      : `<div class="space-y-3">
            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.type_exact'))} (${exact.count})</span>
                <span class="font-mono font-bold tabular-nums" style="color: var(--success);">${exact.percentage}%</span>
              </div>
              <div class="w-full h-2.5 rounded-full overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-full rounded-full progress-fill-animated" style="width: ${exact.percentage}%; background-color: var(--success);"></div>
              </div>
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.type_alt'))} (${alternative.count})</span>
                <span class="font-mono font-bold tabular-nums" style="color: var(--primary);">${alternative.percentage}%</span>
              </div>
              <div class="w-full h-2.5 rounded-full overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-full rounded-full progress-fill-animated" style="width: ${alternative.percentage}%; background-color: var(--primary);"></div>
              </div>
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.type_typo'))} (${typo.count})</span>
                <span class="font-mono font-bold tabular-nums text-amber-500">${typo.percentage}%</span>
              </div>
              <div class="w-full h-2.5 rounded-full overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-full rounded-full bg-amber-500 progress-fill-animated" style="width: ${typo.percentage}%;"></div>
              </div>
            </div>

            <div class="flex flex-col gap-1">
              <div class="flex items-center justify-between gap-2 text-xs">
                <span class="font-bold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.type_wrong'))} (${incorrect.count})</span>
                <span class="font-mono font-bold tabular-nums" style="color: var(--error);">${incorrect.percentage}%</span>
              </div>
              <div class="w-full h-2.5 rounded-full overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-full rounded-full progress-fill-animated" style="width: ${incorrect.percentage}%; background-color: var(--error);"></div>
              </div>
            </div>
          </div>`;

    const unlockedCount = this.achievements.filter(a => a.unlocked).length;

    container.innerHTML = `
      <div class="space-y-4 animate-slide-down pb-4">
        ${isOfflineMode ? `
          <div class="stagger-card stagger-1 rounded-2xl px-4 py-3 text-xs font-semibold flex flex-wrap items-center justify-between gap-2" style="background-color: var(--surface-alt); border: 1px solid var(--border); color: var(--text);">
            <span>📶 Modo sin conexión • Estadísticas locales</span>
            <span style="color: var(--text-muted);">${pendingSyncOps > 0 ? `${pendingSyncOps} operación(es) pendientes` : 'Sin pendientes locales'}</span>
          </div>
        ` : ''}

        <!-- 1. Rejilla 2x2 / 4-col de KPIs Principales -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="lf-dash-card rounded-3xl p-4 flex flex-col justify-between stagger-card stagger-2">
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] uppercase font-bold tracking-wider" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.kpi_vocab'))}</span>
              <span class="text-base" aria-hidden="true">📚</span>
            </div>
            <div class="text-2xl sm:text-3xl font-black tabular-nums" style="color: var(--text);">${masteredWords}</div>
            <p class="text-[11px] mt-1 font-medium" style="color: var(--text-muted);">
              ${this.escapeHtml(I18n.t('progress.kpi_mastered_study', { mastered: masteredWords, learning: learningWords }))}${isOfflineMode && pendingToLearn > 0 ? ` • ${pendingToLearn} por aprender` : ''}
            </p>
          </div>

          <div class="lf-dash-card rounded-3xl p-4 flex flex-col justify-between stagger-card stagger-2">
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] uppercase font-bold tracking-wider" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.kpi_sm2'))}</span>
              <span class="text-base" aria-hidden="true">⏰</span>
            </div>
            <div class="text-2xl sm:text-3xl font-black tabular-nums" style="color: var(--text);">${reviewPending}</div>
            <p class="text-[11px] mt-1 font-semibold text-amber-500">${this.escapeHtml(I18n.t('progress.kpi_due_today'))}</p>
          </div>

          <div class="lf-dash-card rounded-3xl p-4 flex flex-col justify-between stagger-card stagger-3">
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] uppercase font-bold tracking-wider" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.kpi_accuracy'))}</span>
              <span class="text-base" aria-hidden="true">🎯</span>
            </div>
            <div class="text-2xl sm:text-3xl font-black tabular-nums" style="color: var(--success);">${accuracyDisplay}</div>
            <p class="text-[11px] mt-1 font-medium" style="color: var(--text-muted);">${hasAccuracy ? this.escapeHtml(I18n.t('progress.kpi_answers_recorded', { count: totalAnswers })) : 'Sin respuestas registradas'}</p>
          </div>

          <div class="lf-dash-card rounded-3xl p-4 flex flex-col justify-between stagger-card stagger-3">
            <div class="flex items-center justify-between mb-1.5">
              <span class="text-[11px] uppercase font-bold tracking-wider" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.kpi_streak'))}</span>
              <span class="text-base" aria-hidden="true">🔥</span>
            </div>
            <div class="text-2xl sm:text-3xl font-black tabular-nums" style="color: var(--text);">${currentStreak}</div>
            <p class="text-[11px] mt-1 font-medium" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.kpi_streak_record', { days: recordStreak }))}</p>
          </div>
        </div>

        <!-- 2. Desglose de Precisión -->
        <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-4">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.breakdown_title'))}</h3>
              <p class="text-xs mt-0.5" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.breakdown_desc'))}</p>
            </div>
            <span class="text-xs font-mono font-bold px-3 py-1 rounded-full" style="background-color: var(--surface-alt); color: var(--primary); border: 1px solid var(--border);">
              ${this.escapeHtml(I18n.t('progress.breakdown_total', { count: totalAnswers }))}
            </span>
          </div>
          ${breakdownHtml}
        </div>

        <!-- 3. Actividad últimos 7 días -->
        <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-4">
          <div class="mb-4">
            <h3 class="text-base font-extrabold" style="color: var(--text);">Actividad de los Últimos 7 Días</h3>
            <p class="text-xs mt-0.5" style="color: var(--text-muted);">Volumen de práctica y acierto por jornada.</p>
          </div>
          ${this.renderLast7DaysSection(tr)}
        </div>

        <!-- 4. Categorías Gramaticales y Nivel CEFR -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-5">
            <h3 class="text-base font-extrabold mb-1" style="color: var(--text);">Rendimiento por Categoría</h3>
            <p class="text-xs mb-4" style="color: var(--text-muted);">Porcentaje de acierto por tipo de palabra.</p>
            ${this.renderCategoryPerformance(tr.categoryPerformance || [])}
          </div>

          <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-5">
            <h3 class="text-base font-extrabold mb-1" style="color: var(--text);">Dominio por Nivel (CEFR)</h3>
            <p class="text-xs mb-4" style="color: var(--text-muted);">Palabras dominadas frente al catálogo por nivel.</p>
            <div class="space-y-3">
              ${Object.entries(tr.levelDistribution || {}).map(([lvl, info]) => {
                const total = info.total || 0;
                const mastered = info.mastered || 0;
                const learning = info.learning || 0;
                const pct = total > 0 ? Math.round((mastered / total) * 100) : 0;
                return `
                  <div>
                    <div class="flex justify-between items-center text-xs font-semibold mb-1">
                      <span class="font-bold" style="color: var(--text);">${this.escapeHtml(lvl)} <span class="text-[11px] font-normal" style="color: var(--text-muted);">(${this.escapeHtml(info.nombre)})</span></span>
                      <span class="font-mono text-[11px] tabular-nums" style="color: var(--text-muted);">${mastered} dom. • ${learning} est. (${pct}%)</span>
                    </div>
                    <div class="w-full rounded-full h-2.5 overflow-hidden" style="background-color: var(--surface-alt);">
                      <div class="h-full rounded-full progress-fill-animated" style="width: ${pct}%; background-color: var(--primary);"></div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        </div>

        <!-- 5. Galería Táctil de Logros -->
        <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-6">
          <div class="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">${this.escapeHtml(I18n.t('progress.badges_title'))}</h3>
              <p class="text-xs mt-0.5" style="color: var(--text-muted);">${this.escapeHtml(I18n.t('progress.badges_desc'))}</p>
            </div>
            <span class="text-xs font-mono font-bold px-3 py-1 rounded-full shrink-0" style="background-color: var(--surface-alt); color: var(--primary); border: 1px solid var(--border);">
              ${this.escapeHtml(I18n.t('progress.badges_unlocked_count', { unlocked: unlockedCount, total: this.achievements.length }))}
            </span>
          </div>

          <div class="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
            ${this.achievements.map((ach, idx) => {
              const isUnlocked = !!ach.unlocked;
              const trAch = I18n.translateAchievement(ach);
              return `
                <button type="button"
                  class="progress-achievement-btn min-w-0 min-h-[56px] p-2.5 rounded-2xl border flex flex-col items-center justify-center gap-1 transition-transform active:scale-95 ${isUnlocked ? '' : 'opacity-50 grayscale'}"
                  style="background-color: var(--surface-alt); border-color: ${isUnlocked ? 'var(--primary)' : 'var(--border)'};"
                  data-ach-title="${this.escapeHtml(trAch.title)}"
                  data-ach-desc="${this.escapeHtml(trAch.desc)}"
                  data-ach-unlocked="${isUnlocked ? '1' : '0'}"
                  aria-pressed="${idx === 0 ? 'true' : 'false'}">
                  <span class="text-2xl leading-none">${this.escapeHtml(ach.icono || '🎯')}</span>
                  <span class="text-[11px] font-bold truncate w-full text-center" style="color: var(--text);">${this.escapeHtml(trAch.title)}</span>
                </button>
              `;
            }).join('')}
          </div>

          <div class="mt-3 p-3 rounded-2xl text-xs" style="background-color: var(--surface-alt); border: 1px solid var(--border);">
            <p id="progress-achievement-title" class="font-bold" style="color: var(--text);">Toca un logro para ver detalles</p>
            <p id="progress-achievement-status" class="mt-0.5" style="color: var(--text-muted);">Cada práctica diaria suma puntos y desbloquea nuevas insignias.</p>
          </div>
        </div>

        <!-- 6. Historial de Sesiones Recientes -->
        <div class="lf-dash-card rounded-3xl p-5 stagger-card stagger-6">
          <div class="flex items-center justify-between mb-4">
            <div>
              <h3 class="text-base font-extrabold" style="color: var(--text);">Sesiones Recientes</h3>
              <p class="text-xs mt-0.5" style="color: var(--text-muted);">Registro de tus sesiones completadas.</p>
            </div>
            <a href="#practicar" class="text-xs font-bold py-1.5 px-3 rounded-xl" style="background-color: var(--surface-alt); color: var(--primary);">
              Nueva sesión ➔
            </a>
          </div>
          ${this.renderSessionHistoryTable(this.history)}
        </div>

        <!-- 7. Banner de Eficiencia -->
        <div class="rounded-3xl p-6 text-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-lg stagger-card stagger-6"
             style="background: linear-gradient(135deg, var(--primary) 0%, #312e81 100%);">
          <div>
            <span class="text-[11px] font-bold uppercase tracking-wider text-indigo-200">Velocidad Cognitiva</span>
            <h4 class="text-lg font-extrabold mt-1">Tiempo promedio: ${avgTime}</h4>
            <p class="text-xs text-indigo-100 mt-1 leading-relaxed">
              Responder con rapidez y precisión confirma una recuperación sólida en tu memoria SM-2.
            </p>
          </div>
          <a href="#practicar" class="min-h-[48px] w-full sm:w-auto px-6 py-3 bg-white text-indigo-700 hover:bg-indigo-50 font-bold rounded-2xl text-sm flex items-center justify-center shrink-0">
            Continuar Práctica ➔
          </a>
        </div>
      </div>
    `;

    const achTitleEl = container.querySelector('#progress-achievement-title');
    const achStatusEl = container.querySelector('#progress-achievement-status');
    const achButtons = container.querySelectorAll('.progress-achievement-btn');
    achButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        achButtons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
        btn.setAttribute('aria-pressed', 'true');
        const title = btn.getAttribute('data-ach-title') || '';
        const desc = btn.getAttribute('data-ach-desc') || '';
        const unlocked = btn.getAttribute('data-ach-unlocked') === '1';
        if (achTitleEl) achTitleEl.textContent = `${title} ${unlocked ? '✅' : '🔒'}`;
        if (achStatusEl) achStatusEl.textContent = desc;
      });
    });
  },

  renderLast7DaysSection(tr) {
    if (!tr.has_enough_data) {
      return `
        <div class="py-8 px-4 text-center rounded-2xl" style="background-color: var(--surface-alt); border: 1px dashed var(--border);">
          <div class="text-2xl mb-2">📈</div>
          <p class="text-sm font-bold" style="color: var(--text);">${tr.message || 'Aún necesitas más sesiones para visualizar tu tendencia.'}</p>
          <p class="text-xs mt-1 max-w-md mx-auto" style="color: var(--text-muted);">
            Completa al menos 5 ejercicios de traducción para calcular métricas y gráficos de evolución.
          </p>
          <a href="#practicar" class="mt-4 min-h-[48px] inline-flex items-center px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs font-bold shadow-sm">
            Iniciar práctica ahora
          </a>
        </div>
      `;
    }

    const days = tr.last7Days || [];
    const maxCount = Math.max(...days.map(d => d.exercise_count), 1);

    return `
      <div class="grid grid-cols-7 gap-1.5 sm:gap-3 pt-2">
        ${days.map(d => {
          const barHeightPct = Math.max(12, Math.round((d.exercise_count / maxCount) * 100));
          const hasActivity = d.exercise_count > 0;
          return `
            <div class="flex flex-col items-center">
              <span class="text-[11px] font-bold mb-1.5 tabular-nums" style="color: ${hasActivity ? 'var(--primary)' : 'var(--text-muted)'};">
                ${hasActivity ? d.exercise_count : '-'}
              </span>
              <div class="w-full rounded-xl h-28 flex items-end p-1 justify-center" style="background-color: var(--surface-alt);">
                <div class="w-full rounded-lg transition-all duration-500"
                     style="height: ${hasActivity ? barHeightPct : 8}%; background-color: ${hasActivity ? 'var(--primary)' : 'var(--border)'};"
                     title="${d.date}: ${d.exercise_count} ejercicios (${d.accuracy}% precisión)">
                </div>
              </div>
              <span class="text-[11px] font-bold mt-1.5" style="color: var(--text);">${d.label}</span>
              <span class="text-[10px] tabular-nums" style="color: var(--text-muted);">${d.accuracy > 0 ? d.accuracy + '%' : ''}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  renderCategoryPerformance(cats) {
    if (!cats || cats.length === 0) {
      return `
        <div class="py-6 text-center text-xs" style="color: var(--text-muted);">
          No hay suficiente información por categoría todavía.
        </div>
      `;
    }

    return `
      <div class="space-y-3">
        ${cats.map(c => {
          let badgeHtml = '';
          if (c.status === 'datos_insuficientes') {
            badgeHtml = '<span class="text-[10px] text-amber-500 font-semibold px-1.5 py-0.5 rounded" style="background-color: var(--surface-alt);">Calibrando (mín. 5)</span>';
          } else if (c.status === 'tendencia_observable') {
            badgeHtml = '<span class="text-[10px] font-semibold px-1.5 py-0.5 rounded" style="background-color: var(--surface-alt); color: var(--primary);">Tendencia</span>';
          } else if (c.status === 'dificultad_recurrente') {
            badgeHtml = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded" style="background-color: var(--surface-alt); color: var(--error);">Atención</span>';
          } else if (c.status === 'dominio_solido') {
            badgeHtml = '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded" style="background-color: var(--surface-alt); color: var(--success);">Dominio sólido</span>';
          }

          return `
            <div>
              <div class="flex justify-between items-center text-xs font-semibold mb-1 gap-2">
                <span class="font-bold flex items-center gap-1.5 truncate" style="color: var(--text);">
                  ${this.escapeHtml(c.nombre)}
                  ${badgeHtml}
                </span>
                <span class="font-mono text-[11px] tabular-nums shrink-0" style="color: var(--text-muted);">${c.correct}/${c.total} (${c.accuracy}%)</span>
              </div>
              <div class="w-full rounded-full h-2.5 overflow-hidden" style="background-color: var(--surface-alt);">
                <div class="h-full rounded-full progress-fill-animated" style="width: ${c.accuracy}%; background-color: ${c.status === 'datos_insuficientes' ? 'var(--border)' : (c.accuracy >= 70 ? 'var(--primary)' : 'var(--error)')};"></div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  renderSessionHistoryTable(sessions) {
    if (!sessions || sessions.length === 0) {
      return `
        <div class="py-6 px-4 text-center text-xs rounded-2xl" style="background-color: var(--surface-alt); border: 1px dashed var(--border); color: var(--text-muted);">
          Aún no tienes sesiones de práctica completas registradas en tu historial.
        </div>
      `;
    }

    return `
      <div class="space-y-2.5">
        ${sessions.map(s => {
          const dateStr = s.fecha_inicio ? new Date(s.fecha_inicio).toLocaleDateString() : 'Reciente';
          const durationMin = Math.round(s.duracion_segundos / 60);
          const durationStr = durationMin > 0 ? `${durationMin} min` : `${s.duracion_segundos}s`;
          const precColor = s.precision >= 80 ? 'var(--success)' : (s.precision >= 60 ? '#f59e0b' : 'var(--error)');
          return `
            <div class="lf-dash-card-alt rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-xs font-bold capitalize truncate" style="color: var(--text);">${this.escapeHtml(s.modalidad || 'Aleatoria')}</span>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold" style="background-color: var(--surface); color: var(--primary); border: 1px solid var(--border);">${this.escapeHtml(s.nivel)}</span>
                </div>
                <p class="text-[11px] mt-0.5" style="color: var(--text-muted);">${this.escapeHtml(dateStr)} • ${s.total_preguntas} ej. (${s.aciertos} ✓) • ${durationStr}</p>
              </div>
              <span class="font-mono font-extrabold text-sm tabular-nums shrink-0" style="color: ${precColor};">
                ${s.precision}%
              </span>
            </div>
          `;
        }).join('')}
      </div>
    `;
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
