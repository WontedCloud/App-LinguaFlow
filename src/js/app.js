/**
 * app.js
 * Punto de entrada frontend de LinguaFlow (Fase 9)
 * Orquesta:
 * - Navegación SPA responsive.
 * - Internacionalización ES / EN (I18n) con persistencia MySQL y localStorage.
 * - 4 Temas Visuales mediante variables CSS (ThemeManager).
 * - Sistema de Voz Multilingüe (AudioPlayer).
 * - Espacio Personal de Diccionario (Explorar catálogo, Mi diccionario, Centro de repaso).
 * - Cola persistente de notificaciones animadas de logros (AchievementsNotifier).
 */
import { AudioPlayer } from './modules/audio.js';
import { ExerciseManager } from './modules/exercise.js';
import { ProgressView } from './modules/progress.js';
import { DashboardView } from './modules/dashboard.js';
import { DictionaryView } from './modules/dictionaryView.js';
import { GrammarCardRenderer } from './modules/grammarCard.js';
import { ApiClient } from './modules/api.js';
import { I18n } from './modules/i18n.js';
import { ThemeManager } from './modules/theme.js';
import { AchievementsNotifier } from './modules/achievementsNotifier.js';
import { UiFeedback } from './utils/uiFeedback.js';
import { SqliteClient } from './db/sqliteClient.js';
import { InitialSyncService } from './services/initialSyncService.js';
import { DeviceSequenceService } from './services/deviceSequenceService.js';
import { SyncOutboxRepository } from './repositories/syncOutboxRepository.js';
import { LocalDataBridge } from './services/localDataBridge.js';
import { SyncManager } from './services/syncManager.js';
import { ExpressLockRepository } from './repositories/expressLockRepository.js';
import { ExpressLockService } from './services/expressLockService.js';
import { ExpressReminderService } from './services/expressReminderService.js';
import { ExpressLockView } from './modules/expressLockView.js';
import { App } from '@capacitor/app';

const sqliteClient = new SqliteClient();
const deviceSeqService = new DeviceSequenceService(sqliteClient);
const outboxRepo = new SyncOutboxRepository(sqliteClient);
const initialSyncService = new InitialSyncService(sqliteClient, ApiClient);
const localBridge = new LocalDataBridge(sqliteClient, outboxRepo, deviceSeqService);
const syncManager = new SyncManager(sqliteClient, outboxRepo, deviceSeqService, ApiClient, initialSyncService);
const expressLockRepo = new ExpressLockRepository(sqliteClient);
const expressLockService = new ExpressLockService(sqliteClient, expressLockRepo, localBridge, syncManager);
const expressReminderService = new ExpressReminderService(expressLockRepo);

ApiClient.attachOfflineRuntime({ localBridge, syncManager, deviceSeqService });

