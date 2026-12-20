# Contrato de Sincronización Offline-First

> **Estado:** Propuesta técnica para nuevos endpoints `/api/sync/*` en `LinguaFlowWeb`.  
> **Existente vs. Propuesto:** `LinguaFlowWeb` ya cuenta con idempotencia por `attempt_id` en `historial_respuestas` (`ExerciseRepository`) y `eventos_duda_palabras` (`PersonalDictionaryRepository`), así como el algoritmo SM-2 (`SpacedRepetitionService`) y el motor de validación (`ValidationEngineService`). Todo lo descrito bajo `/api/sync/*`, tablas de control (`sync_processed_operations`, registro de cambios del catálogo y tombstones) y ordenamiento por `device_seq` es **propuesto**.

---

## 1. Idempotencia General de `POST /api/sync/batch`

Además de la idempotencia de dominio existente por `attempt_id`, **todas** las operaciones enviadas a `POST /api/sync/batch` (incluyendo favoritos, diccionario personal, preferencias y práctica) deben estar protegidas por un registro general de operaciones procesadas.

### 1.1 Tabla Propuesta: `sync_processed_operations`
* `id` (PK)
* `usuario_id` (FK a `usuarios.id`)
* `op_id` (VARCHAR(64), identificador único generado por el cliente, ej. `op_<uuid>`)
* `operation_type` (VARCHAR(40))
* `payload_hash` (CHAR(64), SHA-256 del payload JSON canonicalizado)
* `status` (`applied`, `rejected`)
* `result_json` (JSON nullable con el resumen de resultado)
* `created_at` (TIMESTAMP)
* **Restricción:** `UNIQUE KEY uk_sync_user_op (usuario_id, op_id)`

### 1.2 Reglas de Evaluación
1. **Operación nueva:** No existe `(usuario_id, op_id)`. Se ejecuta la operación dentro de su transacción y se inserta el registro en `sync_processed_operations`.
2. **Operación repetida legítima (reintento):** Existe `(usuario_id, op_id)` y el `payload_hash` coincide exactamente. **No se vuelve a ejecutar** la lógica de negocio ni se modifican tablas; se devuelve `status: "already_synced"` con el resultado previo.
3. **Reutilización maliciosa o corrupta de `op_id`:** Existe `(usuario_id, op_id)` pero el `payload_hash` es **diferente**. Se **rechaza** inmediatamente la operación con `status: "rejected_conflict"` (`error_code: "op_id_payload_mismatch"`) y se registra evento de seguridad.

---

## 2. Ordenamiento Determinista de Eventos (Secuencia Monotónica)

No se debe confiar exclusivamente en `client_timestamp`, ya que los relojes de dispositivos móviles pueden estar desajustados o cambiar entre zonas horarias.

### 2.1 Secuencia Monotónica por Dispositivo
* Cada dispositivo (`device_id`) mantiene en SQLite un contador entero estrictamente creciente: `device_seq` (`1, 2, 3, ...`), asignado atómicamente al insertar cada operación en `sync_outbox`.
* Cada operación incluye: `device_id`, `device_seq`, y `client_timestamp` (ISO-8601 UTC).

### 2.2 Orden Determinista Gestionado por el Servidor
Antes de procesar un lote en `POST /api/sync/batch`:
1. **Validación de reloj:** El servidor calcula `effective_timestamp` acotando `client_timestamp` al intervalo `[server_time - max_past_window, server_time + 300s]` (evita fechas futuras o manipuladas).
2. **Orden dentro del mismo dispositivo:** Para un mismo `device_id`, prevalece estrictamente `device_seq ASC`.
3. **Orden determinista global en el lote:** Se ordenan todas las operaciones por la tupla:
   `(effective_timestamp ASC, server_received_index ASC, device_id ASC, device_seq ASC)`.

### 2.3 Resolución de Intentos Simultáneos Multi-Dispositivo sobre la Misma Palabra
Si el Dispositivo A y el Dispositivo B practican offline la misma `palabra_id`:
1. Cada dispositivo envía sus intentos con su `device_id`, `device_seq` y `attempt_id` único.
2. En el servidor, al procesar cada `exercise_attempt`, se bloquea la fila del usuario en `progreso_palabras` (`SELECT ... FOR UPDATE` dentro de la transacción de la operación).
3. El servidor aplica SM-2 secuencialmente en el orden determinista definido en 2.2 (primero el intento con menor `effective_timestamp` / desempate determinista, luego el siguiente sobre el nuevo estado SM-2 resultante).
4. Ningún intento se pierde ni sobrescribe a ciegas; ambos quedan en `historial_respuestas` y el estado SM-2 final consolidado se devuelve en `updated_progress` para reconciliar ambos dispositivos.

