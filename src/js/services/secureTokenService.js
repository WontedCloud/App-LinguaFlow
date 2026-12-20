/**
 * secureTokenService.js
 * Almacenamiento seguro del Bearer Token mediante Android Keystore (@capgo/capacitor-secure-storage).
 * En entornos no nativos mantiene el token exclusivamente en memoria.
 * NUNCA utiliza localStorage ni sessionStorage para credenciales.
 */
import { Capacitor } from '@capacitor/core';
import { SecureStorage } from '@capgo/capacitor-secure-storage';

const KEY_TOKEN = 'lf_auth_token';
const KEY_USER_ID = 'lf_auth_user_id';
const KEY_EXPIRES_AT = 'lf_auth_expires_at';

export class SecureTokenService {
  constructor(customStorage = null) {
    this.customStorage = customStorage;
    this.memoryStore = new Map();
  }

  useNativeStorage() {
    if (this.customStorage) return true;
    return Capacitor.isNativePlatform();
  }

  async setItem(key, value) {
    if (this.customStorage) {
      await this.customStorage.set({ key, value: String(value) });
      return;
    }
    if (this.useNativeStorage()) {
      await SecureStorage.set({ key, value: String(value) });
      return;
    }
    this.memoryStore.set(key, String(value));
  }

  async getItem(key) {
    if (this.customStorage) {
      const res = await this.customStorage.get({ key });
      return res?.value ?? null;
    }
    if (this.useNativeStorage()) {
      try {
        const res = await SecureStorage.get({ key });
        return res?.value ?? null;
      } catch (e) {
        return null;
      }
    }
    return this.memoryStore.get(key) ?? null;
  }

  async removeItem(key) {
    if (this.customStorage) {
      await this.customStorage.remove({ key });
      return;
    }
    if (this.useNativeStorage()) {
      try {
        await SecureStorage.remove({ key });
      } catch (e) {
        // Ignorar si no existe la clave
      }
      return;
    }
    this.memoryStore.delete(key);
  }

  async saveSession({ token, userId, expiresAt = null }) {
    if (!token || !userId) {
      throw new Error('Token y userId son requeridos para guardar sesión segura.');
    }
    await this.setItem(KEY_TOKEN, token);
    await this.setItem(KEY_USER_ID, String(userId));
    if (expiresAt) {
      await this.setItem(KEY_EXPIRES_AT, String(expiresAt));
    } else {
      await this.removeItem(KEY_EXPIRES_AT);
    }
  }

  async getSession() {
    const token = await this.getItem(KEY_TOKEN);
    const userIdRaw = await this.getItem(KEY_USER_ID);
    const expiresAt = await this.getItem(KEY_EXPIRES_AT);

    if (!token || !userIdRaw) {
      return null;
    }

    const userId = Number(userIdRaw);
    if (!Number.isInteger(userId) || userId <= 0) {
      return null;
    }

    return { token, userId, expiresAt };
  }

  /**
   * Verifica si el token almacenado superó su fecha de expiración local conocida.
   * No elimina el progreso local en SQLite.
   */
  isExpiredLocally(expiresAt) {
    if (!expiresAt) return false;
    const ms = Date.parse(expiresAt);
    if (Number.isNaN(ms)) return false;
    return Date.now() >= ms;
  }

  /**
   * Elimina únicamente las credenciales del almacenamiento seguro (ej. logout explícito o token inválido).
   * Nunca elimina la base SQLite del usuario.
   */
  async clearSession() {
    await this.removeItem(KEY_TOKEN);
    await this.removeItem(KEY_USER_ID);
    await this.removeItem(KEY_EXPIRES_AT);
  }
}
