/**
 * localNetworkPermissionService.js
 * Gestiona el permiso ACCESS_LOCAL_NETWORK en Android 17 (API 37+)
 * únicamente cuando la aplicación se conecta a servidores locales (10.0.2.2 o LAN).
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { isLocalNetworkUrl } from '../config/networkConfig.js';

const LocalNetworkPermission = registerPlugin('LocalNetworkPermission');

class LocalNetworkPermissionServiceImpl {
  constructor(plugin = LocalNetworkPermission) {
    this.plugin = plugin;
    this.inFlight = null;
    this.promptedThisSession = false;
    this.lastStatus = 'prompt';
  }

  requiresPermissionForUrl(baseUrl) {
    if (!Capacitor.isNativePlatform()) {
      return false;
    }
    return isLocalNetworkUrl(baseUrl);
  }

  resetSessionPrompt() {
    this.promptedThisSession = false;
  }

  async checkStatus(baseUrl) {
    if (!this.requiresPermissionForUrl(baseUrl)) {
      return { status: 'not_required', required: false, allowed: true };
    }
    const res = await this.plugin.checkLocalNetworkPermission();
    const status = String(res?.status || 'prompt');
    const required = Boolean(res?.required);
    this.lastStatus = status;
    return {
      status,
      required,
      allowed: !required || status === 'granted'
    };
  }

  async ensureLocalNetworkAccess(baseUrl, { allowReprompt = false } = {}) {
    if (!this.requiresPermissionForUrl(baseUrl)) {
      return { status: 'not_required', required: false, allowed: true };
    }
    if (this.inFlight) {
      return await this.inFlight;
    }

    this.inFlight = (async () => {
      const current = await this.checkStatus(baseUrl);
      if (current.allowed) {
        return current;
      }
      if (this.promptedThisSession && !allowReprompt) {
        return current;
      }
      this.promptedThisSession = true;
      const reqRes = await this.plugin.requestLocalNetworkPermission();
      const status = String(reqRes?.status || 'denied');
      const required = Boolean(reqRes?.required);
      this.lastStatus = status;
      return {
        status,
        required,
        allowed: !required || status === 'granted'
      };
    })();

    try {
      return await this.inFlight;
    } finally {
      this.inFlight = null;
    }
  }
}

export const localNetworkPermissionService = new LocalNetworkPermissionServiceImpl();
export { LocalNetworkPermissionServiceImpl };
