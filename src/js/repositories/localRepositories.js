/**
 * localRepositories.js
 * Repositorios locales de lectura sobre SQLite (Fase 3A).
 * Permiten consultar diccionario, categorías, niveles, favoritos, diccionario personal,
 * progreso, preferencias y logros sin solicitar continuamente datos al servidor.
 */
import { TextNormalizer } from '../utils/textNormalizer.js';

export class LocalCatalogRepository {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  get dbName() {
    return this.sqlite.getCatalogDbName();
  }

  async getLevels() {
    return await this.sqlite.query(this.dbName, 'SELECT id, codigo, nombre, descripcion FROM niveles ORDER BY id ASC');
  }

  async getCategories() {
    return await this.sqlite.query(this.dbName, 'SELECT id, codigo, nombre_es, nombre_en FROM categorias_gramaticales ORDER BY id ASC');
  }

  async getCatalogCount() {
    const rows = await this.sqlite.query(this.dbName, 'SELECT COUNT(*) AS total FROM palabras');
    return Number(rows[0]?.total ?? 0);
  }

  async buildSearchWhere({ q = '', lang = 'all', level = 'all', category = 'all' } = {}) {
    const where = [];
    const params = [];

    const normQ = TextNormalizer.stripDiacritics(TextNormalizer.normalize(q));
    if (normQ !== '') {
      where.push(
        '(p.termino_normalizado LIKE ? OR EXISTS (SELECT 1 FROM formas_flexionadas ff WHERE ff.lema_palabra_id = p.id AND ff.forma_normalizada LIKE ?) OR EXISTS (SELECT 1 FROM traducciones tr WHERE tr.palabra_origen_id = p.id AND LOWER(tr.termino_destino) LIKE ?))'
      );
      params.push(`%${normQ}%`, `%${normQ}%`, `%${normQ}%`);
    }
    if (lang === 'es' || lang === 'en') {
      where.push('p.idioma = ?');
      params.push(lang);
    }
    if (level === 'PEND') {
      where.push("p.estado_nivel = 'pendiente_clasificacion'");
    } else if (level !== 'all') {
      where.push('n.codigo = ?');
      params.push(level);
    }
    if (category !== 'all') {
      where.push('cg.codigo = ?');
      params.push(category);
    }

    return {
      whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '',
      params
    };
  }

  async countSearchWords(filters = {}) {
    const { whereSql, params } = await this.buildSearchWhere(filters);
    const rows = await this.sqlite.query(
      this.dbName,
      `SELECT COUNT(*) AS total
       FROM palabras p
       INNER JOIN categorias_gramaticales cg ON cg.id = p.categoria_id
       INNER JOIN niveles n ON n.id = p.nivel_id
       ${whereSql}`,
      params
    );
    return Number(rows[0]?.total ?? 0);
  }

