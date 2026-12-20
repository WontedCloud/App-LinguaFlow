import { Capacitor } from '@capacitor/core';
import { TextToSpeech, QueueStrategy } from '@capacitor-community/text-to-speech';
import { UiFeedback } from '../utils/uiFeedback.js';

/**
 * audio.js
 * Sistema de Voz Multilingüe (Español / Inglés) de LinguaFlow (Fase 3C):
 * 1. Correspondencia estricta entre el idioma real del término ('es' | 'en') y la voz reproducida.
 * 2. En Android nativo utiliza @capacitor-community/text-to-speech con detección de voces locales (localService).
 * 3. Prioridad: (1) Audio grabado HTTPS válido (si hay red) -> (2) TTS Nativo / SpeechSynthesis en el idioma exacto.
 * 4. Notifica claramente si falta una voz local instalada al operar sin conexión.
 */
export const AudioPlayer = {
  synth: typeof window !== 'undefined' ? (window.speechSynthesis || null) : null,
  voices: [],
  nativeVoices: [],
  supportedLanguages: [],
  currentAudio: null,
  storageKey: 'lf_audio_prefs',

  // Preferencias activas
  preferredAccent: 'en-US',
  spanishVariant: 'es-ES',
  preferredRate: 0.85,
  autoVoice: true,
  readPromptOnAppear: true,
  readCorrectAnswer: true,

  // Tokens de deduplicación para evitar repetición de audio en renders consecutivos
  lastAutoPromptToken: null,
  lastAutoAnswerToken: null,
  lastEventLog: null,

  init() {
    this.synth = typeof window !== 'undefined' ? (window.speechSynthesis || this.synth || null) : this.synth;
    this.restoreLocalPreferences();

    if (Capacitor.isNativePlatform()) {
      this.loadNativeVoices().catch(() => {});
    }

    if (!this.synth) return;
    this.loadVoices();
    if (this.synth.onvoiceschanged !== undefined) {
      this.synth.onvoiceschanged = () => this.loadVoices();
    }
  },

  async loadNativeVoices() {
    if (!Capacitor.isNativePlatform()) return;
    try {
      const [langsRes, voicesRes] = await Promise.all([
        TextToSpeech.getSupportedLanguages().catch(() => ({ languages: [] })),
        TextToSpeech.getSupportedVoices().catch(() => ({ voices: [] }))
      ]);
      this.supportedLanguages = Array.isArray(langsRes?.languages) ? langsRes.languages : [];
      this.nativeVoices = Array.isArray(voicesRes?.voices) ? voicesRes.voices : [];
    } catch (e) {
      this.supportedLanguages = [];
      this.nativeVoices = [];
    }
  },

  async getVoiceAvailability(lang = 'en') {
    const baseLang = this.normalizeLang(lang);
    const targetLocale = baseLang === 'es'
      ? (this.spanishVariant === 'es-419' ? 'es-MX' : (this.spanishVariant || 'es-ES'))
      : (this.preferredAccent || 'en-US');

    if (Capacitor.isNativePlatform()) {
      if (this.nativeVoices.length === 0 && this.supportedLanguages.length === 0) {
        await this.loadNativeVoices();
      }
      const voices = this.nativeVoices;
      let idx = voices.findIndex(v => String(v.lang).toLowerCase() === targetLocale.toLowerCase() && v.localService);
      if (idx === -1) {
        idx = voices.findIndex(v => String(v.lang).toLowerCase().startsWith(baseLang) && v.localService);
      }
      if (idx === -1) {
        idx = voices.findIndex(v => String(v.lang).toLowerCase() === targetLocale.toLowerCase());
      }
      if (idx === -1) {
        idx = voices.findIndex(v => String(v.lang).toLowerCase().startsWith(baseLang));
      }

      const matched = idx >= 0 ? voices[idx] : null;
      const langSupported = matched !== null
        || this.supportedLanguages.some(l => String(l).toLowerCase().startsWith(baseLang));

      return {
        available: langSupported,
        hasLocalVoice: Boolean(matched?.localService),
        langTag: matched?.lang || targetLocale,
        voiceIndex: idx >= 0 ? idx : null,
        voiceName: matched?.name || null
      };
    }

    const { voice, langTag } = this.selectVoiceForLanguage(baseLang);
    return {
      available: Boolean(this.synth),
      hasLocalVoice: Boolean(voice?.localService),
      langTag,
      voiceIndex: null,
      voiceName: voice?.name || null
    };
  },

  loadVoices() {
    if (!this.synth || typeof this.synth.getVoices !== 'function') return;
    this.voices = this.synth.getVoices() || [];
  },

  restoreLocalPreferences() {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(this.storageKey) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        this.setPreferences(parsed, { persistLocal: false });
      }
    } catch (e) {
      // Ignorar errores de almacenamiento local
    }
  },

  setPreferences(prefs = {}, { persistLocal = true } = {}) {
    if (!prefs || typeof prefs !== 'object') return;

    const accent = prefs.accent ?? prefs.acento_preferido;
    if (accent === 'en-US' || accent === 'en-GB') {
      this.preferredAccent = accent;
    }

    const esVar = prefs.spanishVariant ?? prefs.variante_espanol;
    if (['es-ES', 'es-MX', 'es-419'].includes(esVar)) {
      this.spanishVariant = esVar;
    }

    const rawRate = prefs.rate ?? prefs.velocidad_audio;
    const parsedRate = parseFloat(rawRate);
    if (!Number.isNaN(parsedRate) && parsedRate >= 0.5 && parsedRate <= 1.5) {
      this.preferredRate = parsedRate;
    }

    if (prefs.autoVoice !== undefined || prefs.voz_automatica !== undefined) {
      this.autoVoice = Boolean(prefs.autoVoice ?? prefs.voz_automatica);
    }

    if (prefs.readPromptOnAppear !== undefined || prefs.leer_palabra_al_aparecer !== undefined) {
      this.readPromptOnAppear = Boolean(prefs.readPromptOnAppear ?? prefs.leer_palabra_al_aparecer);
    }

    if (prefs.readCorrectAnswer !== undefined || prefs.leer_respuesta_correcta !== undefined) {
      this.readCorrectAnswer = Boolean(prefs.readCorrectAnswer ?? prefs.leer_respuesta_correcta);
    }

    if (persistLocal) {
      try {
        window.localStorage?.setItem(this.storageKey, JSON.stringify({
          accent: this.preferredAccent,
          spanishVariant: this.spanishVariant,
          rate: this.preferredRate,
          autoVoice: this.autoVoice,
          readPromptOnAppear: this.readPromptOnAppear,
          readCorrectAnswer: this.readCorrectAnswer
        }));
      } catch (e) {
        // Ignorar si localStorage no está disponible
      }
    }
  },

  normalizeLang(lang) {
    const clean = String(lang || 'en').toLowerCase().trim();
    return clean.startsWith('es') ? 'es' : 'en';
  },

  selectVoiceForLanguage(baseLang) {
    if (!Array.isArray(this.voices) || this.voices.length === 0) {
      this.loadVoices();
    }

    if (baseLang === 'es') {
      const targetLocale = this.spanishVariant || 'es-ES';
      const exact = this.voices.find(v => String(v.lang).toLowerCase() === targetLocale.toLowerCase());
      if (exact) return { voice: exact, langTag: exact.lang };

      if (targetLocale === 'es-419') {
        const latam = this.voices.find(v => /^(es-mx|es-us|es-co|es-ar|es-cl|es-pe|es-ec|es-419)/i.test(String(v.lang)));
        if (latam) return { voice: latam, langTag: latam.lang };
      }

      const anyEs = this.voices.find(v => String(v.lang).toLowerCase().startsWith('es'));
      return {
        voice: anyEs || null,
        langTag: anyEs ? anyEs.lang : (targetLocale === 'es-419' ? 'es-MX' : targetLocale)
      };
    }

    const targetEn = this.preferredAccent || 'en-US';
    const exactEn = this.voices.find(v => String(v.lang).toLowerCase() === targetEn.toLowerCase());
    if (exactEn) return { voice: exactEn, langTag: exactEn.lang };

    const anyEn = this.voices.find(v => String(v.lang).toLowerCase().startsWith('en'));
    return {
      voice: anyEn || null,
      langTag: anyEn ? anyEn.lang : targetEn
    };
  },

  stopActivePlayback() {
    if (Capacitor.isNativePlatform()) {
      TextToSpeech.stop().catch(() => {});
    }
    if (this.synth && typeof this.synth.cancel === 'function') {
      this.synth.cancel();
    }
    if (this.currentAudio) {
      try {
        this.currentAudio.pause();
      } catch (e) {
        // Ignorar
      }
      this.currentAudio = null;
    }
  },

  /**
   * Reproduce pronunciación priorizando audio grabado HTTPS del mismo idioma con fallback a SpeechSynthesis.
   * Nunca reproduce un audio inglés para un término español ni viceversa.
   */
  play(audioUrl, fallbackText, lang = 'en', triggerButton = null, options = {}) {
    const baseLang = this.normalizeLang(lang);
    const audioLang = options.audioLang ? this.normalizeLang(options.audioLang) : baseLang;

    this.stopActivePlayback();

    const canUseRecordedAudio = Boolean(
      audioUrl
      && typeof audioUrl === 'string'
      && audioUrl.startsWith('https://')
      && audioLang === baseLang
      && typeof Audio !== 'undefined'
    );

    if (canUseRecordedAudio) {
      const audio = new Audio(audioUrl);
      audio.playbackRate = this.preferredRate || 0.85;
      this.currentAudio = audio;
      this.lastEventLog = {
        mode: 'recorded_audio',
        url: audioUrl,
        text: fallbackText,
        lang: baseLang
      };

      let originalHtml = '';
      if (triggerButton) {
        triggerButton.classList.add('text-indigo-600', 'scale-105');
        originalHtml = triggerButton.innerHTML;
        triggerButton.innerHTML = `
          <span class="flex items-center gap-1" aria-hidden="true">
            <span class="audio-wave-bar"></span>
            <span class="audio-wave-bar"></span>
            <span class="audio-wave-bar"></span>
          </span>
        `;
      }

      const resetBtn = () => {
        if (triggerButton && originalHtml) {
          triggerButton.classList.remove('text-indigo-600', 'scale-105');
          triggerButton.innerHTML = originalHtml;
        }
        this.currentAudio = null;
      };

      audio.onended = resetBtn;
      audio.onerror = () => {
        resetBtn();
        this.speak(fallbackText, baseLang, triggerButton);
      };

      try {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch((err) => {
            resetBtn();
            // Si el navegador bloquea autoplay, evitamos error no capturado; si el archivo falló, usamos síntesis
            if (err && err.name === 'NotAllowedError') {
              this.lastEventLog = { mode: 'autoplay_blocked', text: fallbackText, lang: baseLang };
              return;
            }
            this.speak(fallbackText, baseLang, triggerButton);
          });
        }
      } catch (e) {
        resetBtn();
        this.speak(fallbackText, baseLang, triggerButton);
      }
      return true;
    }

    return this.speak(fallbackText, baseLang, triggerButton);
  },

  /**
   * Pronuncia un texto mediante @capacitor-community/text-to-speech en Android nativo
   * o Web Speech API en navegador, garantizando idioma coherente ('es' vs 'en').
   */
  speak(text, lang = 'en', triggerButton = null) {
    const cleanText = String(text || '').trim();
    const baseLang = this.normalizeLang(lang);
    if (!cleanText) {
      this.lastEventLog = { mode: 'unavailable', text: '', lang: baseLang };
      return false;
    }

    if (Capacitor.isNativePlatform()) {
      this.stopActivePlayback();
      const targetLocale = baseLang === 'es'
        ? (this.spanishVariant === 'es-419' ? 'es-MX' : (this.spanishVariant || 'es-ES'))
        : (this.preferredAccent || 'en-US');

      this.getVoiceAvailability(baseLang).then(async (avail) => {
        if (!avail.available) {
          this.lastEventLog = { mode: 'voice_missing', text: cleanText, lang: baseLang };
          UiFeedback.toast(
            baseLang === 'es'
              ? 'No hay voz en español instalada en este dispositivo.'
              : 'No hay voz en inglés instalada en este dispositivo.',
            'warning'
          );
          return;
        }

        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (isOffline && !avail.hasLocalVoice) {
          this.lastEventLog = { mode: 'offline_voice_unavailable', text: cleanText, lang: baseLang };
          UiFeedback.toast('Voz local no disponible sin internet. Instala el paquete de voz offline en Android.', 'warning');
          return;
        }

        this.lastEventLog = {
          mode: 'capacitor_tts',
          text: cleanText,
          lang: baseLang,
          utteranceLang: avail.langTag || targetLocale,
          voiceName: avail.voiceName,
          localService: avail.hasLocalVoice
        };

        const ttsOptions = {
          text: cleanText,
          lang: avail.langTag || targetLocale,
          rate: this.preferredRate || 0.85,
          pitch: 1.0,
          volume: 1.0,
          queueStrategy: QueueStrategy.Flush
        };
        if (avail.voiceIndex !== null && avail.voiceIndex >= 0) {
          ttsOptions.voice = avail.voiceIndex;
        }

        try {
          await TextToSpeech.speak(ttsOptions);
        } catch (err) {
          this.lastEventLog = { mode: 'tts_error', text: cleanText, lang: baseLang, error: err?.message || 'error' };
          UiFeedback.toast('No se pudo reproducir la pronunciación en este dispositivo.', 'warning');
        }
      });
      return true;
    }

    if (!this.synth || typeof SpeechSynthesisUtterance === 'undefined') {
      this.lastEventLog = { mode: 'unavailable', text: cleanText, lang: baseLang };
      return false;
    }

    this.stopActivePlayback();

    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.rate = this.preferredRate || 0.85;
    utterance.pitch = 1.0;

    const { voice, langTag } = this.selectVoiceForLanguage(baseLang);
    if (voice) {
      utterance.voice = voice;
    }
    utterance.lang = langTag;

    this.lastEventLog = {
      mode: 'speech_synthesis',
      text: cleanText,
      lang: baseLang,
      utteranceLang: utterance.lang,
      voiceName: voice ? voice.name : null
    };

    if (triggerButton) {
      triggerButton.classList.add('text-indigo-600', 'scale-105');
      const originalHtml = triggerButton.innerHTML;
      triggerButton.innerHTML = `
        <span class="flex items-center gap-1" aria-hidden="true">
          <span class="audio-wave-bar"></span>
          <span class="audio-wave-bar"></span>
          <span class="audio-wave-bar"></span>
        </span>
      `;

      const restore = () => {
        triggerButton.classList.remove('text-indigo-600', 'scale-105');
        triggerButton.innerHTML = originalHtml;
      };

      utterance.onend = restore;
      utterance.onerror = restore;
    }

    try {
      this.synth.speak(utterance);
      return true;
    } catch (e) {
      return false;
    }
  },

  /**
   * Reproducción automática al aparecer una palabra en ejercicio (respeta preferencias y evita duplicados).
   */
  playAutoPrompt({ text, lang, audioUrl = null, audioLang = null, token = '' } = {}) {
    if (!this.autoVoice || !this.readPromptOnAppear || !text) {
      return false;
    }
    const dedupKey = token || `${lang}:${text}`;
    if (this.lastAutoPromptToken === dedupKey) {
      return false;
    }
    this.lastAutoPromptToken = dedupKey;
    return this.play(audioUrl, text, lang, null, { audioLang: audioLang || lang });
  },

  /**
   * Reproducción automática al responder correctamente o con sinónimo válido (en el idioma real de la respuesta).
   */
  playAutoCorrectAnswer({ text, lang, audioUrl = null, audioLang = null, token = '' } = {}) {
    if (!this.autoVoice || !this.readCorrectAnswer || !text) {
      return false;
    }
    const dedupKey = token || `${lang}:${text}`;
    if (this.lastAutoAnswerToken === dedupKey) {
      return false;
    }
    this.lastAutoAnswerToken = dedupKey;
    return this.play(audioUrl, text, lang, null, { audioLang: audioLang || lang });
  },

  resetAutoTokens() {
    this.lastAutoPromptToken = null;
    this.lastAutoAnswerToken = null;
  }
};
