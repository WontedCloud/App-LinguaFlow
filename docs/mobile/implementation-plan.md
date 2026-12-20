# Plan de Implementación y Estrategia de Pruebas

> **Estado:** Plan pendiente de aprobación antes de escribir código.  
> **Alcance:** Preparación mínima de `LinguaFlowWeb` + base de `LinguaFlowMobile` sin alterar la lógica de negocio ni romper la versión web.

---

## 1. Fases de Implementación

### Fase 1: Preparación Mínima en `LinguaFlowWeb` (Backend PHP + MySQL)
1. **Migración aditiva e idempotente** (sin alterar tablas existentes):
   * `api_tokens` (tokens Bearer con `token_hash` SHA-256, `device_id`, `expires_at`, `revoked_at`).
   * `sync_processed_operations` (idempotencia general de `sync/batch` por `(usuario_id, op_id)` y `payload_hash`).
   * `sync_catalog_changelog` (cursor monotónico `version` para cambios en `palabras`, tablas hijas y eliminaciones).
   * `sync_user_changelog` (tombstones/eventos de eliminación para `palabras_favoritas` y `diccionario_personal`).
2. **CORS y Seguridad en `Controller.php` / `Security.php`:**
   * Configurar `CORS_ALLOWED_ORIGINS` en `.env` y manejo de `OPTIONS`.
   * Extender `Controller::requireAuth()` y `getAuthUser()` para validar `Authorization: Bearer <token>` **sin fallback** a sesión web cuando la cabecera `Authorization` esté presente.
   * Omitir `requireCsrf()` únicamente cuando la autenticación sea por Bearer Token válido.
3. **`AuthTokenController`:** Endpoints `/api/auth/mobile/login`, `/api/auth/mobile/register`, `/api/auth/mobile/logout` reutilizando `UserRepository`, `LearningRepository`, `Security` y `RateLimiter`.
4. **`SyncController`:** Endpoints `GET /api/sync/catalog`, `GET /api/sync/user-state` y `POST /api/sync/batch` con procesamiento cronológico determinista por `(effective_timestamp, server_received_index, device_id, device_seq)` y transacciones atómicas por operación, reutilizando `ValidationEngineService`, `SpacedRepetitionService`, `ExerciseRepository`, `PersonalDictionaryRepository`, `ProgressRepository`, `WordRepository` y `GamificationService`.

### Fase 2: Bootstrap de `LinguaFlowMobile` (Capacitor Android)
1. Inicializar proyecto Capacitor + `@capacitor/android` en `LinguaFlowMobile`.
2. Migrar el shell HTML (`src/Views/layouts/main.php` + vistas parciales) a `index.html` estático.
3. Portar módulos JS reutilizables (`textNormalizer.js`, `i18n.js`, `theme.js`, `api.js`, `audio.js`, `app.js`, etc.) con almacenamiento cifrado del token (Android Keystore / `EncryptedSharedPreferences`).

### Fase 3: Persistencia SQLite, Paridad de Validación y SyncManager
1. Crear esquema SQLite espejo + `sync_outbox` (con contador monotónico `device_seq` por `device_id`) + `sync_metadata` (cursores de catálogo y usuario).
2. Implementar validador JS offline equivalente a `ValidationEngineService.php` y motor SM-2 local equivalente a `SpacedRepetitionService.php`.
3. Implementar `SyncManager` conectado a `@capacitor/network` y `@capacitor/app` para push por lotes (`POST /api/sync/batch`) y pull incremental (`GET /api/sync/catalog`, `GET /api/sync/user-state`).
4. Integrar `@capacitor-community/text-to-speech` en `audio.js`.

---

## 2. Equivalencia de Validación Offline (Casos de Referencia Compartidos)

Para garantizar que la validación offline en `LinguaFlowMobile` produzca exactamente los mismos resultados (`correct`, `alternative`, `minor_typo`, `incorrect`) que `ValidationEngineService.php`:

1. **Archivo compartido de casos de referencia (`validation_reference_cases.json`):**
   * Se definirá un conjunto de casos dorados (*golden cases*) versionado y ejecutado tanto por PHP (`LinguaFlowWeb`) como por JS (`LinguaFlowMobile`).
