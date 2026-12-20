/**
 * dictionaryView.js
 * Espacio Personal de Diccionario y Repaso de LinguaFlow (Fase 9):
 *  A. Explorar catálogo completo en MySQL (2.228 entradas, búsqueda exacta/lema/flexión/parcial, filtros, ordenación y paginación sin duplicados).
 *  B. Mi Diccionario Personal (4 categorías: Dominadas, En aprendizaje, Por reforzar, Por aprender; precisión individual verificada y "Datos insuficientes" < 3 intentos).
 *  C. Centro de Repaso Personalizado (filtros por conjunto de dificultad, nivel CEFR confirmado, categoría gramatical, dirección y cantidad con previsualización en vivo).
 */
import { ApiClient } from './api.js';
import { AudioPlayer } from './audio.js';
import { GrammarCardRenderer } from './grammarCard.js';
import { I18n } from './i18n.js';
import { UiFeedback } from '../utils/uiFeedback.js';

export const DictionaryView = {
  activeTab: 'explore', // 'explore' | 'personal' | 'review'
  initialized: false,

  exploreState: {
    q: '',
    lang: 'all',
    level: 'all',
    category: 'all',
    sort: 'relevance',
    page: 1,
    perPage: 20,
    items: [],
    seenIds: new Set(),
    total: 0,
    hasMore: false,
    loading: false,
    catalogTotals: null,
    wordCache: new Map()
  },

  personalState: {
    state: 'all',
    lang: 'all',
    level: 'all',
    category: 'all',
    sort: 'recent',
    q: '',
    page: 1,
    perPage: 20,
    items: [],
    summary: { total: 0, dominadas: 0, en_aprendizaje: 0, por_reforzar: 0, por_aprender: 0 },
    pagination: null,
    loading: false
  },

  reviewState: {
    set: 'all_pending',
    level: 'all',
    category: 'all',
    direction: 'random',
    quantityPreset: '10',
    customQuantity: 15,
    preview: null,
    loading: false
  },

  init() {
    if (this.initialized) return;
    this.initialized = true;
    this.bindEvents();
  },

  bindEvents() {
    // 1. Pestañas de los 3 espacios internos
    document.querySelectorAll('.dict-space-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetTab = btn.getAttribute('data-dict-tab') || 'explore';
        this.switchTab(targetTab);
      });
    });

    // 2. Filtros de Explorar Catálogo
    let debounceTimer = null;
    const searchInput = document.getElementById('dict-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          this.exploreState.q = searchInput.value.trim();
          this.loadExploreCatalog(true);
        }, 240);
      });
    }

    const bindExploreSelect = (id, key, transform = (v) => v) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', () => {
          this.exploreState[key] = transform(el.value);
          this.loadExploreCatalog(true);
        });
      }
    };

    bindExploreSelect('dict-lang-filter', 'lang');
    bindExploreSelect('dict-level-filter', 'level');
    bindExploreSelect('dict-category-filter', 'category');
    bindExploreSelect('dict-sort-filter', 'sort');
    bindExploreSelect('dict-perpage-filter', 'perPage', (v) => parseInt(v, 10) || 20);

    document.getElementById('btn-dict-load-more')?.addEventListener('click', () => {
      if (!this.exploreState.loading && this.exploreState.hasMore) {
        this.exploreState.page += 1;
        this.loadExploreCatalog(false);
      }
    });

    // 3. Modal de Ficha Gramatical Completa
    const cardModal = document.getElementById('dict-card-modal');
    const cardModalDialog = document.getElementById('dict-card-modal-dialog');
    document.getElementById('btn-close-dict-card-modal')?.addEventListener('click', () => this.closeWordModal());
    cardModalDialog?.addEventListener('click', (e) => e.stopPropagation());
    cardModal?.addEventListener('click', (e) => {
      if (e.target === cardModal) this.closeWordModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && cardModal && !cardModal.classList.contains('hidden')) {
        this.closeWordModal();
      }
    });

    // 4. Re-renderizar en cambio de idioma de interfaz
    window.addEventListener('i18n:changed', () => {
      const dictView = document.getElementById('view-diccionario');
      if (dictView && !dictView.classList.contains('hidden')) {
        this.renderActiveTab();
      }
    });
  },

  switchTab(tabName) {
    const valid = ['explore', 'personal', 'review'];
    this.activeTab = valid.includes(tabName) ? tabName : 'explore';

    document.querySelectorAll('.dict-space-tab').forEach((btn) => {
      const isSelected = btn.getAttribute('data-dict-tab') === this.activeTab;
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      if (isSelected) {
        btn.classList.add('bg-indigo-600', 'text-white', 'shadow-xs');
        btn.classList.remove('text-slate-600', 'hover:bg-slate-50');
      } else {
        btn.classList.remove('bg-indigo-600', 'text-white', 'shadow-xs');
        btn.classList.add('text-slate-600', 'hover:bg-slate-50');
      }
    });

    const panels = {
      explore: document.getElementById('dict-panel-explore'),
      personal: document.getElementById('dict-panel-personal'),
      review: document.getElementById('dict-panel-review')
    };

    Object.entries(panels).forEach(([key, panel]) => {
      if (panel) {
        panel.classList.toggle('hidden', key !== this.activeTab);
      }
    });

    this.renderActiveTab();
  },

  async renderActiveTab() {
    this.init();
    if (this.activeTab === 'explore') {
      await this.loadExploreCatalog(true);
      if (ApiClient.isAuthenticated) {
        this.refreshPersonalBadgeSilently();
      }
    } else if (this.activeTab === 'personal') {
      await this.loadPersonalDictionary(true);
    } else if (this.activeTab === 'review') {
      await this.renderReviewCenter();
    }
  },

  async refreshPersonalBadgeSilently() {
    try {
      const data = await ApiClient.getPersonalDictionary({ page: 1, perPage: 5 });
      const total = Number(data?.summary?.total || 0);
      const pill = document.getElementById('dict-personal-total-pill');
      if (pill) {
        pill.textContent = String(total);
        pill.classList.toggle('hidden', total === 0);
      }
    } catch (e) {
      // Silencioso
    }
  },

  // ===========================================================================
  // ESPACIO A: EXPLORAR CATÁLOGO COMPLETO
  // ===========================================================================
  async loadExploreCatalog(reset = true) {
    const container = document.getElementById('dict-results-container');
    const counterEl = document.getElementById('dict-showing-counter');
    const pageIndEl = document.getElementById('dict-page-indicator');
    const paginationBar = document.getElementById('dict-pagination-bar');
    const btnLoadMore = document.getElementById('btn-dict-load-more');
    if (!container) return;

    if (reset) {
      this.exploreState.page = 1;
      this.exploreState.items = [];
      this.exploreState.seenIds.clear();
      container.innerHTML = `
        <div class="col-span-full py-10 text-center text-slate-400">
          <div class="inline-block animate-spin rounded-full h-7 w-7 border-b-2 border-indigo-600 mb-2"></div>
        </div>
      `;
    } else if (btnLoadMore) {
      btnLoadMore.disabled = true;
      btnLoadMore.textContent = I18n.t('dictionary.loading_more');
    }

    this.exploreState.loading = true;

    try {
      const res = await ApiClient.browseCatalog({
        q: this.exploreState.q,
        category: this.exploreState.category,
        level: this.exploreState.level,
        lang: this.exploreState.lang,
        sort: this.exploreState.sort,
        page: this.exploreState.page,
        perPage: this.exploreState.perPage
      });

      const incoming = Array.isArray(res?.items) ? res.items : [];
      const pag = res?.pagination || { total: incoming.length, has_more: false, page: 1, total_pages: 1 };

      if (res?.catalog_totals) {
        this.exploreState.catalogTotals = res.catalog_totals;
        const globalBadge = document.getElementById('dict-catalog-global-badge');
        if (globalBadge) {
          globalBadge.textContent = I18n.t('dictionary.catalog_db_badge', {
            total: Number(res.catalog_totals.total).toLocaleString(),
            es: Number(res.catalog_totals.es).toLocaleString(),
            en: Number(res.catalog_totals.en).toLocaleString()
          });
        }
      }

      if (reset) {
        container.innerHTML = '';
      }

      const freshItems = [];
      incoming.forEach((w) => {
        const wid = Number(w.id);
        if (!wid || !this.exploreState.seenIds.has(wid)) {
          if (wid) {
            this.exploreState.seenIds.add(wid);
            this.exploreState.wordCache.set(wid, w);
          }
          this.exploreState.items.push(w);
          freshItems.push(w);
        }
      });

      this.exploreState.total = Number(pag.total || 0);
      this.exploreState.hasMore = Boolean(pag.has_more);

      const shownCount = this.exploreState.items.length;
      if (counterEl) {
        counterEl.textContent = I18n.t('dictionary.counter_showing', {
          shown: shownCount.toLocaleString(),
          total: this.exploreState.total.toLocaleString()
        });
      }
      if (pageIndEl) {
        pageIndEl.textContent = `${pag.page || 1} / ${pag.total_pages || 1}`;
      }

      if (this.exploreState.items.length === 0) {
        const externalBtnHtml = this.exploreState.q
          ? `<button type="button" id="btn-dict-ext-lookup" class="mt-4 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs rounded-xl transition-all shadow-xs">${this.escapeHtml(I18n.t('dictionary.btn_external_lookup'))}</button>`
          : '';
        container.innerHTML = `
          <div class="col-span-full py-12 px-4 text-center text-slate-500 bg-white rounded-2xl border border-dashed border-slate-200">
            <p class="font-bold text-slate-700">${this.escapeHtml(I18n.t('dictionary.no_results_title'))}</p>
            <p class="text-xs text-slate-500 mt-1">${this.escapeHtml(I18n.t('dictionary.no_results_desc'))}</p>
            ${externalBtnHtml}
          </div>
        `;
        document.getElementById('btn-dict-ext-lookup')?.addEventListener('click', async () => {
          const extWord = await ApiClient.lookupWord(this.exploreState.q);
          if (extWord) {
            this.openWordModal(extWord);
          } else {
            UiFeedback.toast(I18n.t('dictionary.no_results_title'), 'warning');
          }
        });
        paginationBar?.classList.add('hidden');
        return;
      }

      const fragmentHtml = freshItems.map((w) => this.renderCompactCatalogCard(w)).join('');
      container.insertAdjacentHTML('beforeend', fragmentHtml);
      this.attachCatalogCardEvents(container);

      if (paginationBar && btnLoadMore) {
        if (this.exploreState.hasMore) {
          paginationBar.classList.remove('hidden');
          btnLoadMore.disabled = false;
          btnLoadMore.textContent = I18n.t('dictionary.btn_load_more');
        } else {
          paginationBar.classList.add('hidden');
        }
      }
    } catch (err) {
      console.error('Error explorando catálogo:', err);
    } finally {
      this.exploreState.loading = false;
    }
  },

  renderCompactCatalogCard(word) {
    const lang = (word.idioma || 'en') === 'es' ? 'es' : 'en';
    const catCode = (word.categoria_codigo || 'noun').toLowerCase();
    const catLabel = I18n.currentLang === 'en'
      ? (word.categoria_nombre_en || I18n.translateCategory(catCode))
      : (word.categoria_nombre || I18n.translateCategory(catCode));
    const isPend = word.estado_nivel === 'pendiente_clasificacion' || word.nivel_codigo === 'PEND';
    const cefrLabel = isPend ? I18n.t('grammar.pending_cefr') : (word.nivel_codigo || 'A1');

    const primaryTr = word.traducciones?.[0]?.termino || word.traduccion || '';
    const extraTrCount = Math.max(0, (word.traducciones?.length || 0) - 1);
    const defText = word.acepciones?.[0]?.definicion || word.definicion || '';
    const inPersonal = Boolean(word.en_diccionario_personal);
    const hasAudioUrl = typeof word.audio_url === 'string' && word.audio_url.startsWith('https://');
    const lemmaRes = word.resolucion_lema || null;

    return `
      <article class="bg-white rounded-2xl p-4 border border-slate-200/85 shadow-xs hover:shadow-md transition-all flex flex-col justify-between gap-3" data-catalog-word-id="${Number(word.id)}">
        <div>
          ${lemmaRes ? `
            <div class="mb-2 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
              «<span class="font-semibold">${this.escapeHtml(lemmaRes.termino_buscado || '')}</span>» → <strong>${this.escapeHtml(word.termino)}</strong>
            </div>
          ` : ''}

          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h3 class="text-lg font-extrabold text-slate-800 truncate">${this.escapeHtml(word.termino)}</h3>
                <button type="button" class="btn-cat-speak min-w-[44px] min-h-[44px] p-2 rounded-full text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 transition-colors shrink-0 inline-flex items-center justify-center"
                  data-term="${this.escapeHtml(word.termino)}"
                  data-lang="${lang}"
                  data-audio="${hasAudioUrl ? this.escapeHtml(word.audio_url) : ''}"
                  aria-label="${this.escapeHtml(I18n.t('practice.listen_aria'))}">
                  🔊
                </button>
              </div>
              ${primaryTr ? `
                <p class="text-sm font-bold text-indigo-600 mt-0.5 truncate">
                  → ${this.escapeHtml(primaryTr)}${extraTrCount > 0 ? ` <span class="text-[11px] font-medium text-slate-400">(+${extraTrCount})</span>` : ''}
                </p>
              ` : ''}
            </div>

            <div class="flex flex-col items-end gap-1 shrink-0">
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${lang === 'es' ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-sky-50 text-sky-800 border border-sky-200'}">
                ${lang.toUpperCase()}
              </span>
              <span class="text-[10px] font-bold px-2 py-0.5 rounded-full ${isPend ? 'bg-slate-100 text-slate-600 border border-slate-300' : GrammarCardRenderer.getCefrClass(cefrLabel)}">
                ${this.escapeHtml(cefrLabel)}
              </span>
            </div>
          </div>

          <div class="mt-2 flex flex-wrap items-center gap-1.5">
            <span class="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full ${GrammarCardRenderer.getBadgeClass(catCode)}">
              ${this.escapeHtml(catLabel)}
            </span>
            ${word.pronunciacion_ipa ? `<span class="text-[11px] font-mono text-slate-500 bg-slate-50 px-1.5 py-0.5 rounded">${this.escapeHtml(word.pronunciacion_ipa)}</span>` : ''}
          </div>

          ${defText ? `
            <p class="text-xs text-slate-500 mt-2.5 line-clamp-2 leading-relaxed">${this.escapeHtml(defText)}</p>
          ` : ''}
        </div>

        <div class="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
          <button type="button" class="btn-open-full-card min-h-[44px] px-2 font-bold text-indigo-600 hover:text-indigo-800 transition-colors inline-flex items-center" data-word-id="${Number(word.id)}">
            ${this.escapeHtml(I18n.t('dictionary.btn_view_card'))}
          </button>

          <div class="flex items-center gap-2">
            <button type="button" class="btn-practice-single min-h-[44px] px-3 py-2 rounded-xl bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 font-semibold transition-colors" data-word-id="${Number(word.id)}">
              ▶ ${this.escapeHtml(I18n.t('dictionary.btn_practice_word'))}
            </button>
            <button type="button" class="btn-save-personal min-w-[44px] min-h-[44px] px-3 py-2 rounded-xl border font-semibold transition-colors ${
              inPersonal
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                : 'bg-white border-slate-200 hover:border-indigo-300 text-slate-600 hover:text-indigo-700'
            }" data-word-id="${Number(word.id)}" data-saved="${inPersonal ? '1' : '0'}" title="${this.escapeHtml(inPersonal ? I18n.t('dictionary.btn_saved_personal') : I18n.t('dictionary.btn_save_personal'))}">
              ${inPersonal ? '✓' : '+'}
            </button>
          </div>
        </div>
      </article>
    `;
  },

  attachCatalogCardEvents(container) {
    container.querySelectorAll('.btn-cat-speak:not([data-bound])').forEach((btn) => {
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const term = btn.getAttribute('data-term') || '';
        const lang = btn.getAttribute('data-lang') || 'en';
        const audio = btn.getAttribute('data-audio') || null;
        AudioPlayer.play(audio, term, lang, null, { audioLang: lang });
      });
    });

    container.querySelectorAll('.btn-open-full-card:not([data-bound])').forEach((btn) => {
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', async () => {
        const wordId = Number(btn.getAttribute('data-word-id'));
        await this.openWordModalById(wordId);
      });
    });

    container.querySelectorAll('.btn-practice-single:not([data-bound])').forEach((btn) => {
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', () => {
        const wordId = Number(btn.getAttribute('data-word-id'));
        window.dispatchEvent(new CustomEvent('dictionary:practice-word', { detail: { wordId } }));
      });
    });

    container.querySelectorAll('.btn-save-personal:not([data-bound])').forEach((btn) => {
      btn.setAttribute('data-bound', '1');
      btn.addEventListener('click', async () => {
        if (!ApiClient.isAuthenticated) {
          UiFeedback.toast(I18n.t('dictionary.login_to_save_personal'), 'info');
          window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
          return;
        }
        const wordId = Number(btn.getAttribute('data-word-id'));
        const isSaved = btn.getAttribute('data-saved') === '1';
        try {
          if (isSaved) {
            await ApiClient.removePersonalWord(wordId);
            btn.setAttribute('data-saved', '0');
            btn.textContent = '+';
            btn.className = 'btn-save-personal px-2.5 py-1 rounded-lg border font-semibold transition-colors bg-white border-slate-200 hover:border-indigo-300 text-slate-600 hover:text-indigo-700';
            UiFeedback.toast(I18n.t('dictionary.removed_personal_toast'), 'info');
          } else {
            await ApiClient.savePersonalWord(wordId);
            btn.setAttribute('data-saved', '1');
            btn.textContent = '✓';
            btn.className = 'btn-save-personal px-2.5 py-1 rounded-lg border font-semibold transition-colors bg-emerald-50 border-emerald-200 text-emerald-700';
            UiFeedback.toast(I18n.t('dictionary.saved_personal_toast'), 'success');
          }
          this.refreshPersonalBadgeSilently();
        } catch (err) {
          UiFeedback.toast(err.message, 'error');
        }
      });
    });
  },

  // ===========================================================================
  // ESPACIO B: MI DICCIONARIO PERSONAL (4 CATEGORÍAS)
  // ===========================================================================
  async loadPersonalDictionary(resetPage = true) {
    const host = document.getElementById('personal-dict-container');
    if (!host) return;

    if (!ApiClient.isAuthenticated) {
      host.innerHTML = `
        <div class="py-16 px-4 text-center bg-white rounded-3xl border border-dashed border-slate-200">
          <span class="text-4xl block mb-3" aria-hidden="true">📘</span>
          <h3 class="text-lg font-extrabold text-slate-800">${this.escapeHtml(I18n.t('personal_dict.guest_title'))}</h3>
          <p class="text-sm text-slate-500 mt-1 max-w-lg mx-auto">${this.escapeHtml(I18n.t('personal_dict.guest_desc'))}</p>
          <button type="button" id="btn-personal-dict-login" class="mt-5 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-all shadow-sm">
            ${this.escapeHtml(I18n.t('personal_dict.guest_btn'))}
          </button>
        </div>
      `;
      document.getElementById('btn-personal-dict-login')?.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
      });
      return;
    }

    if (resetPage) {
      this.personalState.page = 1;
      this.personalState.items = [];
    }

    try {
      const res = await ApiClient.getPersonalDictionary({
        state: this.personalState.state,
        lang: this.personalState.lang,
        level: this.personalState.level,
        category: this.personalState.category,
        sort: this.personalState.sort,
        q: this.personalState.q,
        page: this.personalState.page,
        perPage: this.personalState.perPage
      });

      this.personalState.summary = res?.summary || { total: 0, dominadas: 0, en_aprendizaje: 0, por_reforzar: 0, por_aprender: 0 };
      this.personalState.pagination = res?.pagination || { total: 0, has_more: false };

      const pill = document.getElementById('dict-personal-total-pill');
      if (pill) {
        pill.textContent = String(this.personalState.summary.total || 0);
        pill.classList.toggle('hidden', (this.personalState.summary.total || 0) === 0);
      }

      if (resetPage) {
        this.personalState.items = res?.items || [];
      } else {
        this.personalState.items = [...this.personalState.items, ...(res?.items || [])];
      }

      this.renderPersonalDictionaryUI(host);
    } catch (err) {
      console.error('Error cargando diccionario personal:', err);
    }
  },

  renderPersonalDictionaryUI(host) {
    const s = this.personalState.summary;
    const st = this.personalState;
    const pag = st.pagination || { total: 0, has_more: false };

    const stateCards = [
      { key: 'all', label: I18n.t('personal_dict.cat_all'), count: s.total || 0, color: 'indigo' },
      { key: 'dominadas', label: I18n.t('personal_dict.cat_dominadas'), count: s.dominadas || 0, color: 'emerald' },
      { key: 'en_aprendizaje', label: I18n.t('personal_dict.cat_en_aprendizaje'), count: s.en_aprendizaje || 0, color: 'sky' },
      { key: 'por_reforzar', label: I18n.t('personal_dict.cat_por_reforzar'), count: s.por_reforzar || 0, color: 'rose' },
      { key: 'por_aprender', label: I18n.t('personal_dict.cat_por_aprender'), count: s.por_aprender || 0, color: 'amber' }
    ];

    host.innerHTML = `
      <div class="space-y-5">
        <!-- 4 Categorías + Total -->
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-3">
          ${stateCards.map((c) => {
            const active = st.state === c.key;
            return `
              <button type="button" data-personal-state="${c.key}" class="btn-personal-state-filter text-left p-3.5 rounded-2xl border transition-all ${
                active
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200/85 hover:border-indigo-300'
              }">
                <div class="text-2xl font-extrabold leading-none">${c.count}</div>
                <div class="text-xs font-bold mt-1.5 ${active ? 'text-indigo-100' : 'text-slate-500'}">${this.escapeHtml(c.label)}</div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Controles de filtro y ordenación del Diccionario Personal -->
        <div class="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div class="lg:col-span-2">
              <input type="text" id="personal-dict-q" value="${this.escapeHtml(st.q)}" placeholder="${this.escapeHtml(I18n.t('personal_dict.search_placeholder'))}"
                class="w-full px-3.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>

            <select id="personal-dict-lang" class="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <option value="all" ${st.lang === 'all' ? 'selected' : ''}>${this.escapeHtml(I18n.t('dictionary.lang_all'))}</option>
              <option value="es" ${st.lang === 'es' ? 'selected' : ''}>ES</option>
              <option value="en" ${st.lang === 'en' ? 'selected' : ''}>EN</option>
            </select>

            <select id="personal-dict-level" class="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <option value="all" ${st.level === 'all' ? 'selected' : ''}>${this.escapeHtml(I18n.t('dictionary.level_all'))}</option>
              ${['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => `<option value="${l}" ${st.level === l ? 'selected' : ''}>${l}</option>`).join('')}
            </select>

            <select id="personal-dict-sort" class="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <option value="recent" ${st.sort === 'recent' ? 'selected' : ''}>${this.escapeHtml(I18n.t('personal_dict.sort_recent'))}</option>
              <option value="difficulty" ${st.sort === 'difficulty' ? 'selected' : ''}>${this.escapeHtml(I18n.t('personal_dict.sort_difficulty'))}</option>
              <option value="lowest_accuracy" ${st.sort === 'lowest_accuracy' ? 'selected' : ''}>${this.escapeHtml(I18n.t('personal_dict.sort_lowest_accuracy'))}</option>
              <option value="most_errors" ${st.sort === 'most_errors' ? 'selected' : ''}>${this.escapeHtml(I18n.t('personal_dict.sort_most_errors'))}</option>
              <option value="overdue" ${st.sort === 'overdue' ? 'selected' : ''}>${this.escapeHtml(I18n.t('personal_dict.sort_overdue'))}</option>
            </select>
          </div>
        </div>

        <!-- Lista de tarjetas compactas personales -->
        ${st.items.length === 0 ? `
          <div class="py-14 px-4 text-center bg-white rounded-2xl border border-dashed border-slate-200">
            <p class="font-bold text-slate-700">${this.escapeHtml(I18n.t('personal_dict.empty_title'))}</p>
            <p class="text-xs text-slate-500 mt-1 max-w-md mx-auto">${this.escapeHtml(I18n.t('personal_dict.empty_desc'))}</p>
            <button type="button" id="btn-personal-go-explore" class="mt-4 px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs rounded-xl">
              ${this.escapeHtml(I18n.t('personal_dict.explore_cta'))}
            </button>
          </div>
        ` : `
          <div id="personal-cards-grid" class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${st.items.map((item) => this.renderPersonalWordCard(item)).join('')}
          </div>
          ${pag.has_more ? `
            <div class="text-center pt-2">
              <button type="button" id="btn-personal-load-more" class="px-6 py-2.5 bg-white hover:bg-indigo-50 text-indigo-700 font-bold text-xs rounded-xl border border-indigo-200">
                ${this.escapeHtml(I18n.t('dictionary.btn_load_more'))}
              </button>
            </div>
          ` : ''}
        `}
      </div>
    `;

    host.querySelectorAll('.btn-personal-state-filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.personalState.state = btn.getAttribute('data-personal-state') || 'all';
        this.loadPersonalDictionary(true);
      });
    });

    const qInput = host.querySelector('#personal-dict-q');
    let pTimer = null;
    qInput?.addEventListener('input', () => {
      clearTimeout(pTimer);
      pTimer = setTimeout(() => {
        this.personalState.q = qInput.value.trim();
        this.loadPersonalDictionary(true);
      }, 250);
    });

    host.querySelector('#personal-dict-lang')?.addEventListener('change', (e) => {
      this.personalState.lang = e.target.value;
      this.loadPersonalDictionary(true);
    });
    host.querySelector('#personal-dict-level')?.addEventListener('change', (e) => {
      this.personalState.level = e.target.value;
      this.loadPersonalDictionary(true);
    });
    host.querySelector('#personal-dict-sort')?.addEventListener('change', (e) => {
      this.personalState.sort = e.target.value;
      this.loadPersonalDictionary(true);
    });

    host.querySelector('#btn-personal-go-explore')?.addEventListener('click', () => this.switchTab('explore'));
    host.querySelector('#btn-personal-load-more')?.addEventListener('click', () => {
      this.personalState.page += 1;
      this.loadPersonalDictionary(false);
    });

    this.attachCatalogCardEvents(host);
  },

  renderPersonalWordCard(item) {
    const stateStyles = {
      dominadas: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      en_aprendizaje: 'bg-sky-50 text-sky-700 border-sky-200',
      por_reforzar: 'bg-rose-50 text-rose-700 border-rose-200',
      por_aprender: 'bg-amber-50 text-amber-800 border-amber-200'
    };
    const stateLabel = I18n.t(`personal_dict.cat_${item.estado_personal}`);
    const catCode = (item.categoria_codigo || 'noun').toLowerCase();
    const catLabel = I18n.currentLang === 'en'
      ? (item.categoria_nombre_en || I18n.translateCategory(catCode))
      : (item.categoria_nombre || I18n.translateCategory(catCode));

    const accuracyText = item.has_sufficient_data
      ? I18n.t('personal_dict.accuracy_badge', { pct: item.accuracy })
      : I18n.t('personal_dict.insufficient_data');

    const lastRev = item.ultimo_repaso
      ? I18n.t('personal_dict.last_review', { date: new Date(item.ultimo_repaso).toLocaleDateString() })
      : I18n.t('personal_dict.no_review_yet');
    const nextRev = item.proximo_repaso
      ? I18n.t('personal_dict.next_review', { date: new Date(item.proximo_repaso).toLocaleDateString() })
      : '';

    const hasAudioUrl = typeof item.audio_url === 'string' && item.audio_url.startsWith('https://');

    return `
      <article class="bg-white rounded-2xl p-4 border border-slate-200/85 shadow-xs flex flex-col justify-between gap-3">
        <div>
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h4 class="text-lg font-extrabold text-slate-800 truncate">${this.escapeHtml(item.termino)}</h4>
                <button type="button" class="btn-cat-speak p-1 rounded-full text-slate-400 hover:text-indigo-600"
                  data-term="${this.escapeHtml(item.termino)}"
                  data-lang="${this.escapeHtml(item.idioma)}"
                  data-audio="${hasAudioUrl ? this.escapeHtml(item.audio_url) : ''}">
                  🔊
                </button>
              </div>
              <p class="text-sm font-bold text-indigo-600 truncate">→ ${this.escapeHtml(item.traduccion_principal || '—')}</p>
            </div>

            <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border shrink-0 ${stateStyles[item.estado_personal] || stateStyles.en_aprendizaje}">
              ${this.escapeHtml(stateLabel)}
            </span>
          </div>

          <!-- Metadatos compactos sin competir visualmente con el término principal -->
          <div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span class="font-bold px-2 py-0.5 rounded-full ${GrammarCardRenderer.getCefrClass(item.nivel_codigo)}">${this.escapeHtml(item.nivel_codigo)}</span>
            <span class="uppercase font-semibold px-2 py-0.5 rounded-full ${GrammarCardRenderer.getBadgeClass(catCode)}">${this.escapeHtml(catLabel)}</span>
            <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">${this.escapeHtml(accuracyText)}</span>
            <span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">${this.escapeHtml(I18n.t('personal_dict.errors_count', { count: item.error_count || 0 }))}</span>
            ${item.veces_duda > 0 ? `<span class="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-medium">${this.escapeHtml(I18n.t('personal_dict.doubts_count', { count: item.veces_duda }))}</span>` : ''}
          </div>

          <div class="mt-2 text-[11px] text-slate-400 flex flex-wrap items-center gap-2">
            <span>${this.escapeHtml(lastRev)}</span>
            ${nextRev ? `<span>• ${this.escapeHtml(nextRev)}</span>` : ''}
            ${item.is_overdue ? `<span class="text-rose-600 font-bold">(${this.escapeHtml(I18n.t('personal_dict.overdue_tag'))})</span>` : ''}
          </div>
        </div>

        <div class="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
          <button type="button" class="btn-open-full-card font-bold text-indigo-600 hover:text-indigo-800" data-word-id="${Number(item.id)}">
            ${this.escapeHtml(I18n.t('dictionary.btn_view_card'))}
          </button>
          <button type="button" class="btn-practice-single px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold transition-colors" data-word-id="${Number(item.id)}">
            ▶ ${this.escapeHtml(I18n.t('dictionary.btn_practice_word'))}
          </button>
        </div>
      </article>
    `;
  },

  // ===========================================================================
  // ESPACIO C: CENTRO DE REPASO PERSONALIZADO
  // ===========================================================================
  async renderReviewCenter() {
    const host = document.getElementById('review-center-container');
    if (!host) return;

    if (!ApiClient.isAuthenticated) {
      host.innerHTML = `
        <div class="py-16 px-4 text-center bg-white rounded-3xl border border-dashed border-slate-200">
          <span class="text-4xl block mb-3" aria-hidden="true">🎯</span>
          <h3 class="text-lg font-extrabold text-slate-800">${this.escapeHtml(I18n.t('review_center.guest_title'))}</h3>
          <p class="text-sm text-slate-500 mt-1 max-w-lg mx-auto">${this.escapeHtml(I18n.t('review_center.guest_desc'))}</p>
          <button type="button" id="btn-review-center-login" class="mt-5 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-sm transition-all shadow-sm">
            ${this.escapeHtml(I18n.t('personal_dict.guest_btn'))}
          </button>
        </div>
      `;
      document.getElementById('btn-review-center-login')?.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
      });
      return;
    }

    const r = this.reviewState;
    const categories = ['all', 'verb', 'noun', 'adjective', 'adverb', 'preposition', 'pronoun', 'conjunction', 'expression', 'phrasal_verb'];

    host.innerHTML = `
      <div class="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200/85 shadow-sm space-y-6">
        <div>
          <h2 class="text-xl font-extrabold text-slate-800">${this.escapeHtml(I18n.t('review_center.title'))}</h2>
          <p class="text-xs sm:text-sm text-slate-500 mt-1">${this.escapeHtml(I18n.t('review_center.subtitle'))}</p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
          <!-- 1. Conjunto por dificultad -->
          <div>
            <label for="rc-set" class="block text-xs font-bold text-slate-700 mb-1.5">${this.escapeHtml(I18n.t('review_center.set_label'))}</label>
            <select id="rc-set" class="w-full text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <option value="all_pending" ${r.set === 'all_pending' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_all_pending'))}</option>
              <option value="overdue_sm2" ${r.set === 'overdue_sm2' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_overdue_sm2'))}</option>
              <option value="unsure" ${r.set === 'unsure' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_unsure'))}</option>
              <option value="recurrent_failures" ${r.set === 'recurrent_failures' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_recurrent_failures'))}</option>
              <option value="lowest_accuracy" ${r.set === 'lowest_accuracy' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_lowest_accuracy'))}</option>
              <option value="often_forgotten" ${r.set === 'often_forgotten' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_often_forgotten'))}</option>
              <option value="catalog" ${r.set === 'catalog' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.set_catalog'))}</option>
            </select>
          </div>

          <!-- 2. Nivel CEFR confirmado -->
          <div>
            <label for="rc-level" class="block text-xs font-bold text-slate-700 mb-1.5">${this.escapeHtml(I18n.t('review_center.level_label'))}</label>
            <select id="rc-level" class="w-full text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
              <option value="all" ${r.level === 'all' ? 'selected' : ''}>${this.escapeHtml(I18n.t('dictionary.level_all'))}</option>
              ${['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((lvl) => `<option value="${lvl}" ${r.level === lvl ? 'selected' : ''}>${lvl}</option>`).join('')}
            </select>
            <p class="text-[11px] text-slate-400 mt-1">${this.escapeHtml(I18n.t('review_center.level_note'))}</p>
          </div>

          <!-- 3. Categoría gramatical -->
          <div>
            <label for="rc-category" class="block text-xs font-bold text-slate-700 mb-1.5">${this.escapeHtml(I18n.t('review_center.category_label'))}</label>
            <select id="rc-category" class="w-full text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
              ${categories.map((c) => `<option value="${c}" ${r.category === c ? 'selected' : ''}>${this.escapeHtml(I18n.translateCategory(c, true))}</option>`).join('')}
            </select>
          </div>

          <!-- 4. Dirección y 5. Cantidad -->
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="rc-direction" class="block text-xs font-bold text-slate-700 mb-1.5">${this.escapeHtml(I18n.t('review_center.direction_label'))}</label>
              <select id="rc-direction" class="w-full text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <option value="random" ${r.direction === 'random' ? 'selected' : ''}>${this.escapeHtml(I18n.t('practice.mode_random'))}</option>
                <option value="es_en" ${r.direction === 'es_en' ? 'selected' : ''}>${this.escapeHtml(I18n.t('practice.dir_es_en'))}</option>
                <option value="en_es" ${r.direction === 'en_es' ? 'selected' : ''}>${this.escapeHtml(I18n.t('practice.dir_en_es'))}</option>
              </select>
            </div>

            <div>
              <label for="rc-qty-preset" class="block text-xs font-bold text-slate-700 mb-1.5">${this.escapeHtml(I18n.t('review_center.quantity_label'))}</label>
              <div class="flex items-center gap-2">
                <select id="rc-qty-preset" class="flex-1 text-sm font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <option value="5" ${r.quantityPreset === '5' ? 'selected' : ''}>5</option>
                  <option value="10" ${r.quantityPreset === '10' ? 'selected' : ''}>10</option>
                  <option value="20" ${r.quantityPreset === '20' ? 'selected' : ''}>20</option>
                  <option value="custom" ${r.quantityPreset === 'custom' ? 'selected' : ''}>${this.escapeHtml(I18n.t('review_center.quantity_custom'))}</option>
                </select>
                <input type="number" id="rc-qty-custom" min="1" max="50" value="${Number(r.customQuantity) || 15}"
                  class="w-20 text-center text-sm font-bold bg-slate-50 border border-slate-200 rounded-xl p-3 ${r.quantityPreset === 'custom' ? '' : 'hidden'}" />
              </div>
            </div>
          </div>
        </div>

        <!-- Previsualización en vivo de palabras coincidentes -->
        <div id="rc-preview-box" class="p-5 rounded-2xl bg-slate-50 border border-slate-200/80"></div>
      </div>
    `;

    const refreshPreview = () => this.updateReviewPreview();

    host.querySelector('#rc-set')?.addEventListener('change', (e) => { r.set = e.target.value; refreshPreview(); });
    host.querySelector('#rc-level')?.addEventListener('change', (e) => { r.level = e.target.value; refreshPreview(); });
    host.querySelector('#rc-category')?.addEventListener('change', (e) => { r.category = e.target.value; refreshPreview(); });
    host.querySelector('#rc-direction')?.addEventListener('change', (e) => { r.direction = e.target.value; refreshPreview(); });
    host.querySelector('#rc-qty-preset')?.addEventListener('change', (e) => {
      r.quantityPreset = e.target.value;
      host.querySelector('#rc-qty-custom')?.classList.toggle('hidden', r.quantityPreset !== 'custom');
      refreshPreview();
    });
    host.querySelector('#rc-qty-custom')?.addEventListener('change', (e) => {
      r.customQuantity = Math.max(1, Math.min(50, parseInt(e.target.value, 10) || 10));
      e.target.value = r.customQuantity;
      refreshPreview();
    });

    await this.updateReviewPreview();
  },

  async updateReviewPreview() {
    const box = document.getElementById('rc-preview-box');
    if (!box) return;

    const r = this.reviewState;
    const effectiveQty = r.quantityPreset === 'custom'
      ? Math.max(1, Math.min(50, Number(r.customQuantity) || 10))
      : parseInt(r.quantityPreset, 10) || 10;

    try {
      const preview = await ApiClient.getReviewCenterPreview({
        set: r.set,
        level: r.level,
        category: r.category,
        direction: r.direction,
        quantity: effectiveQty
      });
      this.reviewState.preview = preview;

      const totalMatching = Number(preview?.total_matching || 0);
      const selectedCount = Number(preview?.selected_count || 0);
      const wordIds = Array.isArray(preview?.word_ids) ? preview.word_ids : [];

      if (totalMatching === 0 || wordIds.length === 0) {
        box.innerHTML = `
          <div class="text-center py-4">
            <p class="font-bold text-slate-700 text-sm">${this.escapeHtml(I18n.t('review_center.preview_empty_title'))}</p>
            <p class="text-xs text-slate-500 mt-1 max-w-lg mx-auto">${this.escapeHtml(I18n.t('review_center.preview_empty_desc'))}</p>
          </div>
        `;
        return;
      }

      const previewChips = (preview.preview_words || []).map((w) => `
        <span class="text-xs font-semibold px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700">
          ${this.escapeHtml(w.termino)} <span class="text-[10px] text-slate-400">(${this.escapeHtml(w.nivel_codigo)})</span>
        </span>
      `).join('');

      box.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p class="text-sm font-extrabold text-indigo-700">
              ✓ ${this.escapeHtml(I18n.t('review_center.preview_available', { count: totalMatching }))}
            </p>
            <p class="text-xs text-slate-500 mt-0.5">
              ${this.escapeHtml(I18n.t('review_center.preview_selected', { selected: selectedCount }))}
            </p>
            <div class="flex flex-wrap gap-1.5 mt-3">${previewChips}</div>
          </div>

          <button type="button" id="btn-start-custom-review" class="px-6 py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm rounded-xl shadow-md transition-all active:scale-95 shrink-0">
            ${this.escapeHtml(I18n.t('review_center.start_btn', { count: selectedCount }))}
          </button>
        </div>
      `;

      document.getElementById('btn-start-custom-review')?.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('dictionary:start-review', {
          detail: {
            wordIds,
            direction: r.direction,
            level: r.level,
            category: r.category,
            set: r.set
          }
        }));
      });
    } catch (err) {
      box.innerHTML = `<p class="text-xs text-rose-600 font-semibold">${this.escapeHtml(err.message)}</p>`;
    }
  },

  // ===========================================================================
  // MODAL DE FICHA GRAMATICAL COMPLETA
  // ===========================================================================
  async openWordModalById(wordId) {
    if (!wordId) return;
    try {
      const fullWord = await ApiClient.getDictionaryWord(wordId, true);
      if (fullWord) {
        this.exploreState.wordCache.set(Number(wordId), fullWord);
        this.openWordModal(fullWord);
        return;
      }
    } catch (e) {
      const cached = this.exploreState.wordCache.get(Number(wordId));
      if (cached) {
        this.openWordModal(cached);
      }
    }
  },

  openWordModal(wordData) {
    const modal = document.getElementById('dict-card-modal');
    const body = document.getElementById('dict-card-modal-body');
    if (!modal || !body || !wordData) return;

    body.innerHTML = GrammarCardRenderer.render(wordData);
    modal.classList.remove('hidden');

    GrammarCardRenderer.attachEvents(body, async (id, isFav) => {
      if (!ApiClient.isAuthenticated) {
        UiFeedback.toast(I18n.t('favorites.login_required_toast'), 'info');
        this.closeWordModal();
        window.dispatchEvent(new CustomEvent('auth:open-modal', { detail: { mode: 'login' } }));
        return;
      }
      try {
        await ApiClient.toggleFavorite(id);
        UiFeedback.toast(isFav ? I18n.t('favorites.added_toast') : I18n.t('favorites.removed_toast'), isFav ? 'success' : 'info');
      } catch (err) {
        UiFeedback.toast(err.message, 'error');
      }
    });
  },

  closeWordModal() {
    const modal = document.getElementById('dict-card-modal');
    if (modal) modal.classList.add('hidden');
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
