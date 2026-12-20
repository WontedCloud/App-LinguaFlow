# Permisos de Notificaciones en Android (FASE 4B)

## Permisos declarados

- `POST_NOTIFICATIONS` (Android 13 / API 33+): requerido para mostrar notificaciones locales.
- `RECEIVE_BOOT_COMPLETED` y `WAKE_LOCK`: incluidos por `@capacitor/local-notifications` para restaurar recordatorios locales tras reiniciar el dispositivo.
- `SCHEDULE_EXACT_ALARM`: **eliminado explícitamente** mediante `tools:node="remove"` en `android/app/src/main/AndroidManifest.xml`. Los recordatorios se programan como inexactos (`allowWhileIdle: false`).

## Flujo de solicitud y consentimiento

1. Los recordatorios están **desactivados por defecto** (`reminders_enabled = 0`) en la tabla `express_lock_config`.
2. Nunca se solicita `POST_NOTIFICATIONS` automáticamente al abrir la app por primera vez.
3. El permiso se consulta mediante `LocalNotifications.checkPermissions()` y solo se solicita (`requestPermissions()`) cuando el usuario activa explícitamente los recordatorios o pulsa **Verificar permiso** en Ajustes (tras mostrar explicación de su utilidad).

## Manejo cuando el permiso es denegado

- Si `checkPermissions()` / `requestPermissions()` devuelve `denied`:
  - No se programan notificaciones.
  - El interruptor de recordatorios permanece desactivado.
  - Se muestra el bloque de ayuda `#express-lock-perm-help` indicando la ruta del sistema: **Ajustes del sistema > Aplicaciones > LinguaFlow > Notificaciones**.
