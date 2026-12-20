/**
 * theme.js
 * Gestor centralizado de Temas Visuales de LinguaFlow (Claro, Oscuro, Neón, Océano).
 * Aplica variables CSS globales mediante el atributo data-theme en <html>,
 * persistiendo en localStorage para invitados y sincronizando con MySQL para usuarios autenticados.
 */
export const ThemeManager = {
  currentTheme: 'light',
  storageKey: 'lf_visual_theme',
  supported: ['light', 'dark', 'neon', 'ocean'],

  init(serverTheme = null) {
    let initial = serverTheme;
    if (!initial || !this.supported.includes(initial)) {
      try {
        const stored = window.localStorage?.getItem(this.storageKey);
        if (stored && this.supported.includes(stored)) {
          initial = stored;
        }
      } catch (e) {
        // Ignorar bloqueo de localStorage
      }
    }
    if (!initial || !this.supported.includes(initial)) {
      const htmlAttr = document.documentElement?.getAttribute('data-theme') || 'light';
      initial = this.supported.includes(htmlAttr) ? htmlAttr : 'light';
    }

    this.apply(initial, { persistLocal: false, emitEvent: false });
    return initial;
  },

  apply(themeName, { persistLocal = true, emitEvent = true } = {}) {
    const normalized = this.supported.includes(themeName) ? themeName : 'light';
    const changed = this.currentTheme !== normalized;
    this.currentTheme = normalized;

    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', normalized);
    }

    if (persistLocal) {
      try {
        window.localStorage?.setItem(this.storageKey, normalized);
      } catch (e) {
        // Ignorar bloqueo de localStorage
      }
    }

    this.syncSelectorCards(normalized);

    if (emitEvent && changed) {
      window.dispatchEvent(new CustomEvent('theme:changed', { detail: { theme: normalized } }));
    }
    return normalized;
  },

  syncSelectorCards(activeTheme = this.currentTheme) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
      const val = btn.getAttribute('data-theme-choice');
      const isSelected = val === activeTheme;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.classList.toggle('ring-2', isSelected);
      btn.classList.toggle('ring-indigo-500', isSelected);
      btn.classList.toggle('border-indigo-500', isSelected);
    });
    const hiddenInput = document.getElementById('setting-theme');
    if (hiddenInput) {
      hiddenInput.value = activeTheme;
    }
  }
};
