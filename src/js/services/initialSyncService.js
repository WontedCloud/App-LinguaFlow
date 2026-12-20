/**
 * initialSyncService.js
 * Servicio de descarga inicial y sincronización incremental de lectura (Fase 3A).
 * Consume GET /api/sync/catalog y GET /api/sync/user-state y persiste en SQLite
 * con soporte de reanudación ante interrupciones.
 */
import { TextNormalizer } from '../utils/textNormalizer.js';

export class InitialSyncService {
  constructor(sqliteClient, apiClient) {
    this.sqlite = sqliteClient;
    this.api = apiClient;
  }

  async getMeta(dbName, key, defaultValue = null) {
    const rows = await this.sqlite.query(dbName, 'SELECT valor FROM sync_metadata WHERE clave = ? LIMIT 1', [key]);
    return rows.length > 0 ? rows[0].valor : defaultValue;
  }

  async setMeta(dbName, key, value) {
    await this.sqlite.run(
      dbName,
      `INSERT INTO sync_metadata (clave, valor, actualizado_en)
       VALUES (?, ?, ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`,
      [key, String(value), new Date().toISOString()]
    );
  }

  async batchInsertRows(dbName, sqlPrefix, rows, batchSize = 40) {
    if (!rows || rows.length === 0) return;
    const cols = rows[0].length;
    const singlePlaceholder = `(${new Array(cols).fill('?').join(', ')})`;
    for (let i = 0; i < rows.length; i += batchSize) {
      const slice = rows.slice(i, i + batchSize);
      const placeholders = new Array(slice.length).fill(singlePlaceholder).join(', ');
      const flatParams = [];
      for (const row of slice) {
        for (let c = 0; c < cols; c++) {
          flatParams.push(row[c]);
        }
      }
      await this.sqlite.run(dbName, `${sqlPrefix} VALUES ${placeholders}`, flatParams);
    }
  }

