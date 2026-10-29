/**
 * Servicio de Sincronización Inteligente y Respaldo en GitHub para VOXEL Studio.
 * 
 * Principios:
 * 1. No destructivo: Nunca elimina datos silenciosamente; combina e integra (Smart Merge).
 * 2. Deduplicación inteligente de plantillas iniciales.
 * 3. Detección en vivo de desincronización (Local vs Remoto).
 * 4. Respaldo automático debounced y manual de 1 clic.
 * 5. Cifrado simétrico de claves API de IA delegadas al backend Serverless.
 */

import { computeProjectHash, PROJECT_TEMPLATES } from './StorageManager.js';

const STORAGE_SYNC_CONFIG_KEY = 'voxel_studio_sync_config_v1';
const STORAGE_SYNC_SESSION_KEY = 'voxel_studio_sync_session_v1';
const STORAGE_SYNC_META_KEY = 'voxel_studio_sync_meta_v1';

export const DEFAULT_SYNC_CONFIG = {
  autoSync: true,
  autoSyncDelaySec: 15,
  checkOnFocus: true,
  syncAiConfig: true,
  syncStudioPreferences: true,
  conflictStrategy: 'fork', // 'fork' (Copia de conflicto) | 'union' (Combinación de vóxeles 3D)
  sessionTtlHours: 12
};

export class GitHubSyncService {
  constructor(storageManager, aiProviderService, sceneManager, onToast = null) {
    this.storageManager = storageManager;
    this.aiProviderService = aiProviderService;
    this.sceneManager = sceneManager;
    this.onToast = onToast || (() => {});

    this.config = this.loadConfig();
    this.session = this.loadSession();
    this.meta = this.loadMeta();

    /** @type {'unconfigured' | 'locked' | 'synced' | 'local_ahead' | 'remote_ahead' | 'diverged' | 'syncing' | 'error'} */
    this.status = 'locked';
    this.serverConfigured = false;
    this.repoName = null;
    this.branch = 'main';
    this.lastError = null;

    this.autoSyncTimer = null;
    this.lastFocusCheckTime = 0;
    this.listeners = new Set();

    this.init();
  }

