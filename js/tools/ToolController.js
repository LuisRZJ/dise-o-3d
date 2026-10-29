import * as THREE from 'three';

export const TOOL_METADATA = {
  attach: { name: 'VÓXEL (B)', cursor: 'crosshair' },
  line: { name: 'LÍNEA 3D (L)', cursor: 'crosshair' },
  box: { name: 'CAJA 3D (U)', cursor: 'crosshair' },
  sphere: { name: 'ESFERA 3D (O)', cursor: 'crosshair' },
  face: { name: 'EXTRUSIÓN CARA (F)', cursor: 'ns-resize' },
  paint: { name: 'PINTAR (V)', cursor: 'pointer' },
  fill: { name: 'CUBETA 3D (Q)', cursor: 'pointer' },
  erase: { name: 'BORRAR (E)', cursor: 'cell' },
  pick: { name: 'GOTERO (I)', cursor: 'copy' },
  select: { name: 'SELECCIÓN 3D (S)', cursor: 'crosshair' },
  ai: { name: 'AGENTE IA (A)', cursor: 'default' }
};

export class ToolController {
  constructor(sceneManager, store, meshBuilder, callbacks = {}) {
    this.sceneManager = sceneManager;
    this.canvas = sceneManager.canvas;
    this.store = store;
    this.meshBuilder = meshBuilder;
    this.callbacks = callbacks;

    this.activeTool = 'attach';
    this.shapeOp = 'add'; // 'add' | 'sub' | 'paint'

    this.raycaster = new THREE.Raycaster();
    this.mouseNDC = new THREE.Vector2();
    this.dragPlane = new THREE.Plane();
    this.planeIntersect = new THREE.Vector3();

    // Estado interactivo
    this.isSuspended = false;
    this.isDragging = false;
    this.dragStartScreen = { x: 0, y: 0 };
    this.startHit = null;
    this.currentHit = null;
    this.boxPlaneMode = 'auto'; // 'auto' | 'horizontal' | 'wall'
    this.extraThickness = 0;
    this.extraHeightY = 0;
    this.activeDragPlane = null;
    this.lastStrokeKey = null;

    // Estado específico para Extrusión de Cara (Face Tool)
    this.faceBaseCoords = [];
    this.faceNormal = null;
    this.faceExtrudeStep = 0;

    this.bindEvents();
  }

  setTool(toolName) {
    if (!TOOL_METADATA[toolName]) return;
    this.activeTool = toolName;
    this.cancelDrag();
    this.canvas.style.cursor = TOOL_METADATA[toolName].cursor;
    if (this.callbacks.onToolChange) {
      this.callbacks.onToolChange(toolName, TOOL_METADATA[toolName]);
    }
  }

  setShapeOp(op) {
    if (['add', 'sub', 'paint'].includes(op)) {
      this.shapeOp = op;
      if (this.callbacks.onShapeOpChange) {
        this.callbacks.onShapeOpChange(op);
      }
    }
  }

  setBoxPlaneMode(mode) {
    if (['auto', 'horizontal', 'wall'].includes(mode)) {
      this.boxPlaneMode = mode;
      if (this.callbacks.onBoxPlaneModeChange) {
        this.callbacks.onBoxPlaneModeChange(mode);
      }
    }
  }

  updateMouseNDC(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.mouseNDC.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.mouseNDC.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  }

  performRaycast(event) {
    this.updateMouseNDC(event);
    this.raycaster.setFromCamera(this.mouseNDC, this.sceneManager.activeCamera);

    const targets = this.meshBuilder.getRaycastTargets();
    const intersects = this.raycaster.intersectObjects(targets, false);

    if (intersects.length === 0) return null;

    const hit = intersects[0];
    // Caso 1: Impacto contra una pieza / vóxel existente en InstancedMesh
    if (hit.instanceId !== undefined && (hit.object.userData.coords || hit.object.userData.items)) {
      const coordData = (hit.object.userData.items && hit.object.userData.items[hit.instanceId]) ||
                        (hit.object.userData.coords && hit.object.userData.coords[hit.instanceId]);
      if (!coordData) return null;

      const normal = hit.face ? hit.face.normal.clone() : new THREE.Vector3(0, 1, 0);
      normal.transformDirection(hit.object.matrixWorld);

      // Normal limpia ortogonal / polar
      const nx = Math.abs(normal.x) > 0.55 ? Math.sign(normal.x) : 0;
      const ny = Math.abs(normal.y) > 0.55 ? Math.sign(normal.y) : (nx === 0 && Math.abs(normal.z) < 0.55 ? 1 : 0);
      const nz = Math.abs(normal.z) > 0.55 ? Math.sign(normal.z) : 0;
      const cleanNormal = { x: Math.round(nx), y: Math.round(ny), z: Math.round(nz) };

      const pieceRef = coordData.piece || coordData;
      const vx = coordData.x;
      const vy = coordData.y;
      const vz = coordData.z;

      const adjacent = {
        x: vx + cleanNormal.x,
        y: vy + cleanNormal.y,
        z: vz + cleanNormal.z
      };

      return {
        isGround: false,
        voxel: { x: vx, y: vy, z: vz },
        piece: pieceRef,
        key: coordData.key || coordData.id,
        adjacent,
        normal: cleanNormal,
        point: hit.point
      };
    }

    // Caso 2: Impacto contra el plano base (y = 0)
    const gx = Math.round(hit.point.x);
    const gz = Math.round(hit.point.z);
    return {
      isGround: true,
      voxel: null,
      piece: null,
      key: null,
      adjacent: { x: gx, y: 0, z: gz },
      normal: { x: 0, y: 1, z: 0 },
      point: hit.point
    };
  }

