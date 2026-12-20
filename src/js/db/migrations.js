/**
 * migrations.js
 * Migraciones SQLite versionadas para LinguaFlowMobile:
 * - Base compartida de catálogo: linguaflow_catalog
 * - Base privada por cuenta: linguaflow_user_<userId>
 */

export const CATALOG_MIGRATIONS = [
  {
    version: 1,
    name: 'init_catalog_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS niveles (
        id INTEGER PRIMARY KEY,
        codigo TEXT NOT NULL UNIQUE,
        nombre TEXT NOT NULL,
        descripcion TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS categorias_gramaticales (
        id INTEGER PRIMARY KEY,
        codigo TEXT NOT NULL UNIQUE,
        nombre_es TEXT NOT NULL,
        nombre_en TEXT NOT NULL
      );`,
      `CREATE TABLE IF NOT EXISTS logros (
        id INTEGER PRIMARY KEY,
        codigo TEXT NOT NULL UNIQUE,
        titulo TEXT NOT NULL,
        descripcion TEXT NOT NULL,
        icono TEXT NOT NULL DEFAULT '🏆',
        categoria TEXT NOT NULL DEFAULT 'volumen',
        criterio_tipo TEXT NOT NULL,
        criterio_valor INTEGER NOT NULL DEFAULT 1
      );`,
      `CREATE TABLE IF NOT EXISTS palabras (
        id INTEGER PRIMARY KEY,
        termino TEXT NOT NULL,
        termino_normalizado TEXT NOT NULL DEFAULT '',
        definicion TEXT,
        idioma TEXT NOT NULL CHECK(idioma IN ('en', 'es')),
        categoria_id INTEGER NOT NULL,
        nivel_id INTEGER NOT NULL,
        estado_nivel TEXT NOT NULL DEFAULT 'verificado',
        pronunciacion_ipa TEXT,
        audio_url TEXT,
        frecuencia_uso INTEGER NOT NULL DEFAULT 1,
        registro_uso TEXT DEFAULT 'estándar',
        region_uso TEXT DEFAULT 'general',
        origen_api INTEGER NOT NULL DEFAULT 0,
        estado_validacion TEXT NOT NULL DEFAULT 'validado',
        creado_en TEXT,
        actualizado_en TEXT,
        FOREIGN KEY (categoria_id) REFERENCES categorias_gramaticales(id) ON DELETE RESTRICT,
        FOREIGN KEY (nivel_id) REFERENCES niveles(id) ON DELETE RESTRICT
      );`,
      `CREATE INDEX IF NOT EXISTS idx_palabras_termino ON palabras(termino);`,
      `CREATE INDEX IF NOT EXISTS idx_palabras_norm ON palabras(termino_normalizado);`,
      `CREATE INDEX IF NOT EXISTS idx_palabras_idioma_nivel ON palabras(idioma, nivel_id);`,
      `CREATE INDEX IF NOT EXISTS idx_palabras_cat ON palabras(categoria_id);`,

      `CREATE TABLE IF NOT EXISTS detalles_gramaticales (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        palabra_id INTEGER NOT NULL,
        tipo_detalle TEXT NOT NULL,
        valor TEXT NOT NULL,
        notas TEXT,
        FOREIGN KEY (palabra_id) REFERENCES palabras(id) ON DELETE CASCADE,
        UNIQUE(palabra_id, tipo_detalle)
      );`,
      `CREATE INDEX IF NOT EXISTS idx_detalles_palabra ON detalles_gramaticales(palabra_id);`,

      `CREATE TABLE IF NOT EXISTS acepciones (
        id INTEGER PRIMARY KEY,
        palabra_id INTEGER NOT NULL,
        orden INTEGER NOT NULL DEFAULT 1,
        definicion TEXT NOT NULL,
        dominio_semantico TEXT,
        registro TEXT DEFAULT 'estándar',
        region TEXT DEFAULT 'general',
        FOREIGN KEY (palabra_id) REFERENCES palabras(id) ON DELETE CASCADE
      );`,
      `CREATE INDEX IF NOT EXISTS idx_acepciones_palabra ON acepciones(palabra_id);`,

      `CREATE TABLE IF NOT EXISTS traducciones (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        palabra_origen_id INTEGER NOT NULL,
        palabra_destino_id INTEGER,
        termino_destino TEXT NOT NULL,
        acepcion_id INTEGER,
        contexto_uso TEXT,
        tipo_relacion TEXT NOT NULL DEFAULT 'traduccion_valida',
        es_principal INTEGER NOT NULL DEFAULT 1,
        prioridad INTEGER NOT NULL DEFAULT 1,
        registro TEXT DEFAULT 'estándar',
        region TEXT DEFAULT 'general',
        notas_uso TEXT,
        FOREIGN KEY (palabra_origen_id) REFERENCES palabras(id) ON DELETE CASCADE
      );`,
      `CREATE INDEX IF NOT EXISTS idx_traducciones_origen ON traducciones(palabra_origen_id);`,

      `CREATE TABLE IF NOT EXISTS ejemplos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        palabra_id INTEGER NOT NULL,
        acepcion_id INTEGER,
        oracion_en TEXT NOT NULL,
        oracion_es TEXT NOT NULL,
        contexto_explicativo TEXT,
        dominio_tematico TEXT,
        FOREIGN KEY (palabra_id) REFERENCES palabras(id) ON DELETE CASCADE
      );`,
      `CREATE INDEX IF NOT EXISTS idx_ejemplos_palabra ON ejemplos(palabra_id);`,

      `CREATE TABLE IF NOT EXISTS formas_flexionadas (
        id INTEGER PRIMARY KEY,
        forma TEXT NOT NULL,
        forma_normalizada TEXT NOT NULL DEFAULT '',
        idioma TEXT NOT NULL CHECK(idioma IN ('en', 'es')),
        lema_palabra_id INTEGER NOT NULL,
        rasgos_morfologicos TEXT NOT NULL,
        es_homografo INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (lema_palabra_id) REFERENCES palabras(id) ON DELETE CASCADE
      );`,
      `CREATE INDEX IF NOT EXISTS idx_formas_forma ON formas_flexionadas(forma, idioma);`,
      `CREATE INDEX IF NOT EXISTS idx_formas_norm ON formas_flexionadas(forma_normalizada, idioma);`,
      `CREATE INDEX IF NOT EXISTS idx_formas_lema ON formas_flexionadas(lema_palabra_id);`,

      `CREATE TABLE IF NOT EXISTS relaciones_lexicas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        palabra_id INTEGER NOT NULL,
        termino_relacionado TEXT NOT NULL,
        palabra_relacionada_id INTEGER,
        idioma TEXT NOT NULL CHECK(idioma IN ('en', 'es')),
        tipo TEXT NOT NULL,
        contexto TEXT,
        validado_para_ejercicio INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (palabra_id) REFERENCES palabras(id) ON DELETE CASCADE
      );`,
      `CREATE INDEX IF NOT EXISTS idx_rel_palabra ON relaciones_lexicas(palabra_id, tipo);`,

      `CREATE TABLE IF NOT EXISTS sync_metadata (
        clave TEXT PRIMARY KEY,
        valor TEXT NOT NULL,
        actualizado_en TEXT NOT NULL
      );`
    ]
  }
];

export const USER_MIGRATIONS = [
  {
    version: 1,
    name: 'init_user_private_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS progreso_palabras (
        palabra_id INTEGER PRIMARY KEY,
        repeticiones INTEGER NOT NULL DEFAULT 0,
        factor_facilidad REAL NOT NULL DEFAULT 2.50,
        intervalo_dias INTEGER NOT NULL DEFAULT 0,
        ultimo_repaso TEXT,
        proximo_repaso TEXT NOT NULL,
        aciertos_consecutivos INTEGER NOT NULL DEFAULT 0,
        fallos_acumulados INTEGER NOT NULL DEFAULT 0,
        estado_dominio TEXT NOT NULL DEFAULT 'nuevo'
      );`,
      `CREATE INDEX IF NOT EXISTS idx_progreso_proximo ON progreso_palabras(proximo_repaso, estado_dominio);`,

      `CREATE TABLE IF NOT EXISTS palabras_favoritas (
        palabra_id INTEGER PRIMARY KEY,
        notas_personales TEXT,
        creado_en TEXT
      );`,

      `CREATE TABLE IF NOT EXISTS diccionario_personal (
        palabra_id INTEGER PRIMARY KEY,
        origen TEXT NOT NULL DEFAULT 'guardado_manual',
        estado_lista TEXT NOT NULL DEFAULT 'por_aprender',
        veces_duda INTEGER NOT NULL DEFAULT 0,
        ultima_duda_en TEXT,
        creado_en TEXT,
        actualizado_en TEXT
      );`,
      `CREATE INDEX IF NOT EXISTS idx_dicc_personal_estado ON diccionario_personal(estado_lista);`,

      `CREATE TABLE IF NOT EXISTS preferencias_aprendizaje (
        usuario_id INTEGER PRIMARY KEY,
        meta_diaria INTEGER NOT NULL DEFAULT 20,
        direccion_ejercicios TEXT NOT NULL DEFAULT 'ambas',
        acento_preferido TEXT NOT NULL DEFAULT 'en-US',
        variante_espanol TEXT NOT NULL DEFAULT 'es-ES',
        velocidad_audio REAL NOT NULL DEFAULT 0.85,
        duracion_sesion_minutos INTEGER NOT NULL DEFAULT 10,
        idioma_interfaz TEXT NOT NULL DEFAULT 'es',
        tema_visual TEXT NOT NULL DEFAULT 'light',
        voz_automatica INTEGER NOT NULL DEFAULT 1,
        leer_palabra_al_aparecer INTEGER NOT NULL DEFAULT 1,
        leer_respuesta_correcta INTEGER NOT NULL DEFAULT 1,
        racha_actual INTEGER NOT NULL DEFAULT 0,
        record_racha INTEGER NOT NULL DEFAULT 0,
        fecha_ultima_actividad TEXT
      );`,

      `CREATE TABLE IF NOT EXISTS logros_usuario (
        logro_id INTEGER PRIMARY KEY,
        codigo TEXT NOT NULL,
        desbloqueado_en TEXT,
        notificado_en TEXT
      );`,

      `CREATE TABLE IF NOT EXISTS sync_outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        op_id TEXT NOT NULL UNIQUE,
        device_id TEXT NOT NULL,
        device_seq INTEGER NOT NULL,
        operation_type TEXT NOT NULL,
        attempt_id TEXT,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        retry_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_outbox_status ON sync_outbox(status, device_seq);`,

      `CREATE TABLE IF NOT EXISTS sync_metadata (
        clave TEXT PRIMARY KEY,
        valor TEXT NOT NULL,
        actualizado_en TEXT NOT NULL
      );`
    ]
  },
  {
    version: 2,
    name: 'add_client_timestamp_and_last_error_to_outbox',
    statements: [
      `ALTER TABLE sync_outbox ADD COLUMN client_timestamp TEXT NOT NULL DEFAULT '';`,
      `ALTER TABLE sync_outbox ADD COLUMN last_error TEXT;`
    ]
  },
  {
    version: 3,
    name: 'add_express_lock_config',
    statements: [
      `CREATE TABLE IF NOT EXISTS express_lock_config (
        usuario_id INTEGER PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0,
        question_count INTEGER NOT NULL DEFAULT 5,
        question_preset TEXT NOT NULL DEFAULT '5',
        categories_json TEXT NOT NULL DEFAULT '[]',
        levels_json TEXT NOT NULL DEFAULT '[]',
        learning_states_json TEXT NOT NULL DEFAULT '[]',
        selection_mode TEXT NOT NULL DEFAULT 'random',
        direction TEXT NOT NULL DEFAULT 'ambas',
        last_completed_at TEXT,
        updated_at TEXT NOT NULL
      );`
    ]
  },
  {
    version: 4,
    name: 'add_express_lock_reminders',
    statements: [
      `ALTER TABLE express_lock_config ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 0;`,
      `ALTER TABLE express_lock_config ADD COLUMN reminder_time TEXT NOT NULL DEFAULT '09:00';`,
      `ALTER TABLE express_lock_config ADD COLUMN reminder_days_json TEXT NOT NULL DEFAULT '[2,3,4,5,6]';`,
      `ALTER TABLE express_lock_config ADD COLUMN reminder_timezone TEXT NOT NULL DEFAULT '';`
    ]
  }
];
