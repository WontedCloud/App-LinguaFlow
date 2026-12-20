/**
 * networkConfig.js
 * Configuración de red por entorno para LinguaFlowMobile (Fase 3A):
 * - emulator: Emulador Android (10.0.2.2 permitido solo en desarrollo)
 * - device: Teléfono físico (LAN o dominio HTTPS; prohíbe 10.0.2.2)
 * - production: Exige exclusivamente HTTPS (prohíbe HTTP plano y 10.0.2.2)
 */

export function resolveApiConfig(env = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : {}) {
  const explicitTarget = env.VITE_APP_TARGET ? String(env.VITE_APP_TARGET).toLowerCase() : null;
  const isProd = explicitTarget ? explicitTarget === 'production' : Boolean(env.PROD);
  const target = explicitTarget || (isProd ? 'production' : 'emulator');
  const rawUrl = String(env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

  if (target === 'production') {
    if (!rawUrl || !rawUrl.startsWith('https://')) {
      throw new Error('Configuración de producción inválida: VITE_API_BASE_URL debe usar exclusivamente HTTPS.');
    }
    if (rawUrl.includes('10.0.2.2') || rawUrl.includes('localhost') || rawUrl.includes('127.0.0.1')) {
      throw new Error('Configuración de producción inválida: no se permiten URLs locales o 10.0.2.2.');
    }
    return { target: 'production', baseUrl: rawUrl, allowCleartext: false };
  }

  if (target === 'device') {
    if (!rawUrl) {
      throw new Error('Para teléfono físico (VITE_APP_TARGET=device) define VITE_API_BASE_URL con la IP LAN o dominio HTTPS.');
    }
    if (rawUrl.includes('10.0.2.2')) {
      throw new Error('No se debe utilizar 10.0.2.2 en builds destinados a teléfono físico.');
    }
    return {
      target: 'device',
      baseUrl: rawUrl,
      allowCleartext: rawUrl.startsWith('http://')
    };
  }

  // Entorno emulator (desarrollo)
  const emulatorUrl = rawUrl || 'http://10.0.2.2:8000';
  return {
    target: 'emulator',
    baseUrl: emulatorUrl,
    allowCleartext: emulatorUrl.startsWith('http://')
  };
}

/**
 * Determina si una URL apunta a una dirección de red local / privada
 * (emulador 10.0.2.2, RFC 1918, localhost, .local) que en Android 17+
 * requiere ACCESS_LOCAL_NETWORK. Servidores HTTPS públicos devuelven false.
 */
export function isLocalNetworkUrl(urlString) {
  const raw = String(urlString || '').trim();
  if (!raw) return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const host = String(parsed.hostname || '').toLowerCase();
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local')) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) {
    return false;
  }
  const a = Number(ipv4[1]);
  const b = Number(ipv4[2]);
  if (a === 10) return true; // Incluye 10.0.2.2 del emulador
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true;
  return false;
}
