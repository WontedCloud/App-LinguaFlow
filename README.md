# LinguaFlowMobile

Aplicación Android **offline-first** para el aprendizaje y repaso de vocabulario inglés–español, construida con **Vite 6, JavaScript ES6, Tailwind CSS y Capacitor 9**, conectada a un backend REST en **PHP 8.2 + MySQL** (`LinguaFlowWeb`).

---

## ¿Qué es LinguaFlow?

**LinguaFlow** es una plataforma educativa de vocabulario bilingüe que combina:

- **Repetición Espaciada (algoritmo SM-2)**: Calcula intervalos óptimos de repaso según la precisión y facilidad de cada palabra.
- **Validación Inteligente**: Distingue respuestas exactas, alternativas válidas, errores tipográficos menores y respuestas incorrectas, además de un modo no destructivo **«No estoy seguro»**.
- **Arquitectura Offline-First**:
  - Catálogo compartido en **SQLite** (`linguaflow_catalog`) con más de 2.200 términos, traducciones, acepciones, ejemplos y formas flexionadas.
  - Base de datos privada **aislada por usuario y cifrada con SQLCipher** (`linguaflow_user_<id>`).
  - Cola persistente (`sync_outbox`) con idempotencia (`op_id` + `payload_hash`) y secuencia monotónica por dispositivo para sincronizar respuestas al recuperar la conexión.
- **Audio Nativo (TTS)**: Pronunciación en inglés (`en-US` / `en-GB`) y español (`es-ES` / `es-MX` / `es-419`) mediante `@capacitor-community/text-to-speech`, con detección de voces locales offline.
- **Express Lock Lesson + Notificaciones**: Sesiones rápidas de práctica filtrables por nivel CEFR, categoría gramatical y estado de dominio, accesibles también desde recordatorios locales en Android.
- **4 Temas Visuales y Bilingüe (ES/EN)**: Claro, Oscuro, Neón y Océano.

---

## Guía rápida para el profesor (2 formas de probar)

### Opción 1: Probar directamente SIN servidor PHP/MySQL (50% del catálogo incluido)

El APK incluye **el 50% del catálogo real precargado** (`1.114` palabras bilingües con traducciones, niveles CEFR, categorías, ejemplos y formas flexionadas):

1. Instale `app-debug.apk` en su emulador o teléfono Android.
2. En la pantalla inicial, vaya a la pestaña **Crear Cuenta**, ingrese un nombre, correo, nivel y contraseña, y pulse **«Crear cuenta y descargar»**.
3. Al no detectar conexión con el servidor, la aplicación creará automáticamente una **cuenta local** en SQLite cifrado y cargará las `1.114` palabras precargadas para que pueda probar inmediatamente:
   - Práctica de vocabulario con validación inteligente y SM-2
   - Diccionario, búsqueda, filtros y fichas gramaticales
   - Favoritos, diccionario personal, progreso y logros
   - Express Lock Lesson y audio TTS nativo
4. Si más adelante desea conectarse al servidor PHP para descargar el **50% restante**, cierre sesión en *Mi Cuenta*, configure la URL del servidor e inicie sesión o cree una cuenta en el servidor: la app completará el catálogo sin duplicados.

---

### Opción 2: Conectar con el servidor backend (`LinguaFlowWeb`) sin recompilar el APK

La aplicación incluye en la pantalla de inicio de sesión la opción **«Configurar URL del servidor»** (visible en compilaciones de desarrollo/evaluación), lo que permite apuntar al servidor PHP de su PC **sin necesidad de modificar `.env` ni volver a compilar el APK**.

### 1. Iniciar el backend (`LinguaFlowWeb`)

1. Asegúrese de tener MySQL en ejecución con la base de datos y migraciones de `LinguaFlowWeb` cargadas.
2. En una terminal dentro de la carpeta de `LinguaFlowWeb`, inicie el servidor PHP escuchando en todas las interfaces en el puerto `8000`:

```bash
php -c php.ini -S 0.0.0.0:8000 -t public
```

### 2. Instalar y conectar `LinguaFlowMobile`

