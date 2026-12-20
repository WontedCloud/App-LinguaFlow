# Esquema SQLite Local (LinguaFlowMobile - Fase 3A)

> **Implementación:** `src/js/db/migrations.js` y `src/js/db/sqliteClient.js`.  
> **Motor:** `@capacitor-community/sqlite` (`^9.0.0`) con `PRAGMA foreign_keys = ON`.

---

## 1. Estrategia de Bases de Datos Independientes
Para garantizar **aislamiento total entre cuentas** sin riesgo de exposición cruzada ni pérdida de datos pendientes al cambiar de usuario:
1. **`linguaflow_catalog`:** Base compartida del catálogo léxico (`no-encryption`).
2. **`linguaflow_user_<userId>`:** Base privada independiente por cada cuenta autenticada, **cifrada con SQLCipher** en Android (`androidIsEncryption: true`, `mode: 'secret'` / `'encryption'` para migración de bases previas) y verificada con `PRAGMA integrity_check`.

---

## 2. Tablas de `linguaflow_catalog`
* `schema_migrations` (`version` PK, `name`, `applied_at`)
* `niveles` (`id` PK, `codigo` UNIQUE, `nombre`, `descripcion`)
* `categorias_gramaticales` (`id` PK, `codigo` UNIQUE, `nombre_es`, `nombre_en`)
* `logros` (`id` PK, `codigo` UNIQUE, `titulo`, `descripcion`, `icono`, `categoria`, `criterio_tipo`, `criterio_valor`)
* `palabras` (`id` PK, `termino`, `termino_normalizado`, `definicion`, `idioma`, `categoria_id` FK, `nivel_id` FK, `pronunciacion_ipa`, `audio_url`, `frecuencia_uso`, etc.)
  * Índices: `idx_palabras_termino`, `idx_palabras_norm`, `idx_palabras_idioma_nivel`, `idx_palabras_cat`
* `detalles_gramaticales` (`id` PK, `palabra_id` FK CASCADE, `tipo_detalle`, `valor`, `UNIQUE(palabra_id, tipo_detalle)`)
* `acepciones` (`id` PK, `palabra_id` FK CASCADE, `orden`, `definicion`, `dominio_semantico`, `registro`, `region`)
* `traducciones` (`id` PK, `palabra_origen_id` FK CASCADE, `palabra_destino_id`, `termino_destino`, `acepcion_id`, `contexto_uso`, `tipo_relacion`, `es_principal`, `prioridad`, etc.)
* `ejemplos` (`id` PK, `palabra_id` FK CASCADE, `acepcion_id`, `oracion_en`, `oracion_es`, `contexto_explicativo`, `dominio_tematico`)
* `formas_flexionadas` (`id` PK, `forma`, `forma_normalizada`, `idioma`, `lema_palabra_id` FK CASCADE, `rasgos_morfologicos`, `es_homografo`)
* `relaciones_lexicas` (`id` PK, `palabra_id` FK CASCADE, `termino_relacionado`, `palabra_relacionada_id`, `idioma`, `tipo`, `contexto`, `validado_para_ejercicio`)
* `sync_metadata` (`clave` PK, `valor`, `actualizado_en`)

---

## 3. Tablas de `linguaflow_user_<userId>`
* `schema_migrations` (`version` PK, `name`, `applied_at`)
* `progreso_palabras` (`palabra_id` PK, `repeticiones`, `factor_facilidad`, `intervalo_dias`, `ultimo_repaso`, `proximo_repaso`, `aciertos_consecutivos`, `fallos_acumulados`, `estado_dominio`)
  * Índice: `idx_progreso_proximo(proximo_repaso, estado_dominio)`
* `palabras_favoritas` (`palabra_id` PK, `notas_personales`, `creado_en`)
* `diccionario_personal` (`palabra_id` PK, `origen`, `estado_lista`, `veces_duda`, `ultima_duda_en`, `creado_en`, `actualizado_en`)
* `preferencias_aprendizaje` (`usuario_id` PK, `meta_diaria`, `direccion_ejercicios`, `acento_preferido`, `variante_espanol`, `velocidad_audio`, `duracion_sesion_minutos`, `idioma_interfaz`, `tema_visual`, `voz_automatica`, `leer_palabra_al_aparecer`, `leer_respuesta_correcta`, `racha_actual`, `record_racha`, `fecha_ultima_actividad`)
* `logros_usuario` (`logro_id` PK, `codigo`, `desbloqueado_en`, `notificado_en`)
* `sync_outbox` (`id` PK, `op_id` UNIQUE, `device_id`, `device_seq`, `operation_type`, `attempt_id`, `payload_json`, `status`, `retry_count`, `created_at`)
* `sync_metadata` (`clave` PK, `valor`, `actualizado_en`)