  async getCatalogLanguageCounts() {
    const rows = await this.sqlite.query(
      this.dbName,
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN idioma = 'es' THEN 1 ELSE 0 END) AS es,
         SUM(CASE WHEN idioma = 'en' THEN 1 ELSE 0 END) AS en
       FROM palabras`
    );
    const r = rows[0] || {};
    return {
      total: Number(r.total ?? 0),
      es: Number(r.es ?? 0),
      en: Number(r.en ?? 0)
    };
  }

  async searchWords({ q = '', lang = 'all', level = 'all', category = 'all', sort = 'relevance', limit = 20, offset = 0 } = {}) {
    const { whereSql, params } = await this.buildSearchWhere({ q, lang, level, category });
    const orderByMap = {
      alpha_asc: 'p.termino ASC',
      alpha_desc: 'p.termino DESC',
      level_asc: 'n.orden ASC, p.frecuencia_uso DESC, p.termino ASC',
      level_desc: 'n.orden DESC, p.frecuencia_uso DESC, p.termino ASC',
      relevance: 'p.frecuencia_uso DESC, p.termino ASC'
    };
    const orderBy = orderByMap[sort] || orderByMap.relevance;
    const sql = `
      SELECT p.id, p.termino, p.definicion, p.idioma, p.pronunciacion_ipa, p.audio_url,
             p.frecuencia_uso, p.estado_nivel, cg.codigo AS categoria_codigo, cg.nombre_es AS categoria_nombre,
             n.codigo AS nivel_codigo
      FROM palabras p
      INNER JOIN categorias_gramaticales cg ON cg.id = p.categoria_id
      INNER JOIN niveles n ON n.id = p.nivel_id
      ${whereSql}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;
    const rows = await this.sqlite.query(this.dbName, sql, [...params, Number(limit), Number(offset)]);
    if (rows.length === 0) return [];

    const ids = rows.map(r => Number(r.id));
    const placeholders = ids.map(() => '?').join(',');
    const trRows = await this.sqlite.query(
      this.dbName,
      `SELECT palabra_origen_id, palabra_destino_id, termino_destino AS termino, tipo_relacion, es_principal, prioridad
       FROM traducciones
       WHERE palabra_origen_id IN (${placeholders})
       ORDER BY es_principal DESC, prioridad ASC`,
      ids
    );
    const trMap = new Map();
    for (const tr of trRows) {
      const oid = Number(tr.palabra_origen_id);
      if (!trMap.has(oid)) trMap.set(oid, []);
      if (trMap.get(oid).length < 4) trMap.get(oid).push(tr);
    }
    return rows.map(r => ({
      ...r,
      traducciones: trMap.get(Number(r.id)) || []
    }));
  }

  async getWordById(wordId) {
    const rows = await this.sqlite.query(
      this.dbName,
      `SELECT p.*, cg.codigo AS categoria_codigo, cg.nombre_es AS categoria_nombre, n.codigo AS nivel_codigo
       FROM palabras p
       INNER JOIN categorias_gramaticales cg ON cg.id = p.categoria_id
       INNER JOIN niveles n ON n.id = p.nivel_id
       WHERE p.id = ? LIMIT 1`,
      [Number(wordId)]
    );
    if (rows.length === 0) return null;

    const word = rows[0];
    const wid = Number(word.id);

    const detallesRows = await this.sqlite.query(this.dbName, 'SELECT tipo_detalle, valor FROM detalles_gramaticales WHERE palabra_id = ?', [wid]);
    const detalles = {};
    for (const d of detallesRows) {
      detalles[d.tipo_detalle] = d.valor;
    }

    const acepciones = await this.sqlite.query(this.dbName, 'SELECT * FROM acepciones WHERE palabra_id = ? ORDER BY orden ASC', [wid]);
    const traducciones = await this.sqlite.query(
      this.dbName,
      'SELECT palabra_destino_id, termino_destino AS termino, acepcion_id, contexto_uso AS contexto, tipo_relacion, es_principal, prioridad FROM traducciones WHERE palabra_origen_id = ? ORDER BY es_principal DESC, prioridad ASC',
      [wid]
    );
    const ejemplos = await this.sqlite.query(this.dbName, 'SELECT * FROM ejemplos WHERE palabra_id = ?', [wid]);
    const relaciones = await this.sqlite.query(this.dbName, 'SELECT * FROM relaciones_lexicas WHERE palabra_id = ?', [wid]);
    const formas = await this.sqlite.query(this.dbName, 'SELECT * FROM formas_flexionadas WHERE lema_palabra_id = ?', [wid]);

    return {
      ...word,
      detalles,
      acepciones,
      traducciones,
      ejemplos,
      relaciones_lexicas: relaciones,
      formas_flexionadas: formas
    };
  }
}

export class LocalUserRepository {
  constructor(sqliteClient) {
    this.sqlite = sqliteClient;
  }

  userDb(userId) {
    return this.sqlite.getUserDbName(userId);
  }

  get catalogDb() {
    return this.sqlite.getCatalogDbName();
  }

  async getPreferences(userId) {
    const rows = await this.sqlite.query(
      this.userDb(userId),
      'SELECT * FROM preferencias_aprendizaje WHERE usuario_id = ? LIMIT 1',
      [Number(userId)]
    );
    return rows[0] ?? null;
  }