Instale el archivo `app-debug.apk` (disponible en *Releases* o generado con `assembleDebug`) en un emulador o teléfono Android, y elija cualquiera de las siguientes 3 opciones según su entorno:

#### Opción A: Emulador Android (sin configurar IPs)
1. Inicie el emulador desde Android Studio.
2. Instale y abra `LinguaFlowMobile`.
3. En la pantalla de login, toque **«Configurar URL del servidor»** y seleccione **Emulador (10.0.2.2)** (`http://10.0.2.2:8000`) → **Aplicar**. *(En emulador, `10.0.2.2` apunta automáticamente al `localhost` de su PC).*

#### Opción B: Teléfono físico por USB (sin usar IP de red local)
1. Conecte el teléfono al PC con Depuración USB activada.
2. Ejecute en su terminal:
   ```bash
   adb reverse tcp:8000 tcp:8000
   ```
3. Abra `LinguaFlowMobile`, toque **«Configurar URL del servidor»**, presione **USB (adb reverse)** (`http://127.0.0.1:8000`) → **Aplicar**.

#### Opción C: Teléfono físico por Wi-Fi o Hotspot
1. Conecte el teléfono y el PC a la misma red Wi-Fi (o al hotspot del teléfono).
2. Consulte la IPv4 de su PC (`ipconfig` en Windows o `ip a` en Linux/macOS).
3. Abra `LinguaFlowMobile`, toque **«Configurar URL del servidor»**, escriba `http://<IP_DE_SU_PC>:8000` y presione **Aplicar**.
4. Si Android 17+ solicita el permiso de **Red local (`ACCESS_LOCAL_NETWORK`)**, concédalo para permitir la comunicación con la red local.

> **Prueba en modo offline**: Una vez iniciada la sesión y completada la descarga inicial del catálogo, puede activar el **Modo Avión** en el teléfono. Podrá seguir practicando, consultando el diccionario, revisando su perfil/progreso y usando Express Lock; al desactivar el Modo Avión, la cola `sync_outbox` sincronizará los intentos pendientes automáticamente.

---

## Compilación desde el código fuente (opcional)

### Requisitos
- Node.js 20+ y npm
- Android Studio / Android SDK (API 37) y JDK 17+

### Pasos

```bash
# 1. Instalar dependencias
npm install

# 2. (Opcional) Configurar variables de entorno para build por defecto
cp .env.example .env

# 3. Compilar CSS de Tailwind, bundle de Vite y sincronizar con Android
npx tailwindcss -i src/css/tailwind-input.css -o public/assets/css/tailwind.min.css --minify
npm run build
npx cap sync android

# 4. Generar el APK de depuración
cd android
./gradlew assembleDebug
```

El APK se genera en `android/app/build/outputs/apk/debug/app-debug.apk`.

---

## Estructura del proyecto

```text
LinguaFlowMobile/
├── android/                  # Proyecto nativo Android generado por Capacitor 9
├── public/assets/            # CSS compilado (tailwind.min.css, app.css) e icono local
├── src/
│   ├── css/                  # Entrada de Tailwind CSS
│   └── js/
│       ├── app.js            # Enrutador SPA, ciclo de vida, autenticación y sincronización
│       ├── config/           # networkConfig.js (resolución de URL por entorno)
│       ├── modules/          # Vistas y lógica (dashboard, exercise, dictionaryView, progress, expressLockView, audio, i18n, theme)
│       ├── services/         # SQLite, SQLCipher, SecureStorage, SyncManager, OfflineEngine, ExpressLock
│       └── utils/            # textNormalizer.js, uiFeedback.js
├── tests/                    # Pruebas automatizadas offline/contrato
├── index.html                # Shell SPA (7 vistas integradas)
├── capacitor.config.json     # Configuración de Capacitor 9
├── tailwind.config.js        # Configuración de Tailwind CSS v3
└── vite.config.js            # Configuración de Vite 6
```

---

## Pruebas automatizadas

```bash
node tests/phase5OfflineProfileProgressTest.mjs
```
