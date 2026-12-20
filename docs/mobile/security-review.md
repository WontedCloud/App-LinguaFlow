# Revisión de Seguridad y Sesiones (Fase 3C)

## 1. Ciclo de Vida de Sesión y Credenciales
* **Almacenamiento seguro del Bearer Token:** Android Keystore mediante `@capgo/capacitor-secure-storage@^9.0.2` (`SecureTokenService`), sin `localStorage` ni `sessionStorage`.
* **Recuperación tras cierre completo:** Al iniciar, `ApiClient.getMe()` recupera el token almacenado y lo valida contra `GET /api/auth/me`.
* **Restauración offline sin red:** Si `GET /api/auth/me` falla por falta de conectividad (`!e?.status`) y el token no superó `expiresAt` localmente, se restaura la sesión offline para permitir práctica y registro en `sync_outbox`.
* **Reacción ante HTTP 401 (token expirado o revocado):** Se limpia únicamente el token en `SecureTokenService` y se solicita nueva autenticación (`sync:status` → `auth_required`); **nunca** se elimina `linguaflow_user_<userId>` ni `sync_outbox`.
* **Logout explícito:** Revoca el token en servidor (`POST /api/auth/mobile/logout`), limpia `SecureTokenService` y cierra `linguaflow_user_<userId>` conservando los datos locales y operaciones pendientes.

---

## 2. Protección de Bases Privadas (SQLCipher)
* **Separación estricta:** `linguaflow_catalog` (compartida, sin cifrado) vs. `linguaflow_user_<userId>` (privada por cuenta, cifrada con SQLCipher).
* **Gestión de clave:** Generada una sola vez con `crypto.getRandomValues` (256 bits) y almacenada mediante `setEncryptionSecret()` en el almacenamiento seguro nativo de `@capacitor-community/sqlite`. Nunca se incluye en JS compilado, ni en archivos de configuración ni en logs, y no se borra al cerrar sesión.
* **Cuentas múltiples:** Cambiar de cuenta cierra `linguaflow_user_<userA>` y abre `linguaflow_user_<userB>` con aislamiento total.
