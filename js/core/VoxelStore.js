/**
 * Almacén espacial disperso de vóxeles (cuadrícula infinita),
 * gestión de simetría, historial transaccional (Undo/Redo)
 * y operaciones de selección espacial 3D.
 */

import { VS1Codec } from '../io/VS1Codec.js';

export const DEFAULT_PALETTE = [
  '#CB4B16', // Acento Terracota Principal
  '#435155', // Pizarra Profunda Principal
  '#FAF4E5', // Crema Papel Técnico
  '#D96B27', // Ocre Naranja Cálido
  '#E59838', // Ámbar Solar
  '#F2C14E', // Dorado Estudio
  '#2A9D8F', // Verde Azulado Bauhaus
  '#52B788', // Jade Suave
  '#8AB17D', // Salvia Arquitectónico
  '#264653', // Petróleo Oscuro
  '#3A6EA5', // Azul Cobalto Técnico
  '#6EC1E4', // Cristal Cian Claro
  '#B5382A', // Rojo Carmesí Mate
  '#E76F51', // Coral Terracota
  '#D4A373', // Madera / Arena Cálida
  '#A98467', // Arcilla Tostada
  '#6C584C', // Nogal Oscuro
  '#8D99AE', // Acero Azulado
  '#C4BBAF', // Piedra Caliza
  '#E0D8C8', // Hormigón Claro
  '#22282A', // Carbón Puro
  '#5E548E', // Índigo Violeta
  '#FF9F1C', // Emisivo Naranja Neón
  '#4CC9F0'  // Emisivo Cian Luz
];

export const MATERIAL_PRESETS = {
  matte: {
    type: 'matte',
    label: 'MATE',
    roughness: 0.78,
    metalness: 0.05,
    opacity: 1.0,
    emissive: 0.0
  },
  metal: {
    type: 'metal',
    label: 'METÁLICO',
    roughness: 0.22,
    metalness: 0.88,
    opacity: 1.0,
    emissive: 0.0
  },
  glass: {
    type: 'glass',
    label: 'CRISTAL',
    roughness: 0.12,
    metalness: 0.1,
    opacity: 0.48,
    emissive: 0.0
  },
  emissive: {
    type: 'emissive',
    label: 'EMISIVO',
    roughness: 0.35,
    metalness: 0.0,
    opacity: 1.0,
    emissive: 1.6
  }
};

export const SHAPE_TYPES = {
  // Básicas
  box: { id: 'box', name: 'Cubo / Caja', category: 'basic', defaultSize: { x: 1, y: 1, z: 1 } },
  cylinder: { id: 'cylinder', name: 'Cilindro / Columna', category: 'basic', defaultSize: { x: 0.5, y: 1, z: 0.5 } },
  cone: { id: 'cone', name: 'Cono / Punta', category: 'basic', defaultSize: { x: 1, y: 1.5, z: 1 } },
  sphere: { id: 'sphere', name: 'Esfera / Domo', category: 'basic', defaultSize: { x: 1, y: 1, z: 1 } },
  torus: { id: 'torus', name: 'Toroide / Anillo', category: 'basic', defaultSize: { x: 1, y: 0.3, z: 1 } },

  // Alisar Bordes & Biseles
  round_edge: { id: 'round_edge', name: 'Borde Curvo (90°)', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },
  round_corner: { id: 'round_corner', name: 'Esquina Curva (Esférica)', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },
  wedge: { id: 'wedge', name: 'Cuña / Rampa 45°', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },
  corner_wedge: { id: 'corner_wedge', name: 'Esquina Rampa Exterior', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },
  inner_wedge: { id: 'inner_wedge', name: 'Rincón Rampa Interior', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },
  concave_edge: { id: 'concave_edge', name: 'Borde Cóncavo (Moldura)', category: 'smooth', defaultSize: { x: 1, y: 1, z: 1 } },

  // Polígonos & Estructuras
  stairs: { id: 'stairs', name: 'Escalera (2 Peldaños)', category: 'poly', defaultSize: { x: 1, y: 1, z: 1 } },
  pyramid: { id: 'pyramid', name: 'Pirámide Cuadrada', category: 'poly', defaultSize: { x: 1, y: 1, z: 1 } },
  triangle_prism: { id: 'triangle_prism', name: 'Prisma Triangular (3 lados)', category: 'poly', defaultSize: { x: 1, y: 1, z: 1 } },
  hexagon: { id: 'hexagon', name: 'Prisma Hexagonal (6 lados)', category: 'poly', defaultSize: { x: 1, y: 1, z: 1 } },
  octagon: { id: 'octagon', name: 'Prisma Octogonal (8 lados)', category: 'poly', defaultSize: { x: 1, y: 1, z: 1 } }
};

export const ANCHOR_PRESETS = {
  bottom: { id: 'bottom', label: 'Base', offset: { x: 0, y: -0.5, z: 0 }, desc: 'Se apoya en suelo o cara superior' },
  center: { id: 'center', label: 'Centro', offset: { x: 0, y: 0, z: 0 }, desc: 'Pivote en centro geométrico' },
  top: { id: 'top', label: 'Tope', offset: { x: 0, y: 0.5, z: 0 }, desc: 'Cuelga de techos o vigas' },
  side: { id: 'side', label: 'Pared', offset: { x: 0, y: 0, z: -0.5 }, desc: 'Se adosa a caras laterales' },
  corner: { id: 'corner', label: 'Esquina', offset: { x: -0.5, y: -0.5, z: -0.5 }, desc: 'Alineación por esquina inferior' }
};

