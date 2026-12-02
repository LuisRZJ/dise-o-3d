import * as THREE from 'three';
import { parseKey } from '../core/VoxelStore.js';

const CELL_SIZE = 2.0;

/**
 * Representa una pieza o vóxel con su caja orientada (OBB),
 * geometría real y matriz de transformación inversa para pruebas O(1).
 */
class PieceCollider {
  constructor(data, key) {
    this.key = key;
    this.shape = data.shape || 'box';

    let p = data.position;
    if (!p && key && key.includes(',')) {
      const parsed = parseKey(key);
      p = { x: parsed.x, y: parsed.y + 0.5, z: parsed.z };
    }
    this.pos = {
      x: p ? Number(p.x) || 0 : 0,
      y: p ? Number(p.y) || 0.5 : 0.5,
      z: p ? Number(p.z) || 0 : 0
    };

    const s = data.size || { x: 1, y: 1, z: 1 };
    this.size = {
      x: Math.max(0.02, Number(s.x) || 1),
      y: Math.max(0.02, Number(s.y) || 1),
      z: Math.max(0.02, Number(s.z) || 1)
    };

    const rot = data.rotation || { x: 0, y: 0, z: 0 };
    this.rot = {
      x: Number(rot.x) || 0,
      y: Number(rot.y) || 0,
      z: Number(rot.z) || 0
    };

    // Cuaternión y cuaternión inverso para transformar puntos de mundo a espacio local
    this.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.rot.x, this.rot.y, this.rot.z, 'XYZ'));
    this.invQuat = this.quat.clone().invert();

    // AABB en espacio de mundo para broad-phase ultrarrápido
    const hx = new THREE.Vector3(this.size.x / 2, 0, 0).applyQuaternion(this.quat);
    const hy = new THREE.Vector3(0, this.size.y / 2, 0).applyQuaternion(this.quat);
    const hz = new THREE.Vector3(0, 0, this.size.z / 2).applyQuaternion(this.quat);

    const extX = Math.abs(hx.x) + Math.abs(hy.x) + Math.abs(hz.x);
    const extY = Math.abs(hx.y) + Math.abs(hy.y) + Math.abs(hz.y);
    const extZ = Math.abs(hz.x) + Math.abs(hy.z) + Math.abs(hz.z);

    this.aabbMin = { x: this.pos.x - extX, y: this.pos.y - extY, z: this.pos.z - extZ };
    this.aabbMax = { x: this.pos.x + extX, y: this.pos.y + extY, z: this.pos.z + extZ };

    // Marca si es una caja ortogonal alineada con los ejes (rotaciones de 0 o 90 grados exactos)
    const isOrthogonalRot = (Math.abs(this.rot.x) < 1e-4) && (Math.abs(this.rot.z) < 1e-4) &&
                            (Math.abs(this.rot.y % (Math.PI / 2)) < 1e-4);
    this.isAxisAlignedBox = this.shape === 'box' && isOrthogonalRot;
  }
}

/**
 * Controlador de Juego y Exploración en Primera Persona para VOXEL Studio.
 * Provee físicas continuas y sólidas acorde a la forma geométrica exacta
 * de cada objeto (rampas, escaleras, cilindros, cajas, cuñas, esferas),
 * subida fluida de pendientes, prevención estricta de atravesar paredes
 * y aceleración espacial en cuadrícula O(1) con cero caídas de FPS.
 */
export class PlayerController {
  constructor(sceneManager, store, toolController = null) {
    this.sceneManager = sceneManager;
    this.store = store;
    this.toolController = toolController;

    this.camera = sceneManager.perspCamera;
    this.canvas = sceneManager.canvas;

    this.isActive = false;
    this.isFlying = false;
    this.onGround = false;

    // Dimensiones físicas del avatar
    this.playerRadius = 0.32;
    this.playerHeight = 1.76;
    this.eyeHeight = 1.60;
    this.stepUpHeight = 0.54; // Altura máxima que el jugador puede subir caminando

    // Posición de los pies del jugador y velocidad
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);

    // Orientación de la cámara (ángulos de Euler)
    this.yaw = 0;   // Rotación horizontal en Y
    this.pitch = 0; // Inclinación vertical en X (-85° a +85°)
    this.mouseSensitivity = 0.0022;

