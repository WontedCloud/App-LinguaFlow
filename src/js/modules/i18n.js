/**
 * i18n.js
 * Sistema centralizado de internacionalización de la interfaz (Español / Inglés).
 * Independiente de la dirección de aprendizaje (Español ↔ Inglés) y del contenido léxico original.
 */
export const I18n = {
  currentLang: 'es',
  catalogs: {},
  storageKey: 'lf_ui_lang',
  supported: ['es', 'en'],

  async init(preferredLang = null) {
    let initial = preferredLang;
    if (!initial || !this.supported.includes(initial)) {
      try {
        const stored = window.localStorage?.getItem(this.storageKey);
        if (stored && this.supported.includes(stored)) {
          initial = stored;
        }
      } catch (e) {
        // Ignorar restricciones de almacenamiento privado
      }
    }
    if (!initial || !this.supported.includes(initial)) {
      const htmlLang = document.documentElement?.getAttribute('lang') || 'es';
      initial = this.supported.includes(htmlLang) ? htmlLang : 'es';
    }

    await this.loadCatalog('es');
    if (initial !== 'es') {
      await this.loadCatalog(initial);
    }

    this.currentLang = initial;
    this.updateHtmlLang(initial);
    this.applyToDom();
    return initial;
  },

  async loadCatalog(lang) {
    if (!this.supported.includes(lang)) return null;
    if (this.catalogs[lang]) return this.catalogs[lang];

    try {
      const res = await fetch(`./assets/locales/${lang}.json`, {
        headers: { 'Accept': 'application/json' }
      });
      if (res.ok) {
        this.catalogs[lang] = await res.json();
        return this.catalogs[lang];
      }
    } catch (e) {
      console.warn(`No se pudo cargar el catálogo de idioma ${lang}:`, e);
    }
    return null;
  },

  async setLanguage(lang, { persistLocal = true, emitEvent = true } = {}) {
    const normalized = this.supported.includes(lang) ? lang : 'es';
    await this.loadCatalog(normalized);

    const changed = this.currentLang !== normalized;
    this.currentLang = normalized;
    this.updateHtmlLang(normalized);

    if (persistLocal) {
      try {
        window.localStorage?.setItem(this.storageKey, normalized);
      } catch (e) {
        // Ignorar si localStorage no está disponible
      }
    }

    this.applyToDom();

    if (emitEvent && changed) {
      window.dispatchEvent(new CustomEvent('i18n:changed', { detail: { lang: normalized } }));
    }
    return normalized;
  },

  updateHtmlLang(lang) {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('lang', lang);
    }
  },

  resolvePath(obj, dotKey) {
    if (!obj || !dotKey) return undefined;
    return dotKey.split('.').reduce((acc, part) => (acc && acc[part] !== undefined ? acc[part] : undefined), obj);
  },

  t(key, vars = {}, fallback = '') {
    const activeCatalog = this.catalogs[this.currentLang] || {};
    const fallbackCatalog = this.catalogs.es || {};

    let template = this.resolvePath(activeCatalog, key);
    if (template === undefined) {
      template = this.resolvePath(fallbackCatalog, key);
    }
    if (typeof template !== 'string') {
      template = fallback || key;
    }

    if (!vars || typeof vars !== 'object') {
      return template;
    }

    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token) => {
      return vars[token] !== undefined && vars[token] !== null ? String(vars[token]) : match;
    });
  },

  translateCategory(code, plural = false) {
    if (!code) return '';
    const clean = String(code).toLowerCase();
    const ns = plural ? 'categories_plural' : 'categories';
    return this.t(`${ns}.${clean}`, {}, code);
  },

  translateAchievement(ach) {
    if (!ach) return { title: '', desc: '' };
    const code = String(ach.codigo || '');
    const title = this.t(`achievements_catalog.${code}.title`, {}, ach.titulo || code);
    const desc = this.t(`achievements_catalog.${code}.desc`, {}, ach.descripcion || '');
    return { title, desc };
  },

  applyToDom(root = document) {
    if (!root || !root.querySelectorAll) return;

    root.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (key) {
        const val = this.t(key, {}, el.textContent);
        if (val) el.textContent = val;
      }
    });

    root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      if (key) {
        const val = this.t(key, {}, el.getAttribute('placeholder') || '');
        if (val) el.setAttribute('placeholder', val);
      }
    });

    root.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      if (key) {
        const val = this.t(key, {}, el.getAttribute('title') || '');
        if (val) el.setAttribute('title', val);
      }
    });

    root.querySelectorAll('[data-i18n-aria]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria');
      if (key) {
        const val = this.t(key, {}, el.getAttribute('aria-label') || '');
        if (val) el.setAttribute('aria-label', val);
      }
    });
  }
};
