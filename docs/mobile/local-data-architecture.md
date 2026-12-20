# Arquitectura de Datos Locales (Fase 3A)

## 1. Capas Implementadas
1. **Capa de Conexión y Migraciones (`src/js/db/`):**
   * `migrations.js`: Define `CATALOG_MIGRATIONS` y `USER_MIGRATIONS` versionadas.
   * `sqliteClient.js`: Administra conexiones a `linguaflow_catalog` y `linguaflow_user_<userId>`, transacciones atómicas y cierre seguro al cambiar de cuenta.
2. **Capa de Repositorios Locales (`src/js/repositories/localRepositories.js`):**
   * `LocalCatalogRepository`: Consultas de diccionario (con búsqueda normalizada sin diacríticos y resolución sobre `formas_flexionadas`), niveles CEFR, categorías gramaticales y ficha completa por `id`.
   * `LocalUserRepository`: Consultas de favoritos (hidratados con el catálogo), diccionario personal, progreso SM-2 y resumen, preferencias y logros.
3. **Capa de Red por Entorno (`src/js/config/networkConfig.js`):**
   * `emulator`: Permite `http://10.0.2.2:8000` solo en desarrollo.
   * `device`: Exige IP LAN o dominio HTTPS; prohíbe `10.0.2.2`.
   * `production`: Exige exclusivamente `https://`; prohíbe HTTP plano y URLs locales.

---

## 2. Aislamiento por Cuenta
* Cambiar de usuario (`userA` → `userB`) cierra `linguaflow_user_<userA>` y abre `linguaflow_user_<userB>`.
* Nunca se eliminan datos locales pendientes (`sync_outbox`) ni el progreso SM-2 ante cambio de cuenta o expiración de token.
