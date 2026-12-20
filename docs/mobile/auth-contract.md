# Contrato de Autenticación Móvil (Bearer Tokens)

> **Estado:** Propuesta técnica.  
> **Nota:** `LinguaFlowWeb` actualmente autentica mediante sesión PHP basada en cookie (`LINGUAFLOW_SESSID`) + CSRF (`X-CSRF-Token`). Este documento define la extensión aditiva para clientes móviles Capacitor sin alterar el flujo web.

---

## 1. Comparativa: Existente vs. Propuesto

| Aspecto | Web Actual (Existente) | Móvil Capacitor (Propuesto) |
| :--- | :--- | :--- |
| **Mecanismo** | Cookie de sesión PHP (`HttpOnly`, `SameSite=Lax`) | Token Bearer opaco en cabecera `Authorization: Bearer <token>` |
| **Protección mutaciones** | `X-CSRF-Token` ligado a `$_SESSION['csrf_token']` | No requiere CSRF cuando se autentica por `Bearer` (no hay cookie automática) |
| **Expiración** | `SESSION_LIFETIME` (86400s) y `SESSION_IDLE_TIMEOUT` (7200s) | `expires_at` configurable (ej. 30 días) + `last_used_at` + revocación explícita |
| **Almacenamiento cliente** | Cookie gestionada por navegador | Almacenamiento cifrado nativo Android (Keystore / `EncryptedSharedPreferences`) |
| **Rate Limiting** | `RateLimiter` en `auth_login_ip`, `auth_login_fail`, `auth_register_ip` | Se reutilizan los mismos buckets y límites de `AuthController` |

---

## 2. Ciclo de Vida del Bearer Token (Propuesto)

### 2.1 Generación y Almacenamiento en Servidor
* **Formato del token:** `lf_mob_<64_hex_chars>` generado con `bin2hex(random_bytes(32))` (256 bits de entropía).
* **Almacenamiento seguro en MySQL (propuesta de tabla aditiva futura `api_tokens`):**
  * En BD **nunca** se guarda el token en texto plano; se almacena `token_hash = hash('sha256', $plainToken)`.
  * Campos propuestos: `id`, `usuario_id` (FK a `usuarios.id`), `token_hash` (UNIQUE), `device_id`, `device_name`, `platform` (`android`), `last_used_at`, `expires_at`, `revoked_at`, `created_at`.
  * El token en texto plano se devuelve **una sola vez** en la respuesta de login/registro móvil.

### 2.2 Caducidad y Revocación
* **Caducidad por defecto:** 30 días desde emisión (`expires_at`).
* **Revocación individual:** `POST /api/auth/mobile/logout` marca `revoked_at = NOW()` para el token actual.
* **Revocación global:** Al cambiar contraseña o ante compromiso de cuenta, se marcan `revoked_at = NOW()` para todos los tokens del `usuario_id`.
* **Validación en cada petición:** El token debe existir por `token_hash`, tener `revoked_at IS NULL`, `expires_at > NOW()` y pertenecer a un usuario activo.

---

## 3. Endpoints de Autenticación Móvil (Propuestos)

### 3.1 `POST /api/auth/mobile/login`
Reutiliza la verificación de contraseña en tiempo constante (`Security::verifyPassword`), protección contra enumeración y `RateLimiter` de `AuthController::login()`.

* **Request Headers:** `Content-Type: application/json`, `Accept: application/json`
* **Request Body:**
```json
{
  "email": "estudiante@ejemplo.com",
  "password": "********",
  "device_id": "android_uuid_...",
  "device_name": "Pixel 7",
  "platform": "android"
}
```
* **Response `200 OK`:**
```json
{
  "success": true,
  "message": "Sesión móvil iniciada correctamente.",
  "data": {
    "token": "lf_mob_...",
    "token_type": "Bearer",
    "expires_at": "2027-01-14T19:41:52+00:00",
    "user": {
      "id": 1,
      "nombre": "Estudiante",
      "email": "estudiante@ejemplo.com",
      "nivel_actual": "A1",
      "avatar": null,
      "creado_en": "2026-11-01 10:00:00",
      "actualizado_en": "2026-11-01 10:00:00"
    },
    "preferences": {
      "meta_diaria": 20,
      "direccion_ejercicios": "ambas",
      "acento_preferido": "en-US",
      "variante_espanol": "es-ES",
      "velocidad_audio": 0.85,
      "duracion_sesion_minutos": 10,
      "idioma_interfaz": "es",
      "tema_visual": "light",
      "voz_automatica": true,
      "leer_palabra_al_aparecer": true,
      "leer_respuesta_correcta": true
    }
  }
}
```
* **Errores:** `401` credenciales inválidas, `422` validación, `429` rate limit excedido.