---

## 3. `GET /api/sync/catalog` (Sincronización Incremental del Catálogo)

### 3.1 Problema Detectado en el Esquema Actual
En `LinguaFlowWeb`, `palabras` tiene `actualizado_en`, pero las tablas hijas (`detalles_gramaticales`, `acepciones`, `traducciones`, `relaciones_lexicas`, `ejemplos`, `formas_flexionadas`) **no** tienen `actualizado_en` ni `deleted_at`. Además, la paginación por `page` con filtro `since` puede perder filas si el catálogo cambia entre páginas.

### 3.2 Mecanismo Propuesto: Cursor de Versión / Registro de Cambios
Se propone una tabla aditiva **`sync_catalog_changelog`** (o secuencia monotónica `catalog_version` por cambio en el catálogo):
* Campos: `version` (`BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY`), `entity_type` (`word`, `level`, `category`, `achievement`), `entity_id`, `action` (`upsert`, `delete`), `changed_at`.
* **Regla de propagación:** Cualquier alta, modificación o eliminación en `palabras` **o en cualquiera de sus tablas hijas** (`traducciones`, `ejemplos`, `acepciones`, `detalles_gramaticales`, `relaciones_lexicas`, `formas_flexionadas`) registra un evento `upsert` para la `palabra_id` padre (o `delete` si se elimina la palabra) incrementando `version`.

### 3.3 Contrato `GET /api/sync/catalog`
* **Parámetros:**
  * `cursor` *(entero >= 0, default `0`)*: Última `catalog_version` confirmada por el cliente.
  * `limit` *(entero 10..200, default `100`)*: Tamaño del bloque.
* **Comportamiento:**
  * Si `cursor = 0`: Devuelve bloque inicial de palabras activas + `reference_tables` (`niveles`, `categorias_gramaticales`, `logros`) y el `next_cursor` correspondiente.
  * Si `cursor > 0`: Consulta `sync_catalog_changelog WHERE version > :cursor ORDER BY version ASC LIMIT :limit`, agrupa los `entity_id` únicos y devuelve:
    * `upserts`: Fichas completas actualizadas (palabra + todas sus tablas hijas actuales) para reemplazo atómico en SQLite.
    * `deletes`: IDs de palabras eliminadas (`action = 'delete'`) para borrar de SQLite.
    * `next_cursor`: Última `version` incluida en la respuesta.
    * `has_more`: Booleano indicando si quedan cambios posteriores a `next_cursor`.
* **Ventaja:** Al avanzar estrictamente por `cursor` monotónico (`version`), nunca se pierden ni duplican cambios ocurridos mientras el cliente descarga páginas sucesivas.

---

## 4. `GET /api/sync/user-state` (Estado del Usuario y Tombstones)

### 4.1 Problema Detectado en el Esquema Actual
`palabras_favoritas` y `diccionario_personal` actualmente eliminan filas físicamente (`DELETE`), por lo que una consulta incremental no puede detectar qué palabras fueron quitadas desde otro dispositivo.

### 4.2 Propuesta: Tombstones / Eventos Explícitos de Eliminación
Se propone una tabla aditiva **`sync_user_changelog`** (o tombstones `sync_user_tombstones` por usuario):
* Campos: `id` (`BIGINT UNSIGNED AUTO_INCREMENT`), `usuario_id`, `entity_type` (`favorite`, `personal_dictionary`), `palabra_id`, `action` (`upsert`, `delete`), `version` / `created_at`.
* Cuando un usuario quita un favorito o elimina una entrada de `diccionario_personal`, se registra el evento `delete` (tombstone) con su `id` monotónico.

