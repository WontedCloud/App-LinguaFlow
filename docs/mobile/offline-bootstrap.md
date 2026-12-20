# Bootstrap Offline y Descarga Inicial (Fase 3A)

## 1. Flujo de Inicialización (`InitialSyncService`)
Implementado en `src/js/services/initialSyncService.js` utilizando exclusivamente los endpoints existentes de Fase 1B:
* `GET /api/sync/catalog`
* `GET /api/sync/user-state`

---

## 2. Descarga Reanudable del Catálogo
1. Lee `catalog_init_complete` y `catalog_init_after_id` desde `sync_metadata` en `linguaflow_catalog`.
2. Mientras `catalog_init_complete !== '1'`:
   * Solicita `GET /api/sync/catalog?cursor=0&after_id=<afterId>&limit=100`.
   * En la primera página (`afterId === 0`), guarda `reference_tables` (`niveles`, `categorias_gramaticales`, `logros`) y `catalog_init_snapshot_cursor = res.snapshot_cursor`.
   * Inserta/actualiza cada palabra y sus entidades hijas dentro de una transacción SQLite y persiste `catalog_init_after_id = res.next_after_id`.
   * Si la descarga se interrumpe (cierre de app o pérdida de red), la siguiente ejecución reanuda exactamente desde el último `after_id` confirmado sin duplicar filas.
   * **Solo cuando `has_more === false`**, marca `catalog_init_complete = '1'` y fija `catalog_cursor = snapshot_cursor`.
3. A partir de ese momento, ejecuta sincronización incremental (`GET /api/sync/catalog?cursor=<catalog_cursor>`) aplicando `upserts.words` y `deletes.words`.

---

## 3. Descarga del Estado del Usuario
1. Abre la base aislada `linguaflow_user_<userId>`.
2. Lee `user_state_cursor` de `sync_metadata` (0 en la primera vez).
3. Llama a `GET /api/sync/user-state?cursor=<cursor>`.
4. Aplica transaccionalmente `preferences`, `upserts` (`progress`, `favorites`, `personal_dictionary`, `achievements`) y tombstones `deletes`, actualizando `user_state_cursor = res.next_cursor`.