    // Parámetros de física de caminata
    this.walkSpeed = 7.0;
    this.gravity = 26.0;
    this.jumpForce = 8.8;

    // Parámetros de física de vuelo
    this.flySpeed = 12.0;
    this.flyClimbSpeed = 8.5;

    // Estado de teclas
    this.keys = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      jump: false,
      crouch: false,
      sprint: false
    };

    // Detección de doble toque de salto para alternar vuelo (< 280 ms)
    this.lastJumpPressTime = 0;

    // Respaldo de cámara y controles para restaurar al salir
    this.savedCameraState = null;

    // Callbacks de interfaz
    this.onModeChange = null;
    this.onExit = null;
    this.onPauseStateChange = null;

    // Acelerador espacial y lista de colisionadores
    this.colliders = [];
    this.spatialGrid = new Map();

    // Vectores reutilizables para evitar recolección de basura por fotograma
    this._tempV = new THREE.Vector3();
    this._tempSurf = new THREE.Vector3();

    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundMouseMove = this.handleMouseMove.bind(this);
    this.boundPointerLockChange = this.handlePointerLockChange.bind(this);
    this.boundUpdate = this.update.bind(this);

    // Reconstruir colisionadores si el modelo en el almacén cambia
    if (this.store && typeof this.store.on === 'function') {
      this.store.on('change', () => {
        if (this.isActive) this.rebuildColliders();
      });
    }

    this.rebuildColliders();
  }

  /**
   * Reconstruye la estructura de colisionadores e indexa espacialmente
   * cada pieza en celdas de cuadrícula para consultas O(1).
   */
  rebuildColliders() {
    this.colliders = [];
    this.spatialGrid = new Map();

    if (!this.store || !this.store.voxels) return;

    let id = 0;
    for (const [key, data] of this.store.voxels.entries()) {
      const col = new PieceCollider(data, key);
      col.id = id++;
      this.colliders.push(col);

      const minCX = Math.floor(col.aabbMin.x / CELL_SIZE);
      const maxCX = Math.floor(col.aabbMax.x / CELL_SIZE);
      const minCY = Math.floor(col.aabbMin.y / CELL_SIZE);
      const maxCY = Math.floor(col.aabbMax.y / CELL_SIZE);
      const minCZ = Math.floor(col.aabbMin.z / CELL_SIZE);
      const maxCZ = Math.floor(col.aabbMax.z / CELL_SIZE);

      for (let cx = minCX; cx <= maxCX; cx++) {
        for (let cy = minCY; cy <= maxCY; cy++) {
          for (let cz = minCZ; cz <= maxCZ; cz++) {
            const k = `${cx},${cy},${cz}`;
            let bucket = this.spatialGrid.get(k);
            if (!bucket) {
              bucket = [];
              this.spatialGrid.set(k, bucket);
            }
            bucket.push(col);
          }
        }
      }
    }
  }

  /**
   * Recupera únicamente las piezas cuyas cajas de colisión se intersectan
   * con la región delimitadora consultada.
   */
  getNearbyColliders(minX, minY, minZ, maxX, maxY, maxZ) {
    if (this.colliders.length === 0) return [];

    const minCX = Math.floor(minX / CELL_SIZE);
    const maxCX = Math.floor(maxX / CELL_SIZE);
    const minCY = Math.floor(minY / CELL_SIZE);
    const maxCY = Math.floor(maxY / CELL_SIZE);
    const minCZ = Math.floor(minZ / CELL_SIZE);
    const maxCZ = Math.floor(maxZ / CELL_SIZE);

    const candidates = [];
    const visited = new Set();

    for (let cx = minCX; cx <= maxCX; cx++) {
      for (let cy = minCY; cy <= maxCY; cy++) {
        for (let cz = minCZ; cz <= maxCZ; cz++) {
          const bucket = this.spatialGrid.get(`${cx},${cy},${cz}`);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              const col = bucket[i];
              if (!visited.has(col.id)) {
                visited.add(col.id);
                if (maxX > col.aabbMin.x && minX < col.aabbMax.x &&
                    maxY > col.aabbMin.y && minY < col.aabbMax.y &&
                    maxZ > col.aabbMin.z && minZ < col.aabbMax.z) {
                  candidates.push(col);
                }
              }
            }
          }
        }
      }
    }
    return candidates;
  }

  /**
   * Evalúa si un punto en coordenadas normalizadas [-0.5, 0.5] se encuentra
   * dentro del volumen sólido de una forma geométrica específica.
   */
  isNormalizedPointSolid(shape, ux, uy, uz) {
    // Fuera de la caja unitaria delimitadora
    if (Math.abs(ux) > 0.5001 || Math.abs(uy) > 0.5001 || Math.abs(uz) > 0.5001) {
      return false;
    }

    switch (shape) {
      case 'box':
        return true;

      case 'wedge':
        // Rampa: cara inclinada de (z = -0.5, y = 0.5) a (z = 0.5, y = -0.5)
        // Sólido cuando uy <= -uz
        return uy <= (-uz + 0.001);

      case 'stairs':
        // Escalera de 2 peldaños:
        // Peldaño inferior (z de 0 a 0.5): altura hasta 0 (mitad)
        // Peldaño superior (z de -0.5 a 0): altura hasta 0.5 (tope)
        if (uz >= 0) {
          return uy <= 0.001;
        } else {
          return uy <= 0.5001;
        }

      case 'cylinder':
        // Sección circular en X-Z con radio 0.5
        return (ux * ux + uz * uz) <= 0.2501;

      case 'cone': {
        // Vértice en y = 0.5, base en y = -0.5
        const r = 0.5 * (0.5 - uy);
        if (r <= 0) return false;
        return (ux * ux + uz * uz) <= (r * r + 0.001);
      }

      case 'sphere':
        return (ux * ux + uy * uy + uz * uz) <= 0.2501;

      case 'pyramid': {
        const w = 0.5 * (0.5 - uy);
        if (w <= 0) return false;
        return Math.abs(ux) <= (w + 0.001) && Math.abs(uz) <= (w + 0.001);
      }

      case 'round_edge': {
        // Borde curvo (cuarto de cilindro convexo en Y-Z con radio 1.0 y centro en -0.5, -0.5)
        const dz = uz + 0.5;
        const dy = uy + 0.5;
        if (dz < -0.001 || dy < -0.001) return false;
        return (dz * dz + dy * dy) <= 1.001;
      }

      case 'round_corner': {
        // Esquina curva (octante esférico en -0.5, -0.5, -0.5 con radio 1.0)
        const dx = ux + 0.5;
        const dy = uy + 0.5;
        const dz = uz + 0.5;
        if (dx < -0.001 || dy < -0.001 || dz < -0.001) return false;
        return (dx * dx + dy * dy + dz * dz) <= 1.001;
      }

      case 'corner_wedge':
        return uy <= (-Math.max(ux, uz) + 0.001);

      case 'inner_wedge':
        return uy <= (-Math.min(ux, uz) + 0.001);

      case 'concave_edge': {
        const dz = 0.5 - uz;
        const dy = 0.5 - uy;
        return (dz * dz + dy * dy) >= 0.999;
      }

      case 'triangle_prism':
        return Math.abs(ux) <= ((0.5 - uz) * 0.577 + 0.001);

      case 'hexagon': {
        const qx = Math.abs(ux);
        const qz = Math.abs(uz);
        return qx <= 0.5001 && (qx * 0.5 + qz * 0.866) <= 0.5001;
      }

      case 'octagon': {
        const ox = Math.abs(ux);
        const oz = Math.abs(uz);
        return ox <= 0.5001 && oz <= 0.5001 && (ox + oz) <= 0.7071;
      }

      case 'torus': {
        const distXZ = Math.sqrt(ux * ux + uz * uz);
        const ringD = distXZ - 0.35;
        return (ringD * ringD + uy * uy) <= (0.15 * 0.15 + 0.001);
      }

      default:
        return true;
    }
  }

  /**
   * Comprueba si un punto en coordenadas de mundo colisiona con un colisionador.
   */
  isPointInsideCollider(col, wx, wy, wz) {
    if (wx < col.aabbMin.x || wx > col.aabbMax.x ||
        wy < col.aabbMin.y || wy > col.aabbMax.y ||
        wz < col.aabbMin.z || wz > col.aabbMax.z) {
      return false;
    }

    if (col.isAxisAlignedBox) {
      return true;
    }

    const lx = wx - col.pos.x;
    const ly = wy - col.pos.y;
    const lz = wz - col.pos.z;

    const v = this._tempV.set(lx, ly, lz).applyQuaternion(col.invQuat);
    const ux = v.x / col.size.x;
    const uy = v.y / col.size.y;
    const uz = v.z / col.size.z;

    return this.isNormalizedPointSolid(col.shape, ux, uy, uz);
  }

  /**
   * Calcula la cota de altura exacta en Y del plano o superficie superior
   * de un colisionador dado en la coordenada horizontal de mundo (wx, wz).
   */
  getColliderSurfaceY(col, wx, wz) {
    if (wx < (col.aabbMin.x - 0.01) || wx > (col.aabbMax.x + 0.01) ||
        wz < (col.aabbMin.z - 0.01) || wz > (col.aabbMax.z + 0.01)) {
      return -Infinity;
    }

    const lx = wx - col.pos.x;
    const lz = wz - col.pos.z;

    const v = this._tempV.set(lx, 0, lz).applyQuaternion(col.invQuat);
    const ux = v.x / col.size.x;
    const uz = v.z / col.size.z;

    if (Math.abs(ux) > 0.5001 || Math.abs(uz) > 0.5001) {
      return -Infinity;
    }

    let uyTop = -Infinity;
    switch (col.shape) {
      case 'box':
        uyTop = 0.5;
        break;

      case 'wedge':
        // Rampa: de z = -0.5 (y = 0.5) a z = 0.5 (y = -0.5)
        uyTop = -uz;
        break;

      case 'stairs':
        uyTop = uz >= 0 ? 0.0 : 0.5;
        break;

      case 'cylinder':
        if (ux * ux + uz * uz <= 0.2501) uyTop = 0.5;
        break;

      case 'sphere': {
        const d2 = ux * ux + uz * uz;
        if (d2 <= 0.2501) uyTop = Math.sqrt(Math.max(0, 0.25 - d2));
        break;
      }

      case 'cone': {
        const dist = Math.sqrt(ux * ux + uz * uz);
        if (dist <= 0.5001) uyTop = 0.5 - 2.0 * dist;
        break;
      }

      case 'pyramid': {
        const maxDist = Math.max(Math.abs(ux), Math.abs(uz));
        if (maxDist <= 0.5001) uyTop = 0.5 - 2.0 * maxDist;
        break;
      }

      case 'round_edge': {
        const dz = uz + 0.5;
        if (dz >= -0.001 && dz <= 1.001) {
          uyTop = -0.5 + Math.sqrt(Math.max(0, 1.0 - dz * dz));
        }
        break;
      }

      case 'corner_wedge':
        uyTop = -Math.max(ux, uz);
        break;

      case 'inner_wedge':
        uyTop = -Math.min(ux, uz);
        break;

      case 'triangle_prism':
        if (Math.abs(ux) <= ((0.5 - uz) * 0.577 + 0.001)) uyTop = 0.5;
        break;

      case 'hexagon': {
        const qx = Math.abs(ux);
        const qz = Math.abs(uz);
        if (qx <= 0.5001 && (qx * 0.5 + qz * 0.866) <= 0.5001) uyTop = 0.5;
        break;
      }

      case 'octagon': {
        const ox = Math.abs(ux);
        const oz = Math.abs(uz);
        if (ox <= 0.5001 && oz <= 0.5001 && (ox + oz) <= 0.7071) uyTop = 0.5;
        break;
      }

      default:
        uyTop = 0.5;
        break;
    }

    if (uyTop === -Infinity) return -Infinity;

    const localY = uyTop * col.size.y;
    const surfW = this._tempSurf.set(v.x, localY, v.z).applyQuaternion(col.quat);
    return col.pos.y + surfW.y;
  }

  /**
   * Obtiene la cota máxima del suelo sólido inmediatamente debajo del avatar
   * en la coordenada horizontal (wx, wz), considerando la baseplate Y=0 y
   * las superficies de cualquier objeto cercano.
   */
  getGroundHeight(wx, wz, currentY) {
    let groundY = 0; // Plano base universal Y = 0

    const queryMargin = this.playerRadius;
    const checkMinY = 0;
    const checkMaxY = currentY + this.stepUpHeight + 0.2;

    const nearby = this.getNearbyColliders(
      wx - queryMargin, checkMinY, wz - queryMargin,
      wx + queryMargin, checkMaxY, wz + queryMargin
    );

    if (nearby.length === 0) return groundY;

    // Puntos de muestra dentro de la huella del jugador (centro y 4 puntos perimetrales)
    const offsets = [
      { x: 0, z: 0 },
      { x: this.playerRadius * 0.55, z: 0 },
      { x: -this.playerRadius * 0.55, z: 0 },
      { x: 0, z: this.playerRadius * 0.55 },
      { x: 0, z: -this.playerRadius * 0.55 }
    ];

    for (let i = 0; i < nearby.length; i++) {
      const col = nearby[i];
      for (let j = 0; j < offsets.length; j++) {
        const sx = wx + offsets[j].x;
        const sz = wz + offsets[j].z;
        const surfY = this.getColliderSurfaceY(col, sx, sz);
        if (surfY > -Infinity && surfY <= checkMaxY) {
          if (surfY > groundY) {
            groundY = surfY;
          }
        }
      }
    }

    return groundY;
  }

  /**
   * Comprueba si el volumen tridimensional del cilindro del avatar colisiona
   * con cualquier pieza de la escena o con el plano inferior Y < 0.
   */
  collidesWithScene(minX, minY, minZ, maxX, maxY, maxZ) {
    if (minY < -1e-4) return true;

    const nearby = this.getNearbyColliders(minX, minY, minZ, maxX, maxY, maxZ);
    if (nearby.length === 0) return false;

    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const r = (maxX - minX) / 2;

    // Pruebas rápidas AABB directas para cajas ortogonales
    for (let i = 0; i < nearby.length; i++) {
      const col = nearby[i];
      if (col.isAxisAlignedBox) {
        if (maxX > col.aabbMin.x && minX < col.aabbMax.x &&
            maxY > col.aabbMin.y && minY < col.aabbMax.y &&
            maxZ > col.aabbMin.z && minZ < col.aabbMax.z) {
          return true;
        }
      }
    }

    // Pruebas de muestra volumétrica para formas complejas, curvas o rotadas
    const ySamples = [
      minY + 0.12,
      minY + 0.60,
      minY + 1.20,
      maxY - 0.10
    ];

    const perimeter = [
      { x: 0, z: 0 },
      { x: r * 0.88, z: 0 },
      { x: -r * 0.88, z: 0 },
      { x: 0, z: r * 0.88 },
      { x: 0, z: -r * 0.88 },
      { x: r * 0.62, z: r * 0.62 },
      { x: -r * 0.62, z: r * 0.62 },
      { x: r * 0.62, z: -r * 0.62 },
      { x: -r * 0.62, z: -r * 0.62 }
    ];

    for (let i = 0; i < nearby.length; i++) {
      const col = nearby[i];
      for (let j = 0; j < ySamples.length; j++) {
        const py = ySamples[j];
        if (py < col.aabbMin.y || py > col.aabbMax.y) continue;

        for (let k = 0; k < perimeter.length; k++) {
          const px = cx + perimeter[k].x;
          const pz = cz + perimeter[k].z;
          if (this.isPointInsideCollider(col, px, py, pz)) {
            return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Determina la posición óptima de aparición del jugador en el mundo.
   */
  getSpawnPosition() {
    this.rebuildColliders();
    const bounds = this.store.getBoundingBox();
    const cx = Math.round(bounds.center.x || 0);
    const cz = Math.round(bounds.center.z || 0);

    let highestY = this.getGroundHeight(cx, cz, bounds.max.y + 2);

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const sy = this.getGroundHeight(cx + dx, cz + dz, bounds.max.y + 2);
        if (sy > highestY) {
          highestY = sy;
        }
      }
    }

    return new THREE.Vector3(cx, Math.max(0, highestY), cz);
  }

  /**
   * Inicia el Modo Jugar y configura el avatar y la vista en primera persona.
   */
  enter() {
    if (this.isActive) return;
    this.isActive = true;
    this.isFlying = false;
    this.velocity.set(0, 0, 0);
    for (const key of Object.keys(this.keys)) this.keys[key] = false;

    this.rebuildColliders();

    // 1. Respaldar estado de controles de edición y cámara
    this.savedCameraState = {
      position: this.camera.position.clone(),
      target: this.sceneManager.controls.target.clone(),
      controlsEnabled: this.sceneManager.controls.enabled,
      mode: this.sceneManager.mode
    };

    // Desactivar controles orbitales y suspender herramientas de dibujo
    this.sceneManager.controls.enabled = false;
    if (this.toolController) {
      this.toolController.isSuspended = true;
    }

    // 2. Establecer posición inicial del avatar
    const spawnPos = this.getSpawnPosition();
    this.position.copy(spawnPos);

    // Orientar la cámara hacia el centro del mundo
    const lookTarget = this.savedCameraState.target || new THREE.Vector3(0, 2, 0);
    const lookDir = lookTarget.clone().sub(new THREE.Vector3(spawnPos.x, spawnPos.y + this.eyeHeight, spawnPos.z));
    if (lookDir.lengthSq() > 0.1) {
      this.yaw = Math.atan2(-lookDir.x, -lookDir.z);
      const horizontalDist = Math.sqrt(lookDir.x * lookDir.x + lookDir.z * lookDir.z);
      this.pitch = Math.max(-1.45, Math.min(1.45, Math.atan2(lookDir.y, horizontalDist)));
    } else {
      this.yaw = 0;
      this.pitch = 0;
    }

    this.updateCameraTransform();

    // 3. Registrar eventos
    window.addEventListener('keydown', this.boundKeyDown, { capture: true });
    window.addEventListener('keyup', this.boundKeyUp, { capture: true });
    document.addEventListener('pointerlockchange', this.boundPointerLockChange);
    document.addEventListener('pointerlockerror', this.boundPointerLockChange);

    // 4. Activar clase global en body
    document.body.classList.add('play-mode-active');

    // Solicitar Pointer Lock
    this.sceneManager.setFrameUpdate(this.boundUpdate);
    this.requestPointerLock();

    if (this.onModeChange) this.onModeChange(this.isFlying);
    if (this.onPauseStateChange) this.onPauseStateChange(false);
  }

  /**
   * Finaliza el Modo Jugar y restaura el entorno de edición.
   */
  exit() {
    if (!this.isActive) return;
    this.isActive = false;
    this.sceneManager.setFrameUpdate(null);

    // 1. Liberar eventos
    window.removeEventListener('keydown', this.boundKeyDown, { capture: true });
    window.removeEventListener('keyup', this.boundKeyUp, { capture: true });
    document.removeEventListener('pointerlockchange', this.boundPointerLockChange);
    document.removeEventListener('pointerlockerror', this.boundPointerLockChange);
    window.removeEventListener('mousemove', this.boundMouseMove);

    // Liberar pointer lock si está activo
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch (err) {
        // Ignorar
      }
    }

    // 2. Quitar clase de body
    document.body.classList.remove('play-mode-active');

    // 3. Reactivar herramientas de edición y OrbitControls
    if (this.toolController) {
      this.toolController.isSuspended = false;
    }

    if (this.savedCameraState) {
      this.camera.position.copy(this.savedCameraState.position);
      this.sceneManager.controls.target.copy(this.savedCameraState.target);
      this.sceneManager.controls.enabled = this.savedCameraState.controlsEnabled;
      this.sceneManager.controls.update();
    }

    if (this.onPauseStateChange) this.onPauseStateChange(false);
    if (this.onExit) this.onExit();
  }

  requestPointerLock() {
    try {
      this.canvas.requestPointerLock?.();
    } catch (err) {
      console.warn('Pointer lock request error:', err);
    }
  }

  handlePointerLockChange() {
    if (!this.isActive) return;
    const isLocked = document.pointerLockElement === this.canvas;
    this.sceneManager.setFrameUpdate(isLocked ? this.boundUpdate : null);
    if (isLocked) {
      window.addEventListener('mousemove', this.boundMouseMove);
      if (this.onPauseStateChange) this.onPauseStateChange(false);
    } else {
      window.removeEventListener('mousemove', this.boundMouseMove);
      for (const key of Object.keys(this.keys)) this.keys[key] = false;
      if (this.isActive && this.onPauseStateChange) {
        this.onPauseStateChange(true);
      }
    }
  }

  handleMouseMove(e) {
    if (!this.isActive) return;
    const dx = e.movementX || 0;
    const dy = e.movementY || 0;

    this.yaw -= dx * this.mouseSensitivity;
    this.pitch -= dy * this.mouseSensitivity;

    // Limitar inclinación vertical (-85° a +85° en radianes)
    const maxPitch = 1.48;
    this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));

    this.updateCameraTransform();
  }

  handleKeyDown(e) {
    if (!this.isActive) return;

    // Salir del modo de juego al presionar Escape
    if (e.code === 'Escape' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.exit();
      return;
    }

    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keys.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.keys.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.keys.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.keys.right = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.keys.crouch = true;
        break;
      case 'Space': {
        e.preventDefault();
        const now = performance.now();
        // Detección de doble toque de barra espaciadora (< 280 ms)
        if (now - this.lastJumpPressTime < 280) {
          this.toggleFlight();
          this.lastJumpPressTime = 0;
        } else {
          this.lastJumpPressTime = now;
        }
        this.keys.jump = true;
        break;
      }
      default:
        break;
    }
  }

  handleKeyUp(e) {
    if (!this.isActive) return;

    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.keys.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.keys.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.keys.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.keys.right = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.keys.crouch = false;
        break;
      case 'Space':
        this.keys.jump = false;
        break;
      default:
        break;
    }
  }

  toggleFlight() {
    this.isFlying = !this.isFlying;
    this.velocity.y = 0;
    if (this.onModeChange) this.onModeChange(this.isFlying);
  }

  /**
   * Actualización física del jugador en cada fotograma del bucle de animación.
   */
  update(deltaTime) {
    if (!this.isActive) return;

    const dt = Math.min(0.05, Math.max(0.001, deltaTime));

    // Vectores direccionales horizontales relativos a la rotación Yaw
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).normalize();

    const wishDir = new THREE.Vector3(0, 0, 0);
    if (this.keys.forward) wishDir.add(forward);
    if (this.keys.backward) wishDir.sub(forward);
    if (this.keys.right) wishDir.add(right);
    if (this.keys.left) wishDir.sub(right);

    if (wishDir.lengthSq() > 0.001) {
      wishDir.normalize();
    }

    if (this.isFlying) {
      // ---------------- MODO VUELO ----------------
      const targetSpeed = this.flySpeed;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * targetSpeed, 12 * dt);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * targetSpeed, 12 * dt);

      let verticalWish = 0;
      if (this.keys.jump) verticalWish += 1;
      if (this.keys.crouch) verticalWish -= 1;
      this.velocity.y = THREE.MathUtils.lerp(this.velocity.y, verticalWish * this.flyClimbSpeed, 12 * dt);

      this.moveWithCollision(this.velocity.x * dt, this.velocity.y * dt, this.velocity.z * dt);
    } else {
      // ---------------- MODO CAMINATA ----------------
      const targetSpeed = this.walkSpeed;
      const accel = this.onGround ? 16 : 5;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * targetSpeed, accel * dt);
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * targetSpeed, accel * dt);

      // Salto
      if (this.onGround && this.keys.jump) {
        this.velocity.y = this.jumpForce;
        this.onGround = false;
      }

      // Aplicar gravedad
      this.velocity.y -= this.gravity * dt;
      if (this.velocity.y < -35.0) this.velocity.y = -35.0; // Velocidad terminal

      this.moveWithCollision(this.velocity.x * dt, this.velocity.y * dt, this.velocity.z * dt);
    }

    this.updateCameraTransform();
  }

  /**
   * Mueve al jugador aplicando resolución separada por ejes (X, Z y luego Y),
   * subida y bajada fluida de rampas y escalones (step-up y slope-snap)
   * y deslizamiento continuo sin penetración de paredes ni sólidos.
   */
  moveWithCollision(dx, dy, dz) {
    const r = this.playerRadius;
    const h = this.playerHeight;

    // --- Movimiento horizontal en X ---
    if (Math.abs(dx) > 1e-6) {
      const nextX = this.position.x + dx;
      if (!this.collidesWithScene(nextX - r, this.position.y, this.position.z - r, nextX + r, this.position.y + h, this.position.z + r)) {
        this.position.x = nextX;
      } else {
        // Intentar paso automático de escalón o rampa (Step-Up)
        if (this.onGround && !this.isFlying) {
          const groundY = this.getGroundHeight(nextX, this.position.z, this.position.y);
          const rise = groundY - this.position.y;
          if (rise > 0 && rise <= this.stepUpHeight) {
            if (!this.collidesWithScene(nextX - r, groundY, this.position.z - r, nextX + r, groundY + h, this.position.z + r)) {
              this.position.x = nextX;
              this.position.y = groundY;
            } else {
              this.velocity.x = 0;
            }
          } else {
            this.velocity.x = 0;
          }
        } else {
          this.velocity.x = 0;
        }
      }
    }

    // --- Movimiento horizontal en Z ---
    if (Math.abs(dz) > 1e-6) {
      const nextZ = this.position.z + dz;
      if (!this.collidesWithScene(this.position.x - r, this.position.y, nextZ - r, this.position.x + r, this.position.y + h, nextZ + r)) {
        this.position.z = nextZ;
      } else {
        // Intentar paso automático de escalón o rampa (Step-Up)
        if (this.onGround && !this.isFlying) {
          const groundY = this.getGroundHeight(this.position.x, nextZ, this.position.y);
          const rise = groundY - this.position.y;
          if (rise > 0 && rise <= this.stepUpHeight) {
            if (!this.collidesWithScene(this.position.x - r, groundY, nextZ - r, this.position.x + r, groundY + h, nextZ + r)) {
              this.position.z = nextZ;
              this.position.y = groundY;
            } else {
              this.velocity.z = 0;
            }
          } else {
            this.velocity.z = 0;
          }
        } else {
          this.velocity.z = 0;
        }
      }
    }

    // --- Ajuste de suelo en caminata / bajada suave de rampas y pendientes ---
    if (this.onGround && !this.isFlying && Math.abs(this.velocity.y) < 1.0) {
      const curGroundY = this.getGroundHeight(this.position.x, this.position.z, this.position.y);
      if (curGroundY <= this.position.y && (this.position.y - curGroundY) <= this.stepUpHeight) {
        this.position.y = curGroundY;
        this.velocity.y = 0;
      }
    }

    // --- Movimiento vertical en Y (gravedad, salto, vuelo) ---
    this.onGround = false;
    if (Math.abs(dy) > 1e-6) {
      const nextY = this.position.y + dy;
      if (!this.collidesWithScene(this.position.x - r, nextY, this.position.z - r, this.position.x + r, nextY + h, this.position.z + r)) {
        this.position.y = nextY;
      } else {
        if (dy < 0) {
          // Tocó suelo o superficie superior
          const groundY = this.getGroundHeight(this.position.x, this.position.z, this.position.y);
          this.position.y = Math.max(groundY, Math.max(0, Math.floor(this.position.y)));
          this.onGround = true;
        } else {
          // Golpeó el techo
          this.velocity.y = 0;
        }
        this.velocity.y = 0;
      }
    }

    // Comprobación adicional de suelo si dy == 0
    if (!this.isFlying && !this.onGround) {
      const groundY = this.getGroundHeight(this.position.x, this.position.z, this.position.y);
      if (Math.abs(this.position.y - groundY) < 0.05) {
        this.position.y = groundY;
        this.onGround = true;
        this.velocity.y = 0;
      }
    }

    // Salvaguarda: el avatar nunca cae por debajo de la cota 0 del suelo
    if (this.position.y < 0) {
      this.position.y = 0;
      this.velocity.y = 0;
      this.onGround = true;
    }
  }

  /**
   * Sincroniza la posición y orientación de la cámara activa de Three.js
   * con la posición de los ojos del avatar.
   */
  updateCameraTransform() {
    this.camera.position.set(
      this.position.x,
      this.position.y + this.eyeHeight,
      this.position.z
    );

    const euler = new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);

    const forwardVec = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.sceneManager.controls.target.copy(this.camera.position).add(forwardVec.multiplyScalar(10));
  }
}