### 4.3 Contrato `GET /api/sync/user-state`
* **Auth:** Obligatoria (`Authorization: Bearer <token>`).
* **Parámetros:** `cursor` *(entero >= 0, default `0`)* para cambios incrementales desde la última sincronización.
* **Respuesta (`200 OK`):**
  * `next_cursor`: Nuevo cursor del usuario.
  * `user` y `preferences` (estado actual).
  * `progress`: Registros de `progreso_palabras` actualizados.
  * `favorites_upserts`: Favoritos activos actualizados.
  * `favorites_deletes`: Array de `palabra_id` eliminados desde `cursor` (para `DELETE` en SQLite).
  * `personal_upserts`: Entradas activas de `diccionario_personal`.
  * `personal_deletes`: Array de `palabra_id` eliminados desde `cursor`.
  * `achievements`: Logros desbloqueados en `logros_usuario`.

---

## 5. `POST /api/sync/batch` y Modelo Transaccional

### 5.1 Request Body
```json
{
  "device_id": "android_uuid_...",
  "operations": [
    {
      "op_id": "op_01J...",
      "device_seq": 42,
      "type": "exercise_attempt",
      "attempt_id": "att_01J...",
      "client_timestamp": "2026-12-15T18:10:00Z",
      "payload": {
        "word_id": 1,
        "user_answer": "hermoso",
        "direction": "en_es",
        "time_ms": 3400
      }
    }
  ]
}
```
*(Límite máximo recomendado: 50 operaciones por lote).*

### 5.2 Procesamiento Individual, Transacciones y Errores Parciales
* **Granularidad transaccional:** Cada operación dentro de `operations` se ejecuta en su **propia transacción PDO** (`beginTransaction()` → verificar `sync_processed_operations` → bloquear/actualizar dominio → registrar `sync_processed_operations` → `commit()`).
* **Por qué por operación y no todo el lote en una sola transacción:** Si la operación #17 falla por un error de validación de datos (`word_id` inexistente) o conflicto de `op_id`, hacer rollback de todo el lote obligaría al móvil a reintentar las 16 operaciones válidas anteriores innecesariamente.
* **Manejo de errores parciales:**
  * Si una operación falla por validación de negocio o `op_id_payload_mismatch`, se hace `rollBack()` **solo de esa operación**, se registra su estado en `results[]` (`status: "error"` o `"rejected_conflict"`, `retryable: false`) y el servidor **continúa** procesando las operaciones restantes del lote.
  * Si ocurre un error transitorio de infraestructura (ej. deadlock o timeout), se hace `rollBack()` de esa operación y se devuelve `status: "error"`, `retryable: true`.
* **Respuesta (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "server_time": "2026-12-15T19:46:00+00:00",
    "results": [
      { "op_id": "op_01J...", "device_seq": 42, "status": "applied", "retryable": false },
      { "op_id": "op_02J...", "device_seq": 43, "status": "already_synced", "retryable": false },
      { "op_id": "op_03J...", "device_seq": 44, "status": "rejected_conflict", "error": "op_id_payload_mismatch", "retryable": false }
    ],
    "updated_progress": [],
    "unlocked_achievements": []
  }
}
```
* **Política de reintentos en Android:**
  * `applied` / `already_synced` → Eliminar de `sync_outbox`.
  * `rejected_conflict` / `validation_error` (`retryable: false`) → Sacar de la cola activa (mover a log de errores/cuarentena local) para no bloquear futuras sincronizaciones.
  * Error de red / `5xx` / `retryable: true` → Mantener en `sync_outbox` y reintentar con *exponential backoff*.

---

## 6. Conservación del Algoritmo SM-2

* El cálculo oficial permanece en `SpacedRepetitionService` (`LinguaFlowWeb`):
  * `MIN_EASINESS_FACTOR = 1.30`, `DEFAULT_EASINESS_FACTOR = 2.50`.
  * Umbrales de calidad `q` (0..5): `THRESHOLD_FAST_MS = 5000`, `THRESHOLD_NORMAL_MS = 12000`, `THRESHOLD_TYPO_FAST_MS = 8000`, `THRESHOLD_INCORRECT_ATTEMPT_MS = 15000`.
* En `LinguaFlowMobile`, el motor local aplica exactamente la misma fórmula para retroalimentación inmediata offline, pero el servidor recalcula de forma autoritativa al recibir el `attempt_id` en `POST /api/sync/batch` y devuelve `updated_progress` para mantener la verdad única en MySQL.

