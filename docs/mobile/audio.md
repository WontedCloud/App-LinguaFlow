# Sistema de Audio Nativo (Fase 3C)

## 1. Integración con `@capacitor-community/text-to-speech`
* **Plugin:** `@capacitor-community/text-to-speech@^9.0.0` (compatible con `@capacitor/core >= 9.0.0`).
* **Módulo:** `src/js/modules/audio.js` (`AudioPlayer`).
* **Interfaz conservada:** `AudioPlayer.play(audioUrl, fallbackText, lang, triggerButton, options)` y `AudioPlayer.speak(text, lang, triggerButton)`.

---

## 2. Comportamiento Multilingüe y Offline
1. **Diferenciación estricta de idioma:**
   * `'en'` usa `preferredAccent` (`en-US` o `en-GB`).
   * `'es'` usa `spanishVariant` (`es-ES`, `es-MX`, `es-419` → `es-MX`).
2. **Velocidad y detención:**
   * Respeta `preferredRate` (`0.5` a `1.5`, por defecto `0.85`).
   * `AudioPlayer.stopActivePlayback()` detiene inmediatamente el motor nativo (`TextToSpeech.stop()`), `SpeechSynthesis` y cualquier `<audio>` activo.
3. **Detección de voces locales (`localService`):**
   * `AudioPlayer.getVoiceAvailability(lang)` consulta `TextToSpeech.getSupportedVoices()` y `getSupportedLanguages()`, priorizando voces con `localService === true`.
   * **Sin conexión:** Si no existe una voz local instalada (`localService === false`) o falta el idioma en el dispositivo, se muestra un aviso comprensible al usuario y no se asume reproducción offline.
