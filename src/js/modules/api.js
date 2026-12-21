/**
 * api.js (LinguaFlowMobile - Fase 2)
 * Cliente HTTP configurable mediante VITE_API_BASE_URL con autenticación Bearer en memoria.
 * No almacena tokens ni credenciales en localStorage ni sessionStorage.
 * No incluye datos ficticios de respaldo.
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { resolveApiConfig } from '../config/networkConfig.js';
import { SecureTokenService } from '../services/secureTokenService.js';
import { localNetworkPermissionService } from '../services/localNetworkPermissionService.js';

const DEV_BASE_URL_STORAGE_KEY = 'lf_dev_api_base_url';

let RESOLVED_CONFIG = { target: 'emulator', baseUrl: 'http://10.0.2.2:8000', allowCleartext: true };
try {
  RESOLVED_CONFIG = resolveApiConfig();
} catch (e) {
  console.warn('[NetworkConfig]', e.message);
}

let INITIAL_BASE_URL = RESOLVED_CONFIG.baseUrl;
if (RESOLVED_CONFIG.target !== 'production' && typeof localStorage !== 'undefined') {
  const savedOverride = String(localStorage.getItem(DEV_BASE_URL_STORAGE_KEY) || '').trim().replace(/\/+$/, '');
  if (savedOverride && (savedOverride.startsWith('http://') || savedOverride.startsWith('https://'))) {
    INITIAL_BASE_URL = savedOverride;
  }
}

const secureTokenService = new SecureTokenService();

export const ApiClient = {
  baseUrl: INITIAL_BASE_URL,
  defaultBaseUrl: RESOLVED_CONFIG.baseUrl,
  networkTarget: RESOLVED_CONFIG.target,
  secureTokenService,

  setCustomBaseUrl(url) {
    if (this.networkTarget === 'production') {
      throw new Error('No se permite cambiar la URL del servidor en compilaciones de producción.');
    }
    const normalized = String(url || '').trim().replace(/\/+$/, '');
    if (!normalized || (!normalized.startsWith('http://') && !normalized.startsWith('https://'))) {
      throw new Error('La URL del servidor debe comenzar con http:// o https://');
    }
    this.baseUrl = normalized;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DEV_BASE_URL_STORAGE_KEY, normalized);
    }
    return this.baseUrl;
  },

  resetCustomBaseUrl() {
    this.baseUrl = this.defaultBaseUrl;
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(DEV_BASE_URL_STORAGE_KEY);
    }
    return this.baseUrl;
  },
  localNetworkPermissionService,
  localBridge: null,
  syncManager: null,
  deviceSeqService: null,
  accessToken: null,
  tokenExpiresAt: null,
  isAuthenticated: false,
  currentUser: null,
  deviceId: null,

  attachOfflineRuntime({ localBridge = null, syncManager = null, deviceSeqService = null } = {}) {
    this.localBridge = localBridge;
    this.syncManager = syncManager;
    this.deviceSeqService = deviceSeqService;
  },

  /**
   * Identificador técnico persistente por instalación (no es credencial ni secreto).
   */
  async getDeviceId() {
    if (this.deviceId) {
      return this.deviceId;
    }
    if (this.deviceSeqService) {
      this.deviceId = await this.deviceSeqService.getOrCreateDeviceId();
      return this.deviceId;
    }
    const generated = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      ? `android_${crypto.randomUUID()}`
      : `android_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
    this.deviceId = generated;
    return this.deviceId;
  },

  setSession({ token = null, expiresAt = null, user = null } = {}) {
    this.accessToken = token || null;
    this.tokenExpiresAt = expiresAt || null;
    this.currentUser = user || null;
    this.isAuthenticated = Boolean(this.accessToken && this.currentUser);
  },

  async persistLocalUserProfile(user) {
    if (!this.localBridge || !user?.id) return;
    try {
      await this.localBridge.ensureUserDb(user.id);
      await this.localBridge.userRepo.saveUserProfile(user);
    } catch {
      // Ignorar si SQLite aún no está listo en entorno web
    }
  },

  async loadLocalUserProfile(userId) {
    if (!this.localBridge || !userId) return null;
    try {
      await this.localBridge.ensureUserDb(userId);
      return await this.localBridge.userRepo.getUserProfile(userId);
    } catch {
      return null;
    }
  },

  clearSession() {
    this.accessToken = null;
    this.tokenExpiresAt = null;
    this.currentUser = null;
    this.isAuthenticated = false;
    this.isLocalOnly = false;
  },

  async hashLocalPassword(password) {
    const raw = String(password || '');
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 2166136261;
    for (let i = 0; i < raw.length; i++) {
      h ^= raw.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  },

  getLocalOfflineAccount() {
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem('lf_local_offline_account');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  async createLocalAccount({ nombre, email, nivel = 'A1', password = '' }) {
    const safeName = String(nombre || 'Estudiante').trim() || 'Estudiante';
    const safeEmail = String(email || '').trim().toLowerCase();
    const passwordHash = await this.hashLocalPassword(password);
    const localId = 900001;
    const account = {
      id: localId,
      nombre: safeName,
      email: safeEmail,
      nivel_actual: String(nivel || 'A1'),
      password_hash: passwordHash,
      is_local_only: true,
      created_at: new Date().toISOString()
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('lf_local_offline_account', JSON.stringify(account));
      localStorage.setItem('lf_local_offline_active', '1');
    }
    await this.secureTokenService.setItem(
      'lf_pending_local_reg',
      JSON.stringify({ nombre: safeName, email: safeEmail, nivel: String(nivel || 'A1'), password: String(password || '') })
    ).catch(() => {});
    this.accessToken = null;
    this.tokenExpiresAt = null;
    this.isAuthenticated = true;
    this.isLocalOnly = true;
    this.currentUser = {
      id: account.id,
      nombre: account.nombre,
      email: account.email,
      nivel_actual: account.nivel_actual,
      is_local_only: true
    };
    await this.persistLocalUserProfile(this.currentUser);
    return { user: this.currentUser, local_only: true };
  },

  async promoteLocalAccountToServer() {
    if (!this.isLocalOnly) {
      return { promoted: false, reason: 'not_local' };
    }
    const oldLocalUserId = this.currentUser?.id || 900001;
    const rawPending = await this.secureTokenService.getItem('lf_pending_local_reg').catch(() => null);
    if (!rawPending) {
      return { promoted: false, reason: 'no_pending_reg' };
    }
    let pending = null;
    try {
      pending = JSON.parse(rawPending);
    } catch {
      return { promoted: false, reason: 'invalid_pending' };
    }
    if (!pending?.email || !pending?.password) {
      return { promoted: false, reason: 'incomplete_pending' };
    }

    let res = null;
    try {
      res = await this.register(pending.nombre || 'Estudiante', pending.email, pending.password, pending.nivel || 'A1');
    } catch (err) {
      if (err?.status === 409 || err?.status === 422) {
        res = await this.login(pending.email, pending.password);
      } else {
        throw err;
      }
    }

    if (!res?.user?.id) {
      return { promoted: false, reason: 'server_rejected' };
    }

    await this.secureTokenService.removeItem('lf_pending_local_reg').catch(() => {});
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('lf_local_offline_active');
      localStorage.removeItem('lf_local_offline_account');
    }
    this.isLocalOnly = false;
    return { promoted: true, oldLocalUserId, serverUser: res.user };
  },

  async loginLocalAccount(email, password) {
    const account = this.getLocalOfflineAccount();
    if (!account) return null;
    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (account.email && normalizedEmail && account.email !== normalizedEmail) {
      return null;
    }
    const passwordHash = await this.hashLocalPassword(password);
    if (account.password_hash && account.password_hash !== passwordHash) {
      return null;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('lf_local_offline_active', '1');
    }
    this.accessToken = null;
    this.tokenExpiresAt = null;
    this.isAuthenticated = true;
    this.isLocalOnly = true;
    this.currentUser = {
      id: account.id,
      nombre: account.nombre,
      email: account.email,
      nivel_actual: account.nivel_actual || 'A1',
      is_local_only: true
    };
    await this.persistLocalUserProfile(this.currentUser);
    return { user: this.currentUser, local_only: true };
  },

  /**
   * Envía una petición HTTP JSON al backend LinguaFlowWeb usando Authorization: Bearer.
   */
  async request(endpoint, options = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const method = (options.method || 'GET').toUpperCase();
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      'X-Client-Platform': 'android',
      ...(options.headers || {})
    };

    if (this.accessToken) {
      headers['Authorization'] = `Bearer ${this.accessToken}`;
    }

    const config = {
      ...options,
      method,
      headers
    };

    let statusCode = 0;
    let result = null;

    if (Capacitor.isNativePlatform()) {
      const localPerm = await this.localNetworkPermissionService.ensureLocalNetworkAccess(this.baseUrl);
      if (!localPerm.allowed) {
        const permErr = new Error(
          'Permiso de red local requerido para conectar con el servidor de desarrollo. Puedes seguir usando tus datos locales o habilitar Acceso a la red local en Ajustes.'
        );
        permErr.code = 'LOCAL_NETWORK_PERMISSION_DENIED';
        permErr.permissionStatus = localPerm.status;
        throw permErr;
      }

      const nativeRes = await CapacitorHttp.request({
        url,
        method,
        headers,
        data: options.body ? JSON.parse(options.body) : undefined,
        connectTimeout: options.timeout ?? 5000,
        readTimeout: options.timeout ?? 15000
      });
      statusCode = Number(nativeRes.status || 0);
      result = typeof nativeRes.data === 'string'
        ? (() => { try { return JSON.parse(nativeRes.data); } catch { return null; } })()
        : nativeRes.data;
    } else {
      const response = await fetch(url, { ...options, method, headers });
      statusCode = response.status;
      result = await response.json().catch(() => null);
    }

    if (statusCode < 200 || statusCode >= 300) {
      if (statusCode === 401 && !endpoint.startsWith('/api/auth/mobile/login')) {
        this.clearSession();
      }
      const errorMsg = result?.message || `Error de comunicación con el servidor (${statusCode}).`;
      const error = new Error(errorMsg);
      error.status = statusCode;
      error.errors = result?.errors || null;
      throw error;
    }

    return result?.data !== undefined ? result.data : result;
  },

  // --- Autenticación Móvil (Bearer Token en memoria) ---

  async login(email, password) {
    const deviceId = await this.getDeviceId();
    const res = await this.request('/api/auth/mobile/login', {
      method: 'POST',
      body: JSON.stringify({
        email,
        password,
        device_id: deviceId,
        device_name: 'Android Capacitor',
        platform: 'android'
      })
    });
    if (res?.token && res?.user) {
      this.setSession({
        token: res.token,
        expiresAt: res.expires_at || null,
        user: res.user
      });
      await this.secureTokenService.saveSession({
        token: res.token,
        userId: res.user.id,
        expiresAt: res.expires_at || null
      });
      await this.persistLocalUserProfile(res.user);
    }
    return res;
  },

  async register(nombre, email, password, nivelActual = 'A1') {
    const deviceId = await this.getDeviceId();
    const res = await this.request('/api/auth/mobile/register', {
      method: 'POST',
      body: JSON.stringify({
        nombre,
        email,
        password,
        nivel_actual: nivelActual,
        device_id: deviceId,
        device_name: 'Android Capacitor',
        platform: 'android'
      })
    });
    if (res?.token && res?.user) {
      this.setSession({
        token: res.token,
        expiresAt: res.expires_at || null,
        user: res.user
      });
      await this.secureTokenService.saveSession({
        token: res.token,
        userId: res.user.id,
        expiresAt: res.expires_at || null
      });
      await this.persistLocalUserProfile(res.user);
    }
    return res;
  },

  async logout() {
    try {
      if (this.accessToken) {
        await this.request('/api/auth/mobile/logout', { method: 'POST', body: '{}' });
      }
    } finally {
      this.clearSession();
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('lf_local_offline_active');
      }
      await this.secureTokenService.clearSession();
    }
    return { revoked: true };
  },

  async getMe() {
    if (!this.accessToken) {
      const stored = await this.secureTokenService.getSession();
      if (!stored) {
        if (typeof localStorage !== 'undefined' && localStorage.getItem('lf_local_offline_active') === '1') {
          const localAcc = this.getLocalOfflineAccount();
          if (localAcc) {
            this.isAuthenticated = true;
            this.isLocalOnly = true;
            const savedProfile = await this.loadLocalUserProfile(localAcc.id);
            this.currentUser = savedProfile || {
              id: localAcc.id,
              nombre: localAcc.nombre,
              email: localAcc.email,
              nivel_actual: localAcc.nivel_actual || 'A1',
              is_local_only: true
            };
            return { is_authenticated: true, user: this.currentUser, preferences: null, local_only_session: true };
          }
        }
        return { is_authenticated: false, user: null, preferences: null };
      }
      if (this.secureTokenService.isExpiredLocally(stored.expiresAt)) {
        // Expiración local: limpiar credencial sin eliminar SQLite del usuario
        await this.secureTokenService.clearSession();
        return { is_authenticated: false, user: null, preferences: null, token_expired: true };
      }
      this.accessToken = stored.token;
      this.tokenExpiresAt = stored.expiresAt;
    }

    try {
      const res = await this.request('/api/auth/me', { timeout: 3500 });
      this.isAuthenticated = Boolean(res?.is_authenticated && res?.user);
      this.currentUser = res?.user || null;
      if (res?.is_authenticated && res?.user) {
        await this.persistLocalUserProfile(res.user);
      }
      return res;
    } catch (e) {
      if (e?.status === 401) {
        this.clearSession();
        // Token revocado o expirado en servidor: limpiar solo credencial, conservar progreso local
        await this.secureTokenService.clearSession();
        return { is_authenticated: false, user: null, preferences: null, token_expired: true };
      }
      // Sin red: restaurar sesión local desde almacenamiento seguro + perfil persistido en SQLite
      const stored = await this.secureTokenService.getSession();
      if (stored && !this.secureTokenService.isExpiredLocally(stored.expiresAt)) {
        const savedProfile = await this.loadLocalUserProfile(stored.userId);
        this.setSession({
          token: stored.token,
          expiresAt: stored.expiresAt,
          user: savedProfile || { id: stored.userId, nombre: 'Estudiante', nivel_actual: 'A1' }
        });
        return { is_authenticated: true, user: this.currentUser, preferences: null, offline_session: true };
      }
      this.clearSession();
      return { is_authenticated: false, user: null, preferences: null, network_error: true };
    }
  },

  // --- Endpoints de Sincronización (Fase 1B) ---

  async syncCatalog({ cursor = 0, afterId = 0, limit = 100 } = {}) {
    const params = new URLSearchParams({
      cursor: String(cursor),
      after_id: String(afterId),
      limit: String(limit)
    });
    return await this.request(`/api/sync/catalog?${params.toString()}`);
  },

  async syncUserState({ cursor = 0 } = {}) {
    const params = new URLSearchParams({ cursor: String(cursor) });
    return await this.request(`/api/sync/user-state?${params.toString()}`);
  },

  async syncBatch({ deviceId, operations }) {
    return await this.request('/api/sync/batch', {
      method: 'POST',
      body: JSON.stringify({ device_id: deviceId, operations })
    });
  },

  // --- Práctica y Ejercicios (Local-First con SQLite + sync_outbox) ---

  async getNextExerciseWord(mode = 'random', level = 'all', lastId = null, extra = {}) {
    if (this.localBridge) {
      const count = await this.localBridge.catalogRepo.getCatalogCount().catch(() => 0);
      if (count > 0) {
        const localWord = await this.localBridge.getNextExerciseWord(this.currentUser?.id || null, {
          mode,
          level,
          lastId,
          wordId: extra.wordId || null,
          category: extra.category || 'all',
          reviewSet: extra.reviewSet || ''
        });
        if (localWord) return localWord;
      }
    }

    const params = new URLSearchParams({ mode, level });
    if (lastId) params.set('last_id', String(lastId));
    if (extra.wordId) params.set('word_id', String(extra.wordId));
    if (extra.category && extra.category !== 'all') params.set('category', String(extra.category));
    if (extra.reviewSet) params.set('review_set', String(extra.reviewSet));

    return await this.request(`/api/exercise/next?${params.toString()}`);
  },

  async submitAnswer(payload) {
    if (!this.isAuthenticated || !this.currentUser?.id) {
      return null;
    }
    if (this.localBridge) {
      const count = await this.localBridge.catalogRepo.getCatalogCount().catch(() => 0);
      if (count > 0) {
        const res = await this.localBridge.submitExerciseAttempt(this.currentUser.id, {
          wordId: payload.word_id,
          userAnswer: payload.user_answer,
          direction: payload.direction,
          timeMs: payload.time_ms,
          attemptId: payload.attempt_id
        });
        if (this.syncManager) {
          this.syncManager.syncNow(this.currentUser.id).catch(() => {});
        }
        return res;
      }
    }
    return await this.request('/api/exercise/validate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  async submitUnsure(payload) {
    if (!this.isAuthenticated || !this.currentUser?.id) {
      return null;
    }
    if (this.localBridge) {
      const count = await this.localBridge.catalogRepo.getCatalogCount().catch(() => 0);
      if (count > 0) {
        const res = await this.localBridge.submitUnsure(this.currentUser.id, {
          wordId: payload.word_id,
          direction: payload.direction,
          timeMs: payload.time_ms,
          attemptId: payload.attempt_id
        });
        if (this.syncManager) {
          this.syncManager.syncNow(this.currentUser.id).catch(() => {});
        }
        return res;
      }
    }
    return await this.request('/api/exercise/unsure', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  },

  // --- Diccionario ---

  async browseCatalog({
    q = '',
    category = 'all',
    level = 'all',
    lang = 'all',
    sort = 'relevance',
    page = 1,
    perPage = 20
  } = {}) {
    if (this.localBridge) {
      const catCount = await this.localBridge.catalogRepo.getCatalogCount().catch(() => 0);
      if (catCount > 0) {
        const offset = (Math.max(1, page) - 1) * perPage;
        const [items, total, catalogTotals] = await Promise.all([
          this.localBridge.catalogRepo.searchWords({ q, lang, level, category, sort, limit: perPage, offset }),
          this.localBridge.catalogRepo.countSearchWords({ q, lang, level, category }),
          this.localBridge.catalogRepo.getCatalogLanguageCounts()
        ]);
        return {
          words: items,
          items,
          catalog_totals: catalogTotals,
          pagination: { page, per_page: perPage, total, has_more: offset + items.length < total }
        };
      }
    }
    const params = new URLSearchParams({
      q,
      category,
      level,
      lang,
      sort,
      page: String(page),
      per_page: String(perPage)
    });
    return await this.request(`/api/dictionary/catalog?${params.toString()}`);
  },

  async getDictionaryWord(wordId, enrich = true) {
    if (this.localBridge) {
      const localWord = await this.localBridge.catalogRepo.getWordById(wordId).catch(() => null);
      if (localWord) return localWord;
    }
    return await this.request(`/api/dictionary/words/${encodeURIComponent(wordId)}?enrich=${enrich ? '1' : '0'}`);
  },

  async getPersonalDictionary({
    state = 'all',
    lang = 'all',
    level = 'all',
    category = 'all',
    sort = 'recent',
    q = '',
    page = 1,
    perPage = 20
  } = {}) {
    const params = new URLSearchParams({
      state,
      lang,
      level,
      category,
      sort,
      q,
      page: String(page),
      per_page: String(perPage)
    });
    return await this.request(`/api/dictionary/personal?${params.toString()}`);
  },

  async savePersonalWord(wordId) {
    if (this.localBridge && this.currentUser?.id) {
      const res = await this.localBridge.setPersonalDictionary(this.currentUser.id, wordId, 'save');
      if (this.syncManager) this.syncManager.syncNow(this.currentUser.id).catch(() => {});
      return res;
    }
    return await this.request('/api/dictionary/personal/save', {
      method: 'POST',
      body: JSON.stringify({ word_id: Number(wordId) })
    });
  },

  async removePersonalWord(wordId) {
    if (this.localBridge && this.currentUser?.id) {
      const res = await this.localBridge.setPersonalDictionary(this.currentUser.id, wordId, 'remove');
      if (this.syncManager) this.syncManager.syncNow(this.currentUser.id).catch(() => {});
      return res;
    }
    return await this.request('/api/dictionary/personal/remove', {
      method: 'POST',
      body: JSON.stringify({ word_id: Number(wordId) })
    });
  },

  async getReviewCenterPreview({
    set = 'all_pending',
    level = 'all',
    category = 'all',
    direction = 'random',
    quantity = 10
  } = {}) {
    const params = new URLSearchParams({
      set,
      level,
      category,
      direction,
      quantity: String(quantity)
    });
    return await this.request(`/api/dictionary/review/preview?${params.toString()}`);
  },

  async searchDictionary(query = '', category = 'all', level = 'all', lang = 'all') {
    const params = new URLSearchParams({ q: query, category, level, lang });
    return await this.request(`/api/dictionary/search?${params.toString()}`);
  },

  async lookupWord(term) {
    return await this.request(`/api/dictionary/lookup?word=${encodeURIComponent(term)}`);
  },

  // --- Favoritos ---

  async getFavorites() {
    if (!this.isAuthenticated || !this.currentUser?.id) return [];
    if (this.localBridge) {
      const count = await this.localBridge.catalogRepo.getCatalogCount().catch(() => 0);
      if (count > 0) {
        return await this.localBridge.userRepo.getFavorites(this.currentUser.id);
      }
    }
    return await this.request('/api/favorites');
  },

  async toggleFavorite(wordId) {
    if (this.localBridge && this.currentUser?.id) {
      const favs = await this.localBridge.userRepo.getFavorites(this.currentUser.id);
      const currentlyFav = favs.some(f => Number(f.palabra_id ?? f.id) === Number(wordId));
      const res = await this.localBridge.setFavorite(this.currentUser.id, wordId, !currentlyFav);
      if (this.syncManager) this.syncManager.syncNow(this.currentUser.id).catch(() => {});
      return res;
    }
    return await this.request('/api/favorites/toggle', {
      method: 'POST',
      body: JSON.stringify({ word_id: Number(wordId) })
    });
  },

  // --- Progreso ---

  async getProgressStats() {
    if (!this.isAuthenticated) return null;
    try { return await this.request('/api/progress/stats'); } catch { return null; }
  },

  async getProgressOverview() {
    if (!this.isAuthenticated) return null;
    try {
      return await this.request('/api/progress/overview');
    } catch {
      if (this.localBridge && this.currentUser?.id) {
        await this.localBridge.ensureUserDb(this.currentUser.id).catch(() => {});
        return await this.localBridge.progressRepo.getOverview(this.currentUser.id).catch(() => null);
      }
      return null;
    }
  },

  async getProgressTrends() {
    if (!this.isAuthenticated) return null;
    try { return await this.request('/api/progress/trends'); } catch { return null; }
  },

  async getSessionHistory(limit = 10, page = 1) {
    if (!this.isAuthenticated) return null;
    const params = new URLSearchParams({ limit: String(limit), page: String(page) });
    try { return await this.request(`/api/progress/history?${params.toString()}`); } catch { return null; }
  },

  // --- Personalización, Metas y Logros ---

  async getLearningProfile() {
    if (!this.isAuthenticated) return null;
    try {
      const res = await this.request('/api/learning/profile');
      if (res?.user) {
        await this.persistLocalUserProfile(res.user);
      }
      return res;
    } catch {
      if (this.localBridge && this.currentUser?.id) {
        await this.localBridge.ensureUserDb(this.currentUser.id).catch(() => {});
        return await this.localBridge.progressRepo.getProfileSummary(this.currentUser.id).catch(() => null);
      }
      return null;
    }
  },

  async getLearningRecommendations(limit = 5) {
    if (!this.isAuthenticated) return null;
    try { return await this.request(`/api/learning/recommendations?limit=${encodeURIComponent(limit)}`); } catch { return null; }
  },

  async getLearningGoals() {
    if (!this.isAuthenticated) return null;
    try { return await this.request('/api/learning/goals'); } catch { return null; }
  },

  async updateLearningGoal(dailyGoal) {
    return await this.request('/api/learning/goals', {
      method: 'POST',
      body: JSON.stringify({ daily_goal: dailyGoal })
    });
  },

  async getLearningPreferences() {
    if (!this.isAuthenticated) return null;
    try { return await this.request('/api/learning/preferences'); } catch { return null; }
  },

  async updateLearningPreferences(prefs) {
    if (this.localBridge && this.currentUser?.id) {
      const res = await this.localBridge.updatePreferences(this.currentUser.id, prefs);
      if (prefs?.nivel_actual) {
        this.currentUser.nivel_actual = prefs.nivel_actual;
        await this.persistLocalUserProfile(this.currentUser);
        this.request('/api/learning/preferences', {
          method: 'POST',
          body: JSON.stringify({ nivel_actual: prefs.nivel_actual })
        }).catch(() => {});
      }
      if (this.syncManager) this.syncManager.syncNow(this.currentUser.id).catch(() => {});
      return res;
    }
    return await this.request('/api/learning/preferences', {
      method: 'POST',
      body: JSON.stringify(prefs)
    });
  },

  async getLearningAchievements() {
    if (!this.isAuthenticated) return null;
    try {
      return await this.request('/api/learning/achievements');
    } catch {
      if (this.localBridge && this.currentUser?.id) {
        await this.localBridge.ensureUserDb(this.currentUser.id).catch(() => {});
        return await this.localBridge.progressRepo.getAchievements(this.currentUser.id).catch(() => null);
      }
      return null;
    }
  },

  async getPendingAchievements() {
    if (!this.isAuthenticated) return null;
    return await this.request('/api/learning/achievements/pending');
  },

  async acknowledgeAchievements(codes) {
    if (!this.isAuthenticated) return null;
    return await this.request('/api/learning/achievements/ack', {
      method: 'POST',
      body: JSON.stringify({ codes })
    });
  }
};
