# Almacenamiento Seguro y Cifrado SQLCipher (Fase 3C)

## 1. Bearer Token en Android Keystore
* **Plugin:** `@capgo/capacitor-secure-storage` (`^9.0.2`).
* **Claves almacenadas:** `lf_auth_token`, `lf_auth_user_id`, `lf_auth_expires_at`.
* **Garantía:** Ante expiración o `401`, se elimina únicamente la credencial; la base SQLite del usuario y `sync_outbox` permanecen intactos.

---

## 2. SQLCipher en `@capacitor-community/sqlite` (`^9.0.0`)
* **Configuración:** `"androidIsEncryption": true` en `capacitor.config.json` bajo `plugins.CapacitorSQLite`.
* **Bases cifradas:** Exclusivamente las bases privadas por cuenta (`linguaflow_user_<userId>`). El catálogo compartido (`linguaflow_catalog`) permanece sin cifrar para rendimiento.
* **Estrategia de clave:** Generada aleatoriamente (32 bytes / 256 bits vía `crypto.getRandomValues`) si `!isSecretStored()`, guardada mediante `sqliteConnection.setEncryptionSecret(passphrase)`.
* **Migración recuperable de bases existentes sin cifrar:**
  1. Cerrar conexiones activas.
  2. Abrir sin cifrado, capturar conteos por tabla y respaldo JSON completo (`exportToJson('full', false)`).
  3. Cifrar in-place con `createConnection(dbName, true, 'encryption', 1, false)`.
  4. Reabrir con `mode: 'secret'`, verificar `isDatabaseEncrypted(dbName).result === true`, ejecutar `PRAGMA integrity_check` (`ok`) y validar conteos de registros.
  5. En caso de fallo, restaurar desde el respaldo JSON mediante `importFromJson`.

---

## 3. Licencia y Distribución de SQLCipher
* `@capacitor-community/sqlite` incluye SQLCipher Community Edition para Android.
* **Licencia:** SQLCipher Community Edition se distribuye bajo licencia **BSD-style** (open source). Para distribución comercial o en tienda (Google Play), debe incluirse el aviso de copyright/atribución de Zetetic LLC (SQLCipher) en la sección de licencias de código abierto de la aplicación.