export const SHAPE_PRESETS = {
  'cube-1': { label: '1×1', shape: 'box', size: { x: 1, y: 1, z: 1 } },
  'cube-half': { label: '0.5', shape: 'box', size: { x: 0.5, y: 0.5, z: 0.5 } },
  'cube-micro': { label: '0.25', shape: 'box', size: { x: 0.25, y: 0.25, z: 0.25 } },
  'sheet-thin': { label: 'Lámina 0.1', shape: 'box', size: { x: 1, y: 0.1, z: 1 } },
  'sheet-plate': { label: 'Placa 0.2', shape: 'box', size: { x: 2, y: 0.2, z: 2 } },
  'round-edge-1': { label: 'Borde Curvo', shape: 'round_edge', size: { x: 1, y: 1, z: 1 } },
  'round-corner-1': { label: 'Esq. Curva', shape: 'round_corner', size: { x: 1, y: 1, z: 1 } },
  'ramp-45': { label: 'Rampa 45°', shape: 'wedge', size: { x: 1, y: 1, z: 1 } },
  'corner-wedge-1': { label: 'Esq. Rampa', shape: 'corner_wedge', size: { x: 1, y: 1, z: 1 } },
  'stairs-1': { label: 'Escalera', shape: 'stairs', size: { x: 1, y: 1, z: 1 } },
  'pyramid-1': { label: 'Pirámide', shape: 'pyramid', size: { x: 1, y: 1, z: 1 } },
  'rod-thin': { label: 'Varilla 0.08', shape: 'cylinder', size: { x: 0.08, y: 1, z: 0.08 } },
  'column': { label: 'Columna 0.4', shape: 'cylinder', size: { x: 0.4, y: 2, z: 0.4 } },
  'hex-col': { label: 'Columna Hex', shape: 'hexagon', size: { x: 0.5, y: 2, z: 0.5 } },
  'oct-col': { label: 'Columna Oct', shape: 'octagon', size: { x: 0.5, y: 2, z: 0.5 } },
  'beam-long': { label: 'Viga 4×1', shape: 'box', size: { x: 4, y: 1, z: 1 } },
  'cone-tip': { label: 'Cono', shape: 'cone', size: { x: 1, y: 1.5, z: 1 } },
  'sphere-dome': { label: 'Domo', shape: 'sphere', size: { x: 1, y: 1, z: 1 } },
  'ring': { label: 'Anillo', shape: 'torus', size: { x: 1, y: 0.3, z: 1 } }
};

export function keyOf(x, y, z) {
  return `${Math.round(x)},${Math.round(y)},${Math.round(z)}`;
}

export function parseKey(key) {
  const [x, y, z] = key.split(',').map(Number);
  return { x, y, z };
}

export class VoxelStore {
  constructor() {
    /** @type {Map<string, {id?: string, shape?: string, size?: object, position?: object, rotation?: object, anchor?: string, color: string, material: string, roughness: number, metalness: number, opacity: number, emissive: number}>} */
    this.voxels = new Map();

    /** @type {Set<string>} */
    this.selectedKeys = new Set();

    /** @type {Array<{dx: number, dy: number, dz: number, data: object}>} */
    this.clipboard = [];

    this.palette = [...DEFAULT_PALETTE];
    this.activeSwatchIndex = 0;

    this.activeBrush = {
      color: this.palette[0],
      material: 'matte',
      roughness: MATERIAL_PRESETS.matte.roughness,
      metalness: MATERIAL_PRESETS.matte.metalness,
      opacity: MATERIAL_PRESETS.matte.opacity,
      emissive: MATERIAL_PRESETS.matte.emissive
    };

    // Configuración activa de Forma y Anclaje paramétrico
    this.activePieceConfig = {
      shape: 'box', // 'box' | 'cylinder' | 'cone' | 'sphere' | 'wedge' | 'torus'
      size: { x: 1, y: 1, z: 1 },
      rotation: { x: 0, y: 0, z: 0 },
      anchor: 'bottom', // 'bottom' | 'center' | 'top' | 'side' | 'corner'
      snapGrid: 0.5 // 1.0, 0.5, 0.25, 0.1, 0 (libre)
    };

    this.pieceIdCounter = 1;

    this.symmetry = {
      x: false,
      y: false,
      z: false,
      centerY: 6
    };

    // Pila de historial transaccional
    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 100;
    this.activeTransaction = null;

    // Suscriptores
    this.listeners = {
      change: new Set(),
      selection: new Set(),
      history: new Set(),
      brush: new Set(),
      pieceConfig: new Set()
    };
  }

  on(event, callback) {
    if (this.listeners[event]) {
      this.listeners[event].add(callback);
    }
  }

  emit(event, payload) {
    if (this.listeners[event]) {
      for (const cb of this.listeners[event]) {
        cb(payload);
      }
    }
  }

  // Configuración de Forma y Anclaje
  setPieceShape(shapeId) {
    if (SHAPE_TYPES[shapeId]) {
      this.activePieceConfig.shape = shapeId;
      const def = SHAPE_TYPES[shapeId].defaultSize;
      if (def) {
        this.activePieceConfig.size = { ...def };
      }
      this.emit('pieceConfig', this.activePieceConfig);
    }
  }

