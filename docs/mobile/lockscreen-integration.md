# Integración de Express Lock Lesson con Pantalla de Bloqueo Android

## Alcance y principio de diseño

LinguaFlowMobile **no reemplaza** el PIN, patrón, contraseña ni biometría del sistema Android.
La integración con pantalla de bloqueo se realiza mediante **notificaciones locales estándar** de Android (`@capacitor/local-notifications@9.0.0`), iniciando la lección únicamente cuando el usuario interactúa con la notificación.

## Restricciones de seguridad cumplidas

- No se solicita `USE_FULL_SCREEN_INTENT` ni `SCHEDULE_EXACT_ALARM` (el permiso `SCHEDULE_EXACT_ALARM` del manifiesto del plugin se elimina explícitamente con `tools:node="remove"` en `android/app/src/main/AndroidManifest.xml`).
- No se utilizan overlays, servicios de accesibilidad, administración de dispositivo ni actividades lanzadas automáticamente sobre el bloqueo.
- No se utilizan notificaciones push de servidor.

## Privacidad en pantalla bloqueada

El canal `linguaflow_express_reminders` se crea con `visibility: 0` (`VISIBILITY_PRIVATE`) y contenido genérico:
- **Título:** `LinguaFlow · Lección express`
- **Mensaje:** `¡Es hora de practicar inglés!`

No se incluyen palabras, traducciones, estadísticas personales, racha ni identificadores de usuario en la notificación.

## Flujo al tocar la notificación

1. `ExpressReminderService.registerTapListener()` escucha `localNotificationActionPerformed`.
2. Al tocar la notificación (`extra.action === 'express_lock_lesson'` o ID `4101..4107`), la aplicación:
   - Restaura la cuenta desde `SecureTokenService` (online u offline si el token local no ha expirado).
   - Abre la base privada SQLCipher `linguaflow_user_<userId>`.
   - Carga la configuración guardada en `express_lock_config`.
   - Abre directamente `#express-lock-screen` utilizando únicamente el catálogo y repositorios SQLite locales.
   - Permite responder con `offlineEngine.js`, marcar «No estoy seguro» o saltar la práctica hacia el Dashboard.