  /**
   * Precarga el catálogo inicial incluido en el APK (./assets/data/catalog-seed.json)
   * si aún no se ha inicializado SQLite, usando inserciones multi-fila por lotes
   * para completar las 2.228 palabras en ~1-2 segundos en Android.
   */
  async seedCatalogFromBundleIfNeeded({ onProgress = null } = {}) {
    await this.sqlite.openCatalogDb();
    const dbName = this.sqlite.getCatalogDbName();

    const initComplete = (await this.getMeta(dbName, 'catalog_init_complete', '0')) === '1';
    if (initComplete) {
      return { seeded: false, alreadyComplete: true };
    }

    if (typeof fetch !== 'function') {
      return { seeded: false, reason: 'fetch_unavailable' };
    }

    let response;
    try {
      response = await fetch('./assets/data/catalog-seed.json');
    } catch {
      return { seeded: false, reason: 'seed_not_found' };
    }

    if (!response || !response.ok) {
      return { seeded: false, reason: 'seed_http_error' };
    }

    const seed = await response.json();
    const words = Array.isArray(seed?.words) ? seed.words : [];
    const snapshotCursor = Number(seed?.snapshot_cursor || 0);

    const palabraRows = [];
    const detalleRows = [];
    const acepcionRows = [];
    const traduccionRows = [];
    const ejemploRows = [];
    const relacionRows = [];
    const flexionRows = [];

    for (const word of words) {
      const wid = Number(word.id);
      const normTerm = TextNormalizer.stripDiacritics(TextNormalizer.normalize(word.termino || ''));
      palabraRows.push([
        wid,
        word.termino,
        normTerm,
        word.definicion ?? null,
        word.idioma ?? 'en',
        Number(word.categoria_id ?? 1),
        Number(word.nivel_id ?? 1),
        word.estado_nivel ?? 'verificado',
        word.pronunciacion_ipa ?? null,
        word.audio_url ?? null,
        Number(word.frecuencia_uso ?? 1),
        word.registro_uso ?? 'estándar',
        word.region_uso ?? 'general',
        word.origen_api ? 1 : 0,
        word.estado_validacion ?? 'validado',
        word.creado_en ?? null,
        word.actualizado_en ?? null
      ]);

      const detalles = word.detalles;
      if (detalles && typeof detalles === 'object' && !Array.isArray(detalles)) {
        for (const [tipo, valor] of Object.entries(detalles)) {
          detalleRows.push([wid, String(tipo), typeof valor === 'string' ? valor : JSON.stringify(valor)]);
        }
      }

      for (const ac of (word.acepciones || [])) {
        acepcionRows.push([
          Number(ac.id), wid, Number(ac.orden ?? 1), ac.definicion ?? '',
          ac.dominio_semantico ?? null, ac.registro ?? 'estándar', ac.region ?? 'general'
        ]);
      }

      for (const tr of (word.traducciones || [])) {
        traduccionRows.push([
          wid,
          tr.palabra_destino_id ? Number(tr.palabra_destino_id) : null,
          tr.termino ?? '',
          tr.acepcion_id ? Number(tr.acepcion_id) : null,
          tr.contexto ?? tr.contexto_uso ?? null,
          tr.tipo_relacion ?? 'traduccion_valida',
          tr.es_principal ? 1 : 0,
          Number(tr.prioridad ?? 1),
          tr.registro ?? 'estándar',
          tr.region ?? 'general',
          tr.notas_uso ?? null
        ]);
      }

      for (const ex of (word.ejemplos || [])) {
        ejemploRows.push([
          wid,
          ex.acepcion_id ? Number(ex.acepcion_id) : null,
          ex.oracion_en ?? '',
          ex.oracion_es ?? '',
          ex.contexto_explicativo ?? null,
          ex.dominio_tematico ?? null
        ]);
      }

      for (const rel of (word.relaciones_lexicas || [])) {
        relacionRows.push([
          wid,
          rel.termino_relacionado ?? '',
          rel.palabra_relacionada_id ? Number(rel.palabra_relacionada_id) : null,
          rel.idioma ?? word.idioma ?? 'en',
          rel.tipo ?? 'relacionado',
          rel.contexto ?? null,
          rel.validado_para_ejercicio ? 1 : 0
        ]);
      }

      for (const ff of (word.formas_flexionadas || [])) {
        const normForm = TextNormalizer.stripDiacritics(TextNormalizer.normalize(ff.forma || ''));
        flexionRows.push([
          Number(ff.id), ff.forma, normForm, ff.idioma ?? word.idioma ?? 'en',
          wid, ff.rasgos_morfologicos ?? '', ff.es_homografo ? 1 : 0
        ]);
      }
    }

    const lastWordId = words.length > 0 ? Number(words[words.length - 1].id || 0) : 0;

    await this.sqlite.transaction(dbName, async () => {
      if (seed?.reference_tables) {
        await this.upsertReferenceTables(dbName, seed.reference_tables);
        await this.setMeta(dbName, 'catalog_init_snapshot_cursor', snapshotCursor);
      }

      await this.batchInsertRows(
        dbName,
        `INSERT OR REPLACE INTO palabras
           (id, termino, termino_normalizado, definicion, idioma, categoria_id, nivel_id, estado_nivel,
            pronunciacion_ipa, audio_url, frecuencia_uso, registro_uso, region_uso, origen_api, estado_validacion, creado_en, actualizado_en)`,
        palabraRows,
        40
      );
      if (typeof onProgress === 'function') {
        onProgress({ phase: 'catalog_seed', wordsLoaded: Math.round(words.length * 0.45), totalWords: words.length, hasMore: true });
      }

      await this.batchInsertRows(
        dbName,
        'INSERT OR REPLACE INTO detalles_gramaticales (palabra_id, tipo_detalle, valor)',
        detalleRows,
        80
      );
      await this.batchInsertRows(
        dbName,
        'INSERT OR REPLACE INTO acepciones (id, palabra_id, orden, definicion, dominio_semantico, registro, region)',
        acepcionRows,
        60
      );
      await this.batchInsertRows(
        dbName,
        `INSERT INTO traducciones
           (palabra_origen_id, palabra_destino_id, termino_destino, acepcion_id, contexto_uso, tipo_relacion, es_principal, prioridad, registro, region, notas_uso)`,
        traduccionRows,
        50
      );
      if (typeof onProgress === 'function') {
        onProgress({ phase: 'catalog_seed', wordsLoaded: Math.round(words.length * 0.8), totalWords: words.length, hasMore: true });
      }

      await this.batchInsertRows(
        dbName,
        'INSERT INTO ejemplos (palabra_id, acepcion_id, oracion_en, oracion_es, contexto_explicativo, dominio_tematico)',
        ejemploRows,
        60
      );
      await this.batchInsertRows(
        dbName,
        'INSERT INTO relaciones_lexicas (palabra_id, termino_relacionado, palabra_relacionada_id, idioma, tipo, contexto, validado_para_ejercicio)',
        relacionRows,
        60
      );
      await this.batchInsertRows(
        dbName,
        'INSERT OR REPLACE INTO formas_flexionadas (id, forma, forma_normalizada, idioma, lema_palabra_id, rasgos_morfologicos, es_homografo)',
        flexionRows,
        60
      );

      await this.setMeta(dbName, 'catalog_init_after_id', lastWordId);
      await this.setMeta(dbName, 'catalog_init_complete', '1');
      await this.setMeta(dbName, 'catalog_cursor', snapshotCursor);
    });

    if (typeof onProgress === 'function') {
      onProgress({ phase: 'catalog_seed', wordsLoaded: words.length, totalWords: words.length, hasMore: false });
    }

    return { seeded: true, wordsLoaded: words.length, snapshotCursor };
  }