  setPieceSize(x, y, z) {
    this.activePieceConfig.size.x = Math.max(0.02, Math.min(32, Number(x) || 1));
    this.activePieceConfig.size.y = Math.max(0.02, Math.min(32, Number(y) || 1));
    this.activePieceConfig.size.z = Math.max(0.02, Math.min(32, Number(z) || 1));
    this.emit('pieceConfig', this.activePieceConfig);
  }

  setPieceAnchor(anchorId) {
    if (ANCHOR_PRESETS[anchorId]) {
      this.activePieceConfig.anchor = anchorId;
      this.emit('pieceConfig', this.activePieceConfig);
    }
  }

  setPieceSnap(snapValue) {
    this.activePieceConfig.snapGrid = Number(snapValue);
    this.emit('pieceConfig', this.activePieceConfig);
  }

  applyShapePreset(presetKey) {
    const preset = SHAPE_PRESETS[presetKey];
    if (preset) {
      this.activePieceConfig.shape = preset.shape;
      this.activePieceConfig.size = { ...preset.size };
      this.emit('pieceConfig', this.activePieceConfig);
    }
  }

  rotateActivePiece(axis = 'y', deltaRad = Math.PI / 2) {
    this.activePieceConfig.rotation[axis] = (this.activePieceConfig.rotation[axis] + deltaRad) % (Math.PI * 2);
    this.emit('pieceConfig', this.activePieceConfig);
    return this.activePieceConfig.rotation;
  }

  resetActivePieceRotation() {
    this.activePieceConfig.rotation = { x: 0, y: 0, z: 0 };
    this.emit('pieceConfig', this.activePieceConfig);
  }

  // Configuración de color y material activo
  setBrushColor(hexColor) {
    this.activeBrush.color = hexColor.toUpperCase();
    this.emit('brush', this.activeBrush);
  }

  setMaterialPreset(type) {
    const preset = MATERIAL_PRESETS[type] || MATERIAL_PRESETS.matte;
    this.activeBrush.material = preset.type;
    this.activeBrush.roughness = preset.roughness;
    this.activeBrush.metalness = preset.metalness;
    this.activeBrush.opacity = preset.opacity;
    this.activeBrush.emissive = preset.emissive;
    this.emit('brush', this.activeBrush);
  }

  setBrushParam(param, value) {
    this.activeBrush[param] = Number(value);
    if (param === 'opacity' && this.activeBrush.opacity < 0.98 && this.activeBrush.material === 'matte') {
      this.activeBrush.material = 'glass';
    } else if (param === 'emissive' && this.activeBrush.emissive > 0.1) {
      this.activeBrush.material = 'emissive';
    }
    this.emit('brush', this.activeBrush);
  }

  cloneVoxelData(data = this.activeBrush) {
    return {
      color: (data.color || '#CB4B16').toUpperCase(),
      material: data.material || 'matte',
      roughness: typeof data.roughness === 'number' ? data.roughness : 0.75,
      metalness: typeof data.metalness === 'number' ? data.metalness : 0.05,
      opacity: typeof data.opacity === 'number' ? data.opacity : 1.0,
      emissive: typeof data.emissive === 'number' ? data.emissive : 0.0
    };
  }

  clonePieceData(data) {
    const base = this.cloneVoxelData(data || this.activeBrush);
    const sizeSource = data?.size || this.activePieceConfig.size;
    const rotSource = data?.rotation || this.activePieceConfig.rotation;
    const id = data?.id || ('p_' + (this.pieceIdCounter++) + '_' + Math.random().toString(36).substr(2, 4));
    return {
      ...base,
      id,
      shape: data?.shape || this.activePieceConfig.shape || 'box',
      size: {
        x: Math.max(0.02, Number(sizeSource?.x) || 1),
        y: Math.max(0.02, Number(sizeSource?.y) || 1),
        z: Math.max(0.02, Number(sizeSource?.z) || 1)
      },
      position: data?.position ? { x: Number(data.position.x) || 0, y: Number(data.position.y) || 0, z: Number(data.position.z) || 0 } : null,
      rotation: {
        x: Number(rotSource?.x) || 0,
        y: Number(rotSource?.y) || 0,
        z: Number(rotSource?.z) || 0
      },
      anchor: data?.anchor || this.activePieceConfig.anchor || 'bottom'
    };
  }

  addPiece(pieceConfig, recordUndo = true) {
    const piece = this.clonePieceData(pieceConfig);
    const key = piece.id;
    const before = this.voxels.get(key) || null;
    if (recordUndo) {
      this.recordChange(key, before, piece);
    }
    this.voxels.set(key, piece);
    this.emit('change', { count: this.voxels.size });
    return piece;
  }

