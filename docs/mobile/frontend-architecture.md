# Arquitectura Frontend de LinguaFlowMobile (Fase 2)

> **Estado:** Estructura base Vite + ES6 + Capacitor 9 Android.  
> **Alcance:** Frontend estático sin PHP, sin SQLite todavía (Fase 3) y sin `SyncManager` todavía (Fase 4).

---

## 1. Estructura de Carpetas
```text
LinguaFlowMobile/
├── android/                        # Plataforma Android generada por Capacitor 9
├── docs/
│   ├── setup.md                    # Guía de entorno y compilación Android
│   └── mobile/
│       ├── architecture.md         # Arquitectura general Web ↔ Móvil
│       ├── auth-contract.md        # Contrato Bearer Token
│       ├── sync-contract.md        # Contrato de sincronización
│       ├── implementation-plan.md  # Plan maestro y pruebas
│       ├── frontend-architecture.md# Este documento
│       └── api-integration.md      # Integración HTTP de Fase 2
├── public/
│   └── assets/
│       ├── css/                    # tailwind.min.css y app.css reutilizados
│       └── locales/                # es.json y en.json reutilizados
├── src/
│   └── js/
│       ├── app.js                  # Orquestador SPA principal
│       ├── modules/
│       │   ├── api.js              # ApiClient Bearer (token solo en memoria)
│       │   ├── audio.js            # Sistema de voz multilingüe
│       │   ├── achievementsNotifier.js
│       │   ├── dashboard.js        # Vista Inicio / Dashboard
│       │   ├── dictionaryView.js   # Explorar, Mi diccionario y Repaso
│       │   ├── exercise.js         # Práctica interactiva
│       │   ├── grammarCard.js      # Fichas gramaticales
│       │   ├── i18n.js             # Adaptado con rutas relativas ./assets/locales/
│       │   ├── progress.js         # Progreso y analítica
│       │   └── theme.js            # 4 temas visuales (light, dark, neon, ocean)
│       └── utils/
│           ├── textNormalizer.js   # Reutilizado sin cambios
│           └── uiFeedback.js       # Reutilizado sin cambios
├── index.html                      # Shell estático SPA adaptado para móvil
├── capacitor.config.json           # appId provisional: com.linguaflow.mobile
├── vite.config.js                  # Build hacia dist/
└── package.json
```

---

## 2. Adaptaciones Realizadas respecto a LinguaFlowWeb
1. **Eliminación total de PHP en el cliente:** Las vistas de `src/Views/` se consolidaron en `index.html` estático sin `<?php include ?>` ni `<meta name="csrf-token">`.
2. **Rutas relativas para Capacitor:** `i18n.js` y `index.html` cargan `./assets/locales/*.json` y `./assets/css/*.css` de forma relativa para compatibilidad con `https://localhost` dentro del WebView de Android.
3. **Navegación ergonómica móvil:** Barra superior compacta con indicador de racha y botón de cuenta + barra inferior fija para `Inicio`, `Practicar`, `Diccionario`, `Progreso` y `Ajustes`, además de acceso modal a `Iniciar Sesión` y `Registrarse`.
4. **Sin datos ficticios:** Se eliminaron los `mockWords` locales de `api.js` para reflejar fielmente la disponibilidad real de la API en esta fase.
