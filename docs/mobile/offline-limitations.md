# Limitaciones del Modelo Offline, Audio y Sincronización (Fase 3C)

## 1. Limitaciones Conocidas
1. **Sin recálculo retroactivo de SM-2:** Los intentos sincronizados desde múltiples dispositivos se aplican en orden de aceptación del servidor (`SyncBatchService.php`), conciliando `updated_progress` en SQLite.
2. **Progreso offline provisional:** Mientras no hay conexión, el cálculo SM-2 en `offlineEngine.js` es provisional; al sincronizar, el servidor recalcula de forma autoritativa y actualiza SQLite con `updated_progress`.
3. **Sesiones de práctica offline:** Los intentos offline se envían con `session_id = null` en `POST /api/sync/batch`, ya admitido por `historial_respuestas` y `eventos_duda_palabras`.
4. **Cierre de sesión con operaciones pendientes:** Si el usuario cierra sesión sin red, su base privada `linguaflow_user_<id>` (cifrada con SQLCipher) y su `sync_outbox` permanecen intactos para sincronizarse cuando vuelva a iniciar sesión.
5. **Voces TTS offline:** La reproducción sin internet requiere que el usuario tenga instalado el paquete de voz local (`localService === true`) en Android para el idioma correspondiente (`en` / `es`). Si solo hay voces remotas o falta el idioma, la aplicación muestra un aviso comprensible y no asume disponibilidad offline.
6. **Cambio de dispositivo o reinstalación:** Al reinstalar la aplicación o cambiar de teléfono, se genera un nuevo `device_id` y una nueva clave SQLCipher local; el historial ya sincronizado se recupera desde MySQL mediante `GET /api/sync/user-state` tras autenticarse.

---

## 2. Estado de SQLCipher
* SQLCipher está **activo** en Fase 3C (`androidIsEncryption: true` en `capacitor.config.json`) para todas las bases privadas `linguaflow_user_<id>`, con clave aleatoria de 256 bits almacenada mediante `setEncryptionSecret()` y migración recuperable para bases preexistentes.
