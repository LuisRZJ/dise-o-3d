import { workspace, project as cleanProject } from './BackupSchema.mjs';
import { DEFAULT_PALETTE, MATERIAL_PRESETS } from '../core/VoxelStore.js';
import { VS1Codec } from './VS1Codec.js';
import { RBXMXCodec } from './RBXMXCodec.js';

const PROJECTS_STORAGE_KEY = 'VOXEL_STUDIO_PROJECTS_V2';
const LEGACY_AUTOSAVE_KEY = 'VOXEL_STUDIO_AUTOSAVE_V1';

export const PROJECT_TEMPLATES = {
  pavilion: {
    id: 'pavilion',
    name: 'Pabellón Minimalista',
    description: 'Arquitectura en cristal, pizarra y luz cálida'
  },
  monolith: {
    id: 'monolith',
    name: 'Santuario Isométrico',
    description: 'Isla escalonada con portal Torii y monolito'
  },
  bot: {
    id: 'bot',
    name: 'Autómata de Estudio',
    description: 'Personaje articulado con visor de cristal'
  },
  clear: {
    id: 'clear',
    name: 'Lienzo en Blanco',
    description: 'Plano base vacío listo para construir'
  }
};

/**
 * Calcula un hash rápido determinista (FNV-1a 32-bit) del contenido de un proyecto
 * (vóxeles ordenados espacialmente, paleta de colores y nombre).
 */
