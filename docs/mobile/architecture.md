# Arquitectura de Integración Móvil (LinguaFlowWeb ↔ LinguaFlowMobile)

> **Estado del documento:** Propuesta de diseño (sin cambios aplicados en código ni base de datos).  
> **Principio rector:** Conservar intacto el núcleo PHP + MySQL de `LinguaFlowWeb`, evitando duplicar lógica de negocio y manteniendo 100% operativa la versión web actual.

---

## 1. Visión General: Lo Existente vs. Lo Propuesto

### 1.1 Arquitectura Actual (`LinguaFlowWeb` - Existente)
* **Runtime:** PHP 8.2+ con autoloader PSR-4 propio (`src/Autoloader.php`), sin framework externo.
* **Base de datos:** MySQL 8.0+ vía PDO (`src/Core/Database.php`, `config/database.php`).
* **Capa HTTP:** Front controller en `public/index.php` con `Router`, `Request`, `Response`, `Controller`, `Session`, `Security` y `RateLimiter` (`src/Core/`).
* **Frontend Web:** SPA servida por PHP (`src/Views/layouts/main.php`) + módulos ES6 nativos (`public/assets/js/`) + CSS compilado (`public/assets/css/tailwind.min.css` y `app.css`).
* **Lógica de dominio existente:**
  * `SpacedRepetitionService` (SM-2: `MIN_EASINESS_FACTOR = 1.30`, `DEFAULT_EASINESS_FACTOR = 2.50`, umbrales de tiempo `5000 ms`, `12000 ms`, `8000 ms`, `15000 ms`).
  * `ValidationEngineService` (estados `correct`, `alternative`, `minor_typo`, `incorrect`).
  * `PersonalDictionaryRepository` (diccionario personal y eventos idempotentes `"No estoy seguro"` en `eventos_duda_palabras` por `attempt_id`).
  * `ExerciseRepository` (registro idempotente de respuestas en `historial_respuestas` por `attempt_id`).
  * `GamificationService` y `LearningRecommendationService`.
  * `DictionaryService` (búsqueda híbrida y enriquecimiento con proveedores externos HTTPS).

### 1.2 Arquitectura Objetivo (`LinguaFlowWeb` + `LinguaFlowMobile` - Propuesto)
```text
┌────────────────────────────────────────────────────────────────────┐
│                    LinguaFlowMobile (Android APK)                  │
│                     Capacitor + WebView + ES6                      │
│  ┌──────────────────┐   ┌───────────────────┐   ┌───────────────┐  │
│  │ UI / Módulos JS  │◄─►│  Motor Local      │◄─►│    SQLite     │  │
│  │ (reutilizados)   │   │  (SM-2 / Validador│   │ (catálogo +   │  │
│  └────────┬─────────┘   │   + Outbox + Seq) │   │  sync_outbox) │  │
│           │             └─────────┬─────────┘   └───────────────┘  │
│           │                       │ Red disponible                 │
│           ▼                       ▼                                │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ Capa de Transporte HTTP (Bearer Token + JSON + Retries)      │  │
│  └──────────────────────────────┬───────────────────────────────┘  │
└─────────────────────────────────┼──────────────────────────────────┘
                                  │ HTTPS + CORS
                                  ▼
┌────────────────────────────────────────────────────────────────────┐
│                  LinguaFlowWeb (PHP 8.2+ / MySQL 8.0+)             │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ Capa HTTP Dual (estrictamente separada):                     │  │
│  │  • Sin Authorization: Sesión PHP (Cookie HttpOnly) + CSRF    │  │
│  │  • Con Authorization: Bearer Token (sin fallback a sesión)   │  │
│  └──────────────┬───────────────────────────────┬───────────────┘  │
│                 ▼                               ▼                  │
│  ┌──────────────────────────┐    ┌──────────────────────────────┐  │
│  │ Controladores Existentes │    │ Nuevos Controladores Móviles │  │
│  │ (Auth, Exercise, Dict,   │    │ • AuthTokenController        │  │
│  │  Favorite, Progress,     │    │ • SyncController             │  │
│  │  Learning)               │    └──────────────┬───────────────┘  │
│  └──────────────┬───────────┘                   │                  │
│                 └───────────────┬───────────────┘                  │
│                                 ▼                                  │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │ Servicios y Repositorios Existentes (Reutilizados)           │  │
│  │ SpacedRepetitionService, ValidationEngineService,            │  │
│  │ ExerciseRepository, PersonalDictionaryRepository,            │  │
│  │ ProgressRepository, WordRepository, GamificationService      │  │
│  └──────────────────────────────┬───────────────────────────────┘  │
│                                 ▼                                  │
│                        MySQL (vocab_learning_db)                   │
└────────────────────────────────────────────────────────────────────┘
```

---

## 2. Compatibilidad y Reutilización sin Duplicar Lógica

