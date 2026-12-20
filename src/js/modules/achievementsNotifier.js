/**
 * achievementsNotifier.js
 * Cola visual y persistente de notificaciones animadas de logros desbloqueados (Fase 9).
 *
 * Garantías:
 * 1. Muestra animación moderada de celebración (respetando prefers-reduced-motion), insignia, título, descripción y felicitación.
 * 2. No interrumpe el foco de escritura durante sesiones de práctica.
 * 3. Confirma al backend (POST /api/learning/achievements/ack) ÚNICAMENTE después de haber presentado la notificación en el DOM.
 * 4. Evita notificaciones duplicadas en memoria y entre sesiones.
 */
import { ApiClient } from './api.js';
import { I18n } from './i18n.js';

export const AchievementsNotifier = {
  queue: [],
  displayedCodes: new Set(),
  queuedCodes: new Set(),
  isShowing: false,
  containerId: 'lf-achievement-toast-host',

  resetSessionMemory() {
    this.queue = [];
    this.displayedCodes.clear();
    this.queuedCodes.clear();
    this.isShowing = false;
    const host = typeof document !== 'undefined' ? document.getElementById(this.containerId) : null;
    if (host) host.innerHTML = '';
  },

  ensureHost() {
    if (typeof document === 'undefined') return null;
    let host = document.getElementById(this.containerId);
    if (!host) {
      host = document.createElement('div');
      host.id = this.containerId;
      host.className = 'fixed lf-toast-host z-50 flex flex-col gap-3 max-w-sm w-[calc(100vw-2rem)] pointer-events-none';
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    return host;
  },

  async syncPendingFromServer() {
    if (!ApiClient.isAuthenticated) return [];
    try {
      const res = await ApiClient.getPendingAchievements();
      const pending = Array.isArray(res?.pending_achievements) ? res.pending_achievements : [];
      if (pending.length > 0) {
        this.enqueue(pending);
      }
      return pending;
    } catch (e) {
      return [];
    }
  },

  enqueue(achievements = []) {
    if (!Array.isArray(achievements) || achievements.length === 0) return;

    achievements.forEach((ach) => {
      const code = String(ach?.codigo || '').trim();
      if (!code) return;
      if (this.displayedCodes.has(code) || this.queuedCodes.has(code)) return;

      this.queuedCodes.add(code);
      this.queue.push(ach);
    });

    if (!this.isShowing) {
      this.processNext();
    }
  },

  async processNext() {
    if (this.queue.length === 0) {
      this.isShowing = false;
      return;
    }

    const host = this.ensureHost();
    if (!host) {
      this.isShowing = false;
      return;
    }

    this.isShowing = true;
    const current = this.queue.shift();
    const code = String(current.codigo || '');

    const { title, desc } = I18n.translateAchievement(current);
    const icon = this.escapeHtml(current.icono || '🏆');

    const card = document.createElement('div');
    card.setAttribute('role', 'status');
    card.setAttribute('data-achievement-code', code);
    card.className = 'pointer-events-auto relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-950 via-indigo-900 to-slate-900 text-white p-4 shadow-2xl border border-amber-400/40 animate-achievement-unlock';

    card.innerHTML = `
      <div class="flex items-start gap-3.5">
        <div class="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-2xl shrink-0">
          <span class="animate-trophy-shine" aria-hidden="true">${icon}</span>
        </div>
        <div class="flex-1 min-w-0">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-extrabold uppercase tracking-widest text-amber-300 bg-amber-400/15 px-2 py-0.5 rounded-full">
              ✨ ${this.escapeHtml(I18n.t('achievements_toast.badge_unlocked', {}, '¡Logro Desbloqueado!'))}
            </span>
            <button type="button" class="btn-dismiss-ach text-indigo-200 hover:text-white text-xs font-bold px-1.5 py-0.5 rounded" aria-label="${this.escapeHtml(I18n.t('achievements_toast.dismiss', {}, 'Continuar'))}">
              ✕
            </button>
          </div>
          <h4 class="text-sm font-extrabold text-white mt-1.5 truncate">${this.escapeHtml(title)}</h4>
          <p class="text-xs text-indigo-100 mt-0.5 leading-relaxed">${this.escapeHtml(desc)}</p>
          <p class="text-[11px] font-semibold text-emerald-300 mt-2">
            🎉 ${this.escapeHtml(I18n.t('achievements_toast.congrats', {}, '¡Felicitaciones por tu avance constante en LinguaFlow!'))}
          </p>
        </div>
      </div>
    `;

    host.appendChild(card);
    this.displayedCodes.add(code);
    this.queuedCodes.delete(code);

    // Confirmar al backend ÚNICAMENTE después de que la tarjeta ya se presentó en el DOM
    if (ApiClient.isAuthenticated && code) {
      try {
        await ApiClient.acknowledgeAchievements([code]);
      } catch (e) {
        // Si fallara la red al confirmar, quedará pendiente en MySQL para recuperarse de forma segura en la siguiente carga
      }
    }

    let closed = false;
    const closeCard = () => {
      if (closed) return;
      closed = true;
      card.remove();
      setTimeout(() => this.processNext(), 220);
    };

    card.querySelector('.btn-dismiss-ach')?.addEventListener('click', closeCard);
    setTimeout(closeCard, 5600);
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
