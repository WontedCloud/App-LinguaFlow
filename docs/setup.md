# Configuración y Ejecución de LinguaFlowMobile

## 1. Requisitos del Entorno Verificados
* **Node.js:** `v24.16.0` (compatible con Capacitor 9, que requiere Node >= 22).
* **npm:** `11.13.0`
* **Java / JDK:** OpenJDK `25.0.4.1` (incluido en Android Studio JBR: `C:\Program Files\Android\Android Studio\jbr`).
* **Android SDK:** Instalado en `%LOCALAPPDATA%\Android\Sdk` (plataformas `android-34`, `android-35`, `android-36`, `android-37.0`).
* **Capacitor:** `9.2.0` (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`).

---

## 2. Identificador de la Aplicación
* **appId provisional:** `com.linguaflow.mobile` (definido en `capacitor.config.json`).
* **appName:** `LinguaFlow`
* **webDir:** `dist` (generado por Vite).

---

## 3. Variables de Entorno
1. Copia `.env.example` a `.env` en la raíz de `LinguaFlowMobile`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. Configura `VITE_API_BASE_URL` apuntando al servidor `LinguaFlowWeb`:
   * **Emulador Android contra backend local:** `http://10.0.2.2:8000`
   * **Producción:** `https://tu-dominio.ejemplo.com`
3. **Importante:** Nunca incluyas secretos, contraseñas ni claves API en variables `VITE_*`.

---

## 4. Comandos Principales
```powershell
# Instalar dependencias
npm install

# Desarrollo web local (Vite)
npm run dev

# Compilar bundle estático en dist/
npm run build

# Sincronizar dist/ hacia el proyecto Android de Capacitor
npx cap sync android

# Compilar APK Debug desde Gradle (Windows PowerShell)
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd android
.\gradlew.bat assembleDebug
```
El APK debug se genera en `android/app/build/outputs/apk/debug/app-debug.apk`.