  /**
   * Descarga el catálogo léxico completo (reanudable) o incremental por cursor.
   */
  async syncCatalog({ limit = 100, onProgress = null } = {}) {
    await this.seedCatalogFromBundleIfNeeded({ onProgress });
    await this.sqlite.openCatalogDb();
    const dbName = this.sqlite.getCatalogDbName();

    const initComplete = (await this.getMeta(dbName, 'catalog_init_complete', '0')) === '1';
    let totalProcessed = 0;

    if (!initComplete) {
      let afterId = Number(await this.getMeta(dbName, 'catalog_init_after_id', '0')) || 0;
      let snapshotCursor = Number(await this.getMeta(dbName, 'catalog_init_snapshot_cursor', '0')) || 0;
      let hasMore = true;
      let page = 0;

      while (hasMore) {
        const res = await this.api.syncCatalog({ cursor: 0, afterId, limit });
        if (!res || !res.upserts) {
          throw new Error('Respuesta inválida de /api/sync/catalog.');
        }

        const words = Array.isArray(res.upserts.words) ? res.upserts.words : [];
        if (afterId === 0 && res.snapshot_cursor !== undefined) {
          snapshotCursor = Number(res.snapshot_cursor) || 0;
        }

        await this.sqlite.transaction(dbName, async () => {
          if (afterId === 0 && res.reference_tables) {
            await this.upsertReferenceTables(dbName, res.reference_tables);
            await this.setMeta(dbName, 'catalog_init_snapshot_cursor', snapshotCursor);
          }

          for (const word of words) {
            await this.upsertWordWithChildren(dbName, word);
          }

          const nextAfter = Number(res.next_after_id ?? afterId);
          await this.setMeta(dbName, 'catalog_init_after_id', nextAfter);

          if (!res.has_more) {
            await this.setMeta(dbName, 'catalog_init_complete', '1');
            await this.setMeta(dbName, 'catalog_cursor', snapshotCursor);
          }
        });

        page++;
        totalProcessed += words.length;
        afterId = Number(res.next_after_id ?? afterId);
        hasMore = Boolean(res.has_more);

        if (typeof onProgress === 'function') {
          onProgress({
            phase: 'catalog_initial',
            page,
            wordsLoaded: totalProcessed,
            hasMore
          });
        }
      }
    }

    // Sincronización incremental por cursor desde snapshot_cursor o cursor previo
    let cursor = Number(await this.getMeta(dbName, 'catalog_cursor', '0')) || 0;
    if (cursor > 0) {
      let hasMoreInc = true;
      let incPage = 0;
      while (hasMoreInc) {
        const res = await this.api.syncCatalog({ cursor, limit });
        const upserts = Array.isArray(res?.upserts?.words) ? res.upserts.words : [];
        const deletes = Array.isArray(res?.deletes?.words) ? res.deletes.words : [];
        const nextCursor = Number(res?.next_cursor ?? cursor);

        await this.sqlite.transaction(dbName, async () => {
          for (const word of upserts) {
            await this.upsertWordWithChildren(dbName, word);
          }
          for (const delId of deletes) {
            await this.sqlite.run(dbName, 'DELETE FROM palabras WHERE id = ?', [Number(delId)]);
          }
          await this.setMeta(dbName, 'catalog_cursor', nextCursor);
        });

        incPage++;
        totalProcessed += upserts.length;
        cursor = nextCursor;
        hasMoreInc = Boolean(res?.has_more) && upserts.length + deletes.length > 0;

        if (typeof onProgress === 'function' && (upserts.length > 0 || deletes.length > 0)) {
          onProgress({
            phase: 'catalog_incremental',
            page: incPage,
            wordsLoaded: totalProcessed,
            hasMore: hasMoreInc
          });
        }
      }
    }

    return {
      completed: true,
      cursor,
      totalProcessed
    };
  }