2. **Cobertura mínima obligatoria de los casos compartidos:**
   * Coincidencia exacta con traducción principal → `correct`.
   * Coincidencia con traducción alternativa / sinónimo válido → `alternative`.
   * Normalización de mayúsculas, espacios múltiples y signos de puntuación → `correct` / `alternative`.
   * Manejo de diacríticos y preservación estricta de `ñ` (ej. `año` vs `ano`) según `TextNormalizer.stripDiacritics()`.
   * Errores tipográficos leves dentro del umbral Levenshtein → `minor_typo`.
   * Rechazo estricto de coincidencias parciales engañosas o palabras demasiado cortas → `incorrect`.
   * Entradas vacías o solo espacios → `incorrect`.

---

## 3. Matriz de Pruebas Requeridas

| Escenario | Qué se verifica | Resultado esperado |
| :--- | :--- | :--- |
| **1. Inicio de sesión móvil y aislamiento** | `POST /api/auth/mobile/login`, token inválido con cookie web activa, rate limit. | Token emitido con `token_hash` en BD. Si `Authorization: Bearer <invalido>` se envía junto a cookie web válida, responde **`401`** (nunca recurre a sesión web). |
| **2. Sincronización repetida (Idempotencia)** | Enviar el mismo `POST /api/sync/batch` con idéntico `op_id` y `payload_hash`. Luego enviar mismo `op_id` con distinto payload. | Repetición idéntica: `already_synced` sin re-ejecución. Mismo `op_id` con distinto payload: `rejected_conflict` (`op_id_payload_mismatch`). |
| **3. Errores parciales en lote** | Lote de 5 ops donde la op #3 tiene `word_id` inválido y las demás son válidas. | Ops #1, #2, #4, #5 se confirman (`applied`); op #3 hace rollback individual (`error`, `retryable: false`). |
| **4. Pérdida de conexión** | Usuario practica offline, marca `"No estoy seguro"` y agrega/quita favoritos. | SQLite guarda todo con `device_seq` creciente en `sync_outbox`; al volver la red, `SyncManager` vacía la cola en orden. |
| **5. Conflictos entre dispositivos** | Dispositivo A y Dispositivo B practican la misma palabra offline y sincronizan. Además B elimina un favorito que A tenía. | SM-2 se calcula cronológicamente en servidor sin perder intentos; `sync_user_changelog` propaga el tombstone del favorito eliminado a A. |
| **6. Paginación de catálogo con cambios concurrentes** | Se modifica una traducción hija mientras el móvil descarga `GET /api/sync/catalog`. | Al usar `cursor` monotónico (`sync_catalog_changelog`), la modificación queda registrada con `version > cursor` y se entrega sin pérdida. |
| **7. Cambios de cuenta en el mismo dispositivo** | Usuario A cierra sesión y Usuario B inicia sesión en el mismo Android. | Se advierte/sincroniza `sync_outbox` de A antes de limpiar su SQLite; B no accede a datos de A y cualquier `op_id`/`attempt_id` de A bajo sesión de B es rechazado. |

---

## 4. Riesgos Restantes

1. **Intercalación acentual (`utf8mb4_0900_as_ci` en MySQL vs SQLite):** SQLite no maneja tildes igual que MySQL en `LIKE`; requerirá columna normalizada auxiliar o filtrado en JS con `TextNormalizer.stripDiacritics()`.
2. **Desincronización de `session_id` offline:** Se mitigará enviando `session_id = null` en `POST /api/sync/batch` (ya admitido por `historial_respuestas.sesion_id NULL` y `eventos_duda_palabras.sesion_id NULL`).
3. **Reloj del dispositivo desajustado (`client_timestamp`):** Mitigado parcialmente por `device_seq` dentro del mismo dispositivo y acotación de `effective_timestamp` en servidor; entre dos dispositivos distintos con relojes muy desfasados el desempate será por orden de llegada al servidor.
4. **Mantenimiento de `sync_catalog_changelog`:** Cualquier script futuro de importación léxica (`import_lexicon_phase8.php` o similares) deberá emitir eventos al changelog para no quedar fuera de sincronización incremental.
