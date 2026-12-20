/**
 * grammarCard.js
 * Renderizador polimórfico y bidireccional (Español ↔ Inglés) de fichas gramaticales (Fase 8):
 * - Adapta etiquetas y estructuras morfológicas al idioma real del lema (sustantivos, verbos, adjetivos,
 *   adverbios, preposiciones, pronombres, conjunciones, phrasal verbs y expresiones).
 * - Separa definiciones/acepciones de traducciones contextuales válidas y de sinónimos/sugerencias/falsos amigos.
 * - Muestra resolución morfológica cuando el usuario consulta una forma flexionada u homógrafa.
 * - Muestra controles de audio grabado únicamente cuando existe una URL HTTPS válida.
 * - Presenta atribución visible de procedencia y licencia.
 */
import { AudioPlayer } from './audio.js';
import { I18n } from './i18n.js';

export const GrammarCardRenderer = {
  /**
   * Renderiza el contenido HTML completo de la ficha gramatical bidireccional
   * @param {Object} wordData Datos completos hidratados de la palabra
   * @returns {string} HTML estructurado
   */
  render(wordData) {
    if (!wordData) return '';

    const lang = (wordData.idioma || 'en').toLowerCase() === 'es' ? 'es' : 'en';
    const category = (wordData.categoria_codigo || wordData.categoria || 'noun').toLowerCase();
    const details = wordData.detalles || {};
    const examples = Array.isArray(wordData.ejemplos) ? wordData.ejemplos : [];
    const senses = Array.isArray(wordData.acepciones) ? wordData.acepciones : [];
    const lexicalRelations = Array.isArray(wordData.relaciones_lexicas) ? wordData.relaciones_lexicas : [];
    const isFavorite = Boolean(wordData.es_favorito);
    const ext = wordData.external_enrichment || null;
    const provenance = wordData.procedencia || null;
    const lemmaRes = wordData.resolucion_lema || null;

    const rawAudioUrl = wordData.audio_url || ext?.audio_url || '';
    const hasValidHeadwordAudio = typeof rawAudioUrl === 'string' && rawAudioUrl.startsWith('https://');
    const rawIpa = wordData.pronunciacion_ipa || (lang === 'en' ? ext?.phonetic : '') || '';
    const hasRealIpa = typeof rawIpa === 'string' && rawIpa.trim() !== '' && rawIpa.trim() !== '/.../';

    const audioMeta = ext?.audio_metadata || null;
    const audioProvenanceText = audioMeta?.source_label || 'Audio nativo verificado (HTTPS)';
    const licenseText = audioMeta?.license?.name ? ` • Licencia: ${audioMeta.license.name}` : '';
    const audioTitle = `${audioProvenanceText}${licenseText}`;

    const isPendingCefr = wordData.estado_nivel === 'pendiente_clasificacion' || wordData.nivel_codigo === 'PEND';
    const cefrLabel = isPendingCefr ? I18n.t('grammar.pending_cefr', {}, 'CEFR Pendiente') : (wordData.nivel_codigo || 'A1');

    const langBadgeHtml = lang === 'es'
      ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">${this.escapeHtml(I18n.t('grammar.lang_es', {}, 'ES • Español'))}</span>`
      : `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">${this.escapeHtml(I18n.t('grammar.lang_en', {}, 'EN • Inglés'))}</span>`;

    const registerBadgeHtml = (wordData.registro_uso && wordData.registro_uso !== 'estándar')
      ? `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Registro: ${this.escapeHtml(wordData.registro_uso)}</span>`
      : '';

    const regionBadgeHtml = (wordData.region_uso && wordData.region_uso !== 'general')
      ? `<span class="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">${this.escapeHtml(wordData.region_uso)}</span>`
      : '';

    const extBadgeHtml = ext ? `
      <span class="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full" title="Enriquecimiento lexicográfico externo: ${this.escapeHtml(ext.attribution || 'Free Dictionary API')}">
        <svg class="w-3 h-3 text-emerald-500 flex-shrink-0" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true">
          <path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd"/>
        </svg>
        ${this.escapeHtml(ext.attribution || 'Free Dictionary API')}
      </span>
    ` : '';

    // Banner de resolución de forma flexionada u homógrafa
    const lemmaBannerHtml = lemmaRes ? `
      <div class="mb-4 px-3.5 py-2.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
        <div>
          <span class="font-bold">${this.escapeHtml(I18n.t('grammar.morph_resolution', {}, 'Resolución morfológica:'))}</span>
          «<span class="font-semibold">${this.escapeHtml(lemmaRes.termino_buscado || '')}</span>»
          → lema <span class="font-bold underline decoration-amber-400">${this.escapeHtml(lemmaRes.lema || wordData.termino)}</span>
          <span class="text-amber-700">(${this.escapeHtml(lemmaRes.rasgos_morfologicos || '')})</span>
        </div>
        ${lemmaRes.es_homografo ? `<span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-200/70 text-amber-900">${this.escapeHtml(I18n.t('grammar.homograph', {}, 'Homógrafo diferenciado'))}</span>` : ''}
      </div>
    ` : '';

    // Encabezado: Término, Audio (solo si existe URL HTTPS válida), IPA (solo si existe dato real) y Favorito
    const headerHtml = `
      <div class="flex items-start justify-between border-b border-slate-100 pb-4 mb-4">
        <div>
          <div class="flex flex-wrap items-center gap-2.5">
            <h3 class="text-2xl font-bold text-slate-800 tracking-tight">${this.escapeHtml(wordData.termino)}</h3>
            ${hasValidHeadwordAudio ? `
              <button type="button" class="btn-pronounce p-2 rounded-full bg-indigo-50/70 hover:bg-indigo-100 text-indigo-600 transition-colors" data-speak="${this.escapeHtml(wordData.termino)}" data-lang="${lang}" data-audio="${this.escapeHtml(rawAudioUrl)}" title="${this.escapeHtml(audioTitle)}" aria-label="${this.escapeHtml(I18n.t('practice.listen_aria'))}">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                </svg>
              </button>
            ` : `
              <button type="button" class="btn-pronounce p-2 rounded-full bg-slate-100 hover:bg-indigo-50 text-slate-500 hover:text-indigo-600 transition-colors" data-speak="${this.escapeHtml(wordData.termino)}" data-lang="${lang}" data-audio="" title="${this.escapeHtml(I18n.t('practice.listen_aria'))}" aria-label="${this.escapeHtml(I18n.t('practice.listen_aria'))}">
                <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                </svg>
              </button>
            `}
            ${hasRealIpa ? `<span class="text-sm font-mono text-slate-600 bg-slate-100 px-2 py-0.5 rounded">${this.escapeHtml(rawIpa)}</span>` : ''}
          </div>
          <div class="flex flex-wrap items-center gap-1.5 mt-2">
            ${langBadgeHtml}
            <span class="text-xs uppercase font-semibold px-2.5 py-0.5 rounded-full ${this.getBadgeClass(category)}">
              ${this.escapeHtml(wordData.categoria_nombre || category)}
            </span>
            <span class="text-xs font-semibold px-2 py-0.5 rounded-full ${isPendingCefr ? 'bg-slate-100 text-slate-600 border border-slate-300' : this.getCefrClass(cefrLabel)}">
              ${this.escapeHtml(cefrLabel)}
            </span>
            ${registerBadgeHtml}
            ${regionBadgeHtml}
            ${extBadgeHtml}
          </div>
        </div>

        ${wordData.id ? `
          <button type="button" class="btn-toggle-favorite p-2 rounded-xl border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-400 hover:text-amber-500 transition-colors" data-id="${wordData.id}" title="${isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}" aria-label="${isFavorite ? 'Quitar de favoritos' : 'Guardar en favoritos'}">
            <svg class="w-5 h-5 ${isFavorite ? 'text-amber-500 fill-amber-500' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
            </svg>
          </button>
        ` : ''}
      </div>
    `;

    // 1. Sección de Definiciones y Acepciones (separada estrictamente de las traducciones)
    const definitionsHtml = this.renderDefinitionsAndSenses(wordData, lang, senses, ext);

    // 2. Sección de Traducciones Contextuales Válidas vs Equivalentes Aproximados
    const translationsHtml = this.renderContextualTranslations(wordData, lang);

    // 3. Sección Morfológica Polimórfica según idioma y categoría real
    const morphologyHtml = this.renderPolymorphicMorphology(lang, category, details);

    // 4. Sección de Relaciones Léxicas (Sinónimos, Antónimos, Colocaciones, Falsos Amigos y Sugerencias)
    const relationsHtml = this.renderLexicalRelations(lang, lexicalRelations, ext);

    // 5. Sección de Ejemplos Bilingües (priorizando el idioma de origen arriba)
    const examplesHtml = this.renderBilingualExamples(lang, examples);

    // 6. Pie de Procedencia y Licencia
    const provenanceHtml = this.renderProvenanceFooter(provenance, ext);

    return `
      <div class="grammar-card bg-white rounded-2xl p-6 shadow-sm border border-slate-200 text-left animate-pop flex flex-col justify-between">
        <div>
          ${lemmaBannerHtml}
          ${headerHtml}
          ${definitionsHtml}
          ${translationsHtml}
          ${morphologyHtml}
          ${relationsHtml}
          ${examplesHtml}
        </div>
        ${provenanceHtml}
      </div>
    `;
  },

  renderDefinitionsAndSenses(wordData, lang, senses, ext) {
    const extDefs = Array.isArray(ext?.definitions) ? ext.definitions : [];
    const primaryDef = typeof wordData.definicion === 'string' ? wordData.definicion.trim() : '';

    if (senses.length > 0) {
      const label = lang === 'es'
        ? I18n.t('grammar.defs_es', {}, 'Definición y Acepciones (Español):')
        : I18n.t('grammar.defs_en', {}, 'Definición y Acepciones (Inglés):');
      return `
        <div class="mb-4">
          <span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1.5">${label}</span>
          <div class="space-y-1.5">
            ${senses.map((s, idx) => `
              <div class="bg-slate-50/90 px-3 py-2 rounded-xl border border-slate-200/80 text-xs text-slate-700">
                <div class="flex items-baseline justify-between gap-2">
                  <p class="leading-relaxed">
                    <span class="font-bold text-indigo-600 mr-1">${s.orden || (idx + 1)}.</span>
                    <span class="font-medium">${this.escapeHtml(s.definicion || '')}</span>
                  </p>
                  ${s.dominio_semantico ? `<span class="text-[10px] font-semibold text-slate-500 bg-white border border-slate-200 px-2 py-0.5 rounded-full whitespace-nowrap">${this.escapeHtml(s.dominio_semantico)}</span>` : ''}
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (primaryDef !== '') {
      return `
        <div class="mb-4">
          <span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1">Definición:</span>
          <p class="text-xs leading-relaxed font-medium text-slate-700 bg-slate-50 px-3 py-2.5 rounded-xl border border-slate-200/80">${this.escapeHtml(primaryDef)}</p>
        </div>
      `;
    }

    if (extDefs.length > 0) {
      return `
        <div class="mb-4">
          <span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1.5">Definiciones Lexicográficas (Inglés):</span>
          <div class="space-y-1.5">
            ${extDefs.slice(0, 3).map((d, i) => `
              <div class="bg-slate-50 px-3 py-2 rounded-xl border border-slate-200/80 text-xs text-slate-700">
                <span class="font-bold text-slate-400 mr-1">${i + 1}.</span>
                <span class="font-medium">${this.escapeHtml(d.definition || '')}</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    return '';
  },

  renderContextualTranslations(wordData, lang) {
    const rawList = Array.isArray(wordData.traducciones)
      ? wordData.traducciones
      : (wordData.traduccion ? [{ termino: wordData.traduccion, tipo_relacion: 'traduccion_valida' }] : []);

    if (rawList.length === 0) return '';

    const validTranslations = [];
    const approximateTranslations = [];
    const usageNotes = [];

    // Mapa rápido de audio de equivalentes ingleses enriquecidos
    const eqAudioMap = {};
    if (Array.isArray(wordData.equivalentes_audio)) {
      wordData.equivalentes_audio.forEach(item => {
        if (item && item.termino) {
          eqAudioMap[item.termino.toLowerCase()] = item;
        }
      });
    }

    rawList.forEach(raw => {
      const obj = typeof raw === 'string' ? { termino: raw, tipo_relacion: 'traduccion_valida' } : raw;
      if (!obj || !obj.termino) return;
      if (obj.notas_uso) usageNotes.push(obj.notas_uso);
      if (obj.tipo_relacion === 'aproximado') {
        approximateTranslations.push(obj);
      } else {
        validTranslations.push(obj);
      }
    });

    const targetLabel = lang === 'es'
      ? I18n.t('grammar.valid_translations_en', {}, 'Traducciones Contextuales al Inglés:')
      : I18n.t('grammar.valid_translations_es', {}, 'Traducciones Contextuales al Español:');

    return `
      <div class="mb-5 bg-indigo-50/60 border border-indigo-100 rounded-xl p-3.5">
        <span class="text-xs font-semibold text-indigo-800 uppercase tracking-wider block mb-2">${targetLabel}</span>
        <div class="flex flex-wrap gap-2 items-center">
          ${validTranslations.map((t, idx) => {
            const termKey = String(t.termino).toLowerCase();
            const eqInfo = eqAudioMap[termKey] || {};
            const targetAudio = t.destino_audio_url || eqInfo.audio_url || '';
            const hasTargetHttpsAudio = typeof targetAudio === 'string' && targetAudio.startsWith('https://');
            const targetIpa = t.destino_ipa || eqInfo.ipa || '';
            const pillStyle = idx === 0
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-white text-indigo-950 border border-indigo-200';

            return `
              <span class="inline-flex flex-wrap items-center gap-1.5 text-sm font-semibold ${pillStyle} px-3 py-1.5 rounded-lg">
                <span>${this.escapeHtml(t.termino)}</span>
                ${targetIpa ? `<span class="text-[11px] font-mono ${idx === 0 ? 'text-indigo-100' : 'text-slate-500'}">${this.escapeHtml(targetIpa)}</span>` : ''}
                ${t.contexto ? `<span class="text-xs font-normal ${idx === 0 ? 'text-indigo-100' : 'text-slate-600'}">(${this.escapeHtml(t.contexto)})</span>` : ''}
                ${hasTargetHttpsAudio ? `
                  <button type="button" class="btn-pronounce ml-0.5 p-1 rounded-full ${idx === 0 ? 'hover:bg-indigo-500 text-white' : 'hover:bg-indigo-50 text-indigo-600'} transition-colors" data-speak="${this.escapeHtml(t.termino)}" data-lang="${this.escapeHtml(t.idioma || (lang === 'es' ? 'en' : 'es'))}" data-audio="${this.escapeHtml(targetAudio)}" title="Escuchar audio grabado de «${this.escapeHtml(t.termino)}»" aria-label="Escuchar audio de ${this.escapeHtml(t.termino)}">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                    </svg>
                  </button>
                ` : ''}
              </span>
            `;
          }).join('')}
        </div>

        ${approximateTranslations.length > 0 ? `
          <div class="mt-2.5 pt-2 border-t border-indigo-100 text-xs text-slate-600">
            <span class="font-semibold">Equivalentes aproximados (no literales):</span>
            ${approximateTranslations.map(a => this.escapeHtml(a.termino)).join(', ')}
          </div>
        ` : ''}

        ${usageNotes.length > 0 ? `
          <div class="mt-2.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
            <span class="font-bold">Nota de uso:</span> ${this.escapeHtml(Array.from(new Set(usageNotes)).join(' • '))}
          </div>
        ` : ''}
      </div>
    `;
  },

  renderPolymorphicMorphology(lang, category, details) {
    if (!details || Object.keys(details).length === 0) return '';

    if (lang === 'es') {
      switch (category) {
        case 'noun':
          return this.renderSpanishNounDetails(details);
        case 'verb':
          return this.renderSpanishVerbDetails(details);
        case 'adjective':
          return this.renderSpanishAdjectiveDetails(details);
        default:
          return this.renderFunctionalDetails(details, 'es');
      }
    }

    switch (category) {
      case 'verb':
      case 'phrasal_verb':
        return this.renderEnglishVerbDetails(details);
      case 'noun':
        return this.renderEnglishNounDetails(details);
      case 'adjective':
        return this.renderEnglishAdjectiveDetails(details);
      default:
        return this.renderFunctionalDetails(details, 'en');
    }
  },

  renderSpanishNounDetails(details) {
    const countableText = details.is_countable !== undefined
      ? ((details.is_countable === '1' || details.is_countable === true || details.is_countable === 1) ? 'Contable' : 'Incontable')
      : null;

    const items = [
      ['Género Gramatical', details.genero, true],
      ['Artículo', details.articulo, false],
      ['Forma Singular', details.singular, false],
      ['Forma Plural', details.plural, false],
      ['Contabilidad', countableText, true]
    ].filter(([, val]) => val && String(val).trim() !== '');

    return this.renderDetailGrid('Morfología del Sustantivo (Español):', items, 'sm:grid-cols-3');
  },

  renderSpanishVerbDetails(details) {
    const summaryItems = [
      ['Infinitivo', details.infinitivo, false],
      ['Gerundio', details.gerundio, false],
      ['Participio', details.participio, false],
      ['Clasificación Verbal', details.verb_type, true],
      ['Raíces / Formas Irregulares', details.formas_irregulares, true]
    ].filter(([, val]) => val && String(val).trim() !== '');

    const tenses = [
      ['Indicativo • Presente', details.ind_presente],
      ['Indicativo • Pretérito Perfecto Simple', details.ind_preterito_perfecto_simple],
      ['Indicativo • Pretérito Imperfecto', details.ind_preterito_imperfecto],
      ['Indicativo • Futuro Simple', details.ind_futuro],
      ['Indicativo • Condicional Simple', details.ind_condicional],
      ['Subjuntivo • Presente', details.subj_presente]
    ].filter(([, val]) => val && String(val).trim() !== '');

    const summaryHtml = this.renderDetailGrid('Formas No Personales y Tipo (Español):', summaryItems, 'sm:grid-cols-3');
    const tensesHtml = tenses.length > 0 ? `
      <div class="mt-3">
        <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1.5">Conjugación Verificada (Indicativo y Subjuntivo):</span>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          ${tenses.map(([label, val]) => `
            <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200/90">
              <span class="text-slate-500 block font-semibold text-[11px]">${this.escapeHtml(label)}:</span>
              <span class="font-medium text-slate-800 leading-snug block mt-0.5">${this.escapeHtml(val)}</span>
            </div>
          `).join('')}
        </div>
      </div>
    ` : '';

    return `${summaryHtml}${tensesHtml}`;
  },

  renderSpanishAdjectiveDetails(details) {
    const items = [
      ['Masculino Singular', details.masc_singular, false],
      ['Femenino Singular', details.fem_singular, false],
      ['Masculino Plural', details.masc_plural, false],
      ['Femenino Plural', details.fem_plural, false],
      ['Grado Comparativo', details.comparativo, false],
      ['Grado Superlativo', details.superlativo, false],
      ['Concordancia y Posición', details.posicion_uso, true]
    ].filter(([, val]) => val && String(val).trim() !== '');

    return this.renderDetailGrid('Concordancia de Género, Número y Grado (Español):', items, 'sm:grid-cols-2');
  },

  renderEnglishVerbDetails(details) {
    const items = [
      ['Base Form (Infinitive)', details.base_form || details.forma_base, false],
      ['Past Simple', details.past_simple || details.pasado_simple, false],
      ['Past Participle', details.past_participle || details.participio_pasado, false],
      ['Gerund (-ing)', details.gerund || details.gerundio, false],
      ['3rd Person Singular', details.third_person || details.tercera_persona, false],
      ['Tipo de Verbo', details.verb_type, true]
    ].filter(([, val]) => val && String(val).trim() !== '');

    return this.renderDetailGrid('Morfología Verbal (Inglés):', items, 'sm:grid-cols-3');
  },

  renderEnglishNounDetails(details) {
    const countableText = details.is_countable !== undefined
      ? ((details.is_countable === '1' || details.is_countable === true || details.is_countable === 1) ? 'Contable (Countable)' : 'Incontable (Uncountable)')
      : null;

    const items = [
      ['Singular', details.singular, false],
      ['Plural', details.plural, false],
      ['Contabilidad', countableText, true]
    ].filter(([, val]) => val && String(val).trim() !== '');

    return this.renderDetailGrid('Morfología del Sustantivo (Inglés):', items, 'sm:grid-cols-3');
  },

  renderEnglishAdjectiveDetails(details) {
    const items = [
      ['Forma Positiva (Base)', details.base || details.positivo, false],
      ['Comparativo (Comparative)', details.comparative || details.comparativo, false],
      ['Superlativo (Superlative)', details.superlative || details.superlativo, false]
    ].filter(([, val]) => val && String(val).trim() !== '');

    return this.renderDetailGrid('Grados del Adjetivo (Inglés):', items, 'sm:grid-cols-3');
  },

  renderFunctionalDetails(details, lang) {
    const labelsMap = {
      adverb_class: 'Clasificación',
      sentence_function: 'Función Sintáctica',
      grammatical_function: 'Función Gramatical',
      frequent_collocations: 'Colocaciones Frecuentes',
      tipo_pronombre: 'Tipo de Pronombre',
      funcion_sintactica: 'Función en la Oración',
      tipo_conjuncion: 'Tipo de Conjunción',
      funcion_conectiva: 'Función Conectiva',
      tipo_expresion: 'Tipo de Expresión',
      registro_contexto: 'Uso y Contexto'
    };

    const items = Object.entries(details)
      .filter(([, val]) => val && String(val).trim() !== '')
      .map(([key, val]) => [labelsMap[key] || key, String(val), key === 'frequent_collocations']);

    const heading = lang === 'es' ? 'Información Gramatical (Español):' : 'Información Gramatical (Inglés):';
    return this.renderDetailGrid(heading, items, 'sm:grid-cols-2');
  },

  renderDetailGrid(title, items, colsClass = 'sm:grid-cols-3') {
    if (!items || items.length === 0) return '';
    return `
      <div>
        <span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-2">${this.escapeHtml(title)}</span>
        <div class="grid grid-cols-2 ${colsClass} gap-2.5 text-xs">
          ${items.map(([label, val, highlight]) => `
            <div class="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
              <span class="text-slate-400 block font-medium">${this.escapeHtml(label)}:</span>
              <span class="font-bold ${highlight ? 'text-indigo-600' : 'text-slate-700'} text-sm leading-snug block mt-0.5">${this.escapeHtml(String(val))}</span>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  },

  renderLexicalRelations(lang, lexicalRelations, ext) {
    const localSynonyms = lexicalRelations.filter(r => r.tipo === 'sinonimo');
    const localAntonyms = lexicalRelations.filter(r => r.tipo === 'antonimo');
    const collocations = lexicalRelations.filter(r => r.tipo === 'colocacion');
    const falseFriends = lexicalRelations.filter(r => r.tipo === 'falso_amigo');
    const localRelated = lexicalRelations.filter(r => r.tipo === 'relacionado');

    const extSynonyms = Array.isArray(ext?.synonyms) ? ext.synonyms : [];
    const extAntonyms = Array.isArray(ext?.antonyms) ? ext.antonyms : [];
    const extSuggestions = Array.isArray(ext?.related_suggestions) ? ext.related_suggestions : [];

    const hasAny = localSynonyms.length || localAntonyms.length || collocations.length ||
      falseFriends.length || localRelated.length || extSynonyms.length || extAntonyms.length || extSuggestions.length;

    if (!hasAny) return '';

    return `
      <div class="mt-4 border-t border-slate-100 pt-3.5 space-y-2.5">
        ${falseFriends.length > 0 ? `
          <div class="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900">
            <span class="font-bold uppercase tracking-wider text-[11px] block text-rose-700 mb-0.5">Alerta de Falso Amigo:</span>
            ${falseFriends.map(f => `<span class="font-medium">${this.escapeHtml(f.termino_relacionado)}</span>`).join(' • ')}
          </div>
        ` : ''}

        ${localSynonyms.length > 0 ? `
          <div>
            <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">Sinónimos (${lang === 'es' ? 'Español' : 'Inglés'}):</span>
            <div class="flex flex-wrap gap-1.5">
              ${localSynonyms.map(s => `
                <span class="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-lg border border-slate-200 font-medium">
                  ${this.escapeHtml(s.termino_relacionado)}
                </span>
              `).join('')}
            </div>
          </div>
        ` : ''}

        ${extSynonyms.length > 0 ? `
          <div>
            <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">${lang === 'es' ? 'Sinónimos de Equivalentes Ingleses:' : 'Sinónimos Adicionales (Inglés):'}</span>
            <div class="flex flex-wrap gap-1.5">
              ${extSynonyms.slice(0, 6).map(s => `
                <span class="text-xs bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded-lg border border-slate-200 font-mono">${this.escapeHtml(s)}</span>
              `).join('')}
            </div>
          </div>
        ` : ''}

        ${collocations.length > 0 ? `
          <div>
            <span class="text-[11px] font-semibold text-indigo-700 uppercase tracking-wider block mb-1">Colocaciones y Expresiones Frecuentes:</span>
            <div class="flex flex-wrap gap-1.5">
              ${collocations.map(c => `
                <span class="text-xs bg-indigo-50 text-indigo-800 px-2.5 py-0.5 rounded-lg border border-indigo-200 font-medium">
                  ${this.escapeHtml(c.termino_relacionado)}
                  ${c.contexto ? `<span class="opacity-75">(${this.escapeHtml(c.contexto)})</span>` : ''}
                </span>
              `).join('')}
            </div>
          </div>
        ` : ''}

        ${(localAntonyms.length > 0 || extAntonyms.length > 0) ? `
          <div>
            <span class="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">Antónimos:</span>
            <div class="flex flex-wrap gap-1.5">
              ${localAntonyms.map(a => `<span class="text-xs bg-rose-50 text-rose-700 px-2.5 py-0.5 rounded-lg border border-rose-200">${this.escapeHtml(a.termino_relacionado)}</span>`).join('')}
              ${extAntonyms.slice(0, 4).map(a => `<span class="text-xs bg-rose-50 text-rose-700 px-2.5 py-0.5 rounded-lg border border-rose-200 font-mono">${this.escapeHtml(a)}</span>`).join('')}
            </div>
          </div>
        ` : ''}

        ${(localRelated.length > 0 || extSuggestions.length > 0) ? `
          <div>
            <span class="text-[11px] font-semibold text-amber-700 uppercase tracking-wider block mb-1">Palabras Relacionadas y Sugerencias Exploratorias:</span>
            <div class="flex flex-wrap gap-1.5">
              ${localRelated.map(r => `<span class="text-xs bg-amber-50 text-amber-800 px-2.5 py-0.5 rounded-lg border border-amber-200">${this.escapeHtml(r.termino_relacionado)}</span>`).join('')}
              ${extSuggestions.slice(0, 6).map(s => `<span class="text-xs bg-amber-50 text-amber-800 px-2.5 py-0.5 rounded-lg border border-amber-200 font-mono">${this.escapeHtml(s)}</span>`).join('')}
            </div>
            <span class="text-[10px] text-slate-400 italic block mt-0.5">* Vocabulario afín de consulta; no equivale a traducción directa en ejercicios.</span>
          </div>
        ` : ''}
      </div>
    `;
  },

  renderBilingualExamples(lang, examples) {
    if (!examples || examples.length === 0) return '';

    return `
      <div class="mt-4 border-t border-slate-100 pt-3.5">
        <span class="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-2">${this.escapeHtml(I18n.t('grammar.examples_title', {}, 'Ejemplos Bilingües en Contexto:'))}</span>
        <div class="space-y-2.5">
          ${examples.map(ex => {
            const primaryLine = lang === 'es' ? (ex.oracion_es || '') : (ex.oracion_en || '');
            const secondaryLine = lang === 'es' ? (ex.oracion_en || '') : (ex.oracion_es || '');
            return `
              <div class="bg-slate-50 p-3 rounded-xl border border-slate-200/80">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-sm font-semibold text-slate-800 leading-snug">${this.escapeHtml(primaryLine)}</p>
                  ${ex.dominio_tematico ? `<span class="text-[10px] font-semibold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full whitespace-nowrap">${this.escapeHtml(ex.dominio_tematico)}</span>` : ''}
                </div>
                ${secondaryLine ? `<p class="text-xs text-slate-500 mt-1 leading-snug">${this.escapeHtml(secondaryLine)}</p>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  },

  renderProvenanceFooter(provenance, ext) {
    const parts = [];
    if (provenance && (provenance.atribucion || provenance.nombre)) {
      const label = provenance.atribucion || `${provenance.nombre} (${provenance.licencia || ''})`;
      parts.push(label);
    }
    if (ext && ext.attribution) {
      parts.push(`Audio/Enriquecimiento: ${ext.attribution}`);
    }
    if (parts.length === 0) return '';

    return `
      <div class="mt-4 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
        <span>Fuente: ${this.escapeHtml(parts.join(' • '))}</span>
        ${provenance?.licencia ? `<span class="font-mono bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200/70">${this.escapeHtml(provenance.licencia)}</span>` : ''}
      </div>
    `;
  },

  getBadgeClass(category) {
    const classes = {
      verb: 'badge-verb',
      phrasal_verb: 'badge-verb',
      noun: 'badge-noun',
      adjective: 'badge-adjective',
      adverb: 'badge-adverb',
      preposition: 'badge-preposition',
      pronoun: 'bg-teal-50 text-teal-700 border border-teal-200',
      conjunction: 'bg-purple-50 text-purple-700 border border-purple-200',
      expression: 'bg-amber-50 text-amber-800 border border-amber-200'
    };
    return classes[category] || 'bg-slate-100 text-slate-700 border-slate-200';
  },

  getCefrClass(level) {
    const lvl = (level || 'A1').toUpperCase();
    if (lvl.startsWith('A')) return 'badge-cefr-a1';
    if (lvl.startsWith('B')) return 'badge-cefr-b1';
    return 'badge-cefr-c1';
  },

  escapeHtml(str) {
    if (!str || typeof str !== 'string') return '';
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  /**
   * Conecta los eventos de los botones internos de la ficha
   */
  attachEvents(container, onFavoriteToggle = null) {
    if (!container) return;

    container.querySelectorAll('.btn-pronounce').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const text = btn.getAttribute('data-speak') || '';
        const lang = btn.getAttribute('data-lang') || 'en';
        const audioUrl = btn.getAttribute('data-audio') || null;
        AudioPlayer.play(audioUrl, text, lang, btn, { audioLang: lang });
      });
    });

    container.querySelectorAll('.btn-toggle-favorite').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wordId = btn.getAttribute('data-id');
        const svg = btn.querySelector('svg');
        const isFav = svg.classList.contains('text-amber-500');

        if (isFav) {
          svg.classList.remove('text-amber-500', 'fill-amber-500');
          btn.title = 'Guardar en favoritos';
        } else {
          svg.classList.add('text-amber-500', 'fill-amber-500');
          btn.title = 'Quitar de favoritos';
        }

        if (onFavoriteToggle) {
          onFavoriteToggle(wordId, !isFav);
        }
      });
    });
  }
};