  addPieceWithSymmetry(pieceConfig, recordUndo = true) {
    const mainPiece = this.addPiece(pieceConfig, recordUndo);
    if (!this.symmetry.x && !this.symmetry.y && !this.symmetry.z) {
      return [mainPiece];
    }

    const pieces = [mainPiece];
    const pos = mainPiece.position;
    if (!pos) return pieces;

    const baseRot = mainPiece.rotation || { x: 0, y: 0, z: 0 };
    const baseAnchor = mainPiece.anchor || 'bottom';

    const transforms = [{ x: pos.x, y: pos.y, z: pos.z, rx: baseRot.x, ry: baseRot.y, rz: baseRot.z }];

    if (this.symmetry.x) {
      const len = transforms.length;
      for (let i = 0; i < len; i++) {
        const t = transforms[i];
        if (Math.abs(t.x) > 0.001) {
          transforms.push({
            x: -t.x,
            y: t.y,
            z: t.z,
            rx: t.rx,
            ry: -t.ry,
            rz: -t.rz
          });
        }
      }
    }

    if (this.symmetry.y) {
      const cy = this.symmetry.centerY;
      const len = transforms.length;
      for (let i = 0; i < len; i++) {
        const t = transforms[i];
        const ryPos = 2 * cy - t.y;
        if (Math.abs(ryPos - t.y) > 0.001 && ryPos >= 0) {
          transforms.push({
            x: t.x,
            y: ryPos,
            z: t.z,
            rx: -t.rx,
            ry: t.ry,
            rz: -t.rz
          });
        }
      }
    }

    if (this.symmetry.z) {
      const len = transforms.length;
      for (let i = 0; i < len; i++) {
        const t = transforms[i];
        if (Math.abs(t.z) > 0.001) {
          transforms.push({
            x: t.x,
            y: t.y,
            z: -t.z,
            rx: -t.rx,
            ry: Math.PI - t.ry,
            rz: t.rz
          });
        }
      }
    }

    for (let i = 1; i < transforms.length; i++) {
      const t = transforms[i];
      const symPiece = this.addPiece({
        ...pieceConfig,
        position: { x: t.x, y: t.y, z: t.z },
        rotation: { x: t.rx, y: t.ry, z: t.rz },
        anchor: baseAnchor
      }, recordUndo);
      pieces.push(symPiece);
    }

    return pieces;
  }

  removePiece(pieceId, recordUndo = true) {
    const before = this.voxels.get(pieceId) || null;
    if (!before) return false;
    if (recordUndo) {
      this.recordChange(pieceId, before, null);
    }
    this.voxels.delete(pieceId);
    this.selectedKeys.delete(pieceId);
    this.emit('change', { count: this.voxels.size });
    return true;
  }

  paintPiece(pieceId, brushData = this.activeBrush, recordUndo = true) {
    const existing = this.voxels.get(pieceId);
    if (!existing) return false;
    const before = { ...existing };
    const after = {
      ...existing,
      color: (brushData.color || existing.color).toUpperCase(),
      material: brushData.material || existing.material,
      roughness: typeof brushData.roughness === 'number' ? brushData.roughness : existing.roughness,
      metalness: typeof brushData.metalness === 'number' ? brushData.metalness : existing.metalness,
      opacity: typeof brushData.opacity === 'number' ? brushData.opacity : existing.opacity,
      emissive: typeof brushData.emissive === 'number' ? brushData.emissive : existing.emissive
    };
    if (recordUndo) {
      this.recordChange(pieceId, before, after);
    }
    this.voxels.set(pieceId, after);
    this.emit('change', { count: this.voxels.size });
    return true;
  }

  // Gestión de transacciones para Undo / Redo
  beginTransaction() {
    if (!this.activeTransaction) {
      this.activeTransaction = new Map();
    }
  }

  commitTransaction() {
    if (!this.activeTransaction) return false;
    if (this.activeTransaction.size === 0) {
      this.activeTransaction = null;
      return false;
    }

    // Filtrar cambios nulos
    const validDiffs = new Map();
    for (const [key, diff] of this.activeTransaction.entries()) {
      const same =
        diff.before === diff.after ||
        (diff.before &&
          diff.after &&
          diff.before.color === diff.after.color &&
          diff.before.material === diff.after.material &&
          diff.before.roughness === diff.after.roughness &&
          diff.before.metalness === diff.after.metalness &&
          diff.before.opacity === diff.after.opacity &&
          diff.before.emissive === diff.after.emissive);
      if (!same) {
        validDiffs.set(key, diff);
      }
    }

    this.activeTransaction = null;
    if (validDiffs.size === 0) return false;

    this.undoStack.push(validDiffs);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;

    this.emit('history', {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0
    });
    this.emit('change', { count: this.voxels.size });
    return true;
  }

  recordChange(key, beforeData, afterData) {
    if (!this.activeTransaction) return;
    if (!this.activeTransaction.has(key)) {
      this.activeTransaction.set(key, {
        before: beforeData ? { ...beforeData } : null,
        after: afterData ? { ...afterData } : null
      });
    } else {
      const existing = this.activeTransaction.get(key);
      existing.after = afterData ? { ...afterData } : null;
    }
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    const diffMap = this.undoStack.pop();
    this.redoStack.push(diffMap);

    for (const [key, { before }] of diffMap.entries()) {
      if (before) {
        this.voxels.set(key, { ...before });
      } else {
        this.voxels.delete(key);
        this.selectedKeys.delete(key);
      }
    }

    this.emit('history', {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0
    });
    this.emit('selection', this.selectedKeys);
    this.emit('change', { count: this.voxels.size });
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    const diffMap = this.redoStack.pop();
    this.undoStack.push(diffMap);

    for (const [key, { after }] of diffMap.entries()) {
      if (after) {
        this.voxels.set(key, { ...after });
      } else {
        this.voxels.delete(key);
        this.selectedKeys.delete(key);
      }
    }

    this.emit('history', {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0
    });
    this.emit('selection', this.selectedKeys);
    this.emit('change', { count: this.voxels.size });
    return true;
  }