if (typeof window !== 'undefined') {
  window.__lfRuntime = {
    ApiClient,
    AudioPlayer,
    sqliteClient,
    outboxRepo,
    syncManager,
    initialSyncService,
    localBridge,
    expressLockRepo,
    expressLockService,
    expressReminderService
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  // Ajuste de teclado virtual Android con visualViewport (evita ocultar campos o solapar barra inferior)
  if (typeof window !== 'undefined' && window.visualViewport) {
    const syncViewportKeyboard = () => {
      const vv = window.visualViewport;
      const kbHeight = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      const kbOpen = kbHeight > 120;
      document.documentElement.classList.toggle('lf-keyboard-open', kbOpen);
      document.documentElement.style.setProperty('--kb-offset', kbOpen ? `${kbHeight}px` : '0px');
    };
    window.visualViewport.addEventListener('resize', syncViewportKeyboard);
    window.visualViewport.addEventListener('scroll', syncViewportKeyboard);
  }

  // Actualizar indicador visual de sincronización
  window.addEventListener('sync:status', (ev) => {
    const dot = document.getElementById('sync-status-dot');
    const txt = document.getElementById('sync-status-text');
    const d = ev?.detail || {};
    if (!dot || !txt) return;
    if (d.state === 'syncing') {
      dot.className = 'w-2 h-2 rounded-full bg-amber-400 animate-pulse';
      txt.textContent = 'Sincronizando...';
    } else if (d.state === 'offline') {
      dot.className = 'w-2 h-2 rounded-full bg-slate-400';
      txt.textContent = 'Sin conexión';
    } else if (d.state === 'auth_required') {
      dot.className = 'w-2 h-2 rounded-full bg-rose-500';
      txt.textContent = 'Reautenticar';
    } else if (d.pendingCount > 0) {
      dot.className = 'w-2 h-2 rounded-full bg-amber-500';
      txt.textContent = `Pendiente (${d.pendingCount})`;
    } else {
      dot.className = 'w-2 h-2 rounded-full bg-emerald-500';
      txt.textContent = 'Sincronizado';
    }
  });
  syncManager.startListeners(() => ApiClient.currentUser?.id || null).catch(() => {});

  // 1. Inicializar Tema, Internacionalización y Audio
  ThemeManager.init();
  await I18n.init();
  AudioPlayer.init();
  DictionaryView.init();

  let latestStreakDays = 0;
  let sessionRestoreCompleted = false;
  const expressLockView = new ExpressLockView({
    expressLockService,
    reminderService: expressReminderService,
    localCatalogRepo: localBridge.catalogRepo,
    outboxRepo,
    syncManager,
    onExitToDashboard: () => {
      window.location.hash = '#inicio';
      switchView('#inicio');
    }
  });
  if (typeof window !== 'undefined' && window.__lfRuntime) {
    window.__lfRuntime.expressLockView = expressLockView;
  }

  let launchExpressTriggered = false;

  expressReminderService.registerTapListener(async () => {
    if (!sessionRestoreCompleted) return;
    const uid = ApiClient.currentUser?.id;
    if (!uid) return;
    expressReminderService.consumePendingTapLaunch();
    await localBridge.ensureUserDb(uid).catch(() => {});
    await expressLockView.openLesson(uid).catch(() => {});
  }).catch(() => {});

  if (sqliteClient.isNativeSupported()) {
    App.addListener('appStateChange', ({ isActive }) => {
      if (!isActive) return;
      if (ApiClient.currentUser?.id) {
        expressReminderService.reconcile(ApiClient.currentUser.id)
          .then(() => {
            if (getActiveViewKey() === 'configuracion') {
              return expressLockView.refreshPermissionBanner();
            }
            return null;
          })
          .catch(() => {});
      } else if (getActiveViewKey() === 'configuracion') {
        expressLockView.refreshPermissionBanner().catch(() => {});
      }
    });
  }

  async function applyServerPreferences(prefs) {
    if (!prefs || typeof prefs !== 'object') return;

    if (prefs.tema_visual) {
      ThemeManager.apply(prefs.tema_visual, { persistLocal: true, emitEvent: false });
    }
    if (prefs.idioma_interfaz) {
      await I18n.setLanguage(prefs.idioma_interfaz, { persistLocal: true, emitEvent: false });
    }
    AudioPlayer.setPreferences(prefs);
  }

  const welcomeScreen = document.getElementById('view-welcome-auth');
  const bootstrapScreen = document.getElementById('view-bootstrap');
  const appHeaderEl = document.getElementById('app-header');
  const appNavEl = document.getElementById('app-bottom-nav');

  function setShellChromeVisible(visible) {
    appHeaderEl?.classList.toggle('hidden', !visible);
    appNavEl?.classList.toggle('hidden', !visible);
    document.body.classList.toggle('lf-shell-pb', visible);
    document.body.classList.toggle('lf-auth-gate', !visible);
  }

  function showWelcomeAuthGate(errorMsg = '') {
    bootstrapScreen?.classList.add('hidden');
    welcomeScreen?.classList.remove('hidden');
    setShellChromeVisible(false);
    const errEl = document.getElementById('welcome-auth-error');
    const errMsgEl = document.getElementById('welcome-auth-error-msg');
    if (errEl) {
      if (errorMsg) {
        if (errMsgEl) errMsgEl.textContent = errorMsg;
        else errEl.textContent = errorMsg;
        errEl.classList.remove('hidden');
      } else {
        if (errMsgEl) errMsgEl.textContent = '';
        errEl.classList.add('hidden');
      }
    }
  }

  function hideWelcomeAuthGate() {
    welcomeScreen?.classList.add('hidden');
    bootstrapScreen?.classList.add('hidden');
    setShellChromeVisible(true);
  }

  async function runInitialBootstrap(userId, { localOnly = false } = {}) {
    if (!sqliteClient.isNativeSupported() || !userId) return true;
    welcomeScreen?.classList.add('hidden');
    bootstrapScreen?.classList.remove('hidden');
    setShellChromeVisible(false);

    const barEl = document.getElementById('bootstrap-progress-bar');
    const detailEl = document.getElementById('bootstrap-detail-text');
    const errEl = document.getElementById('bootstrap-error-text');
    const actionsEl = document.getElementById('bootstrap-actions');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    actionsEl?.classList.add('hidden');
    if (barEl) barEl.style.width = '12%';
    if (detailEl) detailEl.textContent = 'Abriendo base cifrada local...';

    try {
      await localBridge.ensureUserDb(userId);
      if (barEl) barEl.style.width = '20%';

      if (localOnly) {
        if (detailEl) detailEl.textContent = 'Cargando catálogo base offline (50%)...';
        await initialSyncService.seedBundledCatalog({
          onProgress: ({ wordsLoaded, totalSeedWords }) => {
            if (barEl) {
              const total = Math.max(1, Number(totalSeedWords || 1114));
              const pct = Math.min(90, 20 + Math.round((Number(wordsLoaded || 0) / total) * 70));
              barEl.style.width = `${pct}%`;
            }
            if (detailEl) detailEl.textContent = `Cargando vocabulario offline: ${wordsLoaded || 0}...`;
          }
        });
        if (ApiClient.currentUser) {
          await ApiClient.persistLocalUserProfile(ApiClient.currentUser);
        }
        if (barEl) barEl.style.width = '95%';
        if (detailEl) detailEl.textContent = 'Verificando integridad offline...';
        await initialSyncService.verifyAndMarkOfflineReady(userId, { allowSeeded: true });
      } else {
        if (detailEl) detailEl.textContent = 'Descargando catálogo de vocabulario...';

        await initialSyncService.syncCatalog({
          onProgress: ({ wordsLoaded }) => {
            if (barEl) {
              const pct = Math.min(82, 20 + Math.round((Number(wordsLoaded || 0) / 2200) * 62));
              barEl.style.width = `${pct}%`;
            }
            if (detailEl) detailEl.textContent = `Descargando palabras: ${wordsLoaded || 0}...`;
          }
        });

        if (barEl) barEl.style.width = '88%';
        if (detailEl) detailEl.textContent = 'Sincronizando tu progreso y preferencias...';
        await initialSyncService.syncUserState(userId);
        await syncManager.syncNow(userId).catch(() => {});

        if (barEl) barEl.style.width = '95%';
        if (detailEl) detailEl.textContent = 'Verificando integridad offline...';
        await initialSyncService.verifyAndMarkOfflineReady(userId);
      }

      if (barEl) barEl.style.width = '100%';
      if (detailEl) detailEl.textContent = '¡Listo para usar sin conexión!';
      hideWelcomeAuthGate();
      if (ExerciseManager?.elements?.answerForm && !ExerciseManager.state.currentWord) {
        ExerciseManager.loadNextWord().catch(() => {});
      }
      return true;
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'No se pudo completar la descarga inicial. Verifica tu conexión e inténtalo nuevamente.';
        errEl.classList.remove('hidden');
      }
      actionsEl?.classList.remove('hidden');
      return false;
    }
  }

  // 2. Comprobar sesión activa de usuario antes de inicializar vistas
  try {
    const meData = await ApiClient.getMe();
    if (meData?.is_authenticated && meData.user) {
      if (meData.preferences) {
        await applyServerPreferences(meData.preferences);
      }
      updateUserNavbar(meData.user);
      syncUserRuntimeSettings();
      if (sqliteClient.isNativeSupported()) {
        await localBridge.ensureUserDb(meData.user.id).catch(() => {});
        const offlineReady = await initialSyncService.isOfflineReady(meData.user.id).catch(() => false);
        if (!offlineReady) {
          const ok = await runInitialBootstrap(meData.user.id);
          if (!ok) {
            launchExpressTriggered = true;
          }
        }
        if (await initialSyncService.isOfflineReady(meData.user.id).catch(() => false)) {
          await expressReminderService.reconcile(meData.user.id).catch(() => {});
          const tappedNotification = expressReminderService.consumePendingTapLaunch();
          const shouldShowExpress = tappedNotification
            || await expressLockService.shouldShowOnLaunch(meData.user.id).catch(() => false);
          if (shouldShowExpress) {
            launchExpressTriggered = true;
            await expressLockView.openLesson(meData.user.id).catch(() => {
              launchExpressTriggered = false;
            });
          }
          if (!meData.local_only_session) {
            initialSyncService.syncCatalog()
              .then(() => initialSyncService.syncUserState(meData.user.id))
              .then(() => syncManager.syncNow(meData.user.id))
              .catch(() => {});
          } else {
            tryPromoteLocalAccount().catch(() => {});
          }
        }
      }
    } else {
      resetUserNavbar();
      if (sqliteClient.isNativeSupported()) {
        launchExpressTriggered = true;
        showWelcomeAuthGate(
          meData?.token_expired
            ? 'Tu sesión expiró. Inicia sesión nuevamente para sincronizar sin perder tu progreso local.'
            : ''
        );
      }
    }
  } catch (e) {
    resetUserNavbar();
    if (sqliteClient.isNativeSupported()) {
      launchExpressTriggered = true;
      showWelcomeAuthGate();
    }
  } finally {
    sessionRestoreCompleted = true;
  }

  // 3. Inicializar orquestador de ejercicios
  ExerciseManager.init();

  async function syncUserRuntimeSettings() {
    if (!ApiClient.isAuthenticated) return;
    try {
      const profile = await ApiClient.getLearningProfile();
      if (profile?.streak) {
        updateStreakNavbar(profile.streak.current_streak || 0);
      }
      if (profile?.preferences) {
        await applyServerPreferences(profile.preferences);
      }
      if (Array.isArray(profile?.pending_achievements) && profile.pending_achievements.length > 0) {
        AchievementsNotifier.enqueue(profile.pending_achievements);
      } else {
        AchievementsNotifier.syncPendingFromServer();
      }
    } catch (e) {
      // Silencioso ante interrupción temporal
    }
  }

  function updateStreakNavbar(days) {
    latestStreakDays = Math.max(0, Number(days) || 0);
    const streakEl = document.getElementById('nav-streak-counter');
    if (streakEl) {
      streakEl.textContent = I18n.t(
        latestStreakDays === 1 ? 'nav.streak_day' : 'nav.streak_days',
        { count: latestStreakDays }
      );
    }
  }

  function updateUserNavbar(user) {
    const btnLogin = document.getElementById('btn-open-login');
    if (!btnLogin || !user) return;

    const safeName = String(user.nombre || 'Estudiante').trim();
    const firstName = safeName.split(/\s+/)[0] || 'Cuenta';
    const initial = safeName.charAt(0).toUpperCase() || 'E';

    btnLogin.textContent = '';

    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'w-6 h-6 rounded-full bg-indigo-500 text-white flex items-center justify-center text-xs font-bold uppercase';
    badgeSpan.textContent = initial;

    const labelSpan = document.createElement('span');
    labelSpan.className = 'hidden sm:inline font-semibold';
    labelSpan.textContent = firstName;

    btnLogin.appendChild(badgeSpan);
    btnLogin.appendChild(labelSpan);

    const avatarEl = document.getElementById('account-avatar-initial');
    const nameEl = document.getElementById('account-user-name');
    const emailEl = document.getElementById('account-user-email');
    const levelEl = document.getElementById('account-user-level');

    if (avatarEl) avatarEl.textContent = initial;
    if (nameEl) nameEl.textContent = safeName;
    if (emailEl) emailEl.textContent = String(user.email || '');
    if (levelEl) levelEl.textContent = I18n.t('auth.level_badge', { level: user.nivel_actual || 'A1' });
  }

  function resetUserNavbar() {
    const btnLogin = document.getElementById('btn-open-login');
    if (btnLogin) {
      btnLogin.innerHTML = `
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
        </svg>
        <span class="hidden sm:inline" data-i18n="nav.my_account">${I18n.t('nav.my_account')}</span>
      `;
    }
    updateStreakNavbar(0);
  }

  // 4. Manejador de navegación entre vistas SPA
  const views = {
    inicio: document.getElementById('view-inicio'),
    practicar: document.getElementById('view-practicar'),
    diccionario: document.getElementById('view-diccionario'),
    favoritos: document.getElementById('view-favoritos'),
    progreso: document.getElementById('view-progreso'),
    configuracion: document.getElementById('view-configuracion')
  };

  const navLinks = document.querySelectorAll('.nav-link');
  const mobileNavLinks = document.querySelectorAll('.mobile-nav-link');

  function getActiveViewKey() {
    const raw = (window.location.hash || '#inicio').replace('#', '');
    return Object.prototype.hasOwnProperty.call(views, raw) ? raw : 'inicio';
  }

  function switchView(viewName) {
    const rawTarget = (viewName || '').replace('#', '');
    const target = Object.prototype.hasOwnProperty.call(views, rawTarget) ? rawTarget : 'inicio';

    Object.keys(views).forEach(key => {
      if (views[key]) {
        if (key === target) {
          views[key].classList.remove('hidden');
          views[key].classList.add('animate-slide-down');
        } else {
          views[key].classList.add('hidden');
          views[key].classList.remove('animate-slide-down');
        }
      }
    });

    navLinks.forEach(link => {
      const href = link.getAttribute('href')?.replace('#', '');
      if (href === target) {
        link.classList.add('text-indigo-600', 'font-semibold', 'bg-indigo-50/80');
        link.classList.remove('text-slate-600', 'hover:bg-slate-50');
      } else {
        link.classList.remove('text-indigo-600', 'font-semibold', 'bg-indigo-50/80');
        link.classList.add('text-slate-600', 'hover:bg-slate-50');
      }
    });

    mobileNavLinks.forEach(link => {
      const href = link.getAttribute('href')?.replace('#', '');
      if (href === target) {
        link.classList.add('text-indigo-600');
        link.classList.remove('text-slate-500');
      } else {
        link.classList.remove('text-indigo-600');
        link.classList.add('text-slate-500');
      }
    });

    if (target === 'inicio') {
      DashboardView.render('dashboard-container');
    } else if (target === 'practicar') {
      if (!ExerciseManager.state.currentWord) {
        ExerciseManager.loadNextWord().catch(() => {});
      }
      if (ExerciseManager.elements.answerInput) {
        setTimeout(() => ExerciseManager.elements.answerInput.focus(), 100);
      }
    } else if (target === 'progreso') {
      ProgressView.render('progress-container');
    } else if (target === 'favoritos') {
      renderFavoritesList();
    } else if (target === 'diccionario') {
      DictionaryView.renderActiveTab();
    } else if (target === 'configuracion') {
      loadSettings();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  window.addEventListener('hashchange', () => {
    switchView(window.location.hash);
  });

  // Eventos puente entre el Diccionario Personal / Centro de Repaso y el Motor de Ejercicios
  window.addEventListener('dictionary:practice-word', (e) => {
    const wordId = Number(e.detail?.wordId || 0);
    if (!wordId) return;
    window.location.hash = '#practicar';
    switchView('#practicar');
    ExerciseManager.startSingleWordPractice(wordId);
  });

  window.addEventListener('dictionary:start-review', (e) => {
    const detail = e.detail || {};
    if (!Array.isArray(detail.wordIds) || detail.wordIds.length === 0) return;
    window.location.hash = '#practicar';
    switchView('#practicar');
    ExerciseManager.startCustomReviewSession({
      wordIds: detail.wordIds,
      direction: detail.direction || 'random',
      singleWord: false
    });
  });

  // Re-sincronizar textos dinámicos al cambiar el idioma de interfaz
  window.addEventListener('i18n:changed', () => {
    updateStreakNavbar(latestStreakDays);
    if (ApiClient.isAuthenticated && ApiClient.currentUser) {
      updateUserNavbar(ApiClient.currentUser);
    } else {
      resetUserNavbar();
    }
    const activeKey = getActiveViewKey();
    if (activeKey === 'inicio') DashboardView.renderContent();
    if (activeKey === 'progreso') ProgressView.render('progress-container');
    if (activeKey === 'favoritos') renderFavoritesList();
  });

  // 5. Vista de Favoritos
  async function renderFavoritesList() {
    const favContainer = document.getElementById('favorites-container');
    if (!favContainer) return;

    if (!ApiClient.isAuthenticated) {
      favContainer.innerHTML = `
        <div class="col-span-full py-16 text-center text-slate-500 bg-white rounded-2xl border border-dashed border-slate-200 px-4">
          <span class="text-4xl block mb-2" aria-hidden="true">⭐</span>
          <p class="font-bold text-slate-800 text-lg">${I18n.t('favorites.guest_title')}</p>
          <p class="text-sm text-slate-500 mt-1 max-w-md mx-auto">${I18n.t('favorites.guest_desc')}</p>
          <button type="button" id="btn-fav-login" class="mt-5 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-xl text-sm transition-all shadow-sm">
            ${I18n.t('favorites.guest_btn')}
          </button>
        </div>
      `;
      document.getElementById('btn-fav-login')?.addEventListener('click', () => openAuthModal('login'));
      return;
    }

    try {
      const favs = await ApiClient.getFavorites();
      if (!favs || favs.length === 0) {
        favContainer.innerHTML = `
          <div class="col-span-full py-16 text-center text-slate-500 bg-white rounded-2xl border border-dashed border-slate-200 px-4">
            <span class="text-4xl block mb-2" aria-hidden="true">⭐</span>
            <p class="font-bold text-slate-700 text-lg">${I18n.t('favorites.empty_title')}</p>
            <p class="text-sm text-slate-500 mt-1 max-w-sm mx-auto">${I18n.t('favorites.empty_desc')}</p>
            <a href="#practicar" class="mt-4 inline-block px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-xl text-sm transition-all shadow-sm">
              ${I18n.t('dashboard.go_practice')}
            </a>
          </div>
        `;
        return;
      }

      favContainer.innerHTML = favs.map(word => GrammarCardRenderer.render(word)).join('');
      GrammarCardRenderer.attachEvents(favContainer, async (id) => {
        await ApiClient.toggleFavorite(id);
        renderFavoritesList();
      });
    } catch (e) {
      console.error('Error cargando favoritos:', e);
    }
  }

  // 6. Manejo del Modal de Autenticación y Cuenta Activa
  const authModal = document.getElementById('auth-modal');
  const authModalDialog = document.getElementById('auth-modal-dialog');
  const authAccountPanel = document.getElementById('auth-account-panel');
  const authFormsWrapper = document.getElementById('auth-forms-wrapper');
  const btnOpenLogin = document.getElementById('btn-open-login');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const btnLogout = document.getElementById('btn-logout');
  const btnModalSettings = document.getElementById('btn-modal-settings');
  const btnModalProgress = document.getElementById('btn-modal-progress');
  const btnForgotPassword = document.getElementById('btn-forgot-password');
  const tabLogin = document.getElementById('tab-login');
  const tabRegister = document.getElementById('tab-register');
  const formLogin = document.getElementById('form-login');
  const formRegister = document.getElementById('form-register');

  function openAuthModal(mode = 'login') {
    if (!authModal) return;
    authModal.classList.remove('hidden');

    if (ApiClient.isAuthenticated && ApiClient.currentUser) {
      updateUserNavbar(ApiClient.currentUser);
      authAccountPanel?.classList.remove('hidden');
      authFormsWrapper?.classList.add('hidden');
      return;
    }

    authAccountPanel?.classList.add('hidden');
    authFormsWrapper?.classList.remove('hidden');

    if (mode === 'login') {
      tabLogin?.classList.add('border-indigo-600', 'text-indigo-600');
      tabLogin?.classList.remove('border-transparent', 'text-slate-500');
      tabLogin?.setAttribute('aria-selected', 'true');
      tabRegister?.classList.remove('border-indigo-600', 'text-indigo-600');
      tabRegister?.classList.add('border-transparent', 'text-slate-500');
      tabRegister?.setAttribute('aria-selected', 'false');
      formLogin?.classList.remove('hidden');
      formRegister?.classList.add('hidden');
      setTimeout(() => document.getElementById('login-email')?.focus(), 50);
    } else {
      tabRegister?.classList.add('border-indigo-600', 'text-indigo-600');
      tabRegister?.classList.remove('border-transparent', 'text-slate-500');
      tabRegister?.setAttribute('aria-selected', 'true');
      tabLogin?.classList.remove('border-indigo-600', 'text-indigo-600');
      tabLogin?.classList.add('border-transparent', 'text-slate-500');
      tabLogin?.setAttribute('aria-selected', 'false');
      formRegister?.classList.remove('hidden');
      formLogin?.classList.add('hidden');
      setTimeout(() => document.getElementById('reg-name')?.focus(), 50);
    }
  }

  function closeAuthModal() {
    if (authModal) authModal.classList.add('hidden');
  }

  window.addEventListener('auth:open-modal', (e) => {
    openAuthModal(e.detail?.mode || 'login');
  });

  btnOpenLogin?.addEventListener('click', () => openAuthModal('login'));
  btnCloseModal?.addEventListener('click', closeAuthModal);
  btnModalSettings?.addEventListener('click', closeAuthModal);
  btnModalProgress?.addEventListener('click', closeAuthModal);
  tabLogin?.addEventListener('click', () => openAuthModal('login'));
  tabRegister?.addEventListener('click', () => openAuthModal('register'));

  btnForgotPassword?.addEventListener('click', () => {
    UiFeedback.toast(I18n.t('auth.forgot_password_notice'), 'info', 4500);
  });

  authModalDialog?.addEventListener('click', (e) => e.stopPropagation());
  authModal?.addEventListener('click', (e) => {
    if (e.target === authModal) closeAuthModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && authModal && !authModal.classList.contains('hidden')) {
      closeAuthModal();
    }
  });

  formLogin?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email')?.value.trim();
    const password = document.getElementById('login-password')?.value;

    try {
      const res = await ApiClient.login(email, password);
      AchievementsNotifier.resetSessionMemory();
      if (res?.preferences) {
        await applyServerPreferences(res.preferences);
        I18n.applyToDom();
      }
      if (res?.user) {
        updateUserNavbar(res.user);
        if (sqliteClient.isNativeSupported()) {
          const ok = await runInitialBootstrap(res.user.id);
          if (!ok) return;
        }
      }
      UiFeedback.toast(I18n.t('auth.login_success'), 'success');
      formLogin.reset();
      closeAuthModal();
      await syncUserRuntimeSettings();
      switchView('#' + getActiveViewKey());
    } catch (err) {
      UiFeedback.toast(err.message, 'error');
    }
  });

  formRegister?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nombre = document.getElementById('reg-name')?.value.trim();
    const email = document.getElementById('reg-email')?.value.trim();
    const password = document.getElementById('reg-password')?.value;
    const nivel = document.getElementById('reg-level')?.value || 'A1';

    try {
      const res = await ApiClient.register(nombre, email, password, nivel);
      AchievementsNotifier.resetSessionMemory();
      // Sincronizar el idioma y tema que el invitado ya hubiese elegido en el navegador
      if (ApiClient.isAuthenticated) {
        try {
          await ApiClient.updateLearningPreferences({
            idioma_interfaz: I18n.currentLang,
            tema_visual: ThemeManager.currentTheme
          });
        } catch (_) {
          // Ignorar
        }
      }
      if (res?.user) {
        updateUserNavbar(res.user);
        if (sqliteClient.isNativeSupported()) {
          const ok = await runInitialBootstrap(res.user.id);
          if (!ok) return;
        }
      }
      UiFeedback.toast(I18n.t('auth.register_success'), 'success');
      formRegister.reset();
      closeAuthModal();
      await syncUserRuntimeSettings();
      switchView('#' + getActiveViewKey());
    } catch (err) {
      UiFeedback.toast(err.message, 'error');
    }
  });

  btnLogout?.addEventListener('click', async () => {
    try {
      await ApiClient.logout();
      expressLockView.closeScreen();
      expressLockService.resetLaunchState();
      await expressReminderService.cancelScheduledReminders().catch(() => {});
      await sqliteClient.closeUserDb().catch(() => {});
      AchievementsNotifier.resetSessionMemory();
      ExerciseManager.clearCustomQueue();
      resetUserNavbar();
      closeAuthModal();
      UiFeedback.toast(I18n.t('auth.logout_success'), 'info');
      if (sqliteClient.isNativeSupported()) {
        showWelcomeAuthGate();
      } else {
        switchView('#' + getActiveViewKey());
      }
    } catch (err) {
      UiFeedback.toast(err.message || I18n.t('auth.logout_error'), 'error');
    }
  });

  // Eventos de pantalla obligatoria de Bienvenida / Bootstrap offline
  const welcomeTabLogin = document.getElementById('welcome-tab-login');
  const welcomeTabRegister = document.getElementById('welcome-tab-register');
  const welcomeFormLogin = document.getElementById('welcome-form-login');
  const welcomeFormRegister = document.getElementById('welcome-form-register');
  const btnBootstrapRetry = document.getElementById('btn-bootstrap-retry');
  const btnBootstrapLogout = document.getElementById('btn-bootstrap-logout');

  welcomeTabLogin?.addEventListener('click', () => {
    document.getElementById('welcome-auth-error')?.classList.add('hidden');
    welcomeFormLogin?.classList.remove('hidden');
    welcomeFormRegister?.classList.add('hidden');
    welcomeTabLogin.setAttribute('aria-selected', 'true');
    welcomeTabRegister?.setAttribute('aria-selected', 'false');
    welcomeTabLogin.classList.add('lf-welcome-tab-active');
    welcomeTabLogin.classList.remove('lf-welcome-tab-inactive');
    welcomeTabRegister?.classList.remove('lf-welcome-tab-active');
    welcomeTabRegister?.classList.add('lf-welcome-tab-inactive');
  });

  welcomeTabRegister?.addEventListener('click', () => {
    document.getElementById('welcome-auth-error')?.classList.add('hidden');
    welcomeFormRegister?.classList.remove('hidden');
    welcomeFormLogin?.classList.add('hidden');
    welcomeTabRegister.setAttribute('aria-selected', 'true');
    welcomeTabLogin?.setAttribute('aria-selected', 'false');
    welcomeTabRegister.classList.add('lf-welcome-tab-active');
    welcomeTabRegister.classList.remove('lf-welcome-tab-inactive');
    welcomeTabLogin?.classList.remove('lf-welcome-tab-active');
    welcomeTabLogin?.classList.add('lf-welcome-tab-inactive');
  });

  document.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.getAttribute('data-toggle-password'));
      if (!target) return;
      target.type = target.type === 'password' ? 'text' : 'password';
    });
  });

  // Configuración rápida de URL del servidor en pantalla de acceso (solo perfiles no-producción)
  const serverCfgWrap = document.getElementById('welcome-server-config-wrap');
  const serverCfgToggle = document.getElementById('welcome-server-config-toggle');
  const serverCfgPanel = document.getElementById('welcome-server-config-panel');
  const serverUrlInput = document.getElementById('welcome-server-url-input');
  const serverCurrentEl = document.getElementById('welcome-server-current-url');
  const serverStatusEl = document.getElementById('welcome-server-config-status');
  const btnSaveServerUrl = document.getElementById('btn-save-server-url');

  if (ApiClient.networkTarget === 'production') {
    serverCfgWrap?.classList.add('hidden');
  } else {
    if (serverCurrentEl) serverCurrentEl.textContent = ApiClient.baseUrl;
    if (serverUrlInput) serverUrlInput.value = ApiClient.baseUrl;

    serverCfgToggle?.addEventListener('click', () => {
      serverCfgPanel?.classList.toggle('hidden');
    });

    document.querySelectorAll('[data-server-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.getAttribute('data-server-preset') || '';
        if (serverUrlInput) serverUrlInput.value = preset;
      });
    });

    btnSaveServerUrl?.addEventListener('click', () => {
      if (!serverStatusEl) return;
      try {
        const updated = ApiClient.setCustomBaseUrl(serverUrlInput?.value || '');
        if (serverCurrentEl) serverCurrentEl.textContent = updated;
        serverStatusEl.textContent = `Servidor actualizado: ${updated}`;
        serverStatusEl.style.color = 'var(--success)';
        serverStatusEl.classList.remove('hidden');
      } catch (err) {
        serverStatusEl.textContent = err?.message || 'URL inválida';
        serverStatusEl.style.color = 'var(--error)';
        serverStatusEl.classList.remove('hidden');
      }
    });
  }

  let promotingLocalAccount = false;
  async function tryPromoteLocalAccount() {
    if (promotingLocalAccount || !ApiClient.isLocalOnly) return false;
    promotingLocalAccount = true;
    try {
      const res = await ApiClient.promoteLocalAccountToServer();
      if (!res?.promoted || !res.serverUser?.id) return false;
      const newUid = res.serverUser.id;
      if (sqliteClient.isNativeSupported()) {
        await localBridge.migrateLocalUserToServerUser(res.oldLocalUserId, newUid).catch(() => {});
        await initialSyncService.syncCatalog().catch(() => {});
        await syncManager.syncNow(newUid).catch(() => {});
        await initialSyncService.syncUserState(newUid).catch(() => {});
        await initialSyncService.verifyAndMarkOfflineReady(newUid).catch(() => {});
      }
      updateUserNavbar(res.serverUser);
      await syncUserRuntimeSettings();
      UiFeedback.toast('Cuenta vinculada al servidor y catálogo sincronizado al 100%.', 'success', 4500);
      if (getActiveViewKey() === 'inicio') {
        DashboardView.render('dashboard-container');
      }
      return true;
    } catch {
      return false;
    } finally {
      promotingLocalAccount = false;
    }
  }

  window.addEventListener('online', () => {
    if (ApiClient.isLocalOnly) {
      tryPromoteLocalAccount().catch(() => {});
    }
  });

  function isNetworkUnavailableError(err) {
    if (!err) return false;
    if (err.status && Number(err.status) >= 400) return false;
    return true;
  }

  welcomeFormLogin?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('welcome-login-email')?.value.trim();
    const password = document.getElementById('welcome-login-password')?.value;
    const errEl = document.getElementById('welcome-auth-error');
    const errMsgEl = document.getElementById('welcome-auth-error-msg');
    errEl?.classList.add('hidden');
    try {
      const res = await ApiClient.login(email, password);
      AchievementsNotifier.resetSessionMemory();
      if (res?.preferences) {
        await applyServerPreferences(res.preferences);
        I18n.applyToDom();
      }
      if (res?.user) {
        updateUserNavbar(res.user);
        const ok = await runInitialBootstrap(res.user.id);
        if (!ok) return;
      }
      welcomeFormLogin.reset();
      await syncUserRuntimeSettings();
      switchView('#inicio');
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        const localRes = await ApiClient.loginLocalAccount(email, password).catch(() => null);
        if (localRes?.user) {
          updateUserNavbar(localRes.user);
          const ok = await runInitialBootstrap(localRes.user.id, { localOnly: true });
          if (!ok) return;
          welcomeFormLogin.reset();
          await syncUserRuntimeSettings();
          UiFeedback.toast('Sesión local restaurada (sin conexión al servidor).', 'info', 3500);
          switchView('#inicio');
          return;
        }
      }
      if (errEl) {
        const msg = isNetworkUnavailableError(err)
          ? 'No hay conexión con el servidor. Crea una cuenta local en "Crear Cuenta" o verifica la URL del servidor.'
          : (err?.message || 'No se pudo iniciar sesión.');
        if (errMsgEl) errMsgEl.textContent = msg;
        else errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
    }
  });

  welcomeFormRegister?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nombre = document.getElementById('welcome-reg-name')?.value.trim();
    const email = document.getElementById('welcome-reg-email')?.value.trim();
    const nivel = document.getElementById('welcome-reg-level')?.value || 'A1';
    const password = document.getElementById('welcome-reg-password')?.value;
    const errEl = document.getElementById('welcome-auth-error');
    const errMsgEl = document.getElementById('welcome-auth-error-msg');
    errEl?.classList.add('hidden');
    try {
      const res = await ApiClient.register(nombre, email, password, nivel);
      AchievementsNotifier.resetSessionMemory();
      if (res?.user) {
        updateUserNavbar(res.user);
        const ok = await runInitialBootstrap(res.user.id);
        if (!ok) return;
      }
      welcomeFormRegister.reset();
      await syncUserRuntimeSettings();
      switchView('#inicio');
    } catch (err) {
      if (isNetworkUnavailableError(err)) {
        try {
          const localRes = await ApiClient.createLocalAccount({ nombre, email, nivel, password });
          AchievementsNotifier.resetSessionMemory();
          updateUserNavbar(localRes.user);
          const ok = await runInitialBootstrap(localRes.user.id, { localOnly: true });
          if (!ok) return;
          welcomeFormRegister.reset();
          await syncUserRuntimeSettings();
          UiFeedback.toast('Cuenta local creada con el 50% del catálogo precargado.', 'success', 4500);
          switchView('#inicio');
          return;
        } catch (localErr) {
          if (errEl) {
            const lMsg = localErr?.message || 'No se pudo inicializar el modo local.';
            if (errMsgEl) errMsgEl.textContent = lMsg;
            else errEl.textContent = lMsg;
            errEl.classList.remove('hidden');
          }
          return;
        }
      }
      if (errEl) {
        const msg = err?.message || 'No se pudo crear la cuenta.';
        if (errMsgEl) errMsgEl.textContent = msg;
        else errEl.textContent = msg;
        errEl.classList.remove('hidden');
      }
    }
  });

  btnBootstrapRetry?.addEventListener('click', async () => {
    const uid = ApiClient.currentUser?.id;
    if (!uid) {
      showWelcomeAuthGate();
      return;
    }
    const ok = await runInitialBootstrap(uid);
    if (ok) {
      await syncUserRuntimeSettings();
      switchView('#inicio');
    }
  });

  btnBootstrapLogout?.addEventListener('click', async () => {
    await ApiClient.logout().catch(() => {});
    await sqliteClient.closeUserDb().catch(() => {});
    resetUserNavbar();
    showWelcomeAuthGate();
  });

  // 7. Manejo de Ajustes Pedagógicos, Idioma de Interfaz, Temas y Voz Multilingüe
  const settingsForm = document.getElementById('settings-form');
  const settingUiLang = document.getElementById('setting-ui-lang');
  const settingThemeInput = document.getElementById('setting-theme');
  const settingDailyGoal = document.getElementById('setting-daily-goal');
  const settingLevel = document.getElementById('setting-level');
  const settingDirection = document.getElementById('setting-direction');
  const settingAutoVoice = document.getElementById('setting-auto-voice');
  const settingReadPrompt = document.getElementById('setting-read-prompt');
  const settingReadAnswer = document.getElementById('setting-read-answer');
  const settingAccent = document.getElementById('setting-accent');
  const settingEsVariant = document.getElementById('setting-es-variant');
  const settingSpeed = document.getElementById('setting-speed');
  const settingSpeedVal = document.getElementById('setting-speed-val');

  // Vista previa inmediata de tema visual e idioma de interfaz
  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const chosen = btn.getAttribute('data-theme-choice') || 'light';
      ThemeManager.apply(chosen);
    });
  });

  settingUiLang?.addEventListener('change', async (e) => {
    await I18n.setLanguage(e.target.value);
  });

  if (settingSpeed && settingSpeedVal) {
    settingSpeed.addEventListener('input', (e) => {
      settingSpeedVal.textContent = `${parseFloat(e.target.value).toFixed(2)}x`;
    });
  }

  function populateSettingsFromLocalState() {
    if (settingUiLang) settingUiLang.value = I18n.currentLang;
    ThemeManager.syncSelectorCards(ThemeManager.currentTheme);
    if (settingAutoVoice) settingAutoVoice.checked = AudioPlayer.autoVoice;
    if (settingReadPrompt) settingReadPrompt.checked = AudioPlayer.readPromptOnAppear;
    if (settingReadAnswer) settingReadAnswer.checked = AudioPlayer.readCorrectAnswer;
    if (settingAccent) settingAccent.value = AudioPlayer.preferredAccent || 'en-US';
    if (settingEsVariant) settingEsVariant.value = AudioPlayer.spanishVariant || 'es-ES';
    if (settingSpeed) {
      settingSpeed.value = AudioPlayer.preferredRate || 0.85;
      if (settingSpeedVal) settingSpeedVal.textContent = `${parseFloat(settingSpeed.value).toFixed(2)}x`;
    }
  }

  async function loadSettings() {
    populateSettingsFromLocalState();
    await expressLockView.populateSettings(ApiClient.currentUser?.id || null).catch(() => {});
    if (!ApiClient.isAuthenticated) return;

    try {
      const [prefs, profile] = await Promise.all([
        ApiClient.getLearningPreferences(),
        ApiClient.getLearningProfile()
      ]);

      if (prefs) {
        if (settingDailyGoal) settingDailyGoal.value = prefs.meta_diaria || 20;
        if (settingDirection) settingDirection.value = prefs.direccion_ejercicios || 'ambas';
        if (settingUiLang && prefs.idioma_interfaz) settingUiLang.value = prefs.idioma_interfaz;
        if (prefs.tema_visual) ThemeManager.apply(prefs.tema_visual);
        if (settingAutoVoice && prefs.voz_automatica !== undefined) settingAutoVoice.checked = Boolean(prefs.voz_automatica);
        if (settingReadPrompt && prefs.leer_palabra_al_aparecer !== undefined) settingReadPrompt.checked = Boolean(prefs.leer_palabra_al_aparecer);
        if (settingReadAnswer && prefs.leer_respuesta_correcta !== undefined) settingReadAnswer.checked = Boolean(prefs.leer_respuesta_correcta);
        if (settingAccent) settingAccent.value = prefs.acento_preferido || 'en-US';
        if (settingEsVariant) settingEsVariant.value = prefs.variante_espanol || 'es-ES';
        if (settingSpeed) {
          settingSpeed.value = prefs.velocidad_audio || 0.85;
          if (settingSpeedVal) settingSpeedVal.textContent = `${parseFloat(settingSpeed.value).toFixed(2)}x`;
        }
        await applyServerPreferences(prefs);
      }

      if (profile?.user?.nivel_actual && settingLevel) {
        settingLevel.value = profile.user.nivel_actual;
      }
    } catch (e) {
      console.warn('No se pudieron cargar los ajustes del backend:', e);
    }
  }

  settingsForm?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const chosenLang = settingUiLang?.value || I18n.currentLang;
    const chosenTheme = settingThemeInput?.value || ThemeManager.currentTheme;
    const voicePrefs = {
      acento_preferido: settingAccent?.value || 'en-US',
      variante_espanol: settingEsVariant?.value || 'es-ES',
      velocidad_audio: parseFloat(settingSpeed?.value || 0.85),
      voz_automatica: Boolean(settingAutoVoice?.checked),
      leer_palabra_al_aparecer: Boolean(settingReadPrompt?.checked),
      leer_respuesta_correcta: Boolean(settingReadAnswer?.checked)
    };

    ThemeManager.apply(chosenTheme);
    await I18n.setLanguage(chosenLang);
    AudioPlayer.setPreferences(voicePrefs);

    if (!ApiClient.isAuthenticated) {
      UiFeedback.toast(I18n.t('settings.saved_guest_toast'), 'info');
      return;
    }

    const payload = {
      meta_diaria: parseInt(settingDailyGoal?.value || 20, 10),
      nivel_actual: settingLevel?.value || 'A1',
      direccion_ejercicios: settingDirection?.value || 'ambas',
      idioma_interfaz: chosenLang,
      tema_visual: chosenTheme,
      ...voicePrefs
    };

    try {
      await ApiClient.updateLearningPreferences(payload);
      await expressLockView.saveSettingsFromDom(ApiClient.currentUser?.id).catch(() => {});
      if (ApiClient.currentUser) {
        ApiClient.currentUser.nivel_actual = payload.nivel_actual;
        updateUserNavbar(ApiClient.currentUser);
      }
      UiFeedback.toast(I18n.t('settings.saved_toast'), 'success');
    } catch (err) {
      UiFeedback.toast(err.message || I18n.t('settings.save_error'), 'error');
    }
  });

  // 8. Activar vista inicial tras vincular controladores
  if (!launchExpressTriggered) {
    const initialHash = window.location.hash || '#inicio';
    switchView(initialHash);
  }
});