  /**
   * Descarga el estado privado del usuario autenticado en su base SQLite aislada.
   */
  async syncUserState(userId, { onProgress = null } = {}) {
    await this.sqlite.openUserDb(userId);
    const dbName = this.sqlite.getUserDbName(userId);

    const currentCursor = Number(await this.getMeta(dbName, 'user_state_cursor', '0')) || 0;
    const res = await this.api.syncUserState({ cursor: currentCursor });
    if (!res) {
      throw new Error('Respuesta inválida de /api/sync/user-state.');
    }

    const nextCursor = Number(res.next_cursor ?? currentCursor);

    await this.sqlite.transaction(dbName, async () => {
      if (res.user && typeof res.user === 'object' && res.user.nombre && res.user.nombre !== 'Estudiante') {
        const profPayload = {
          id: Number(res.user.id ?? userId),
          nombre: String(res.user.nombre),
          email: res.user.email ? String(res.user.email) : '',
          nivel_actual: res.user.nivel_actual ? String(res.user.nivel_actual) : 'A1',
          avatar: res.user.avatar ?? null,
          updated_at: new Date().toISOString()
        };
        await this.setMeta(dbName, 'user_profile', JSON.stringify(profPayload));
      }
      if (res.preferences && typeof res.preferences === 'object') {
        await this.upsertPreferences(dbName, userId, res.preferences);
      }

      const upserts = res.upserts || {};
      const deletes = res.deletes || {};

      for (const prog of (upserts.progress || [])) {
        await this.sqlite.run(
          dbName,
          `INSERT INTO progreso_palabras
             (palabra_id, repeticiones, factor_facilidad, intervalo_dias, ultimo_repaso, proximo_repaso, aciertos_consecutivos, fallos_acumulados, estado_dominio)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(palabra_id) DO UPDATE SET
             repeticiones = excluded.repeticiones,
             factor_facilidad = excluded.factor_facilidad,
             intervalo_dias = excluded.intervalo_dias,
             ultimo_repaso = excluded.ultimo_repaso,
             proximo_repaso = excluded.proximo_repaso,
             aciertos_consecutivos = excluded.aciertos_consecutivos,
             fallos_acumulados = excluded.fallos_acumulados,
             estado_dominio = excluded.estado_dominio`,
          [
            Number(prog.palabra_id),
            Number(prog.repeticiones ?? 0),
            Number(prog.factor_facilidad ?? 2.5),
            Number(prog.intervalo_dias ?? 0),
            prog.ultimo_repaso ?? null,
            prog.proximo_repaso ?? new Date().toISOString(),
            Number(prog.aciertos_consecutivos ?? 0),
            Number(prog.fallos_acumulados ?? 0),
            prog.estado_dominio ?? 'nuevo'
          ]
        );
      }

      for (const fav of (upserts.favorites || [])) {
        await this.sqlite.run(
          dbName,
          `INSERT INTO palabras_favoritas (palabra_id, notas_personales, creado_en)
           VALUES (?, ?, ?)
           ON CONFLICT(palabra_id) DO UPDATE SET
             notas_personales = excluded.notas_personales`,
          [Number(fav.palabra_id), fav.notas_personales ?? null, fav.creado_en ?? null]
        );
      }

      for (const pd of (upserts.personal_dictionary || [])) {
        await this.sqlite.run(
          dbName,
          `INSERT INTO diccionario_personal (palabra_id, origen, estado_lista, veces_duda, ultima_duda_en, creado_en, actualizado_en)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(palabra_id) DO UPDATE SET
             origen = excluded.origen,
             estado_lista = excluded.estado_lista,
             veces_duda = excluded.veces_duda,
             ultima_duda_en = excluded.ultima_duda_en,
             actualizado_en = excluded.actualizado_en`,
          [
            Number(pd.palabra_id),
            pd.origen ?? 'guardado_manual',
            pd.estado_lista ?? 'por_aprender',
            Number(pd.veces_duda ?? 0),
            pd.ultima_duda_en ?? null,
            pd.creado_en ?? null,
            pd.actualizado_en ?? null
          ]
        );
      }

      for (const ach of (upserts.achievements || [])) {
        await this.sqlite.run(
          dbName,
          `INSERT INTO logros_usuario (logro_id, codigo, desbloqueado_en, notificado_en)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(logro_id) DO UPDATE SET
             codigo = excluded.codigo,
             desbloqueado_en = excluded.desbloqueado_en,
             notificado_en = excluded.notificado_en`,
          [Number(ach.logro_id), String(ach.codigo ?? ''), ach.desbloqueado_en ?? null, ach.notificado_en ?? null]
        );
      }

      // Propagación de eliminaciones mediante tombstones
      for (const id of (deletes.progress || [])) {
        await this.sqlite.run(dbName, 'DELETE FROM progreso_palabras WHERE palabra_id = ?', [Number(id)]);
      }
      for (const id of (deletes.favorites || [])) {
        await this.sqlite.run(dbName, 'DELETE FROM palabras_favoritas WHERE palabra_id = ?', [Number(id)]);
      }
      for (const id of (deletes.personal_dictionary || [])) {
        await this.sqlite.run(dbName, 'DELETE FROM diccionario_personal WHERE palabra_id = ?', [Number(id)]);
      }
      for (const id of (deletes.achievements || [])) {
        await this.sqlite.run(dbName, 'DELETE FROM logros_usuario WHERE logro_id = ?', [Number(id)]);
      }

      await this.setMeta(dbName, 'user_state_cursor', nextCursor);
    });

    if (typeof onProgress === 'function') {
      onProgress({ phase: 'user_state', cursor: nextCursor });
    }

    return { completed: true, cursor: nextCursor };
  }