  // Cálculo de coordenadas reflejadas según ejes de simetría activos
  getSymmetricCoords(x, y, z) {
    let coords = [{ x: Math.round(x), y: Math.round(y), z: Math.round(z) }];

    if (this.symmetry.x) {
      const next = [];
      for (const c of coords) {
        next.push(c);
        if (-c.x !== c.x) next.push({ x: -c.x, y: c.y, z: c.z });
      }
      coords = next;
    }

    if (this.symmetry.y) {
      const cy = this.symmetry.centerY;
      const next = [];
      for (const c of coords) {
        next.push(c);
        const ry = Math.round(2 * cy - c.y);
        if (ry !== c.y && ry >= 0) next.push({ x: c.x, y: ry, z: c.z });
      }
      coords = next;
    }

    if (this.symmetry.z) {
      const next = [];
      for (const c of coords) {
        next.push(c);
        if (-c.z !== c.z) next.push({ x: c.x, y: c.y, z: -c.z });
      }
      coords = next;
    }

    return coords;
  }

  // Operaciones CRUD de Vóxel
  getVoxel(x, y, z) {
    return this.voxels.get(keyOf(x, y, z)) || null;
  }

  hasVoxel(x, y, z) {
    return this.voxels.has(keyOf(x, y, z));
  }

  setVoxelRaw(x, y, z, data) {
    const key = keyOf(x, y, z);
    const before = this.voxels.get(key) || null;
    const shape = data?.shape || this.activePieceConfig?.shape || 'box';
    const size = data?.size
      ? { ...data.size }
      : (this.activePieceConfig?.size ? { ...this.activePieceConfig.size } : { x: 1, y: 1, z: 1 });
    const rotation = data?.rotation
      ? { ...data.rotation }
      : (this.activePieceConfig?.rotation ? { ...this.activePieceConfig.rotation } : { x: 0, y: 0, z: 0 });
    const anchor = data?.anchor || this.activePieceConfig?.anchor || 'bottom';

    const after = this.clonePieceData({
      ...data,
      id: key,
      shape,
      size,
      position: data?.position || { x: Number(x), y: Number(y) + 0.5, z: Number(z) },
      rotation,
      anchor
    });
    this.recordChange(key, before, after);
    this.voxels.set(key, after);
  }

  removeVoxelRaw(x, y, z) {
    const key = keyOf(x, y, z);
    const before = this.voxels.get(key) || null;
    if (!before) return;
    this.recordChange(key, before, null);
    this.voxels.delete(key);
    this.selectedKeys.delete(key);
  }

  setVoxelWithSymmetry(x, y, z, data = this.activeBrush, emitNow = true) {
    const coords = this.getSymmetricCoords(x, y, z);
    for (const c of coords) {
      this.setVoxelRaw(c.x, c.y, c.z, data);
    }
    if (emitNow) {
      this.emit('change', { count: this.voxels.size });
    }
  }

  removeVoxelWithSymmetry(x, y, z, emitNow = true) {
    const coords = this.getSymmetricCoords(x, y, z);
    for (const c of coords) {
      this.removeVoxelRaw(c.x, c.y, c.z);
    }
    if (emitNow) {
      this.emit('change', { count: this.voxels.size });
    }
  }

  paintVoxelWithSymmetry(x, y, z, data = this.activeBrush, emitNow = true) {
    const coords = this.getSymmetricCoords(x, y, z);
    for (const c of coords) {
      if (this.hasVoxel(c.x, c.y, c.z)) {
        this.setVoxelRaw(c.x, c.y, c.z, data);
      }
    }
    if (emitNow) {
      this.emit('change', { count: this.voxels.size });
    }
  }