### 3.2 `POST /api/auth/mobile/register`
Reutiliza las validaciones y creación de usuario/preferencias de `AuthController::register()` y emite un Bearer Token inmediato (`201 Created`).

### 3.3 `POST /api/auth/mobile/logout`
* **Requiere:** `Authorization: Bearer <token>`
* **Acción:** Revoca el token actual (`revoked_at = NOW()`). Devuelve `200 OK`.

### 3.4 Compatibilidad con `GET /api/auth/me` (Existente)
* Si la petición incluye `Authorization: Bearer <token>` válido, devuelve `is_authenticated: true`, `user` y `preferences` sin iniciar cookie de sesión PHP.
* Si incluye `Authorization` inválido o expirado, responde **`401 Unauthorized`** (sin recurrir a sesión web).
* Si no incluye cabecera `Authorization`, mantiene el comportamiento web actual basado en `Session::getAuthUser()`.

---

## 4. Protección Estricta de Endpoints (Regla Sin Fallback)

En `src/Core/Controller.php` (propuesta de modificación mínima):
1. **`requireAuth()` y `getAuthUser()`:**
   * Inspeccionan primero la cabecera `Authorization`.
   * **Regla crítica de seguridad:** Si la cabecera `Authorization` está presente (ya sea `Bearer <token>` inválido, expirado, revocado o con formato incorrecto), el servidor **DEBE responder `401 Unauthorized` inmediatamente** y **NUNCA** recurrir a `Session::getAuthUser()` como alternativa, incluso si existiera una cookie `LINGUAFLOW_SESSID` activa en el mismo cliente.
   * Únicamente cuando **no** existe cabecera `Authorization` se evalúa la sesión web (`Session::getAuthUser()`).
2. **`requireCsrf()`:**
   * Si la petición fue autenticada mediante `Authorization: Bearer <token>` válido, se omite la verificación de cookie/token CSRF porque los tokens Bearer enviados explícitamente por cabecera no son vulnerables a CSRF.
   * Si la petición usa sesión por cookie web (sin `Authorization`), `requireCsrf()` se ejecuta estrictamente como hoy.

---

## 5. Almacenamiento Seguro del Token en Android y CORS

1. **Almacenamiento seguro en Android (`LinguaFlowMobile`):**
   * **Prohibido** almacenar el Bearer Token en `localStorage`, `sessionStorage` o `SharedPreferences` en texto plano.
   * **Mecanismo requerido:** Usar almacenamiento cifrado respaldado por **Android Keystore / `EncryptedSharedPreferences`** (mediante plugin nativo seguro de Capacitor, por ejemplo `@aparajita/capacitor-secure-storage` o `capacitor-secure-storage-plugin`).
   * **Ciclo de vida en memoria:** Mantener el token en memoria JS (`ApiClient`) solo durante la ejecución; al recibir `401` o ejecutar logout, eliminarlo inmediatamente tanto de memoria como del almacenamiento cifrado nativo.
2. **CORS en `LinguaFlowWeb`:**
   * Permitir únicamente orígenes explícitos configurados en `.env` (`CORS_ALLOWED_ORIGINS`), por ejemplo:
     * `https://localhost` (Capacitor Android por defecto cuando `androidScheme: 'https'`)
     * `http://localhost` (desarrollo local)
     * `capacitor://localhost` (compatibilidad Capacitor)
   * Cabeceras permitidas: `Authorization, Content-Type, Accept, X-Requested-With, X-Client-Platform`.
   * Métodos permitidos: `GET, POST, OPTIONS`.
3. **Transporte:** En producción, `LinguaFlowMobile` debe comunicarse **exclusivamente** por `https://` (`usesCleartextTraffic="false"` en Android).