export function computeProjectHash(project) {
  if (!project) return '';
  const entries = [];
  if (Array.isArray(project.voxels)) {
    for (const v of project.voxels) {
      const r = Number(v.roughness ?? 0.78).toFixed(2);
      const mt = Number(v.metalness ?? 0.05).toFixed(2);
      const o = Number(v.opacity ?? 1.0).toFixed(2);
      const e = Number(v.emissive ?? 0.0).toFixed(2);
      entries.push(`${v.x},${v.y},${v.z}:${v.color}:${v.material}:${r}:${mt}:${o}:${e}`);
    }
    entries.sort();
  }
  const pal = Array.isArray(project.palette) ? project.palette.join(',') : '';
  const raw = `${project.name || ''}||${pal}||${entries.join(';')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return 'h_' + (h >>> 0).toString(16);
}

export class StorageManager {
  constructor(store, sceneManager, meshBuilder, onToast) {
    this.store = store;
    this.sceneManager = sceneManager;
    this.meshBuilder = meshBuilder;
    this.onToast = onToast || (() => {});

    /** @type {Array<{id: string, name: string, createdAt: string, updatedAt: string, voxelCount: number, palette: string[], voxels: Array}>} */
    this.projects = [];
    /** @type {string|null} */
    this.activeProjectId = null;
    /** @type {string} */
    this.lastSavedSignature = '';
    /** @type {boolean} */
    this.isDirty = false;
    /** @type {string} */
    this.workingName = 'Pabellón Minimalista';

    /** @type {Function|null} */
    this.onStateChange = null;
    /** @type {Object|null} */
    this.syncService = null;
  }

  generateId() {
    return 'proj_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
  }

  /**
   * Genera una huella determinista e independiente del orden de inserción
   * para saber con exactitud si el proyecto en el plano 3D o su nombre han sido editados.
   */
  computeStateSignature(nameOverride = null) {
    const cleanName = (nameOverride !== null ? nameOverride : this.workingName || '').trim();
    const palettePart = Array.isArray(this.store.palette) ? this.store.palette.join(',') : '';

    const entries = [];
    for (const [key, data] of this.store.voxels.entries()) {
      const r = Number(data.roughness ?? 0.78).toFixed(2);
      const mt = Number(data.metalness ?? 0.05).toFixed(2);
      const o = Number(data.opacity ?? 1.0).toFixed(2);
      const e = Number(data.emissive ?? 0.0).toFixed(2);
      entries.push(`${key}:${data.color}:${data.material}:${r}:${mt}:${o}:${e}`);
    }
    entries.sort();

    return `${cleanName}||${palettePart}||${entries.join(';')}`;
  }

  /**
   * Evalúa si el estado actual del lienzo 3D o del nombre difiere del proyecto guardado.
   */
   evaluateDirtyState(currentInputName = null) {
    if (currentInputName !== null) {
      this.workingName = currentInputName;
    }
    const currentSig = this.computeStateSignature(this.workingName);
    const nextDirty = currentSig !== this.lastSavedSignature;
    this.isDirty = nextDirty;
    this.notifyStateChange();
    return this.isDirty;
  }

  notifyStateChange() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange({
        projects: this.projects,
        activeProject: this.getActiveProject(),
        activeProjectId: this.activeProjectId,
        workingName: this.workingName,
        isDirty: this.isDirty
      });
    }
  }

  getActiveProject() {
    return this.projects.find((p) => p.id === this.activeProjectId) || null;
  }

  persistLibrary() {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload = {
        version: 2,
        activeProjectId: this.activeProjectId,
        projects: this.projects
      };
      localStorage.setItem(PROJECTS_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn('No se pudo persistir la biblioteca de proyectos en localStorage:', err);
    }
  }

  /**
   * Inicializa la biblioteca de proyectos desde localStorage.
   * Si es la primera vez, crea los 3 proyectos iniciales a partir de las plantillas
   * y migra cualquier sesión previa de VOXEL_STUDIO_AUTOSAVE_V1.
   */
  initProjectsLibrary() {
    let loaded = false;
    try {
      const raw = localStorage.getItem(PROJECTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.projects) && parsed.projects.length > 0) {
          this.projects = parsed.projects;
          this.activeProjectId = parsed.activeProjectId || this.projects[0].id;
          if (!this.getActiveProject()) {
            this.activeProjectId = this.projects[0].id;
          }
          loaded = true;
        }
      }
    } catch (err) {
      console.warn('Error al leer la biblioteca de proyectos:', err);
    }

    if (!loaded) {
      const now = new Date().toISOString();
      const initialPresets = ['pavilion', 'monolith', 'bot'];
      this.projects = initialPresets.map((presetId, idx) => {
        const tpl = this.buildPresetData(presetId);
        return {
          id: this.generateId() + '_' + idx,
          name: tpl.name,
          createdAt: now,
          updatedAt: now,
          voxelCount: tpl.voxels.length,
          palette: [...DEFAULT_PALETTE],
          voxels: tpl.voxels
        };
      });

      // Comprobar si existía un autoguardado previo en la versión V1 para no perder trabajo del usuario
      try {
        const legacyRaw = localStorage.getItem(LEGACY_AUTOSAVE_KEY);
        if (legacyRaw) {
          const legacy = JSON.parse(legacyRaw);
          if (legacy && Array.isArray(legacy.voxels) && legacy.voxels.length > 0) {
            const legacySig = JSON.stringify(legacy.voxels);
            const isDuplicateOfDefault = this.projects.some(
              (p) => JSON.stringify(p.voxels) === legacySig
            );
            if (!isDuplicateOfDefault) {
              const recoveredProject = {
                id: this.generateId() + '_legacy',
                name: legacy.name || 'Proyecto Recuperado',
                createdAt: legacy.updatedAt || now,
                updatedAt: legacy.updatedAt || now,
                voxelCount: legacy.voxels.length,
                palette: Array.isArray(legacy.palette) ? legacy.palette : [...DEFAULT_PALETTE],
                voxels: legacy.voxels
              };
              this.projects.unshift(recoveredProject);
            }
          }
        }
      } catch (e) {
        // Ignorar errores de migración legacy
      }

      this.activeProjectId = this.projects[0].id;
      this.persistLibrary();
    }

    const active = this.getActiveProject();
    if (active) {
      this.applyProjectToScene(active, false, true);
    }
    return active;
  }

  /**
   * Carga un objeto de proyecto en el VoxelStore y actualiza la escena 3D.
   */
  applyProjectToScene(project, recordUndo = false, frameCamera = true) {
    if (!project) return;
    this.store.fromJSON(
      {
        name: project.name,
        palette: project.palette || [...DEFAULT_PALETTE],
        voxels: project.voxels || []
      },
      recordUndo
    );
    this.meshBuilder.rebuild();
    if (frameCamera) {
      this.sceneManager.frameBounds(this.store.getBoundingBox());
    }

    this.workingName = project.name;
    this.lastSavedSignature = this.computeStateSignature(project.name);
    this.isDirty = false;
    this.notifyStateChange();
  }

  /**
   * Selecciona un proyecto existente por ID y lo vincula al plano 3D.
   */
  selectProject(projectId) {
    const target = this.projects.find((p) => p.id === projectId);
    if (!target) return null;

    this.activeProjectId = target.id;
    this.persistLibrary();
    this.applyProjectToScene(target, false, true);
    this.onToast(`Proyecto abierto: ${target.name}`);
    return target;
  }

  /**
   * Guarda los cambios actuales del plano 3D, la paleta y el nombre en el proyecto activo.
   */
  saveActiveProject(customName = null) {
    let active = this.getActiveProject();
    const finalName = (customName !== null ? customName : this.workingName || 'Proyecto sin título').trim() || 'Proyecto sin título';
    const serialized = this.store.toJSON(finalName);
    const now = new Date().toISOString();

    if (!active) {
      active = {
        id: this.generateId(),
        name: finalName,
        createdAt: now,
        updatedAt: now,
        voxelCount: serialized.voxels.length,
        palette: [...serialized.palette],
        voxels: serialized.voxels
      };
      this.projects.unshift(active);
      this.activeProjectId = active.id;
    } else {
      active.name = finalName;
      active.updatedAt = now;
      active.voxelCount = serialized.voxels.length;
      active.palette = [...serialized.palette];
      active.voxels = serialized.voxels;
    }

    this.workingName = finalName;
    this.lastSavedSignature = this.computeStateSignature(finalName);
    this.isDirty = false;
    this.persistLibrary();
    this.notifyStateChange();
    this.onToast(`Cambios guardados en «${finalName}»`);
    return active;
  }

  /**
   * Genera un nombre único en la biblioteca para evitar colisiones confusas.
   */
  getUniqueProjectName(baseName) {
    const cleanBase = (baseName || 'Nuevo Proyecto').trim();
    const existingNames = new Set(this.projects.map((p) => p.name.toLowerCase()));
    if (!existingNames.has(cleanBase.toLowerCase())) {
      return cleanBase;
    }
    let counter = 2;
    while (existingNames.has(`${cleanBase} ${counter}`.toLowerCase())) {
      counter++;
    }
    return `${cleanBase} ${counter}`;
  }

  /**
   * Crea un nuevo proyecto (en blanco o desde una plantilla) y lo activa en el plano 3D.
   */
  createNewProject(presetId = 'clear', customName = null) {
    const tpl = this.buildPresetData(presetId);
    const baseName = customName || (presetId === 'clear' ? 'Nuevo Proyecto' : tpl.name);
    const uniqueName = this.getUniqueProjectName(baseName);
    const now = new Date().toISOString();

    const newProj = {
      id: this.generateId(),
      name: uniqueName,
      createdAt: now,
      updatedAt: now,
      voxelCount: tpl.voxels.length,
      palette: [...DEFAULT_PALETTE],
      voxels: tpl.voxels
    };

    this.projects.unshift(newProj);
    this.activeProjectId = newProj.id;
    this.persistLibrary();
    this.applyProjectToScene(newProj, false, true);
    this.onToast(
      presetId === 'clear'
        ? `Nuevo proyecto creado: «${uniqueName}»`
        : `Proyecto creado desde plantilla: «${uniqueName}»`
    );
    return newProj;
  }

  /**
   * Renombra cualquier proyecto de la biblioteca sin perder ediciones no guardadas en el lienzo.
   */
  renameProject(projectId, newName) {
    const target = this.projects.find((p) => p.id === projectId);
    if (!target) return null;

    const cleanName = (newName || '').trim();
    if (!cleanName) return target;

    const oldName = target.name;
    target.name = cleanName;
    target.updatedAt = new Date().toISOString();

    if (target.id === this.activeProjectId) {
      this.workingName = cleanName;
      // Si el proyecto no tenía cambios de bloques pendientes, actualizamos la firma base con el nuevo nombre
      if (!this.isDirty) {
        this.lastSavedSignature = this.computeStateSignature(cleanName);
      } else {
        // Actualizar solo la porción del nombre en la firma guardada para mantener el estado dirty exacto de los bloques
        const parts = this.lastSavedSignature.split('||');
        if (parts.length === 3) {
          this.lastSavedSignature = `${cleanName}||${parts[1]}||${parts[2]}`;
        }
        this.evaluateDirtyState(cleanName);
      }
    }

    this.persistLibrary();
    this.notifyStateChange();
    if (oldName !== cleanName) {
      this.onToast(`Proyecto renombrado a «${cleanName}»`);
    }
    return target;
  }

  /**
   * Duplica un proyecto existente en la biblioteca y lo selecciona.
   */
  duplicateProject(projectId) {
    const source = this.projects.find((p) => p.id === projectId);
    if (!source) return null;

    // Si estamos duplicando el proyecto activo y tiene ediciones en curso, clonar el estado actual del lienzo
    const isCurrentActive = source.id === this.activeProjectId;
    const currentData = isCurrentActive ? this.store.toJSON(source.name) : null;

    const copyName = this.getUniqueProjectName(`${source.name} (Copia)`);
    const now = new Date().toISOString();

    const duplicated = {
      id: this.generateId(),
      name: copyName,
      createdAt: now,
      updatedAt: now,
      voxelCount: isCurrentActive ? currentData.voxels.length : source.voxelCount,
      palette: isCurrentActive
        ? [...currentData.palette]
        : [...(source.palette || DEFAULT_PALETTE)],
      voxels: isCurrentActive
        ? JSON.parse(JSON.stringify(currentData.voxels))
        : JSON.parse(JSON.stringify(source.voxels || []))
    };

    const idx = this.projects.findIndex((p) => p.id === projectId);
    this.projects.splice(idx + 1, 0, duplicated);
    this.activeProjectId = duplicated.id;
    this.persistLibrary();
    this.applyProjectToScene(duplicated, false, false);
    this.onToast(`Proyecto duplicado: «${copyName}»`);
    return duplicated;
  }

  /**
   * Elimina un proyecto de la biblioteca. Si se elimina el último, crea uno nuevo en blanco.
   */
  deleteProject(projectId) {
    const idx = this.projects.findIndex((p) => p.id === projectId);
    if (idx === -1) return false;

    const removed = this.projects[idx];
    const wasActive = removed.id === this.activeProjectId;
    this.projects.splice(idx, 1);

    if (this.projects.length === 0) {
      const now = new Date().toISOString();
      const blankProj = {
        id: this.generateId(),
        name: 'Nuevo Proyecto',
        createdAt: now,
        updatedAt: now,
        voxelCount: 0,
        palette: [...DEFAULT_PALETTE],
        voxels: []
      };
      this.projects.push(blankProj);
      this.activeProjectId = blankProj.id;
      this.persistLibrary();
      this.applyProjectToScene(blankProj, false, true);
      this.onToast(`Proyecto «${removed.name}» eliminado · Lienzo nuevo creado`);
      return true;
    }

    if (wasActive) {
      const nextProj = this.projects[Math.min(idx, this.projects.length - 1)];
      this.activeProjectId = nextProj.id;
      this.persistLibrary();
      this.applyProjectToScene(nextProj, false, true);
    } else {
      this.persistLibrary();
      this.notifyStateChange();
    }

    this.onToast(`Proyecto eliminado: «${removed.name}»`);
    return true;
  }

  /**
   * Vacía todos los bloques del proyecto activo en el lienzo (registrando paso en el historial Undo).
   */
  clearActiveCanvas() {
    this.store.clearAll();
    this.meshBuilder.rebuild();
    this.evaluateDirtyState();
    this.onToast('Lienzo vaciado (puedes deshacer con Ctrl+Z o guardar el cambio)');
  }

  exportVS1(projectName = null) {
    const rawName = (projectName || this.workingName || 'proyecto-voxel').trim();
    const safeFileName = rawName.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_\-\s]/g, '').trim().replace(/\s+/g, '-') || 'proyecto-voxel';
    const vs1Text = this.store.toVS1(rawName);
    const blob = new Blob([vs1Text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileName}.vs1`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.onToast(`Archivo VS1 exportado: ${safeFileName}.vs1`);
  }

  exportJSON(projectName = null) {
    const rawName = (projectName || this.workingName || 'proyecto-voxel').trim();
    const safeFileName = rawName.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_\-\s]/g, '').trim().replace(/\s+/g, '-') || 'proyecto-voxel';
    const payload = this.store.toJSON(rawName);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileName}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.onToast(`Archivo exportado: ${safeFileName}.json`);
  }

  exportRBXMX(projectName = null) {
    const rawName = (projectName || this.workingName || 'proyecto-voxel').trim();
    const safeFileName = rawName.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_\-\s]/g, '').trim().replace(/\s+/g, '-') || 'proyecto-voxel';
    const rbxmxText = RBXMXCodec.encode(this.store, rawName);
    const blob = new Blob([rbxmxText], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileName}.rbxmx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.onToast(`Modelo de Roblox exportado: ${safeFileName}.rbxmx`);
  }

  /**
   * Genera el paquete completo del espacio de trabajo con todos los proyectos de la biblioteca.
   */
  exportWorkspaceBundle(extraMeta = {}) {
    return workspace({
      schemaVersion: 1,
      app: 'VOXEL Studio',
      exportedAt: new Date().toISOString(),
      activeProjectId: this.activeProjectId,
      projects: this.projects.map(p => ({
        id: p.id,
        name: p.name,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
        voxelCount: Array.isArray(p.voxels) ? p.voxels.length : (p.voxelCount || 0),
        contentHash: computeProjectHash(p),
        palette: p.palette || [...DEFAULT_PALETTE],
        voxels: p.voxels || []
      })),
      ...extraMeta
    });
  }

  /**
   * Descarga un archivo JSON maestro con todos los proyectos y configuraciones (backup completo).
   */
  downloadWorkspaceBundle(extraMeta = {}) {
    const bundle = this.exportWorkspaceBundle(extraMeta);
    const dateStr = new Date().toISOString().slice(0, 10);
    const fileName = `voxel-studio-workspace-${dateStr}.json`;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    this.onToast(`Copia de seguridad descargada: ${bundle.projects.length} proyectos en ${fileName}`);
    return bundle;
  }

  /**
   * Importa e integra una copia de seguridad completa del espacio de trabajo de forma no destructiva.
   */
  importWorkspaceBundle(bundle, syncService = null) {
    if (!bundle || (!Array.isArray(bundle.projects) && !Array.isArray(bundle.voxels))) {
      throw new Error('El archivo no contiene un espacio de trabajo válido.');
    }

    bundle = workspace(Array.isArray(bundle.projects) ? bundle : {projects:[{...bundle,id:bundle.id || this.generateId(),name:bundle.name || "Proyecto importado"}]});
    const effectiveSync = syncService || this.syncService || null;

    // Si viene a través del servicio de sincronización inteligente, usar su algoritmo de fusión
    if (effectiveSync && typeof effectiveSync.executeSmartMerge === 'function') {
      const res = effectiveSync.executeSmartMerge(bundle);
      this.projects = res.mergedProjects;
      if (res.activeProjectId) {
        this.activeProjectId = res.activeProjectId;
      }
      this.persistLibrary();

      const active = this.getActiveProject();
      if (active) {
        this.applyProjectToScene(active, false, true);
      }

      if (res.mergedAiConfig && effectiveSync.aiProviderService) {
        effectiveSync.aiProviderService.saveConfig(res.mergedAiConfig);
      }

      if (bundle.studioPreferences && effectiveSync.sceneManager) {
        try {
          const sp = bundle.studioPreferences;
          if (sp.settings) Object.assign(effectiveSync.sceneManager.settings, sp.settings);
          if (sp.cameraMode) effectiveSync.sceneManager.setCameraMode(sp.cameraMode);
          if (sp.freeLookStyle) effectiveSync.sceneManager.setFreeLookStyle(sp.freeLookStyle);
          if (typeof sp.isDarkTheme === 'boolean') effectiveSync.sceneManager.setTheme(sp.isDarkTheme);
        } catch (e) {}
      }

      return res.summary;
    }

    // Fusión directa no destructiva (aditiva)
    let added = 0;
    let preserved = 0;
    const incomingProjects = Array.isArray(bundle.projects) ? bundle.projects : [];
    const existingIds = new Set(this.projects.map(p => p.id));
    const existingNames = new Set(this.projects.map(p => p.name.trim().toLowerCase()));

    for (const proj of incomingProjects) {
      if (!existingIds.has(proj.id) && !existingNames.has(proj.name.trim().toLowerCase())) {
        this.projects.push({
          id: proj.id || this.generateId(),
          name: proj.name || 'Proyecto Importado',
          createdAt: proj.createdAt || new Date().toISOString(),
          updatedAt: proj.updatedAt || new Date().toISOString(),
          voxelCount: Array.isArray(proj.voxels) ? proj.voxels.length : 0,
          palette: proj.palette || [...DEFAULT_PALETTE],
          voxels: proj.voxels || []
        });
        added++;
      } else {
        preserved++;
      }
    }

    // Restaurar configuración de IA y preferencias de estudio en modo fallback
    if (bundle.aiConfig && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem('voxel_studio_ai_config_v1', JSON.stringify(bundle.aiConfig));
      } catch (e) {}
    }
    if (bundle.studioPreferences && this.sceneManager) {
      try {
        const sp = bundle.studioPreferences;
        if (sp.settings) Object.assign(this.sceneManager.settings, sp.settings);
        if (sp.cameraMode) this.sceneManager.setCameraMode(sp.cameraMode);
        if (sp.freeLookStyle) this.sceneManager.setFreeLookStyle(sp.freeLookStyle);
        if (typeof sp.isDarkTheme === 'boolean') this.sceneManager.setTheme(sp.isDarkTheme);
      } catch (e) {}
    }

    this.persistLibrary();
    const active = this.getActiveProject() || this.projects[0];
    if (active) {
      this.activeProjectId = active.id;
      this.applyProjectToScene(active, false, true);
    }
    return `+${added} proyectos importados, ${preserved} existentes preservados`;
  }

  importFile(file, onLoaded) {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) return this.onToast('El archivo supera 16 MiB.');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target.result;
        let doc = null;

        if (VS1Codec.isVS1(text)) {
          // Decodificar formato compacto VS1
          doc = VS1Codec.decode(text, this.store.palette);
        } else {
          // Intentar decodificar como JSON estándar
          doc = JSON.parse(text);
          // Si el archivo es una copia de seguridad completa del espacio de trabajo
          if (doc && (doc.schemaVersion || (Array.isArray(doc.projects) && doc.projects.length > 0))) {
            const summary = this.importWorkspaceBundle(doc);
            if (onLoaded) onLoaded('Espacio de trabajo restaurado');
            this.onToast(`Copia completa importada: ${summary}`);
            return;
          }
          if (!doc || !Array.isArray(doc.voxels)) {
            throw new Error('Formato inválido');
          }
        }

        doc = cleanProject(doc);
        const rawName = doc.name || file.name.replace(/\.(json|vs1|txt)$/i, '') || 'Proyecto Importado';
        const uniqueName = this.getUniqueProjectName(rawName);
        const now = new Date().toISOString();

        const newProject = {
          id: this.generateId(),
          name: uniqueName,
          createdAt: now,
          updatedAt: now,
          voxelCount: doc.voxels.length,
          palette: Array.isArray(doc.palette) && doc.palette.length >= 6
            ? doc.palette.slice(0, 24)
            : [...DEFAULT_PALETTE],
          voxels: doc.voxels
        };

        this.projects.unshift(newProject);
        this.activeProjectId = newProject.id;
        this.persistLibrary();
        this.applyProjectToScene(newProject, false, true);

        if (onLoaded) onLoaded(newProject.name, newProject);
        this.onToast(`Proyecto importado a tu biblioteca: «${newProject.name}» (${this.store.voxels.size} bloques)`);
      } catch (err) {
        this.onToast('Error: El archivo no tiene un formato de proyecto válido (.vs1, .txt o .json)');
      }
    };
    reader.readAsText(file);
  }

  importJSONFile(file, onLoaded) {
    return this.importFile(file, onLoaded);
  }

  exportPNG(projectName = null) {
    const rawName = (projectName || this.workingName || 'estudio-voxel').trim();
    const cleanName = rawName.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑ_\-\s]/g, '').trim().replace(/\s+/g, '-') || 'estudio-voxel';

    const dataUrl = this.sceneManager.captureScreenshot(
      () => {
        this.meshBuilder.ghostGroup.visible = false;
        this.meshBuilder.selectionGroup.visible = false;
      },
      () => {
        this.meshBuilder.ghostGroup.visible = true;
        this.meshBuilder.selectionGroup.visible = true;
      }
    );

    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${cleanName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    this.onToast(`Captura exportada: ${cleanName}.png`);
  }

  /**
   * Construye los datos de vóxeles para cualquiera de las plantillas de demostración.
   */
  buildPresetData(presetId) {
    if (presetId === 'clear') {
      return {
        name: PROJECT_TEMPLATES.clear.name,
        voxels: []
      };
    }

    const voxels = [];
    const addVoxel = (x, y, z, color, mat = 'matte') => {
      const p = MATERIAL_PRESETS[mat] || MATERIAL_PRESETS.matte;
      voxels.push({
        x,
        y,
        z,
        c: color,
        m: mat,
        r: p.roughness,
        mt: p.metalness,
        o: p.opacity,
        e: p.emissive
      });
    };

    const fillBox = (x1, y1, z1, x2, y2, z2, color, mat = 'matte') => {
      for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) {
        for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) {
          for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) {
            addVoxel(x, y, z, color, mat);
          }
        }
      }
    };

    let presetName = PROJECT_TEMPLATES.pavilion.name;

    if (presetId === 'pavilion') {
      presetName = PROJECT_TEMPLATES.pavilion.name;
      // Basamento de piedra caliza y escalinata
      fillBox(-7, 0, -6, 7, 0, 6, '#C4BBAF', 'matte');
      fillBox(-6, 1, -5, 6, 1, 5, '#E0D8C8', 'matte');
      fillBox(-2, 0, 7, 2, 0, 8, '#C4BBAF', 'matte');
      fillBox(-2, 1, 6, 2, 1, 6, '#E0D8C8', 'matte');

      // Espejo de agua lateral en cristal cian
      fillBox(2, 1, -4, 5, 1, 3, '#264653', 'matte');
      fillBox(2, 2, -4, 5, 2, 3, '#6EC1E4', 'glass');

      // Muro en L de pizarra profunda (#435155)
      fillBox(-6, 2, -5, -6, 8, 3, '#435155', 'matte');
      fillBox(-6, 2, -5, 3, 8, -5, '#435155', 'matte');

      // Columnas metálicas esbeltas
      fillBox(5, 2, -4, 5, 8, -4, '#8D99AE', 'metal');
      fillBox(5, 2, 4, 5, 8, 4, '#8D99AE', 'metal');

      // Cerramiento de cristal arquitectónico
      fillBox(-3, 2, 4, 4, 7, 4, '#6EC1E4', 'glass');

      // Cubierta volada con lucernario emisivo cálido
      fillBox(-7, 9, -6, 6, 9, 5, '#FAF4E5', 'matte');
      fillBox(-5, 9, -3, 2, 9, -1, '#FF9F1C', 'emissive');

      // Escultura monolítica central en color acento (#CB4B16)
      fillBox(-2, 2, -1, 0, 6, 1, '#CB4B16', 'matte');
      fillBox(-1, 3, 0, -1, 5, 2, '#FF9F1C', 'emissive');
    } else if (presetId === 'monolith') {
      presetName = PROJECT_TEMPLATES.monolith.name;
      // Isla escalonada
      fillBox(-6, 0, -6, 6, 0, 6, '#8AB17D', 'matte');
      fillBox(-5, 1, -5, 5, 1, 5, '#52B788', 'matte');
      fillBox(-2, 1, -5, 2, 1, 6, '#C4BBAF', 'matte');

      // Portal Torii en terracota #CB4B16 y pizarra #435155
      fillBox(-4, 2, 2, -4, 3, 2, '#435155', 'matte');
      fillBox(4, 2, 2, 4, 3, 2, '#435155', 'matte');
      fillBox(-4, 4, 2, -4, 10, 2, '#CB4B16', 'matte');
      fillBox(4, 4, 2, 4, 10, 2, '#CB4B16', 'matte');
      fillBox(-5, 9, 2, 5, 9, 2, '#CB4B16', 'matte');
      fillBox(-6, 11, 2, 6, 11, 2, '#CB4B16', 'matte');
      fillBox(-7, 12, 2, 7, 12, 2, '#435155', 'matte');
      addVoxel(0, 10, 2, '#F2C14E', 'metal');

      // Monolito energético trasero con núcleo emisivo cian
      fillBox(-2, 2, -3, 2, 8, -2, '#435155', 'metal');
      fillBox(-1, 4, -2, 1, 7, -1, '#4CC9F0', 'emissive');

      // Faroles de jardín
      fillBox(-4, 2, 5, -4, 3, 5, '#C4BBAF', 'matte');
      addVoxel(-4, 4, 5, '#FF9F1C', 'emissive');
      addVoxel(-4, 5, 5, '#435155', 'matte');

      fillBox(4, 2, 5, 4, 3, 5, '#C4BBAF', 'matte');
      addVoxel(4, 4, 5, '#FF9F1C', 'emissive');
      addVoxel(4, 5, 5, '#435155', 'matte');
    } else if (presetId === 'bot') {
      presetName = PROJECT_TEMPLATES.bot.name;
      // Base circular/octogonal técnica
      fillBox(-4, 0, -4, 4, 0, 4, '#435155', 'metal');
      fillBox(-3, 1, -3, 3, 1, 3, '#E0D8C8', 'matte');

      // Piernas del autómata
      fillBox(-2, 2, -1, -1, 5, 1, '#435155', 'metal');
      fillBox(1, 2, -1, 2, 5, 1, '#435155', 'metal');

      // Torso en crema cálido y acento terracota
      fillBox(-3, 6, -2, 3, 11, 2, '#FAF4E5', 'matte');
      fillBox(-2, 7, 2, 2, 10, 2, '#CB4B16', 'matte');
      fillBox(-1, 8, 3, 1, 9, 3, '#FF9F1C', 'emissive');

      // Brazos articulados
      fillBox(-5, 7, -1, -4, 10, 1, '#8D99AE', 'metal');
      fillBox(4, 7, -1, 5, 10, 1, '#8D99AE', 'metal');

      // Cabeza con visor de cristal y ojos emisivos
      fillBox(-3, 12, -2, 3, 16, 2, '#435155', 'metal');
      fillBox(-2, 13, 2, 2, 15, 2, '#22282A', 'matte');
      addVoxel(-1, 14, 2, '#4CC9F0', 'emissive');
      addVoxel(1, 14, 2, '#4CC9F0', 'emissive');
      fillBox(-2, 13, 3, 2, 15, 3, '#6EC1E4', 'glass');

      // Antena superior
      addVoxel(0, 17, 0, '#8D99AE', 'metal');
      addVoxel(0, 18, 0, '#CB4B16', 'emissive');
    }

    return {
      name: presetName,
      voxels
    };
  }
}