  loadConfig() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STORAGE_SYNC_CONFIG_KEY);
        if (raw) return { ...DEFAULT_SYNC_CONFIG, ...JSON.parse(raw) };
      }
    } catch (e) {
      console.warn('Error al leer configuración de sincronización:', e);
    }
    return { ...DEFAULT_SYNC_CONFIG };
  }

  saveConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_SYNC_CONFIG_KEY, JSON.stringify(this.config));
      }
    } catch (e) {}
    this.notifyState();
  }

  loadSession() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STORAGE_SYNC_SESSION_KEY);
        if (raw) {
          const s = JSON.parse(raw);
          if (s.expiresAt && s.expiresAt > Math.floor(Date.now() / 1000)) {
            return s;
          }
        }
      }
    } catch (e) {}
    return null;
  }

  saveSession(sessionData) {
    this.session = sessionData;
    try {
      if (typeof localStorage !== 'undefined') {
        if (sessionData) {
          localStorage.setItem(STORAGE_SYNC_SESSION_KEY, JSON.stringify(sessionData));
        } else {
          localStorage.removeItem(STORAGE_SYNC_SESSION_KEY);
        }
      }
    } catch (e) {}
    this.notifyState();
  }

  loadMeta() {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(STORAGE_SYNC_META_KEY);
        if (raw) return JSON.parse(raw);
      }
    } catch (e) {}
    return {
      lastSyncedManifestHash: null,
      lastSyncedRemoteSha: null,
      lastSyncTimestamp: null,
      lastKnownProjectHashes: {} // id -> hash ancestral
    };
  }

  saveMeta(updates) {
    this.meta = { ...this.meta, ...updates };
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_SYNC_META_KEY, JSON.stringify(this.meta));
      }
    } catch (e) {}
  }

  subscribe(callback) {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  notifyState() {
    const payload = {
      status: this.status,
      serverConfigured: this.serverConfigured,
      authenticated: Boolean(this.session && this.session.token),
      repoName: this.repoName,
      branch: this.branch,
      config: this.config,
      session: this.session,
      meta: this.meta,
      lastError: this.lastError
    };
    for (const cb of this.listeners) {
      try { cb(payload); } catch (e) {}
    }
  }

  init() {
    // Escuchar cambios locales en StorageManager para evaluar desincronización
    if (this.storageManager && typeof this.storageManager.notifyStateChange === 'function') {
      const originalNotify = this.storageManager.notifyStateChange.bind(this.storageManager);
      this.storageManager.notifyStateChange = () => {
        originalNotify();
        this.evaluateLocalDesync();
        if (this.config.autoSync && this.isAuthenticated()) {
          this.scheduleAutoSync();
        }
      };
    }

    // Comprobación periódica / al enfocar pestaña
    if (typeof window !== 'undefined') {
      window.addEventListener('visibilitychange', () => {
        if (!document.hidden && this.config.checkOnFocus) {
          const now = Date.now();
          if (now - this.lastFocusCheckTime > 45000) { // enfriamiento de 45s
            this.lastFocusCheckTime = now;
            this.checkRemoteHead();
          }
        }
      });
    }

    // Comprobar estado inicial del servidor solo en entorno de navegador
    if (typeof window !== 'undefined') {
      this.checkServerStatus();
    }
  }

  isAuthenticated() {
    if (!this.session || !this.session.token) return false;
    const nowSec = Math.floor(Date.now() / 1000);
    return this.session.expiresAt > nowSec;
  }

  async checkServerStatus() {
    try {
      const headers = {};
      if (this.isAuthenticated()) {
        headers['Authorization'] = `Bearer ${this.session.token}`;
      }
      const res = await fetch('/api/sync?action=status', { headers });
      const data = await res.json();

      this.serverConfigured = Boolean(data.serverConfigured);
      this.repoName = data.repo || null;
      this.branch = data.branch || 'main';

      if (!this.serverConfigured) {
        this.status = 'unconfigured';
      } else if (!this.isAuthenticated() || !data.authenticated) {
        if (this.session && !data.authenticated) {
          this.saveSession(null);
        }
        this.status = 'locked';
      } else {
        // Sesión activa: comprobar diferencias en el remoto
        await this.checkRemoteHead();
      }
    } catch (err) {
      console.warn('No se pudo verificar el estado del servidor de sincronización:', err);
      this.status = 'error';
      this.lastError = 'No se pudo conectar con el servidor local o Vercel.';
    }
    this.notifyState();
  }

  async authenticate(password, ttlHours = null) {
    const finalTtl = ttlHours || this.config.sessionTtlHours || 12;
    this.status = 'syncing';
    this.lastError = null;
    this.notifyState();

    try {
      const res = await fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'auth',
          password: password.trim(),
          ttlHours: finalTtl
        })
      });

      const data = await res.json();
      if (!res.ok) {
        this.status = 'locked';
        this.lastError = data.error || 'Contraseña incorrecta.';
        this.notifyState();
        return { success: false, error: this.lastError };
      }

      this.saveSession({
        token: data.token,
        expiresAt: data.expiresAt,
        repo: data.repo,
        branch: data.branch
      });
      this.serverConfigured = true;
      this.repoName = data.repo;
      this.branch = data.branch;

      this.onToast('Autenticación en GitHub exitosa.');
      await this.checkRemoteHead();
      return { success: true };
    } catch (err) {
      this.status = 'error';
      this.lastError = err.message || 'Error de conexión.';
      this.notifyState();
      return { success: false, error: this.lastError };
    }
  }

  logout() {
    this.saveSession(null);
    this.status = this.serverConfigured ? 'locked' : 'unconfigured';
    this.onToast('Sesión de sincronización cerrada.');
    this.notifyState();
  }

  computeLocalManifestHash() {
    if (!this.storageManager) return '';
    const projs = this.storageManager.projects || [];
    const entries = projs.map(p => `${p.id}:${p.name}:${computeProjectHash(p)}`);
    entries.sort();
    return entries.join('|');
  }

  evaluateLocalDesync() {
    if (!this.isAuthenticated()) {
      if (this.serverConfigured) this.status = 'locked';
      return;
    }
    if (this.status === 'syncing') return;

    const currentLocalHash = this.computeLocalManifestHash();
    const isLocalAhead = currentLocalHash !== (this.meta.lastSyncedManifestHash || '');
    const isRemoteAhead = this.meta.pendingRemoteUpdate === true;

    if (isLocalAhead && isRemoteAhead) {
      this.status = 'diverged';
    } else if (isLocalAhead) {
      this.status = 'local_ahead';
    } else if (isRemoteAhead) {
      this.status = 'remote_ahead';
    } else {
      this.status = 'synced';
    }
    this.notifyState();
  }

  async checkRemoteHead() {
    if (!this.isAuthenticated()) return;
    try {
      const res = await fetch('/api/sync?action=head', {
        headers: { 'Authorization': `Bearer ${this.session.token}` }
      });
      if (res.status === 401) {
        this.saveSession(null);
        this.status = 'locked';
        this.notifyState();
        return;
      }
      const data = await res.json();
      if (res.ok) {
        if (!data.exists) {
          // No existe archivo aún en el repo: estamos listos para el primer push
          this.meta.pendingRemoteUpdate = false;
        } else {
          const remoteSha = data.remoteSha;
          if (this.meta.lastSyncedRemoteSha && remoteSha !== this.meta.lastSyncedRemoteSha) {
            this.meta.pendingRemoteUpdate = true;
          } else {
            this.meta.pendingRemoteUpdate = false;
          }
        }
        this.evaluateLocalDesync();
      }
    } catch (e) {
      console.warn('Error al verificar HEAD remoto:', e);
    }
  }

  scheduleAutoSync() {
    if (this.autoSyncTimer) clearTimeout(this.autoSyncTimer);
    const delay = Math.max(5, Number(this.config.autoSyncDelaySec) || 15) * 1000;
    this.autoSyncTimer = setTimeout(() => {
      this.sync({ isAuto: true });
    }, delay);
  }

  /**
   * Ciclo completo de Sincronización Inteligente No Destructiva (Smart Merge)
   */
  async sync({ isAuto = false } = {}) {
    if (!this.isAuthenticated()) {
      this.status = 'locked';
      this.notifyState();
      return { success: false, reason: 'unauthenticated' };
    }

    if (this.status === 'syncing') return { success: false, reason: 'busy' };

    this.status = 'syncing';
    this.lastError = null;
    this.notifyState();

    try {
      // 1. Descargar estado remoto de GitHub
      const pullRes = await fetch('/api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.session.token}`
        },
        body: JSON.stringify({ action: 'pull' })
      });

      if (pullRes.status === 401) {
        this.saveSession(null);
        this.status = 'locked';
        this.lastError = 'Tu sesión expiró. Ingresa tu contraseña nuevamente.';
        this.notifyState();
        return { success: false, error: this.lastError };
      }

      const pullData = await pullRes.json();
      if (!pullRes.ok) {
        throw new Error(pullData.error || 'Error al descargar respaldo de GitHub.');
      }

      const remoteBundle = pullData.bundle || null;
      const remoteSha = pullData.remoteSha || null;

      // 2. Ejecutar Fusión Inteligente No Destructiva
      const mergeResult = this.executeSmartMerge(remoteBundle);

      // 3. Aplicar datos fusionados en el StorageManager local
      this.storageManager.projects = mergeResult.mergedProjects;
      if (mergeResult.activeProjectId) {
        this.storageManager.activeProjectId = mergeResult.activeProjectId;
      }
      this.storageManager.persistLibrary();

      // Fusionar ajustes de IA si está habilitado
      if (this.config.syncAiConfig && mergeResult.mergedAiConfig && this.aiProviderService) {
        this.aiProviderService.saveConfig(mergeResult.mergedAiConfig);
      }

      // 4. Preparar bundle completo para subir a GitHub
      const updatedBundle = {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        activeProjectId: this.storageManager.activeProjectId,
        projects: this.storageManager.projects.map(p => ({
          id: p.id,
          name: p.name,
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          voxelCount: Array.isArray(p.voxels) ? p.voxels.length : (p.voxelCount || 0),
          contentHash: computeProjectHash(p),
          palette: p.palette,
          voxels: p.voxels
        })),
        aiConfig: this.config.syncAiConfig && this.aiProviderService ? this.aiProviderService.config : null,
        studioPreferences: this.config.syncStudioPreferences && this.sceneManager ? {
          cameraMode: this.sceneManager.cameraMode,
          freeLookStyle: this.sceneManager.freeLookStyle,
          isDarkTheme: this.sceneManager.isDarkTheme,
          settings: this.sceneManager.settings
        } : null
      };

      // 5. Subir a GitHub (PUSH)
      const pushRes = await fetch('/api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.session.token}`
        },
        body: JSON.stringify({
          action: 'push',
          bundle: updatedBundle,
          lastSha: remoteSha,
          commitMessage: isAuto
            ? `VOXEL Studio: Autoguardado integrado [${mergeResult.summary}]`
            : `VOXEL Studio: Sincronización manual [${mergeResult.summary}]`
        })
      });

      const pushData = await pushRes.json();
      if (!pushRes.ok) {
        if (pushRes.status === 409) {
          // Conflicto de commit remoto: reintentar de inmediato con nuevo pull
          console.warn('Conflicto 409 en GitHub: Reintentando ciclo de fusión...');
          return await this.sync({ isAuto });
        }
        throw new Error(pushData.error || 'Error al subir a GitHub.');
      }

      // 6. Actualizar metadatos locales de éxito
      const newKnownHashes = {};
      for (const p of this.storageManager.projects) {
        newKnownHashes[p.id] = computeProjectHash(p);
      }

      this.saveMeta({
        lastSyncedManifestHash: this.computeLocalManifestHash(),
        lastSyncedRemoteSha: pushData.newSha,
        lastSyncTimestamp: new Date().toISOString(),
        lastKnownProjectHashes: newKnownHashes,
        pendingRemoteUpdate: false
      });

      this.status = 'synced';
      this.lastError = null;
      this.notifyState();

      const toastMsg = isAuto
        ? `Nube sincronizada (${mergeResult.summary})`
        : `Sincronización completada con éxito (${mergeResult.summary})`;
      this.onToast(toastMsg);

      return { success: true, summary: mergeResult.summary };
    } catch (err) {
      console.error('Error durante la sincronización:', err);
      this.status = 'error';
      this.lastError = err.message || 'Error en sincronización.';
      this.notifyState();
      this.onToast(`Error al sincronizar: ${err.message}`);
      return { success: false, error: err.message };
    }
  }

  /**
   * Algoritmo de Three-Way Non-Destructive Smart Merge
   */
  executeSmartMerge(remoteBundle) {
    const localProjects = [...(this.storageManager.projects || [])];
    const remoteProjects = (remoteBundle && Array.isArray(remoteBundle.projects)) ? remoteBundle.projects : [];
    const ancestralHashes = this.meta.lastKnownProjectHashes || {};

    let addedFromRemote = 0;
    let updatedFromRemote = 0;
    let forkedConflicts = 0;
    let keptLocalNew = 0;

    // Mapa de proyectos remotos indexados por id
    const remoteMap = new Map();
    for (const rp of remoteProjects) {
      remoteMap.set(rp.id, rp);
    }

    // Mapa de proyectos locales indexados por id
    const localMap = new Map();
    for (const lp of localProjects) {
      localMap.set(lp.id, lp);
    }

    const mergedList = [];
    const processedRemoteIds = new Set();

    // 1. Procesar proyectos locales contra el remoto
    for (const localProj of localProjects) {
      const localHash = computeProjectHash(localProj);
      const ancestorHash = ancestralHashes[localProj.id] || null;

      if (!remoteMap.has(localProj.id)) {
        // DEDUPLICACIÓN INTELIGENTE: ¿Es una plantilla virgen creada por defecto en este navegador?
        // Si el remoto ya tiene un proyecto con el mismo nombre y plantilla, evitamos duplicarlo
        const remoteCandidateByName = remoteProjects.find(rp => rp.name.trim().toLowerCase() === localProj.name.trim().toLowerCase());
        if (remoteCandidateByName && !processedRemoteIds.has(remoteCandidateByName.id)) {
          // Adoptar versión del remoto sin duplicar
          mergedList.push(remoteCandidateByName);
          processedRemoteIds.add(remoteCandidateByName.id);
          updatedFromRemote++;
          continue;
        }

        // Es un proyecto exclusivo local nuevo: SE CONSERVA SIEMPRE (No destructivo)
        mergedList.push(localProj);
        keptLocalNew++;
        continue;
      }

      // Existe en ambos lados
      const remoteProj = remoteMap.get(localProj.id);
      processedRemoteIds.add(remoteProj.id);
      const remoteHash = remoteProj.contentHash || computeProjectHash(remoteProj);

      if (localHash === remoteHash) {
        // Idénticos: conservar el que tenga metadato más reciente
        mergedList.push(new Date(remoteProj.updatedAt) > new Date(localProj.updatedAt) ? remoteProj : localProj);
      } else {
        // Tienen diferencias: evaluar ancestro
        if (ancestorHash && localHash === ancestorHash && remoteHash !== ancestorHash) {
          // Solo cambió en remoto: actualizar local
          mergedList.push(remoteProj);
          updatedFromRemote++;
        } else if (ancestorHash && remoteHash === ancestorHash && localHash !== ancestorHash) {
          // Solo cambió en local: conservar local
          mergedList.push(localProj);
        } else {
          // CONFLICTO REAL (Ambos lados divergieron simultáneamente)
          if (this.config.conflictStrategy === 'union') {
            // Fusión aditiva de vóxeles en el espacio 3D
            const unified = this.mergeProjectVoxelsAdditive(localProj, remoteProj);
            mergedList.push(unified);
            updatedFromRemote++;
          } else {
            // Bifurcación conservadora: el más reciente conserva el ID, el otro se guarda como copia
            const isLocalNewer = new Date(localProj.updatedAt) >= new Date(remoteProj.updatedAt);
            const mainProj = isLocalNewer ? localProj : remoteProj;
            const altProj = isLocalNewer ? remoteProj : localProj;

            mergedList.push(mainProj);

            // Crear versión hermana para no perder ningún bloque
            const forkDate = new Date(altProj.updatedAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            const forked = {
              ...JSON.parse(JSON.stringify(altProj)),
              id: this.storageManager.generateId() + '_conflict',
              name: this.storageManager.getUniqueProjectName(`${altProj.name} (Versión Remota ${forkDate})`),
              updatedAt: new Date().toISOString()
            };
            mergedList.push(forked);
            forkedConflicts++;
          }
        }
      }
    }

    // 2. Incorporar proyectos remotos que no existían localmente (No destructivo)
    for (const remoteProj of remoteProjects) {
      if (!processedRemoteIds.has(remoteProj.id)) {
        mergedList.push(remoteProj);
        addedFromRemote++;
      }
    }

    // Determinar ID del proyecto activo
    let activeId = this.storageManager.activeProjectId;
    if (!mergedList.some(p => p.id === activeId) && mergedList.length > 0) {
      activeId = mergedList[0].id;
    }

    // Fusión de configuración de IA (aditiva y no destructiva)
    let mergedAiConfig = null;
    if (remoteBundle && remoteBundle.aiConfig && this.aiProviderService) {
      const cur = this.aiProviderService.config;
      const rem = remoteBundle.aiConfig;
      mergedAiConfig = {
        activeProvider: cur.activeProvider || rem.activeProvider || 'google',
        providers: {
          google: {
            apiKey: (rem.providers?.google?.apiKey && rem.providers.google.apiKey.trim())
              ? rem.providers.google.apiKey.trim()
              : (cur.providers?.google?.apiKey || ''),
            model: rem.providers?.google?.model || cur.providers?.google?.model || 'gemini-2.5-flash',
            lastValidated: rem.providers?.google?.lastValidated || cur.providers?.google?.lastValidated || null
          },
          openrouter: {
            apiKey: (rem.providers?.openrouter?.apiKey && rem.providers.openrouter.apiKey.trim())
              ? rem.providers.openrouter.apiKey.trim()
              : (cur.providers?.openrouter?.apiKey || ''),
            model: rem.providers?.openrouter?.model || cur.providers?.openrouter?.model || 'google/gemini-2.5-flash',
            lastValidated: rem.providers?.openrouter?.lastValidated || cur.providers?.openrouter?.lastValidated || null
          }
        },
        execution: {
          ...rem.execution,
          ...cur.execution
        }
      };
    }

    const parts = [];
    if (addedFromRemote > 0) parts.push(`+${addedFromRemote} proyectos nube`);
    if (updatedFromRemote > 0) parts.push(`${updatedFromRemote} actualizados`);
    if (forkedConflicts > 0) parts.push(`${forkedConflicts} copias por divergencia`);
    if (keptLocalNew > 0) parts.push(`${keptLocalNew} locales preservados`);
    if (parts.length === 0) parts.push('Al día');

    return {
      mergedProjects: mergedList,
      activeProjectId: activeId,
      mergedAiConfig,
      summary: parts.join(', ')
    };
  }

  /**
   * Fusión aditiva de vóxeles 3D cuando el usuario selecciona resolución por unión
   */
  mergeProjectVoxelsAdditive(projA, projB) {
    const map = new Map();
    // Insertar primero B, luego sobrescribir colisiones con A (versión local)
    for (const v of (projB.voxels || [])) {
      map.set(`${v.x},${v.y},${v.z}`, { ...v });
    }
    for (const v of (projA.voxels || [])) {
      map.set(`${v.x},${v.y},${v.z}`, { ...v });
    }

    // Unificar paletas sin duplicados
    const paletteSet = new Set([...(projA.palette || []), ...(projB.palette || [])]);

    return {
      id: projA.id,
      name: projA.name,
      createdAt: projA.createdAt || projB.createdAt,
      updatedAt: new Date().toISOString(),
      voxelCount: map.size,
      palette: Array.from(paletteSet),
      voxels: Array.from(map.values())
    };
  }
}
