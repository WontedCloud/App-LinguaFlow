# Integración con la API REST (LinguaFlowMobile - Fase 2)

## 1. Configuración Base
* **`VITE_API_BASE_URL`:** Leída en `src/js/modules/api.js` mediante `import.meta.env.VITE_API_BASE_URL` (fallback local `http://10.0.2.2:8000`).
* **Cabeceras por defecto:**
  * `Content-Type: application/json`
  * `Accept: application/json`
  * `X-Client-Platform: android`
  * `Authorization: Bearer <token>` (cuando existe sesión activa en memoria).

---

## 2. Almacenamiento del Token en Fase 2
* El Bearer Token se mantiene **exclusivamente en memoria** (`ApiClient.accessToken`).
* **No** se utiliza `localStorage` ni `sessionStorage` para guardar credenciales ni tokens.
* El almacenamiento cifrado persistente (Android Keystore / `EncryptedSharedPreferences`) se integrará en una fase posterior junto con SQLite.

---

## 3. Endpoints Conectados en `ApiClient`
| Categoría | Método y Endpoint | Uso en Fase 2 |
| :--- | :--- | :--- |
| **Auth Móvil** | `POST /api/auth/mobile/login` | Inicio de sesión y obtención de Bearer Token |
| **Auth Móvil** | `POST /api/auth/mobile/register` | Registro de cuenta nueva y obtención de Bearer Token |
| **Auth Móvil** | `POST /api/auth/mobile/logout` | Revocación de token en servidor y limpieza en memoria |
| **Auth** | `GET /api/auth/me` | Verificación de sesión Bearer activa |
| **Sync** | `GET /api/sync/catalog` | Método `ApiClient.syncCatalog()` listo para Fase 3 |
| **Sync** | `GET /api/sync/user-state` | Método `ApiClient.syncUserState()` listo para Fase 3 |
| **Práctica** | `GET /api/exercise/next`, `POST /api/exercise/validate`, `POST /api/exercise/unsure` | Flujo de práctica online |
| **Diccionario** | `GET /api/dictionary/catalog`, `/search`, `/lookup`, `/words/{id}`, `/personal`, `/review/preview`, `POST /personal/save`, `/remove` | Exploración y diccionario personal |
| **Favoritos / Progreso / Learning** | `/api/favorites*`, `/api/progress/*`, `/api/learning/*` | Pantallas de Favoritos, Progreso, Dashboard y Ajustes |