  async getFavorites(userId) {
    const favRows = await this.sqlite.query(
      this.userDb(userId),
      'SELECT palabra_id, notas_personales, creado_en FROM palabras_favoritas ORDER BY creado_en DESC'
    );
    if (favRows.length === 0) return [];

    const catalogRepo = new LocalCatalogRepository(this.sqlite);
    const hydrated = [];
    for (const f of favRows) {
      const wid = Number(f.palabra_id);
      const fullWord = await catalogRepo.getWordById(wid);
      if (fullWord) {
        hydrated.push({
          ...fullWord,
          palabra_id: wid,
          notas_personales: f.notas_personales ?? null,
          favorito_creado_en: f.creado_en ?? null,
          es_favorito: true,
          word: fullWord
        });
      }
    }
    return hydrated;
  }

  async getPersonalDictionary(userId, { state = 'all' } = {}) {
    const sql = state !== 'all'
      ? 'SELECT * FROM diccionario_personal WHERE estado_lista = ? ORDER BY actualizado_en DESC'
      : 'SELECT * FROM diccionario_personal ORDER BY actualizado_en DESC';
    const params = state !== 'all' ? [state] : [];
    return await this.sqlite.query(this.userDb(userId), sql, params);
  }

  async getProgressList(userId) {
    return await this.sqlite.query(
      this.userDb(userId),
      'SELECT * FROM progreso_palabras ORDER BY proximo_repaso ASC'
    );
  }

  async getProgressSummary(userId) {
    const rows = await this.sqlite.query(
      this.userDb(userId),
      `SELECT
         COUNT(*) AS total_words,
         COALESCE(SUM(CASE WHEN estado_dominio = 'dominado' THEN 1 ELSE 0 END), 0) AS mastered,
         COALESCE(SUM(CASE WHEN estado_dominio IN ('aprendizaje', 'repaso') THEN 1 ELSE 0 END), 0) AS learning
       FROM progreso_palabras`
    );
    return rows[0] ?? { total_words: 0, mastered: 0, learning: 0 };
  }

  async getAchievements(userId) {
    const unlocked = await this.sqlite.query(
      this.userDb(userId),
      'SELECT logro_id, codigo, desbloqueado_en, notificado_en FROM logros_usuario ORDER BY desbloqueado_en DESC'
    );
    const catalog = await this.sqlite.query(
      this.catalogDb,
      'SELECT id, codigo, titulo, descripcion, icono, categoria FROM logros ORDER BY id ASC'
    );
    const unlockedMap = new Map(unlocked.map(u => [Number(u.logro_id), u]));
    return catalog.map(item => ({
      ...item,
      unlocked: unlockedMap.has(Number(item.id)),
      desbloqueado_en: unlockedMap.get(Number(item.id))?.desbloqueado_en ?? null
    }));
  }

  async saveUserProfile(user) {
    const uid = Number(user?.id);
    if (!Number.isInteger(uid) || uid <= 0) return null;
    const existing = await this.getUserProfile(uid);
    const merged = {
      id: uid,
      nombre: (user.nombre && user.nombre !== 'Estudiante') ? String(user.nombre) : (existing?.nombre || 'Estudiante'),
      email: user.email ? String(user.email) : (existing?.email || ''),
      nivel_actual: user.nivel_actual ? String(user.nivel_actual) : (existing?.nivel_actual || 'A1'),
      avatar: user.avatar ?? existing?.avatar ?? null,
      updated_at: new Date().toISOString()
    };
    await this.sqlite.run(
      this.userDb(uid),
      `INSERT INTO sync_metadata (clave, valor, actualizado_en)
       VALUES ('user_profile', ?, ?)
       ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en`,
      [JSON.stringify(merged), merged.updated_at]
    );
    return merged;
  }

  async getUserProfile(userId) {
    const uid = Number(userId);
    if (!Number.isInteger(uid) || uid <= 0) return null;
    const rows = await this.sqlite.query(
      this.userDb(uid),
      "SELECT valor FROM sync_metadata WHERE clave = 'user_profile' LIMIT 1"
    );
    if (rows.length === 0) return null;
    try {
      return JSON.parse(rows[0].valor);
    } catch {
      return null;
    }
  }
}