  // Bote de pintura 3D por conectividad de 6 caras
  floodFill(startX, startY, startZ, newData = this.activeBrush) {
    const target = this.getVoxel(startX, startY, startZ);
    if (!target) return 0;

    const targetColor = target.color;
    const replacement = this.cloneVoxelData(newData);
    if (
      target.color === replacement.color &&
      target.material === replacement.material &&
      target.roughness === replacement.roughness &&
      target.metalness === replacement.metalness &&
      target.opacity === replacement.opacity &&
      target.emissive === replacement.emissive
    ) {
      return 0;
    }

    this.beginTransaction();
    const seeds = this.getSymmetricCoords(startX, startY, startZ);
    const visited = new Set();
    const queue = [];

    for (const s of seeds) {
      const v = this.getVoxel(s.x, s.y, s.z);
      if (v && v.color === targetColor) {
        const k = keyOf(s.x, s.y, s.z);
        visited.add(k);
        queue.push(s);
      }
    }

    const dirs = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1]
    ];

    let count = 0;
    while (queue.length > 0 && count < 15000) {
      const curr = queue.shift();
      this.setVoxelRaw(curr.x, curr.y, curr.z, replacement);
      count++;

      for (const [dx, dy, dz] of dirs) {
        const nx = curr.x + dx;
        const ny = curr.y + dy;
        const nz = curr.z + dz;
        const nk = keyOf(nx, ny, nz);
        if (visited.has(nk)) continue;
        const nv = this.voxels.get(nk);
        if (nv && nv.color === targetColor) {
          visited.add(nk);
          queue.push({ x: nx, y: ny, z: nz });
        }
      }
    }

    this.commitTransaction();
    return count;
  }

  // Detectar cara coplanar contigua (estilo Face Tool de MagicaVoxel)
  getCoplanarConnectedFace(startX, startY, startZ, normal) {
    const originVoxel = this.getVoxel(startX, startY, startZ);
    if (!originVoxel) return [];

    const targetColor = originVoxel.color;
    const nx = Math.round(normal.x);
    const ny = Math.round(normal.y);
    const nz = Math.round(normal.z);

    // Determinar los dos ejes tangentes al plano de la cara
    const tangents = [];
    if (nx === 0) tangents.push([1, 0, 0], [-1, 0, 0]);
    if (ny === 0) tangents.push([0, 1, 0], [0, -1, 0]);
    if (nz === 0) tangents.push([0, 0, 1], [0, 0, -1]);

    const visited = new Set([keyOf(startX, startY, startZ)]);
    const queue = [{ x: startX, y: startY, z: startZ }];
    const result = [];

    while (queue.length > 0 && result.length < 2500) {
      const curr = queue.shift();
      result.push(curr);

      for (const [tx, ty, tz] of tangents) {
        const cx = curr.x + tx;
        const cy = curr.y + ty;
        const cz = curr.z + tz;
        const ck = keyOf(cx, cy, cz);
        if (visited.has(ck)) continue;

        const v = this.voxels.get(ck);
        // Debe tener el mismo color y tener su cara frontal descubierta
        const frontBlocked = this.hasVoxel(cx + nx, cy + ny, cz + nz);
        if (v && v.color === targetColor && !frontBlocked) {
          visited.add(ck);
          queue.push({ x: cx, y: cy, z: cz });
        }
      }
    }

    return result;
  }

  // Operaciones de Selección Espacial 3D
  selectAll() {
    this.selectedKeys.clear();
    for (const k of this.voxels.keys()) {
      this.selectedKeys.add(k);
    }
    this.emit('selection', this.selectedKeys);
  }

  selectByColor(color = this.activeBrush.color) {
    const target = color.toUpperCase();
    this.selectedKeys.clear();
    for (const [k, v] of this.voxels.entries()) {
      if (v.color.toUpperCase() === target) {
        this.selectedKeys.add(k);
      }
    }
    this.emit('selection', this.selectedKeys);
  }

  selectConnectedStructure(startX, startY, startZ, additive = false) {
    const startKey = keyOf(startX, startY, startZ);
    if (!this.voxels.has(startKey)) return;

    if (!additive) {
      this.selectedKeys.clear();
    }

    const visited = new Set([startKey]);
    const queue = [{ x: startX, y: startY, z: startZ }];
    const dirs = [
      [1, 0, 0],
      [-1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1]
    ];

    while (queue.length > 0) {
      const curr = queue.shift();
      const ck = keyOf(curr.x, curr.y, curr.z);
      this.selectedKeys.add(ck);

      for (const [dx, dy, dz] of dirs) {
        const nx = curr.x + dx;
        const ny = curr.y + dy;
        const nz = curr.z + dz;
        const nk = keyOf(nx, ny, nz);
        if (!visited.has(nk) && this.voxels.has(nk)) {
          visited.add(nk);
          queue.push({ x: nx, y: ny, z: nz });
        }
      }
    }

    this.emit('selection', this.selectedKeys);
  }

  selectBox(min, max, additive = false) {
    if (!additive) {
      this.selectedKeys.clear();
    }

    const minX = Math.min(min.x, max.x);
    const maxX = Math.max(min.x, max.x);
    const minY = Math.min(min.y, max.y);
    const maxY = Math.max(min.y, max.y);
    const minZ = Math.min(min.z, max.z);
    const maxZ = Math.max(min.z, max.z);

    for (const k of this.voxels.keys()) {
      const { x, y, z } = parseKey(k);
      if (x >= minX && x <= maxX && y >= minY && y <= maxY && z >= minZ && z <= maxZ) {
        this.selectedKeys.add(k);
      }
    }

    this.emit('selection', this.selectedKeys);
  }

  clearSelection() {
    if (this.selectedKeys.size === 0) return;
    this.selectedKeys.clear();
    this.emit('selection', this.selectedKeys);
  }

  translateSelection(dx, dy, dz) {
    if (this.selectedKeys.size === 0) return false;

    const entries = [];
    for (const k of this.selectedKeys) {
      const data = this.voxels.get(k);
      if (data) {
        entries.push({ ...parseKey(k), key: k, data: { ...data } });
      }
    }
    if (entries.length === 0) return false;

    this.beginTransaction();

    // Eliminar de las posiciones originales
    for (const item of entries) {
      this.removeVoxelRaw(item.x, item.y, item.z);
    }

    // Colocar en las nuevas posiciones
    const newSelected = new Set();
    for (const item of entries) {
      const nx = item.x + dx;
      const ny = item.y + dy;
      const nz = item.z + dz;
      this.setVoxelRaw(nx, ny, nz, item.data);
      newSelected.add(keyOf(nx, ny, nz));
    }

    this.selectedKeys = newSelected;
    this.commitTransaction();
    this.emit('selection', this.selectedKeys);
    return true;
  }

  rotateSelection(axis = 'y') {
    if (this.selectedKeys.size === 0) return false;

    const entries = [];
    let minX = Infinity, maxX = -Infinity;
    let minY = Infinity, maxY = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;

    for (const k of this.selectedKeys) {
      const data = this.voxels.get(k);
      if (!data) continue;
      const pos = parseKey(k);
      entries.push({ ...pos, data: { ...data } });
      if (pos.x < minX) minX = pos.x;
      if (pos.x > maxX) maxX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.y > maxY) maxY = pos.y;
      if (pos.z < minZ) minZ = pos.z;
      if (pos.z > maxZ) maxZ = pos.z;
    }

    if (entries.length === 0) return false;

    const cx = Math.round((minX + maxX) / 2);
    const cy = Math.round((minY + maxY) / 2);
    const cz = Math.round((minZ + maxZ) / 2);

    this.beginTransaction();

    for (const item of entries) {
      this.removeVoxelRaw(item.x, item.y, item.z);
    }

    const newSelected = new Set();
    for (const item of entries) {
      const rx = item.x - cx;
      const ry = item.y - cy;
      const rz = item.z - cz;

      let nx = item.x;
      let ny = item.y;
      let nz = item.z;

      if (axis === 'y') {
        nx = cx - rz;
        ny = item.y;
        nz = cz + rx;
      } else if (axis === 'x') {
        nx = item.x;
        ny = cy - rz;
        nz = cz + ry;
      } else if (axis === 'z') {
        nx = cx - ry;
        ny = cy + rx;
        nz = item.z;
      }

      this.setVoxelRaw(nx, ny, nz, item.data);
      newSelected.add(keyOf(nx, ny, nz));
    }

    this.selectedKeys = newSelected;
    this.commitTransaction();
    this.emit('selection', this.selectedKeys);
    return true;
  }

  cloneSelection() {
    if (this.selectedKeys.size === 0) return false;
    this.copySelection();
    return this.pasteSelection(1, 0, 1);
  }

  copySelection() {
    if (this.selectedKeys.size === 0) return 0;

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    const items = [];

    for (const k of this.selectedKeys) {
      const v = this.voxels.get(k);
      if (!v) continue;
      const pos = parseKey(k);
      if (pos.x < minX) minX = pos.x;
      if (pos.y < minY) minY = pos.y;
      if (pos.z < minZ) minZ = pos.z;
      items.push({ ...pos, data: { ...v } });
    }

    this.clipboard = items.map((it) => ({
      dx: it.x - minX,
      dy: it.y - minY,
      dz: it.z - minZ,
      baseX: minX,
      baseY: minY,
      baseZ: minZ,
      data: it.data
    }));

    return this.clipboard.length;
  }

  pasteSelection(offsetX = 2, offsetY = 0, offsetZ = 2) {
    if (this.clipboard.length === 0) return false;

    this.beginTransaction();
    const newSelected = new Set();

    const baseX = (this.clipboard[0].baseX ?? 0) + offsetX;
    const baseY = Math.max(0, (this.clipboard[0].baseY ?? 0) + offsetY);
    const baseZ = (this.clipboard[0].baseZ ?? 0) + offsetZ;

    for (const item of this.clipboard) {
      const nx = baseX + item.dx;
      const ny = baseY + item.dy;
      const nz = baseZ + item.dz;
      this.setVoxelRaw(nx, ny, nz, item.data);
      newSelected.add(keyOf(nx, ny, nz));
    }

    // Actualizar base para pegados sucesivos
    for (const item of this.clipboard) {
      item.baseX = baseX;
      item.baseY = baseY;
      item.baseZ = baseZ;
    }

    this.selectedKeys = newSelected;
    this.commitTransaction();
    this.emit('selection', this.selectedKeys);
    return true;
  }

  paintSelection(data = this.activeBrush) {
    if (this.selectedKeys.size === 0) return false;
    this.beginTransaction();
    for (const k of this.selectedKeys) {
      if (this.voxels.has(k)) {
        const { x, y, z } = parseKey(k);
        this.setVoxelRaw(x, y, z, data);
      }
    }
    this.commitTransaction();
    return true;
  }

  deleteSelection() {
    if (this.selectedKeys.size === 0) return false;
    this.beginTransaction();
    for (const k of Array.from(this.selectedKeys)) {
      const { x, y, z } = parseKey(k);
      this.removeVoxelRaw(x, y, z);
    }
    this.selectedKeys.clear();
    this.commitTransaction();
    this.emit('selection', this.selectedKeys);
    return true;
  }

  clearAll() {
    if (this.voxels.size === 0) return;
    this.beginTransaction();
    for (const k of Array.from(this.voxels.keys())) {
      const before = this.voxels.get(k) || null;
      this.recordChange(k, before, null);
      this.voxels.delete(k);
    }
    this.selectedKeys.clear();
    this.commitTransaction();
    this.emit('selection', this.selectedKeys);
    this.emit('change', { count: 0 });
  }

  getBoundingBox() {
    if (this.voxels.size === 0) {
      return { min: { x: -4, y: 0, z: -4 }, max: { x: 4, y: 4, z: 4 }, center: { x: 0, y: 2, z: 0 } };
    }
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    for (const [key, data] of this.voxels.entries()) {
      let cx = 0, cy = 0.5, cz = 0;
      let sx = 1, sy = 1, sz = 1;

      if (data.position) {
        cx = data.position.x;
        cy = data.position.y;
        cz = data.position.z;
        if (data.size) {
          sx = data.size.x;
          sy = data.size.y;
          sz = data.size.z;
        }
      } else if (key.includes(',')) {
        const p = parseKey(key);
        cx = p.x;
        cy = p.y + 0.5;
        cz = p.z;
      }

      const pMinX = cx - sx / 2;
      const pMaxX = cx + sx / 2;
      const pMinY = cy - sy / 2;
      const pMaxY = cy + sy / 2;
      const pMinZ = cz - sz / 2;
      const pMaxZ = cz + sz / 2;

      if (pMinX < minX) minX = pMinX;
      if (pMinY < minY) minY = pMinY;
      if (pMinZ < minZ) minZ = pMinZ;
      if (pMaxX > maxX) maxX = pMaxX;
      if (pMaxY > maxY) maxY = pMaxY;
      if (pMaxZ > maxZ) maxZ = pMaxZ;
    }

    return {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      center: {
        x: (minX + maxX) / 2,
        y: (minY + maxY) / 2,
        z: (minZ + maxZ) / 2
      }
    };
  }

  // Serialización JSON
  toJSON(projectName = 'proyecto-voxel') {
    const piecesArray = [];
    for (const [key, data] of this.voxels.entries()) {
      let pos = data.position;
      let size = data.size;
      let rot = data.rotation;
      if (!pos && key.includes(',')) {
        const p = parseKey(key);
        pos = { x: p.x, y: p.y + 0.5, z: p.z };
      }
      if (!pos) pos = { x: 0, y: 0.5, z: 0 };
      if (!size) size = { x: 1, y: 1, z: 1 };
      if (!rot) rot = { x: 0, y: 0, z: 0 };

      piecesArray.push({
        id: key,
        shape: data.shape || 'box',
        size: [size.x, size.y, size.z],
        pos: [pos.x, pos.y, pos.z],
        rot: [rot.x, rot.y, rot.z],
        anchor: data.anchor || 'bottom',
        x: Math.round(pos.x),
        y: Math.max(0, Math.round(pos.y - size.y / 2)),
        z: Math.round(pos.z),
        c: data.color,
        m: data.material,
        r: data.roughness,
        mt: data.metalness,
        o: data.opacity,
        e: data.emissive
      });
    }

    return {
      format: 'VOXEL_STUDIO_V2',
      name: projectName,
      updatedAt: new Date().toISOString(),
      palette: this.palette,
      voxels: piecesArray
    };
  }

  fromJSON(payload, recordUndo = false) {
    if (!payload || !Array.isArray(payload.voxels)) {
      throw new Error('Formato de archivo JSON de vóxeles inválido.');
    }

    if (recordUndo) {
      this.beginTransaction();
      for (const k of Array.from(this.voxels.keys())) {
        const before = this.voxels.get(k) || null;
        this.recordChange(k, before, null);
        this.voxels.delete(k);
      }
    } else {
      this.voxels.clear();
      this.undoStack.length = 0;
      this.redoStack.length = 0;
    }

    this.selectedKeys.clear();

    if (Array.isArray(payload.palette) && payload.palette.length >= 6) {
      this.palette = payload.palette.slice(0, 24);
      while (this.palette.length < 24) {
        this.palette.push(DEFAULT_PALETTE[this.palette.length % DEFAULT_PALETTE.length]);
      }
    }

    for (const item of payload.voxels) {
      const matType = item.m || item.material || 'matte';
      const preset = MATERIAL_PRESETS[matType] || MATERIAL_PRESETS.matte;

      let position = null;
      let size = { x: 1, y: 1, z: 1 };
      let rotation = { x: 0, y: 0, z: 0 };
      const shape = item.shape || 'box';
      const anchor = item.anchor || 'bottom';

      if (Array.isArray(item.pos)) {
        position = { x: Number(item.pos[0]) || 0, y: Number(item.pos[1]) || 0, z: Number(item.pos[2]) || 0 };
      } else {
        const x = Number(item.x) || 0;
        const y = Number(item.y) || 0;
        const z = Number(item.z) || 0;
        position = { x, y: y + 0.5, z };
      }

      if (Array.isArray(item.size)) {
        size = {
          x: Math.max(0.02, Number(item.size[0]) || 1),
          y: Math.max(0.02, Number(item.size[1]) || 1),
          z: Math.max(0.02, Number(item.size[2]) || 1)
        };
      }

      if (Array.isArray(item.rot)) {
        rotation = { x: Number(item.rot[0]) || 0, y: Number(item.rot[1]) || 0, z: Number(item.rot[2]) || 0 };
      }

      const id = item.id || (item.pos ? ('p_' + (this.pieceIdCounter++) + '_' + Math.random().toString(36).substr(2, 4)) : keyOf(item.x, item.y, item.z));

      const pieceData = {
        id,
        shape,
        size,
        position,
        rotation,
        anchor,
        color: (item.c || item.color || '#CB4B16').toUpperCase(),
        material: matType,
        roughness: typeof item.r === 'number' ? item.r : preset.roughness,
        metalness: typeof item.mt === 'number' ? item.mt : preset.metalness,
        opacity: typeof item.o === 'number' ? item.o : preset.opacity,
        emissive: typeof item.e === 'number' ? item.e : preset.emissive
      };

      if (recordUndo) {
        this.addPiece(pieceData, true);
      } else {
        this.voxels.set(id, pieceData);
      }
    }

    if (recordUndo) {
      this.commitTransaction();
    } else {
      this.emit('history', { canUndo: false, canRedo: false });
      this.emit('change', { count: this.voxels.size });
    }
    this.emit('selection', this.selectedKeys);
  }

  toVS1(projectName = 'proyecto-voxel') {
    const json = this.toJSON(projectName);
    return VS1Codec.encode(json);
  }

  fromVS1(vs1Text, recordUndo = false) {
    const decoded = VS1Codec.decode(vs1Text, this.palette);
    return this.fromJSON(decoded, recordUndo);
  }
}