### 2.1 Cómo no romper la versión web
1. **Rutas web y cookies intactas:** `Session::start()`, `LINGUAFLOW_SESSID`, `SameSite=Lax` y la validación CSRF en `Controller::requireCsrf()` siguen funcionando exactamente igual para navegadores web.
2. **Aislamiento estricto por cabecera `Authorization`:**
   * Si la petición **no** incluye cabecera `Authorization`, se ejecuta el flujo web estándar (sesión PHP + CSRF).
   * Si la petición **sí** incluye cabecera `Authorization`, se valida exclusivamente el Bearer Token. **Nunca** se recurre a `Session::getAuthUser()` como alternativa si el token es inválido, expirado o malformado.
3. **Resolución unificada del usuario autenticado:** `Controller::requireAuth()` y `Controller::getAuthUser()` devolverán exactamente la misma estructura de usuario (`['id', 'nombre', 'email', 'nivel_actual', ...]`) independientemente de si la autenticación provino de sesión web o Bearer Token.

### 2.2 Reutilización de Servicios y Repositorios Existentes
* El futuro `SyncController` **no** reimplementará cálculos SM-2, validación de respuestas ni reglas de gamificación en backend.
* En `POST /api/sync/batch`, cada operación delegará directamente en los componentes existentes:
  * **Intentos de práctica:** `ValidationEngineService`, `SpacedRepetitionService`, `ExerciseRepository::recordAnswer()`, `ProgressRepository`, `GamificationService`.
  * **Eventos "No estoy seguro":** `PersonalDictionaryRepository::recordUnsureEvent()`.
  * **Favoritos:** `WordRepository` (operación explícita idempotente por estado).
  * **Diccionario personal:** `PersonalDictionaryRepository`.
  * **Preferencias y metas:** `LearningRepository`.

### 2.3 Equivalencia de Validación Offline (`ValidationEngineService.php` ↔ JS)
Para que la validación offline en `LinguaFlowMobile` sea idéntica a la del servidor (`ValidationEngineService.php` es la fuente de verdad):
* **Reutilización base:** Se parte de `public/assets/js/utils/textNormalizer.js` (ya existente en `LinguaFlowWeb`, con `normalize()`, `stripDiacritics()` preservando `ñ`, y `levenshtein()`).
* **Paridad de reglas:** El validador JS offline replicará exactamente las reglas de `ValidationEngineService::validate()` (coincidencia exacta con principal → `correct`, alternativa válida → `alternative`, tolerancia a typo leve sin falsos positivos parciales → `minor_typo`, fallo → `incorrect`).
* **Casos de referencia compartidos (Golden Dataset):** Se mantendrá un archivo compartido de casos de prueba JSON (`validation_reference_cases.json`) ejecutado tanto contra `ValidationEngineService.php` (PHP) como contra el validador JS de `LinguaFlowMobile` en cada cambio.

---

## 3. Seguridad y Aislamiento de Datos

1. **Validación estricta de entrada:** Toda petición móvil pasa por `Request` y las mismas reglas de validación/sanitización (`Security::sanitize()`, tipos estrictos, límites de longitud).
2. **Separación por `usuario_id`:**
   * En MySQL: El `usuario_id` se obtiene **exclusivamente** del token Bearer validado en servidor (nunca de parámetros enviados por el cliente).
   * En SQLite (móvil): Al cerrar sesión o cambiar de cuenta, los datos privados del usuario anterior deben limpiarse (o aislarse por archivo `linguaflow_user_<id>.db`), previa verificación de la cola `sync_outbox`.
3. **CORS con orígenes permitidos:**
   * En producción web actual no hay cabeceras CORS.
   * Propuesta: Añadir configuración `CORS_ALLOWED_ORIGINS` en `.env` (ej. `https://localhost,http://localhost,capacitor://localhost`) y responder `OPTIONS` preflight únicamente para orígenes explícitamente permitidos (nunca `*` con tokens).
4. **Cero secretos en el APK:**
   * Las claves de proveedores externos (`DATAMUSE_API_KEY`, `MERRIAM_WEBSTER_SPANISH_API_KEY`) y credenciales de MySQL permanecen exclusivamente en `.env` del servidor `LinguaFlowWeb`.

---

## 4. Decisiones de Diseño Clave (Resumen)

| Área | Decisión | Motivo |
| :--- | :--- | :--- |
| **Auth Móvil** | Bearer Token opaco (hash SHA-256 en BD) sin fallback a sesión web | Evita problemas de cookies `SameSite=Lax`/CSRF y previene mezcla accidental de contextos de sesión. |
| **Idempotencia General** | Tabla `sync_processed_operations` por `(usuario_id, op_id)` + `payload_hash` | Garantiza que ninguna operación de `sync/batch` se ejecute dos veces y rechaza reutilización de `op_id` con distinto payload. |
| **Ordenamiento** | Secuencia monotónica por dispositivo (`device_seq`) + orden determinista en servidor | Evita depender solo de relojes de cliente potencialmente desajustados. |
| **Catálogo Incremental** | Cursor monotónico de versión (`catalog_version` / change-log) | Detecta cambios en tablas hijas y eliminaciones sin perder filas durante la paginación. |
| **Estado de Usuario** | Tombstones / eventos explícitos de eliminación | Permite propagar borrados de favoritos y diccionario personal a otros dispositivos. |
| **Transacciones** | Transacción atómica por operación individual en `sync/batch` | Evita que un error parcial aborte operaciones válidas del mismo lote. |
