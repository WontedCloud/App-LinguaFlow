# Limitaciones del Modelo de Sincronización y Seguridad (Fase 3B)

## 1. Limitaciones Conocidas del Modelo Actual
1. **Sin recálculo retroactivo de SM-2:** Los intentos sincronizados desde múltiples dispositivos se aplican en orden de aceptación del servidor (`SyncBatchService.php`), conciliando `updated_progress` en SQLite. No se reescriben eventos históricos ya consolidados.
2. **Progreso offline provisional:** Mientras no hay conexión, el cálculo SM-2 en `offlineEngine.js` es provisional; al sincronizar, el servidor recalcula de forma autoritativa y actualiza SQLite con `updated_progress`.
3. **Sesiones de práctica offline:** Los intentos offline se envían con `session_id = null` en `POST /api/sync/batch`, ya admitido por `historial_respuestas` y `eventos_duda_palabras`.
4. **Cierre de sesión con operaciones pendientes:** Si el usuario cierra sesión sin red, su base privada `linguaflow_user_<id>` y su `sync_outbox` permanecen intactos en SQLite para sincronizarse cuando vuelva a iniciar sesión.

---

## 2. Evaluación de SQLCipher antes de Producción
* `@capacitor-community/sqlite@9.0.0` soporta SQLCipher en Android (`androidIsEncryption: true`).
* Antes de distribuir a producción con datos reales, se recomienda activar SQLCipher específicamente sobre las bases privadas `linguaflow_user_<id>`, generando una clave aleatoria por instalación almacenada en Android Keystore mediante `@capgo/capacitor-secure-storage`.
