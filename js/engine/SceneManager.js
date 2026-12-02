import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const SUN_RANGES = {
  sunAzimuth: [0, 360, 1],
  sunElevation: [5, 88, 1],
  sunIntensity: [0.2, 4, 10]
};

export class SceneManager extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    this.bgColor = new THREE.Color('#FAF4E5');
    this.fgColor = new THREE.Color('#435155');
    this.accentColor = new THREE.Color('#CB4B16');

    this.mode = 'model'; // 'model' | 'render'
    this.isOrthographic = false;
    this.cameraNavMode = 'orbit'; // 'orbit' | 'free'
    this.frameRequest = null;
    this.frameUpdate = null;
    this.previousFrameTime = null;

    this.settings = {
      sunAzimuth: 45,
      sunElevation: 55,
      sunIntensity: 2.2,
      showGrid: true,
      showEdges: true,
      enableShadows: true,
      enableAO: true,
      enableBloom: true,
      transparentPng: false
    };

    this.initScene();
    this.initRenderer();
    this.initCameras();
    this.initLights();
    this.initGroundAndGrid();
    this.initSymmetryGuides();
    this.initPostProcessing();
    this.bindResize();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
        this.previousFrameTime = null;
      } else {
        this.requestRender();
      }
    });
    this.canvas.addEventListener('webglcontextrestored', () => this.requestRender(true));
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = this.bgColor.clone();
    this.scene.fog = new THREE.FogExp2('#FAF4E5', 0.0045);
  }

  initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true
    });
    this.renderer.setPixelRatio(this.getViewportPixelRatio());
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
  }

  initCameras() {
    const aspect = window.innerWidth / window.innerHeight;

    this.perspCamera = new THREE.PerspectiveCamera(42, aspect, 0.1, 1000);
    this.perspCamera.position.set(24, 22, 26);

    const frustumSize = 32;
    this.orthoCamera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      -200,
      1000
    );
    this.orthoCamera.position.copy(this.perspCamera.position);

    this.activeCamera = this.perspCamera;

    this.controls = new OrbitControls(this.activeCamera, this.canvas);
    this.controls.target.set(0, 4, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxDistance = 260;
    this.controls.minDistance = 4;

    // Estilo MagicaVoxel: Clic derecho orbita, Clic medio panea, Clic izquierdo queda libre para herramientas
    this.controls.mouseButtons = {
      LEFT: null,
      MIDDLE: null,
      RIGHT: THREE.MOUSE.ROTATE
    };
    this.controls.enablePan = false;
    this.controls.update();
    this.controls.addEventListener('change', () => this.requestRender());

    this.raycastTargetsProvider = null;
    this.freeOrbitPivot = new THREE.Vector3(0, 4, 0);
    this.freeLookStyle = 'pivot'; // 'pivot' | 'fps'
    this.isPointerLocked = false;
    this.targetLerp = null;
    this.initPivotMarker();
    this.bindFreeCameraEvents();
  }

  /**
   * Desplaza el objetivo de órbita y la posición de la cámara simultáneamente por un vector delta.
   * Mantiene el ángulo de visión, la distancia relativa y adapta el eje de giro al instante.
   */
  shiftCameraTarget(dx, dy, dz, moveCamera = true) {
    if (dx === 0 && dy === 0 && dz === 0) return;
    const delta = new THREE.Vector3(dx, dy, dz);
    this.controls.target.add(delta);
    if (moveCamera) {
      this.perspCamera.position.add(delta);
      this.orthoCamera.position.add(delta);
    }
    if (this.targetLerp) {
      this.targetLerp.start.add(delta);
      this.targetLerp.end.add(delta);
    }
    this.controls.update();
  }

  /**
   * Adapta suavemente (LERP con curva ease-out) el centro de órbita hacia la nueva posición
   * del centro de la construcción al deseleccionar o confirmar transformaciones.
   */
  recenterTargetSmooth(newCenter, durationMs = 220) {
    if (!newCenter) return;
    const endPos = new THREE.Vector3(newCenter.x, Math.max(1, newCenter.y), newCenter.z);
    const distSq = this.controls.target.distanceToSquared(endPos);
    if (distSq < 0.002) {
      this.controls.target.copy(endPos);
      this.controls.update();
      return;
    }
    this.targetLerp = {
      start: this.controls.target.clone(),
      end: endPos,
      startTime: performance.now(),
      duration: Math.max(80, durationMs)
    };
    this.requestRender();
  }

  setFreeLookStyle(style) {
    const nextStyle = style === 'fps' ? 'fps' : 'pivot';
    if (nextStyle === this.freeLookStyle) return this.freeLookStyle;
    this.freeLookStyle = nextStyle;
    if (this.freeLookStyle !== 'pivot') {
      this.pivotMarker.visible = false;
    }
    this.notifyViewChange('freeLookStyle');
    return this.freeLookStyle;
  }

  toggleFreeLookStyle() {
    return this.setFreeLookStyle(this.freeLookStyle === 'pivot' ? 'fps' : 'pivot');
  }

  requestPointerLock() {
    if (this.cameraNavMode === 'free' && this.freeLookStyle === 'fps') {
      try {
        this.canvas.requestPointerLock?.();
      } catch (err) {
        console.warn('Pointer lock failed:', err);
      }
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
  }

  setRaycastTargetsProvider(providerFn) {
    this.raycastTargetsProvider = providerFn;
  }

  initPivotMarker() {
    this.pivotMarker = new THREE.Group();
    const sphereGeo = new THREE.SphereGeometry(0.18, 16, 16);
    const sphereMat = new THREE.MeshBasicMaterial({
      color: '#CB4B16',
      depthTest: false,
      transparent: true,
      opacity: 0.9
    });
    const ringGeo = new THREE.RingGeometry(0.32, 0.42, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#435155',
      side: THREE.DoubleSide,
      depthTest: false,
      transparent: true,
      opacity: 0.75
    });
    this.pivotMarker.add(new THREE.Mesh(sphereGeo, sphereMat), new THREE.Mesh(ringGeo, ringMat));
    this.pivotMarker.visible = false;
    this.pivotMarker.renderOrder = 999;
    this.scene.add(this.pivotMarker);
  }

  getPivotPointFromScreen(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.activeCamera);

    const targets = this.raycastTargetsProvider
      ? this.raycastTargetsProvider()
      : [this.raycastPlane];

    const hits = raycaster.intersectObjects(targets, false);
    if (hits.length > 0 && hits[0].distance < 240) {
      return hits[0].point.clone();
    }

    const fallbackPlane = new THREE.Plane(
      new THREE.Vector3(0, 1, 0),
      -Math.max(0, this.controls.target.y)
    );
    const intersectPt = new THREE.Vector3();
    if (
      raycaster.ray.intersectPlane(fallbackPlane, intersectPt) &&
      intersectPt.distanceTo(this.activeCamera.position) < 240
    ) {
      return intersectPt;
    }

    const dist = this.activeCamera.position.distanceTo(this.controls.target);
    return raycaster.ray.at(dist, new THREE.Vector3());
  }

  bindFreeCameraEvents() {
    let isRightDragging = false;
    let lastX = 0;
    let lastY = 0;

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      if (!this.isPointerLocked) {
        this.pivotMarker.visible = false;
        this.requestRender();
      }
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.cameraNavMode === 'free') {
        if (e.button === 2) {
          isRightDragging = true;
          lastX = e.clientX;
          lastY = e.clientY;

          if (this.freeLookStyle === 'pivot') {
            this.freeOrbitPivot.copy(this.getPivotPointFromScreen(e.clientX, e.clientY));
            this.pivotMarker.position.copy(this.freeOrbitPivot);
            this.pivotMarker.visible = true;
            this.requestRender();
          } else {
            this.pivotMarker.visible = false;
          }
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.cameraNavMode === 'free') {
        if (this.isPointerLocked && this.freeLookStyle === 'fps') {
          const dx = e.movementX || 0;
          const dy = e.movementY || 0;
          if (dx !== 0 || dy !== 0) {
            this.rotateFPSCamera(dx, dy);
          }
          return;
        }

        if (isRightDragging) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          lastX = e.clientX;
          lastY = e.clientY;

          if (this.freeLookStyle === 'pivot') {
            this.orbitAroundPoint(this.freeOrbitPivot, dx, dy);
          } else {
            this.rotateFPSCamera(dx, dy);
          }
        }
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) {
        isRightDragging = false;
        if (this.pivotMarker.visible) {
          this.pivotMarker.visible = false;
          this.requestRender();
        }
      }
    });
  }

  setCameraNavMode(mode, boundsCenter = null) {
    const nextMode = mode === 'free' ? 'free' : 'orbit';
    if (nextMode === this.cameraNavMode) return this.cameraNavMode;

    this.cameraNavMode = nextMode;
    this.pivotMarker.visible = false;
    if (this.isPointerLocked && nextMode !== 'free') {
      this.exitPointerLock();
    }

    if (this.cameraNavMode === 'free') {
      // En modo Cámara Libre: clic derecho usa el estilo configurado ('pivot' o 'fps') y se habilita navegación por el entorno
      this.controls.enabled = true;
      this.controls.enablePan = true;
      this.controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
      this.controls.mouseButtons.RIGHT = null;
    } else {
      // En modo Cámara Orbital Clásica: anclada al objetivo central sin navegación libre por el entorno
      this.controls.enabled = true;
      this.controls.enablePan = false;
      this.controls.mouseButtons.MIDDLE = null;
      this.controls.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
      if (boundsCenter) {
        const dist = this.activeCamera.position.distanceTo(this.controls.target);
        const dir = this.activeCamera.position.clone().sub(this.controls.target).normalize();
        this.controls.target.set(boundsCenter.x, Math.max(2, boundsCenter.y), boundsCenter.z);
        this.activeCamera.position.copy(this.controls.target).addScaledVector(dir, dist);
      }
      this.controls.update();
    }
    this.notifyViewChange('cameraNavMode');
    return this.cameraNavMode;
  }

  toggleCameraNavMode(boundsCenter = null) {
    return this.setCameraNavMode(this.cameraNavMode === 'orbit' ? 'free' : 'orbit', boundsCenter);
  }

  rotateFPSCamera(dx, dy) {
    const height = Math.max(1, this.canvas.clientHeight);
    const lookSpeed = 1.6;
    const deltaTheta = (-2 * Math.PI * dx * lookSpeed) / height;
    const deltaPhi = (2 * Math.PI * dy * lookSpeed) / height;

    const camPos = this.activeCamera.position;
    let forward = this.controls.target.clone().sub(camPos);
    let dist = forward.length();
    if (dist < 1) dist = 20;

    const upAxis = new THREE.Vector3(0, 1, 0);

    // 1. Guiñada horizontal (Yaw tipo videojuego 3D)
    const qYaw = new THREE.Quaternion().setFromAxisAngle(upAxis, deltaTheta);
    forward.applyQuaternion(qYaw);

    // 2. Cabeceo vertical (Pitch) acotado en los polos para evitar giros invertidos
    const sph = new THREE.Spherical().setFromVector3(forward);
    const nextPhi = Math.max(0.04, Math.min(Math.PI - 0.04, sph.phi + deltaPhi));
    const clampedDeltaPhi = nextPhi - sph.phi;

    if (Math.abs(clampedDeltaPhi) > 1e-6) {
      const rightAxis = new THREE.Vector3().crossVectors(forward, upAxis).normalize();
      if (rightAxis.lengthSq() > 0.5) {
        const qPitch = new THREE.Quaternion().setFromAxisAngle(rightAxis, clampedDeltaPhi);
        forward.applyQuaternion(qPitch);
      }
    }

    forward.normalize().multiplyScalar(dist);
    this.controls.target.copy(camPos).add(forward);
    this.activeCamera.lookAt(this.controls.target);
    this.controls.update();
  }

  orbitAroundPoint(pivot, dx, dy) {
    const height = Math.max(1, this.canvas.clientHeight);
    const rotateSpeed = 0.88;
    const deltaTheta = (-2 * Math.PI * dx * rotateSpeed) / height;
    const deltaPhi = (-2 * Math.PI * dy * rotateSpeed) / height;

    const upAxis = new THREE.Vector3(0, 1, 0);

    // 1. Giro azimutal (Yaw) alrededor del eje vertical sobre el punto pivote del cursor
    const qYaw = new THREE.Quaternion().setFromAxisAngle(upAxis, deltaTheta);
    const camOffset = this.activeCamera.position.clone().sub(pivot).applyQuaternion(qYaw);
    const targetOffset = this.controls.target.clone().sub(pivot).applyQuaternion(qYaw);

    const c1 = pivot.clone().add(camOffset);
    const t1 = pivot.clone().add(targetOffset);

    // 2. Giro polar (Pitch) acotado para evitar inversión en los polos
    const viewVec = c1.clone().sub(t1);
    const sph = new THREE.Spherical().setFromVector3(viewVec);
    const nextPhi = Math.max(0.08, Math.min(Math.PI - 0.08, sph.phi + deltaPhi));
    const clampedDeltaPhi = nextPhi - sph.phi;

    if (Math.abs(clampedDeltaPhi) > 1e-6) {
      const rightAxis = new THREE.Vector3().crossVectors(upAxis, viewVec).normalize();
      if (rightAxis.lengthSq() > 0.5) {
        const qPitch = new THREE.Quaternion().setFromAxisAngle(rightAxis, clampedDeltaPhi);
        camOffset.applyQuaternion(qPitch);
        targetOffset.applyQuaternion(qPitch);
      }
    }

    this.activeCamera.position.copy(pivot).add(camOffset);
    this.controls.target.copy(pivot).add(targetOffset);
    this.activeCamera.lookAt(this.controls.target);
    this.controls.update();
  }

  initLights() {
    // Luz ambiental cálida calibrada con #FAF4E5 y #435155
    this.hemiLight = new THREE.HemisphereLight('#FFFDF7', '#C9BFA8', 1.15);
    this.hemiLight.position.set(0, 80, 0);
    this.scene.add(this.hemiLight);

    // Luz de relleno suave opuesta al sol
    this.fillLight = new THREE.DirectionalLight('#E8EEF0', 0.55);
    this.fillLight.position.set(-30, 20, -25);
    this.scene.add(this.fillLight);

    // Sol principal con sombras de estudio
    this.sunLight = new THREE.DirectionalLight('#FFF9EE', this.settings.sunIntensity);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 220;
    const d = 55;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;

    this.scene.add(this.sunLight);
    this.updateSunPosition();
  }

  updateSunPosition() {
    const az = THREE.MathUtils.degToRad(this.settings.sunAzimuth);
    const el = THREE.MathUtils.degToRad(this.settings.sunElevation);
    const radius = 75;

    const y = radius * Math.sin(el);
    const groundRadius = radius * Math.cos(el);
    const x = groundRadius * Math.cos(az);
    const z = groundRadius * Math.sin(az);

    this.sunLight.position.set(x, y, z);
    this.fillLight.position.set(-x * 0.6, y * 0.45, -z * 0.6);
    this.sunLight.intensity = this.settings.sunIntensity;
    this.sunLight.castShadow = this.settings.enableShadows;
  }

  initGroundAndGrid() {
    this.helperGroup = new THREE.Group();
    this.scene.add(this.helperGroup);

    // Plano infinito invisible para raycasting en la base (y = 0)
    const planeGeo = new THREE.PlaneGeometry(400, 400);
    planeGeo.rotateX(-Math.PI / 2);
    this.raycastPlane = new THREE.Mesh(
      planeGeo,
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.raycastPlane.position.y = 0;
    this.scene.add(this.raycastPlane);

    // Plano receptor de sombras suaves a ras de suelo
    const shadowPlaneGeo = new THREE.PlaneGeometry(400, 400);
    shadowPlaneGeo.rotateX(-Math.PI / 2);
    this.shadowPlaneMat = new THREE.ShadowMaterial({
      opacity: 0.22,
      color: new THREE.Color('#2A3437')
    });
    this.shadowPlane = new THREE.Mesh(shadowPlaneGeo, this.shadowPlaneMat);
    this.shadowPlane.position.y = -0.002;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);

    // Cuadrícula de precisión alineada a coordenadas enteras de vóxeles (centros en enteros, bordes en +-0.5)
    this.gridGroup = new THREE.Group();
    this.gridGroup.position.set(0.5, 0.002, 0.5);

    const gridExtent = 120;
    const subGrid = new THREE.GridHelper(gridExtent, gridExtent, '#8C9694', '#D7CEBC');
    subGrid.material.transparent = true;
    subGrid.material.opacity = 0.6;
    this.gridGroup.add(subGrid);

    // Cuadrícula mayor cada 8 bloques
    const majorGrid = new THREE.GridHelper(gridExtent, gridExtent / 8, '#435155', '#9BA3A0');
    majorGrid.position.y = 0.002;
    majorGrid.material.transparent = true;
    majorGrid.material.opacity = 0.45;
    this.gridGroup.add(majorGrid);

    // Ejes centrales de referencia en color acento (#CB4B16) y pizarra (#435155)
    const axisPointsX = [new THREE.Vector3(-60, 0.006, -0.5), new THREE.Vector3(60, 0.006, -0.5)];
    const axisGeoX = new THREE.BufferGeometry().setFromPoints(axisPointsX);
    const axisLineX = new THREE.Line(
      axisGeoX,
      new THREE.LineBasicMaterial({ color: '#CB4B16', transparent: true, opacity: 0.75 })
    );
    this.gridGroup.add(axisLineX);

    const axisPointsZ = [new THREE.Vector3(-0.5, 0.006, -60), new THREE.Vector3(-0.5, 0.006, 60)];
    const axisGeoZ = new THREE.BufferGeometry().setFromPoints(axisPointsZ);
    const axisLineZ = new THREE.Line(
      axisGeoZ,
      new THREE.LineBasicMaterial({ color: '#435155', transparent: true, opacity: 0.75 })
    );
    this.gridGroup.add(axisLineZ);

    this.helperGroup.add(this.gridGroup);
  }

  initSymmetryGuides() {
    this.symmetryGroup = new THREE.Group();
    this.helperGroup.add(this.symmetryGroup);

    const planeMat = new THREE.MeshBasicMaterial({
      color: '#CB4B16',
      transparent: true,
      opacity: 0.09,
      side: THREE.DoubleSide,
      depthWrite: false
    });

    const borderMat = new THREE.LineBasicMaterial({
      color: '#CB4B16',
      transparent: true,
      opacity: 0.65
    });

    const createGuide = (w, h) => {
      const group = new THREE.Group();
      const geo = new THREE.PlaneGeometry(w, h);
      const mesh = new THREE.Mesh(geo, planeMat);
      const edges = new THREE.EdgesGeometry(geo);
      const line = new THREE.LineSegments(edges, borderMat);
      group.add(mesh, line);
      group.visible = false;
      return group;
    };

    // Espejo X (plano YZ en x = 0)
    this.symGuideX = createGuide(36, 24);
    this.symGuideX.rotation.y = Math.PI / 2;
    this.symGuideX.position.set(0, 12, 0);

    // Espejo Y (plano XZ en y = centerY)
    this.symGuideY = createGuide(36, 36);
    this.symGuideY.rotation.x = Math.PI / 2;
    this.symGuideY.position.set(0, 6, 0);

    // Espejo Z (plano XY en z = 0)
    this.symGuideZ = createGuide(36, 24);
    this.symGuideZ.position.set(0, 12, 0);

    this.symmetryGroup.add(this.symGuideX, this.symGuideY, this.symGuideZ);
  }

  updateSymmetryGuides(symmetryState) {
    this.symGuideX.visible = Boolean(symmetryState.x);
    this.symGuideY.visible = Boolean(symmetryState.y);
    this.symGuideY.position.y = symmetryState.centerY;
    this.symGuideZ.visible = Boolean(symmetryState.z);
    this.requestRender();
  }

  initPostProcessing() {
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.activeCamera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.32, // strength
      0.45, // radius
      0.85  // threshold
    );
    this.bloomPass.enabled = this.settings.enableBloom;
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);
  }

  setMode(mode) {
    this.mode = mode === 'render' ? 'render' : 'model';
    if (this.mode === 'render') {
      this.shadowPlaneMat.opacity = 0.34;
      this.gridGroup.visible = false;
      this.bloomPass.strength = this.settings.enableBloom ? 0.48 : 0;
    } else {
      this.shadowPlaneMat.opacity = 0.18;
      this.gridGroup.visible = this.settings.showGrid;
      this.bloomPass.strength = this.settings.enableBloom ? 0.25 : 0;
    }
    this.setRenderPixelRatio(this.getViewportPixelRatio());
    this.notifyViewChange('mode');
  }

  toggleProjection(forceOrtho = null) {
    const nextOrtho = forceOrtho !== null ? forceOrtho : !this.isOrthographic;
    if (nextOrtho === this.isOrthographic) return this.isOrthographic;

    const prevCam = this.activeCamera;
    const target = this.controls.target.clone();
    const pos = prevCam.position.clone();
    const dist = pos.distanceTo(target);

    this.isOrthographic = nextOrtho;
    this.activeCamera = this.isOrthographic ? this.orthoCamera : this.perspCamera;
    this.activeCamera.position.copy(pos);

    if (this.isOrthographic) {
      const aspect = window.innerWidth / window.innerHeight;
      const frustumHeight = Math.max(8, dist * 0.78);
      this.orthoCamera.left = (-frustumHeight * aspect) / 2;
      this.orthoCamera.right = (frustumHeight * aspect) / 2;
      this.orthoCamera.top = frustumHeight / 2;
      this.orthoCamera.bottom = -frustumHeight / 2;
      this.orthoCamera.zoom = 1;
      this.orthoCamera.updateProjectionMatrix();
    }

    this.controls.object = this.activeCamera;
    this.controls.target.copy(target);
    this.controls.update();
    this.renderPass.camera = this.activeCamera;

    this.notifyViewChange('isOrthographic');
    return this.isOrthographic;
  }

  setCameraPreset(preset, boundsCenter = { x: 0, y: 4, z: 0 }) {
    const target = new THREE.Vector3(boundsCenter.x, Math.max(2, boundsCenter.y), boundsCenter.z);
    const dist = 34;

    if (preset === 'iso') {
      this.activeCamera.position.set(target.x + dist * 0.72, target.y + dist * 0.65, target.z + dist * 0.72);
    } else if (preset === 'front') {
      this.activeCamera.position.set(target.x, target.y + 2, target.z + dist);
    } else if (preset === 'top') {
      this.activeCamera.position.set(target.x, target.y + dist * 1.2, target.z + 0.01);
    }

    this.controls.target.copy(target);
    this.controls.update();
  }

  frameBounds(bounds) {
    const { min, max, center } = bounds;
    const sizeX = max.x - min.x + 1;
    const sizeY = max.y - min.y + 1;
    const sizeZ = max.z - min.z + 1;
    const maxDim = Math.max(10, sizeX, sizeY, sizeZ);
    const dist = maxDim * 1.65;

    const dir = this.activeCamera.position.clone().sub(this.controls.target).normalize();
    if (dir.lengthSq() < 0.001) dir.set(0.7, 0.6, 0.7).normalize();

    this.controls.target.set(center.x, center.y, center.z);
    this.activeCamera.position.copy(this.controls.target).addScaledVector(dir, dist);
    this.controls.update();
  }

  orbitCamera(deltaAzimuth, deltaPolar) {
    const offset = new THREE.Vector3().subVectors(this.activeCamera.position, this.controls.target);
    const spherical = new THREE.Spherical().setFromVector3(offset);

    spherical.theta += deltaAzimuth;
    spherical.phi = Math.max(0.08, Math.min(Math.PI - 0.08, spherical.phi + deltaPolar));

    offset.setFromSpherical(spherical);
    this.activeCamera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  panCamera(deltaRight, deltaForward, deltaUp = 0) {
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.activeCamera.quaternion);
    right.y = 0;
    right.normalize();

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.activeCamera.quaternion);
    forward.y = 0;
    forward.normalize();

    const move = new THREE.Vector3()
      .addScaledVector(right, deltaRight)
      .addScaledVector(forward, deltaForward);
    move.y += deltaUp;

    this.controls.target.add(move);
    this.activeCamera.position.add(move);
    this.controls.update();
  }

  zoomCamera(factor) {
    if (this.isOrthographic) {
      this.orthoCamera.zoom = Math.max(0.25, Math.min(6.0, this.orthoCamera.zoom * factor));
      this.orthoCamera.updateProjectionMatrix();
    } else {
      const offset = new THREE.Vector3().subVectors(this.activeCamera.position, this.controls.target);
      const newLen = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, offset.length() / factor));
      offset.setLength(newLen);
      this.activeCamera.position.copy(this.controls.target).add(offset);
    }
    this.controls.update();
  }

  notifyViewChange(key) {
    this.dispatchEvent(new CustomEvent('viewchange', { detail: key }));
    this.requestRender();
  }

  updateSetting(key, value) {
    if (!Object.hasOwn(this.settings, key)) return undefined;
    const previous = this.settings[key];
    if (typeof value !== typeof previous) return previous;
    if (Object.hasOwn(SUN_RANGES, key)) {
      if (!Number.isFinite(value)) return previous;
      const [min, max, units] = SUN_RANGES[key];
      value = Math.round(Math.max(min, Math.min(max, value)) * units) / units;
    }
    this.settings[key] = value;

    if (key === 'sunAzimuth' || key === 'sunElevation' || key === 'sunIntensity' || key === 'enableShadows') {
      this.updateSunPosition();
      if (key !== 'sunIntensity' && value !== previous) this.requestRender(true);
    }
    if (key === 'showGrid') {
      this.gridGroup.visible = value;
    }
    if (key === 'enableBloom') {
      this.bloomPass.enabled = Boolean(value);
      this.bloomPass.strength = value ? (this.mode === 'render' ? 0.48 : 0.25) : 0;
    }
    if (value !== previous || key === 'showGrid') this.notifyViewChange(key);
    return value;
  }

  captureScreenshot(onBeforeCapture, onAfterCapture) {
    const prevGridVisible = this.helperGroup.visible;
    const prevBackground = this.scene.background;
    const prevFog = this.scene.fog;
    const prevClearColor = this.renderer.getClearColor(new THREE.Color());
    const prevClearAlpha = this.renderer.getClearAlpha();
    const prevPixelRatio = this.renderer.getPixelRatio();

    this.helperGroup.visible = false;
    try {
      onBeforeCapture?.();
      this.setRenderPixelRatio(Math.min(window.devicePixelRatio, 2));
      if (this.settings.transparentPng) {
        this.scene.background = null;
        this.scene.fog = null;
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.render(this.scene, this.activeCamera);
      } else {
        this.composer.render();
      }
      return this.canvas.toDataURL('image/png');
    } finally {
      this.scene.background = prevBackground;
      this.scene.fog = prevFog;
      this.helperGroup.visible = prevGridVisible;
      this.renderer.setClearColor(prevClearColor, prevClearAlpha);
      this.setRenderPixelRatio(prevPixelRatio);
      try {
        onAfterCapture?.();
      } finally {
        this.requestRender();
      }
    }
  }

  bindResize() {
    window.addEventListener('resize', () => {
      const width = window.innerWidth;
      const height = window.innerHeight;
      const aspect = width / height;

      this.perspCamera.aspect = aspect;
      this.perspCamera.updateProjectionMatrix();

      const frustumHeight = this.orthoCamera.top - this.orthoCamera.bottom;
      this.orthoCamera.left = (-frustumHeight * aspect) / 2;
      this.orthoCamera.right = (frustumHeight * aspect) / 2;
      this.orthoCamera.updateProjectionMatrix();

      this.renderer.setSize(width, height);
      this.composer.setSize(width, height);
      this.setRenderPixelRatio(this.getViewportPixelRatio());
      this.requestRender();
    });
  }

  getViewportPixelRatio() {
    return Math.min(window.devicePixelRatio, this.mode === 'render' ? 2 : 1.5);
  }

  setRenderPixelRatio(ratio) {
    if (this.renderer.getPixelRatio() === ratio) return;
    this.renderer.setPixelRatio(ratio);
    this.composer.setPixelRatio(ratio);
  }

  requestRender(updateShadows = false) {
    if (updateShadows) this.renderer.shadowMap.needsUpdate = true;
    if (this.frameRequest !== null || document.hidden) return;
    this.frameRequest = requestAnimationFrame((time) => {
      this.frameRequest = null;
      if (document.hidden) return;
      if (this.frameUpdate) {
        const dt = this.previousFrameTime === null ? 0 : (time - this.previousFrameTime) / 1000;
        this.previousFrameTime = time;
        this.frameUpdate(dt);
      }
      this.render();
      if (this.frameUpdate || this.targetLerp) this.requestRender();
    });
  }

  setFrameUpdate(update) {
    this.frameUpdate = update;
    this.previousFrameTime = null;
    this.requestRender();
  }

  render() {
    if (this.targetLerp) {
      const now = performance.now();
      const elapsed = now - this.targetLerp.startTime;
      const progress = Math.min(1, Math.max(0, elapsed / this.targetLerp.duration));
      // Curva ease-out cuadrática
      const ease = progress * (2 - progress);
      this.controls.target.lerpVectors(this.targetLerp.start, this.targetLerp.end, ease);
      if (progress >= 1) {
        this.targetLerp = null;
      }
    }

    if (this.controls.enabled) {
      this.controls.update();
    }
    this.composer.render();
  }
}