  async upsertReferenceTables(dbName, refs) {
    for (const lvl of (refs.niveles || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO niveles (id, codigo, nombre, descripcion) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET codigo = excluded.codigo, nombre = excluded.nombre, descripcion = excluded.descripcion`,
        [Number(lvl.id), lvl.codigo, lvl.nombre, lvl.descripcion ?? null]
      );
    }
    for (const cat of (refs.categorias_gramaticales || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO categorias_gramaticales (id, codigo, nombre_es, nombre_en) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET codigo = excluded.codigo, nombre_es = excluded.nombre_es, nombre_en = excluded.nombre_en`,
        [Number(cat.id), cat.codigo, cat.nombre_es, cat.nombre_en]
      );
    }
    for (const ach of (refs.logros || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO logros (id, codigo, titulo, descripcion, icono, categoria, criterio_tipo, criterio_valor)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           codigo = excluded.codigo, titulo = excluded.titulo, descripcion = excluded.descripcion,
           icono = excluded.icono, categoria = excluded.categoria, criterio_tipo = excluded.criterio_tipo, criterio_valor = excluded.criterio_valor`,
        [
          Number(ach.id), ach.codigo, ach.titulo, ach.descripcion,
          ach.icono ?? '🏆', ach.categoria ?? 'volumen', ach.criterio_tipo, Number(ach.criterio_valor ?? 1)
        ]
      );
    }
  }

  async upsertWordWithChildren(dbName, word) {
    const wid = Number(word.id);
    const normTerm = TextNormalizer.stripDiacritics(TextNormalizer.normalize(word.termino || ''));

    await this.sqlite.run(
      dbName,
      `INSERT INTO palabras
         (id, termino, termino_normalizado, definicion, idioma, categoria_id, nivel_id, estado_nivel,
          pronunciacion_ipa, audio_url, frecuencia_uso, registro_uso, region_uso, origen_api, estado_validacion, creado_en, actualizado_en)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         termino = excluded.termino,
         termino_normalizado = excluded.termino_normalizado,
         definicion = excluded.definicion,
         idioma = excluded.idioma,
         categoria_id = excluded.categoria_id,
         nivel_id = excluded.nivel_id,
         estado_nivel = excluded.estado_nivel,
         pronunciacion_ipa = excluded.pronunciacion_ipa,
         audio_url = excluded.audio_url,
         frecuencia_uso = excluded.frecuencia_uso,
         registro_uso = excluded.registro_uso,
         region_uso = excluded.region_uso,
         origen_api = excluded.origen_api,
         estado_validacion = excluded.estado_validacion,
         actualizado_en = excluded.actualizado_en`,
      [
        wid,
        word.termino,
        normTerm,
        word.definicion ?? null,
        word.idioma ?? 'en',
        Number(word.categoria_id ?? 1),
        Number(word.nivel_id ?? 1),
        word.estado_nivel ?? 'verificado',
        word.pronunciacion_ipa ?? null,
        word.audio_url ?? null,
        Number(word.frecuencia_uso ?? 1),
        word.registro_uso ?? 'estándar',
        word.region_uso ?? 'general',
        word.origen_api ? 1 : 0,
        word.estado_validacion ?? 'validado',
        word.creado_en ?? null,
        word.actualizado_en ?? null
      ]
    );

    // Reemplazar entidades hijas de la palabra de forma limpia dentro de la transacción
    await this.sqlite.run(dbName, 'DELETE FROM detalles_gramaticales WHERE palabra_id = ?', [wid]);
    await this.sqlite.run(dbName, 'DELETE FROM acepciones WHERE palabra_id = ?', [wid]);
    await this.sqlite.run(dbName, 'DELETE FROM traducciones WHERE palabra_origen_id = ?', [wid]);
    await this.sqlite.run(dbName, 'DELETE FROM ejemplos WHERE palabra_id = ?', [wid]);
    await this.sqlite.run(dbName, 'DELETE FROM relaciones_lexicas WHERE palabra_id = ?', [wid]);
    await this.sqlite.run(dbName, 'DELETE FROM formas_flexionadas WHERE lema_palabra_id = ?', [wid]);

    const detalles = word.detalles;
    if (detalles && typeof detalles === 'object' && !Array.isArray(detalles)) {
      for (const [tipo, valor] of Object.entries(detalles)) {
        await this.sqlite.run(
          dbName,
          'INSERT OR REPLACE INTO detalles_gramaticales (palabra_id, tipo_detalle, valor) VALUES (?, ?, ?)',
          [wid, String(tipo), typeof valor === 'string' ? valor : JSON.stringify(valor)]
        );
      }
    }

    for (const ac of (word.acepciones || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT OR REPLACE INTO acepciones (id, palabra_id, orden, definicion, dominio_semantico, registro, region)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(ac.id), wid, Number(ac.orden ?? 1), ac.definicion ?? '',
          ac.dominio_semantico ?? null, ac.registro ?? 'estándar', ac.region ?? 'general'
        ]
      );
    }

    for (const tr of (word.traducciones || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO traducciones
           (palabra_origen_id, palabra_destino_id, termino_destino, acepcion_id, contexto_uso, tipo_relacion, es_principal, prioridad, registro, region, notas_uso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          wid,
          tr.palabra_destino_id ? Number(tr.palabra_destino_id) : null,
          tr.termino ?? '',
          tr.acepcion_id ? Number(tr.acepcion_id) : null,
          tr.contexto ?? tr.contexto_uso ?? null,
          tr.tipo_relacion ?? 'traduccion_valida',
          tr.es_principal ? 1 : 0,
          Number(tr.prioridad ?? 1),
          tr.registro ?? 'estándar',
          tr.region ?? 'general',
          tr.notas_uso ?? null
        ]
      );
    }

    for (const ex of (word.ejemplos || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO ejemplos (palabra_id, acepcion_id, oracion_en, oracion_es, contexto_explicativo, dominio_tematico)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          wid,
          ex.acepcion_id ? Number(ex.acepcion_id) : null,
          ex.oracion_en ?? '',
          ex.oracion_es ?? '',
          ex.contexto_explicativo ?? null,
          ex.dominio_tematico ?? null
        ]
      );
    }

    for (const rel of (word.relaciones_lexicas || [])) {
      await this.sqlite.run(
        dbName,
        `INSERT INTO relaciones_lexicas (palabra_id, termino_relacionado, palabra_relacionada_id, idioma, tipo, contexto, validado_para_ejercicio)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          wid,
          rel.termino_relacionado ?? '',
          rel.palabra_relacionada_id ? Number(rel.palabra_relacionada_id) : null,
          rel.idioma ?? word.idioma ?? 'en',
          rel.tipo ?? 'relacionado',
          rel.contexto ?? null,
          rel.validado_para_ejercicio ? 1 : 0
        ]
      );
    }