  // Proyección universal sobre un plano tridimensional (horizontal, vertical o con cota fija)
  projectOnPlane(event, planeNormal, planePoint) {
    this.updateMouseNDC(event);
    this.raycaster.setFromCamera(this.mouseNDC, this.sceneManager.activeCamera);

    const normal = new THREE.Vector3(planeNormal.x, planeNormal.y, planeNormal.z).normalize();
    if (normal.lengthSq() < 0.001) normal.set(0, 1, 0);

    const dot = this.raycaster.ray.direction.dot(normal);
    // Ángulo rasante: el rayo es casi paralelo al plano, no proyectar para evitar coordenadas astronómicas
    if (Math.abs(dot) < 0.04) {
      return null;
    }

    const point = new THREE.Vector3(planePoint.x, planePoint.y, planePoint.z);
    this.dragPlane.setFromNormalAndCoplanarPoint(normal, point);

    if (this.raycaster.ray.intersectPlane(this.dragPlane, this.planeIntersect)) {
      // Acotar a 160 bloques del inicio para prevenir overflow involuntario
      const dist = this.planeIntersect.distanceTo(point);
      if (dist > 160) {
        const dir = this.planeIntersect.clone().sub(point).normalize();
        this.planeIntersect.copy(point).addScaledVector(dir, 160);
      }
      return {
        x: Math.round(this.planeIntersect.x),
        y: Math.max(0, Math.round(this.planeIntersect.y)),
        z: Math.round(this.planeIntersect.z)
      };
    }
    return null;
  }

  // Proyectar el ratón sobre un plano horizontal a una altura Y determinada durante un arrastre
  projectOnHorizontalPlane(event, planeY) {
    return this.projectOnPlane(event, { x: 0, y: 1, z: 0 }, { x: 0, y: planeY, z: 0 });
  }