    for (const ff of (word.formas_flexionadas || [])) {
      const normForm = TextNormalizer.stripDiacritics(TextNormalizer.normalize(ff.forma || ''));
      await this.sqlite.run(
        dbName,
        `INSERT OR REPLACE INTO formas_flexionadas (id, forma, forma_normalizada, idioma, lema_palabra_id, rasgos_morfologicos, es_homografo)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          Number(ff.id), ff.forma, normForm, ff.idioma ?? word.idioma ?? 'en',
          wid, ff.rasgos_morfologicos ?? '', ff.es_homografo ? 1 : 0
        ]
      );
    }
  }

  async upsertPreferences(dbName, userId, prefs) {
    await this.sqlite.run(
      dbName,
      `INSERT INTO preferencias_aprendizaje
         (usuario_id, meta_diaria, direccion_ejercicios, acento_preferido, variante_espanol,
          velocidad_audio, duracion_sesion_minutos, idioma_interfaz, tema_visual,
          voz_automatica, leer_palabra_al_aparecer, leer_respuesta_correcta, racha_actual, record_racha, fecha_ultima_actividad)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(usuario_id) DO UPDATE SET
         meta_diaria = excluded.meta_diaria,
         direccion_ejercicios = excluded.direccion_ejercicios,
         acento_preferido = excluded.acento_preferido,
         variante_espanol = excluded.variante_espanol,
         velocidad_audio = excluded.velocidad_audio,
         duracion_sesion_minutos = excluded.duracion_sesion_minutos,
         idioma_interfaz = excluded.idioma_interfaz,
         tema_visual = excluded.tema_visual,
         voz_automatica = excluded.voz_automatica,
         leer_palabra_al_aparecer = excluded.leer_palabra_al_aparecer,
         leer_respuesta_correcta = excluded.leer_respuesta_correcta,
         racha_actual = excluded.racha_actual,
         record_racha = excluded.record_racha,
         fecha_ultima_actividad = excluded.fecha_ultima_actividad`,
      [
        Number(userId),
        Number(prefs.meta_diaria ?? 20),
        prefs.direccion_ejercicios ?? 'ambas',
        prefs.acento_preferido ?? 'en-US',
        prefs.variante_espanol ?? 'es-ES',
        Number(prefs.velocidad_audio ?? 0.85),
        Number(prefs.duracion_sesion_minutos ?? 10),
        prefs.idioma_interfaz ?? 'es',
        prefs.tema_visual ?? 'light',
        prefs.voz_automatica ? 1 : 0,
        prefs.leer_palabra_al_aparecer ? 1 : 0,
        prefs.leer_respuesta_correcta ? 1 : 0,
        Number(prefs.racha_actual ?? 0),
        Number(prefs.record_racha ?? 0),
        prefs.fecha_ultima_actividad ?? null
      ]
    );
  }

  async isOfflineReady(userId) {
    if (!userId) return false;
    try {
      await this.sqlite.openCatalogDb();
      const catDb = this.sqlite.getCatalogDbName();
      const initDone = (await this.getMeta(catDb, 'catalog_init_complete', '0')) === '1';
      if (!initDone) return false;

      const wRows = await this.sqlite.query(catDb, 'SELECT COUNT(*) AS total FROM palabras');
      if (Number(wRows[0]?.total ?? 0) <= 0) return false;

      await this.sqlite.openUserDb(userId);
      const uDb = this.sqlite.getUserDbName(userId);
      const userReady = (await this.getMeta(uDb, 'offline_ready', '0')) === '1';
      return userReady;
    } catch {
      return false;
    }
  }

  async verifyAndMarkOfflineReady(userId) {
    if (!userId) {
      throw new Error('Usuario requerido para verificar modo offline.');
    }
    await this.sqlite.openCatalogDb();
    const catDb = this.sqlite.getCatalogDbName();
    const initDone = (await this.getMeta(catDb, 'catalog_init_complete', '0')) === '1';
    const wRows = await this.sqlite.query(catDb, 'SELECT COUNT(*) AS total FROM palabras');
    const tRows = await this.sqlite.query(catDb, 'SELECT COUNT(*) AS total FROM traducciones');
    const words = Number(wRows[0]?.total ?? 0);
    const translations = Number(tRows[0]?.total ?? 0);
    if (!initDone || words <= 0 || translations <= 0) {
      throw new Error('La descarga inicial del catálogo aún está incompleta.');
    }

    await this.sqlite.openUserDb(userId);
    const uDb = this.sqlite.getUserDbName(userId);
    await this.setMeta(uDb, 'offline_ready', '1');
    return { offlineReady: true, words, translations };
  }
}