  bindEvents() {
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.canvas.addEventListener('dblclick', (e) => this.onDoubleClick(e));
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.isDragging && ['box', 'line', 'sphere', 'select'].includes(this.activeTool)) {
          e.preventDefault();
          e.stopPropagation();
          const delta = e.deltaY < 0 ? 1 : -1;
          this.extraThickness = Math.max(-24, Math.min(48, this.extraThickness + delta));
          this.extraHeightY = this.extraThickness;
          this.refreshDragPreview(e);
        }
      },
      { passive: false, capture: true }
    );
  }

  onDoubleClick(event) {
    if (this.isSuspended || event.button !== 0) return;
    const hit = this.performRaycast(event);
    if (hit && hit.voxel) {
      // Doble clic selecciona toda la pieza 3D conectada
      this.store.selectConnectedStructure(hit.voxel.x, hit.voxel.y, hit.voxel.z, event.shiftKey);
      this.meshBuilder.rebuildSelectionOverlay();
      if (this.callbacks.onToast) {
        this.callbacks.onToast(`Pieza seleccionada (${this.store.selectedKeys.size} bloques)`);
      }
    }
  }

  onPointerDown(event) {
    // Solo botón izquierdo dispara herramientas (clic derecho/medio son de OrbitControls)
    if (this.isSuspended || event.button !== 0) return;

    const hit = this.performRaycast(event);
    if (!hit) return;

    // Atajo universal: Alt + Clic Izquierdo = Gotero inmediato
    if (event.altKey) {
      this.sampleVoxel(hit);
      return;
    }

    // Atajo universal en modo Vóxel: Shift + Clic Izquierdo = Borrar rápido
    const effectiveTool =
      this.activeTool === 'attach' && event.shiftKey ? 'erase' : this.activeTool;

    this.isDragging = true;
    this. effectiveDragTool = effectiveTool;
    this.dragStartScreen = { x: event.clientX, y: event.clientY };
    this.startHit = hit;
    this.currentHit = hit;
    this.extraThickness = 0;
    this.extraHeightY = 0;
    this.activeDragPlane = null;
    this.lastStrokeKey = null;

    if (effectiveTool === 'pick') {
      this.sampleVoxel(hit);
      this.isDragging = false;
      return;
    }

    if (effectiveTool === 'fill') {
      if (hit.voxel) {
        const painted = this.store.floodFill(hit.voxel.x, hit.voxel.y, hit.voxel.z);
        this.meshBuilder.rebuild();
        if (this.callbacks.onToast && painted > 0) {
          this.callbacks.onToast(`Cubeta: ${painted} vóxeles pintados`);
        }
      }
      this.isDragging = false;
      return;
    }

    if (effectiveTool === 'ai') {
      this.isDragging = false;
      return;
    }

    if (effectiveTool === 'attach') {
      const placement = this.computePiecePlacement(hit);
      if (placement) {
        this.store.beginTransaction();
        this.store.addPieceWithSymmetry({
          shape: placement.shape,
          size: placement.size,
          position: placement.position,
          rotation: placement.rotation,
          anchor: placement.anchor,
          ...this.store.activeBrush
        }, true);
        this.meshBuilder.rebuild();
        this.lastStrokeKey = `${placement.position.x.toFixed(2)},${placement.position.y.toFixed(2)},${placement.position.z.toFixed(2)}`;
        this.lastPlacedPos = { ...placement.position };
      }
      return;
    }

    if (effectiveTool === 'erase') {
      this.store.beginTransaction();
      if (hit.key) {
        this.store.removePiece(hit.key, true);
        this.meshBuilder.rebuild();
        this.lastStrokeKey = hit.key;
      } else if (hit.voxel) {
        this.store.removeVoxelWithSymmetry(hit.voxel.x, hit.voxel.y, hit.voxel.z, true);
        this.meshBuilder.rebuild();
        this.lastStrokeKey = `${hit.voxel.x},${hit.voxel.y},${hit.voxel.z}`;
      }
      return;
    }

    if (effectiveTool === 'paint') {
      this.store.beginTransaction();
      if (hit.key) {
        this.store.paintPiece(hit.key, this.store.activeBrush, true);
        this.meshBuilder.rebuild();
        this.lastStrokeKey = hit.key;
      } else if (hit.voxel) {
        this.store.paintVoxelWithSymmetry(hit.voxel.x, hit.voxel.y, hit.voxel.z, this.store.activeBrush, true);
        this.meshBuilder.rebuild();
        this.lastStrokeKey = `${hit.voxel.x},${hit.voxel.y},${hit.voxel.z}`;
      }
      return;
    }

    if (effectiveTool === 'face') {
      if (!hit.voxel) {
        this.isDragging = false;
        return;
      }
      this.faceNormal = hit.normal;
      this.faceBaseCoords = this.store.getCoplanarConnectedFace(
        hit.voxel.x,
        hit.voxel.y,
        hit.voxel.z,
        hit.normal
      );
      this.faceExtrudeStep = 1; // Al hacer clic comienza proponiendo +1 capa
      this.refreshDragPreview(event);
      return;
    }

    // Herramientas volumétricas (line, box, sphere, select)
    this.refreshDragPreview(event);
  }

  onPointerMove(event) {
    if (this.isSuspended) return;
    const hit = this.performRaycast(event);

    if (hit) {
      const displayCoord =
        this.activeTool === 'erase' || this.activeTool === 'paint' || this.activeTool === 'pick' || this.activeTool === 'fill'
          ? hit.voxel || hit.adjacent
          : hit.adjacent;
      if (this.callbacks.onCursorMove && displayCoord) {
        this.callbacks.onCursorMove(displayCoord);
      }
    }

    if (!this.isDragging) {
      this.updateHoverPreview(hit, event);
      return;
    }

    const tool = this.effectiveDragTool || this.activeTool;

    if (tool === 'attach') {
      // Umbral contra micro-movimientos involuntarios del ratón / clic estático
      const screenDist = Math.hypot(
        event.clientX - this.dragStartScreen.x,
        event.clientY - this.dragStartScreen.y
      );
      if (screenDist < 12) {
        return;
      }

      if (hit) {
        const placement = this.computePiecePlacement(hit);
        if (placement) {
          const k = `${placement.position.x.toFixed(2)},${placement.position.y.toFixed(2)},${placement.position.z.toFixed(2)}`;
          const snapStep = this.store.activePieceConfig.snapGrid || 0.5;
          const minStep = Math.max(0.25, snapStep);
          const dist = this.lastPlacedPos
            ? Math.hypot(
                placement.position.x - this.lastPlacedPos.x,
                placement.position.y - this.lastPlacedPos.y,
                placement.position.z - this.lastPlacedPos.z
              )
            : Infinity;

          if (k !== this.lastStrokeKey && dist >= minStep * 0.8) {
            this.store.addPieceWithSymmetry({
              shape: placement.shape,
              size: placement.size,
              position: placement.position,
              rotation: placement.rotation,
              anchor: placement.anchor,
              ...this.store.activeBrush
            }, true);
            this.meshBuilder.rebuild();
            this.lastStrokeKey = k;
            this.lastPlacedPos = { ...placement.position };
          }
        }
      }
      return;
    }

    if (tool === 'erase') {
      if (hit) {
        const k = hit.key || (hit.voxel ? `${hit.voxel.x},${hit.voxel.y},${hit.voxel.z}` : null);
        if (k && k !== this.lastStrokeKey) {
          if (hit.key) {
            this.store.removePiece(hit.key, true);
          } else if (hit.voxel) {
            this.store.removeVoxelWithSymmetry(hit.voxel.x, hit.voxel.y, hit.voxel.z, true);
          }
          this.meshBuilder.rebuild();
          this.lastStrokeKey = k;
        }
      }
      return;
    }

    if (tool === 'paint') {
      if (hit) {
        const k = hit.key || (hit.voxel ? `${hit.voxel.x},${hit.voxel.y},${hit.voxel.z}` : null);
        if (k && k !== this.lastStrokeKey) {
          if (hit.key) {
            this.store.paintPiece(hit.key, this.store.activeBrush, true);
          } else if (hit.voxel) {
            this.store.paintVoxelWithSymmetry(hit.voxel.x, hit.voxel.y, hit.voxel.z, this.store.activeBrush, true);
          }
          this.meshBuilder.rebuild();
          this.lastStrokeKey = k;
        }
      }
      return;
    }

    if (tool === 'face') {
      const dyScreen = this.dragStartScreen.y - event.clientY;
      const dxScreen = event.clientX - this.dragStartScreen.x;
      const deltaPixels = Math.abs(dyScreen) >= Math.abs(dxScreen) ? dyScreen : dxScreen;
      const steps = Math.round(deltaPixels / 22);
      this.faceExtrudeStep = steps === 0 ? 1 : Math.max(-16, Math.min(24, steps));
      this.refreshDragPreview(event);
      return;
    }

    // Para line, box, sphere, select
    if (hit) {
      this.currentHit = hit;
    }
    this.refreshDragPreview(event);
  }

  onPointerUp(event) {
    if (this.isSuspended || !this.isDragging || event.button !== 0) return;

    const tool = this.effectiveDragTool || this.activeTool;

    if (tool === 'attach' || tool === 'erase' || tool === 'paint') {
      this.store.commitTransaction();
      this.cancelDrag();
      return;
    }

    const previewCoords = this.computeDragShapeCoords(event);

    if (tool === 'face') {
      if (this.faceBaseCoords.length > 0 && this.faceExtrudeStep !== 0) {
        this.store.beginTransaction();
        if (this.faceExtrudeStep > 0) {
          for (const c of previewCoords) {
            if (c.y >= 0) {
              this.store.setVoxelWithSymmetry(c.x, c.y, c.z, this.store.activeBrush, false);
            }
          }
        } else {
          for (const c of previewCoords) {
            this.store.removeVoxelWithSymmetry(c.x, c.y, c.z, false);
          }
        }
        this.store.commitTransaction();
        this.meshBuilder.rebuild();
      }
    } else if (tool === 'line' || tool === 'box' || tool === 'sphere') {
      if (previewCoords.length > 0) {
        this.store.beginTransaction();
        for (const c of previewCoords) {
          if (c.y < 0) continue;
          if (this.shapeOp === 'add') {
            this.store.setVoxelWithSymmetry(c.x, c.y, c.z, this.store.activeBrush, false);
          } else if (this.shapeOp === 'sub') {
            this.store.removeVoxelWithSymmetry(c.x, c.y, c.z, false);
          } else if (this.shapeOp === 'paint') {
            this.store.paintVoxelWithSymmetry(c.x, c.y, c.z, this.store.activeBrush, false);
          }
        }
        this.store.commitTransaction();
        this.meshBuilder.rebuild();
      }
    } else if (tool === 'select') {
      const box = this.computeSelectBounds(event);
      if (box) {
        this.store.selectBox(box.min, box.max, event.shiftKey);
        this.meshBuilder.rebuildSelectionOverlay();
      }
    }

    this.cancelDrag();
  }

  cancelDrag() {
    this.isDragging = false;
    this.effectiveDragTool = null;
    this.startHit = null;
    this.currentHit = null;
    this.extraThickness = 0;
    this.extraHeightY = 0;
    this.activeDragPlane = null;
    this.faceBaseCoords = [];
    this.lastStrokeKey = null;
    this.lastPlacedPos = null;
    this.meshBuilder.clearGhostPreview();
    if (this.callbacks.onDragFeedback) {
      this.callbacks.onDragFeedback(null);
    }
  }

  computePiecePlacement(hit) {
    if (!hit) return null;
    const config = this.store.activePieceConfig;
    const shape = config.shape || 'box';
    const size = { ...config.size };
    const rotation = { ...config.rotation };
    const anchor = config.anchor || 'bottom';
    const snap = config.snapGrid ?? 0.5;

    let cx = hit.point.x;
    let cy = hit.point.y;
    let cz = hit.point.z;
    const normal = hit.normal || { x: 0, y: 1, z: 0 };

    if (hit.isGround) {
      cy = 0;
      if (snap > 0) {
        cx = Math.round(cx / snap) * snap;
        cz = Math.round(cz / snap) * snap;
      }
    } else {
      if (snap > 0) {
        if (Math.abs(normal.y) > 0.5) {
          cx = Math.round(cx / snap) * snap;
          cz = Math.round(cz / snap) * snap;
        } else if (Math.abs(normal.x) > 0.5) {
          cy = Math.round(cy / snap) * snap;
          cz = Math.round(cz / snap) * snap;
        } else if (Math.abs(normal.z) > 0.5) {
          cx = Math.round(cx / snap) * snap;
          cy = Math.round(cy / snap) * snap;
        }
      }
      // Auto-centrado magnético si está muy cerca del centro de la cara de la pieza objetivo
      if (hit.piece && (hit.piece.pos || hit.piece.position)) {
        const targetPos = hit.piece.pos || hit.piece.position;
        if (Math.abs(normal.y) > 0.5 && Math.hypot(cx - targetPos.x, cz - targetPos.z) < 0.28) {
          cx = targetPos.x;
          cz = targetPos.z;
        } else if (Math.abs(normal.x) > 0.5 && Math.hypot(cy - targetPos.y, cz - targetPos.z) < 0.28) {
          cy = targetPos.y;
          cz = targetPos.z;
        } else if (Math.abs(normal.z) > 0.5 && Math.hypot(cx - targetPos.x, cy - targetPos.y) < 0.28) {
          cx = targetPos.x;
          cy = targetPos.y;
        }
      }
    }

    const contactPoint = new THREE.Vector3(cx, cy, cz);

    // Vector local de anclaje relativo al centro de la pieza
    let localAnchor = new THREE.Vector3(0, 0, 0);
    if (anchor === 'bottom') {
      localAnchor.set(0, -size.y / 2, 0);
    } else if (anchor === 'top') {
      localAnchor.set(0, size.y / 2, 0);
    } else if (anchor === 'side') {
      localAnchor.set(0, 0, -size.z / 2);
    } else if (anchor === 'corner') {
      localAnchor.set(-size.x / 2, -size.y / 2, -size.z / 2);
    } // 'center' es (0,0,0)

    const euler = new THREE.Euler(rotation.x, rotation.y, rotation.z, 'XYZ');
    const worldAnchorOffset = localAnchor.clone().applyEuler(euler);

    let finalPos = contactPoint.clone();
    if (anchor === 'side' && !hit.isGround) {
      finalPos.addScaledVector(new THREE.Vector3(normal.x, normal.y, normal.z), size.z / 2);
    } else {
      finalPos.sub(worldAnchorOffset);
    }

    if (hit.isGround && finalPos.y - size.y / 2 < -0.001) {
      finalPos.y = size.y / 2;
    }

    return {
      shape,
      size,
      rotation,
      position: { x: finalPos.x, y: finalPos.y, z: finalPos.z },
      anchorPoint: { x: contactPoint.x, y: contactPoint.y, z: contactPoint.z },
      anchor
    };
  }

  sampleVoxel(hit) {
    const piece = hit?.piece || (hit?.key ? this.store.voxels.get(hit.key) : null) || (hit?.voxel ? this.store.getVoxel(hit.voxel.x, hit.voxel.y, hit.voxel.z) : null);
    if (!piece) return;

    this.store.activeBrush = this.store.cloneVoxelData(piece);
    this.store.emit('brush', this.store.activeBrush);

    if (piece.shape && this.store.activePieceConfig) {
      this.store.activePieceConfig.shape = piece.shape;
      if (piece.size) {
        this.store.activePieceConfig.size = { ...piece.size };
      }
      if (piece.anchor) {
        this.store.activePieceConfig.anchor = piece.anchor;
      }
      this.store.emit('pieceConfig', this.store.activePieceConfig);
    }

    if (this.callbacks.onToast) {
      const shapeLabel = piece.shape ? ` · Forma: ${piece.shape.toUpperCase()}` : '';
      this.callbacks.onToast(`Muestra tomada: ${piece.color} (${piece.material.toUpperCase()}${shapeLabel})`);
    }
  }

  updateHoverPreview(hit, event) {
    if (!hit || this.sceneManager.mode === 'render' || this.activeTool === 'ai') {
      this.meshBuilder.clearGhostPreview();
      return;
    }

    const tool =
      this.activeTool === 'attach' && event?.shiftKey ? 'erase' : this.activeTool;

    if (tool === 'attach') {
      const placement = this.computePiecePlacement(hit);
      if (placement) {
        this.meshBuilder.updateGhostPiece(placement, {
          color: this.store.activeBrush.color,
          opacity: 0.45
        });
      }
      return;
    }

    if (tool === 'line' || tool === 'box' || tool === 'sphere') {
      const isSub = (tool !== 'attach' && this.shapeOp === 'sub');
      const target = isSub ? hit.voxel : hit.adjacent;
      if (!target) {
        this.meshBuilder.clearGhostPreview();
        return;
      }
      this.meshBuilder.updateGhostPreview([target], {
        color: isSub ? '#CB4B16' : this.store.activeBrush.color,
        opacity: 0.42,
        includeSymmetry: true,
        primaryCursor: target
      });
    } else if (tool === 'erase') {
      if (hit.voxel) {
        this.meshBuilder.updateGhostPreview([hit.voxel], {
          color: '#CB4B16',
          opacity: 0.5,
          includeSymmetry: true,
          primaryCursor: hit.voxel
        });
      } else {
        this.meshBuilder.clearGhostPreview();
      }
    } else if (tool === 'paint' || tool === 'fill' || tool === 'pick') {
      if (hit.voxel) {
        this.meshBuilder.updateGhostPreview([], {
          primaryCursor: hit.voxel
        });
      } else {
        this.meshBuilder.clearGhostPreview();
      }
    } else if (tool === 'face') {
      if (hit.voxel) {
        const faceCoords = this.store.getCoplanarConnectedFace(
          hit.voxel.x,
          hit.voxel.y,
          hit.voxel.z,
          hit.normal
        );
        this.meshBuilder.updateGhostPreview(faceCoords, {
          color: '#CB4B16',
          opacity: 0.32,
          includeSymmetry: false,
          primaryCursor: hit.voxel
        });
      } else {
        this.meshBuilder.clearGhostPreview();
      }
    } else if (tool === 'select') {
      const target = hit.voxel || hit.adjacent;
      this.meshBuilder.updateGhostPreview([], {
        primaryCursor: target
      });
    }
  }

  getOriginCoordForShape(hit) {
    if (!hit) return { x: 0, y: 0, z: 0 };
    if ((this.shapeOp === 'sub' || this.shapeOp === 'paint') && hit.voxel) {
      return { ...hit.voxel };
    }
    return { ...hit.adjacent };
  }

  resolveActivePlane(event, start) {
    const normal = this.startHit?.normal || { x: 0, y: 1, z: 0 };
    const isGround = Boolean(this.startHit?.isGround);
    const mode = this.boxPlaneMode || 'auto';

    // Vector de dirección horizontal de la cámara para calcular planos de pared frontales
    const camDir = new THREE.Vector3();
    this.sceneManager.activeCamera.getWorldDirection(camDir);
    camDir.y = 0;
    if (camDir.lengthSq() > 0.0001) {
      camDir.normalize();
    } else {
      camDir.set(0, 0, -1);
    }

    const getCameraWallNormal = () => {
      // Si la cámara mira predominantemente en Z, la pared frontal corre a lo largo de X (normal Z)
      // Si la cámara mira en X, la pared frontal corre a lo largo de Z (normal X)
      return Math.abs(camDir.z) >= Math.abs(camDir.x)
        ? { x: 0, y: 0, z: Math.sign(camDir.z) || 1 }
        : { x: Math.sign(camDir.x) || 1, y: 0, z: 0 };
    };

    // 1. Modo Forzado Horizontal (Suelo / Techo)
    if (mode === 'horizontal') {
      const isCeiling = !isGround && normal.y < -0.5;
      return {
        type: isCeiling ? 'ceiling' : 'floor',
        normal: { x: 0, y: isCeiling ? -1 : 1, z: 0 },
        point: start
      };
    }

    // 2. Modo Forzado Pared Vertical
    if (mode === 'wall') {
      return {
        type: 'wall',
        normal: getCameraWallNormal(),
        point: start
      };
    }

    // 3. Modo Auto (inteligente por cara y atajo Shift)
    if (isGround) {
      // Shift sobre el suelo levanta una pared vertical perpendicular a la vista
      if (event?.shiftKey) {
        return {
          type: 'wall',
          normal: getCameraWallNormal(),
          point: start
        };
      }
      return {
        type: 'floor',
        normal: { x: 0, y: 1, z: 0 },
        point: start
      };
    }

    // En bloques existentes según la normal de la cara impactada:
    if (Math.abs(normal.y) > 0.5) {
      return {
        type: normal.y < 0 ? 'ceiling' : 'floor',
        normal: { x: 0, y: normal.y > 0 ? 1 : -1, z: 0 },
        point: start
      };
    }

    if (Math.abs(normal.x) > 0.5) {
      return {
        type: 'wall',
        normal: { x: normal.x > 0 ? 1 : -1, y: 0, z: 0 },
        point: start
      };
    }

    if (Math.abs(normal.z) > 0.5) {
      return {
        type: 'wall',
        normal: { x: 0, y: 0, z: normal.z > 0 ? 1 : -1 },
        point: start
      };
    }

    return {
      type: 'floor',
      normal: { x: 0, y: 1, z: 0 },
      point: start
    };
  }

  getEndCoordForDrag(event) {
    const start = this.getOriginCoordForShape(this.startHit);
    const plane = this.resolveActivePlane(event, start);
    this.activeDragPlane = plane;

    const projected = this.projectOnPlane(event, plane.normal, plane.point);
    const baseEnd = projected || (this.currentHit ? this.getOriginCoordForShape(this.currentHit) : start);

    let endX = baseEnd.x;
    let endY = baseEnd.y;
    let endZ = baseEnd.z;

    // Aplicar grosor extra perpendicular al plano (modulado por rueda del ratón)
    if (plane.normal.x !== 0) {
      endX += this.extraThickness * Math.sign(plane.normal.x);
    } else if (plane.normal.z !== 0) {
      endZ += this.extraThickness * Math.sign(plane.normal.z);
    } else {
      const yDir = Math.sign(plane.normal.y) || 1;
      endY = Math.max(0, endY + this.extraThickness * yDir);
    }

    return {
      x: endX,
      y: Math.max(0, endY),
      z: endZ
    };
  }

  computeSelectBounds(event) {
    if (!this.startHit) return null;
    const start = this.startHit.voxel || this.startHit.adjacent;
    const projected = this.projectOnHorizontalPlane(event, start.y);
    const endRaw = projected || (this.currentHit ? (this.currentHit.voxel || this.currentHit.adjacent) : start);

    // Si se arrastra en la base sin especificar altura extra, cubrir la altura completa del modelo para facilitar seleccionar estructuras
    const sceneBounds = this.store.getBoundingBox();
    const defaultMaxY =
      this.startHit.isGround && this.extraHeightY === 0
        ? Math.max(12, sceneBounds.max.y)
        : Math.max(start.y, endRaw.y + this.extraHeightY);

    return {
      min: {
        x: Math.min(start.x, endRaw.x),
        y: Math.min(start.y, endRaw.y),
        z: Math.min(start.z, endRaw.z)
      },
      max: {
        x: Math.max(start.x, endRaw.x),
        y: defaultMaxY,
        z: Math.max(start.z, endRaw.z)
      }
    };
  }

  computeDragShapeCoords(event) {
    const tool = this.effectiveDragTool || this.activeTool;
    if (!this.startHit) return [];

    if (tool === 'face') {
      if (!this.faceNormal || this.faceBaseCoords.length === 0) return [];
      const coords = [];
      const nx = this.faceNormal.x;
      const ny = this.faceNormal.y;
      const nz = this.faceNormal.z;

      if (this.faceExtrudeStep > 0) {
        for (let step = 1; step <= this.faceExtrudeStep; step++) {
          for (const c of this.faceBaseCoords) {
            coords.push({
              x: c.x + nx * step,
              y: c.y + ny * step,
              z: c.z + nz * step
            });
          }
        }
      } else if (this.faceExtrudeStep < 0) {
        const depth = Math.abs(this.faceExtrudeStep);
        for (let step = 0; step < depth; step++) {
          for (const c of this.faceBaseCoords) {
            coords.push({
              x: c.x - nx * step,
              y: c.y - ny * step,
              z: c.z - nz * step
            });
          }
        }
      }
      return coords;
    }

    const start = this.getOriginCoordForShape(this.startHit);
    const end = this.getEndCoordForDrag(event);

    if (tool === 'line') {
      return this.computeLine3D(start, end);
    }

    if (tool === 'box') {
      const minX = Math.min(start.x, end.x);
      const maxX = Math.max(start.x, end.x);
      const minY = Math.min(start.y, end.y);
      const maxY = Math.max(start.y, end.y);
      const minZ = Math.min(start.z, end.z);
      const maxZ = Math.max(start.z, end.z);

      const coords = [];
      for (let x = minX; x <= maxX; x++) {
        for (let y = minY; y <= maxY; y++) {
          for (let z = minZ; z <= maxZ; z++) {
            coords.push({ x, y, z });
            if (coords.length >= 6000) return coords;
          }
        }
      }
      return coords;
    }

    if (tool === 'sphere') {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const dz = end.z - start.z;
      const radius = Math.min(18, Math.sqrt(dx * dx + dy * dy + dz * dz));
      const rCeil = Math.ceil(radius);
      const rSq = (radius + 0.35) * (radius + 0.35);

      const coords = [];
      for (let x = -rCeil; x <= rCeil; x++) {
        for (let y = -rCeil; y <= rCeil; y++) {
          for (let z = -rCeil; z <= rCeil; z++) {
            if (x * x + y * y + z * z <= rSq) {
              const vy = start.y + y;
              if (vy >= 0) {
                coords.push({ x: start.x + x, y: vy, z: start.z + z });
              }
            }
          }
        }
      }
      return coords;
    }

    if (tool === 'select') {
      const bounds = this.computeSelectBounds(event);
      if (!bounds) return [];
      const coords = [];
      // Previsualizar los vóxeles existentes que caen dentro de la caja de selección
      for (const [k] of this.store.voxels.entries()) {
        const [vx, vy, vz] = k.split(',').map(Number);
        if (
          vx >= bounds.min.x &&
          vx <= bounds.max.x &&
          vy >= bounds.min.y &&
          vy <= bounds.max.y &&
          vz >= bounds.min.z &&
          vz <= bounds.max.z
        ) {
          coords.push({ x: vx, y: vy, z: vz });
        }
      }
      // Si no hay vóxeles aún, mostrar la huella en la base
      if (coords.length === 0) {
        for (let x = bounds.min.x; x <= bounds.max.x; x++) {
          for (let z = bounds.min.z; z <= bounds.max.z; z++) {
            coords.push({ x, y: bounds.min.y, z });
          }
        }
      }
      return coords;
    }

    return [];
  }

  refreshDragPreview(event) {
    const tool = this.effectiveDragTool || this.activeTool;
    const coords = this.computeDragShapeCoords(event);

    let previewColor = this.store.activeBrush.color;
    if (
      tool === 'select' ||
      (tool === 'face' && this.faceExtrudeStep < 0) ||
      (['line', 'box', 'sphere'].includes(tool) && this.shapeOp === 'sub')
    ) {
      previewColor = '#CB4B16';
    }

    this.meshBuilder.updateGhostPreview(coords, {
      color: previewColor,
      opacity: 0.45,
      includeSymmetry: tool !== 'select'
    });

    if (tool === 'box' && this.callbacks.onDragFeedback && this.activeDragPlane && this.startHit) {
      const start = this.getOriginCoordForShape(this.startHit);
      const end = this.getEndCoordForDrag(event);
      const minX = Math.min(start.x, end.x);
      const maxX = Math.max(start.x, end.x);
      const minY = Math.min(start.y, end.y);
      const maxY = Math.max(start.y, end.y);
      const minZ = Math.min(start.z, end.z);
      const maxZ = Math.max(start.z, end.z);
      const sizeX = maxX - minX + 1;
      const sizeY = maxY - minY + 1;
      const sizeZ = maxZ - minZ + 1;

      let planeName = 'Suelo';
      if (this.activeDragPlane.type === 'ceiling') planeName = 'Techo';
      else if (this.activeDragPlane.type === 'wall') planeName = 'Pared';

      this.callbacks.onDragFeedback({
        tool: 'box',
        planeName,
        sizeX,
        sizeY,
        sizeZ,
        totalVoxels: coords.length,
        extraThickness: this.extraThickness
      });
    }
  }

  // Algoritmo de Bresenham 3D para líneas de vóxeles
  computeLine3D(p0, p1) {
    const points = [];
    let x0 = Math.round(p0.x), y0 = Math.round(p0.y), z0 = Math.round(p0.z);
    const x1 = Math.round(p1.x), y1 = Math.round(p1.y), z1 = Math.round(p1.z);

    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const dz = Math.abs(z1 - z0);

    const xs = x1 > x0 ? 1 : -1;
    const ys = y1 > y0 ? 1 : -1;
    const zs = z1 > z0 ? 1 : -1;

    points.push({ x: x0, y: y0, z: z0 });

    if (dx >= dy && dx >= dz) {
      let p1Err = 2 * dy - dx;
      let p2Err = 2 * dz - dx;
      while (x0 !== x1) {
        x0 += xs;
        if (p1Err >= 0) {
          y0 += ys;
          p1Err -= 2 * dx;
        }
        if (p2Err >= 0) {
          z0 += zs;
          p2Err -= 2 * dx;
        }
        p1Err += 2 * dy;
        p2Err += 2 * dz;
        points.push({ x: x0, y: y0, z: z0 });
      }
    } else if (dy >= dx && dy >= dz) {
      let p1Err = 2 * dx - dy;
      let p2Err = 2 * dz - dy;
      while (y0 !== y1) {
        y0 += ys;
        if (p1Err >= 0) {
          x0 += xs;
          p1Err -= 2 * dy;
        }
        if (p2Err >= 0) {
          z0 += zs;
          p2Err -= 2 * dy;
        }
        p1Err += 2 * dx;
        p2Err += 2 * dz;
        points.push({ x: x0, y: y0, z: z0 });
      }
    } else {
      let p1Err = 2 * dy - dz;
      let p2Err = 2 * dx - dz;
      while (z0 !== z1) {
        z0 += zs;
        if (p1Err >= 0) {
          y0 += ys;
          p1Err -= 2 * dz;
        }
        if (p2Err >= 0) {
          x0 += xs;
          p2Err -= 2 * dz;
        }
        p1Err += 2 * dy;
        p2Err += 2 * dx;
        points.push({ x: x0, y: y0, z: z0 });
      }
    }

    return points;
  }
}
