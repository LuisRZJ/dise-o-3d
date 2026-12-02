import * as THREE from 'three';
import { parseKey, keyOf } from '../core/VoxelStore.js';

export class VoxelMeshBuilder {
  constructor(sceneManager, store) {
    this.sceneManager = sceneManager;
    this.scene = sceneManager.scene;
    this.store = store;

    this.voxelGroup = new THREE.Group();
    this.scene.add(this.voxelGroup);

    this.selectionGroup = new THREE.Group();
    this.scene.add(this.selectionGroup);

    this.ghostGroup = new THREE.Group();
    this.scene.add(this.ghostGroup);

    this.unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.unitCylinderGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 24);
    this.unitConeGeo = new THREE.ConeGeometry(0.5, 1, 24);
    this.unitSphereGeo = new THREE.SphereGeometry(0.5, 24, 16);
    this.unitWedgeGeo = this.createWedgeGeometry();
    this.unitTorusGeo = new THREE.TorusGeometry(0.35, 0.15, 16, 24);

    // Alisado de Bordes & Biseles
    this.unitRoundEdgeGeo = this.createRoundEdgeGeometry();
    this.unitRoundCornerGeo = this.createRoundCornerGeometry();
    this.unitCornerWedgeGeo = this.createCornerWedgeGeometry();
    this.unitInnerWedgeGeo = this.createInnerWedgeGeometry();
    this.unitConcaveEdgeGeo = this.createConcaveEdgeGeometry();

    // Polígonos & Estructuras
    this.unitStairsGeo = this.createStairsGeometry();
    this.unitPyramidGeo = this.createPyramidGeometry();
    this.unitTrianglePrismGeo = new THREE.CylinderGeometry(0.577, 0.577, 1, 3);
    this.unitHexagonGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 6);
    this.unitOctagonGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8);

    this.geometries = {
      box: this.unitBoxGeo,
      cylinder: this.unitCylinderGeo,
      cone: this.unitConeGeo,
      sphere: this.unitSphereGeo,
      wedge: this.unitWedgeGeo,
      torus: this.unitTorusGeo,
      // Alisado & Biseles
      round_edge: this.unitRoundEdgeGeo,
      round_corner: this.unitRoundCornerGeo,
      corner_wedge: this.unitCornerWedgeGeo,
      inner_wedge: this.unitInnerWedgeGeo,
      concave_edge: this.unitConcaveEdgeGeo,
      // Polígonos & Estructuras
      stairs: this.unitStairsGeo,
      pyramid: this.unitPyramidGeo,
      triangle_prism: this.unitTrianglePrismGeo,
      hexagon: this.unitHexagonGeo,
      octagon: this.unitOctagonGeo
    };

    this.selectionBoxGeo = new THREE.BoxGeometry(1.03, 1.03, 1.03);
    this.ghostBoxGeo = new THREE.BoxGeometry(1.015, 1.015, 1.015);

    this.edgeTexture = this.createVoxelEdgeTexture();
    this.materials = this.createMaterials();

    this.instancedMeshes = [];
    this.dummy = new THREE.Object3D();
    this.tempColor = new THREE.Color();

    this.initGhostPool();
    this.initSelectionOverlay();

    this.sceneManager.addEventListener('viewchange', ({ detail: key }) => {
      if (key === 'showEdges') this.setShowEdges(this.sceneManager.settings.showEdges);
      if (key === 'enableAO') this.rebuild();
      if (key === 'mode' && this.sceneManager.mode === 'render') this.clearGhostPreview();
    });
  }

  createWedgeGeometry() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      // Cara inferior (y = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,   0.5, -0.5,  0.5,
      -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,  -0.5, -0.5,  0.5,
      // Cara trasera vertical (z = -0.5)
       0.5, -0.5, -0.5,  -0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,
       0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,   0.5,  0.5, -0.5,
      // Cara inclinada (de la cumbrera z=-0.5 a la base z=0.5)
      -0.5,  0.5, -0.5,  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,
      -0.5,  0.5, -0.5,   0.5, -0.5,  0.5,   0.5,  0.5, -0.5,
      // Triángulo izquierdo (x = -0.5)
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,  -0.5,  0.5, -0.5,
      // Triángulo derecho (x = 0.5)
       0.5, -0.5,  0.5,   0.5, -0.5, -0.5,   0.5,  0.5, -0.5
    ]);

    const uvs = new Float32Array([
      0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
      0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
      0, 1,  0, 0,  1, 0,   0, 1,  1, 0,  1, 1,
      0, 0,  1, 0,  0, 1,
      1, 0,  0, 0,  0, 1
    ]);

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 1. Borde Redondeado (Cuarto de cilindro a 90° para aristas convexas)
  createRoundEdgeGeometry(segments = 12) {
    const positions = [];
    const uvs = [];

    const arcPoints = [];
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * (Math.PI / 2);
      const z = -0.5 + Math.cos(theta);
      const y = -0.5 + Math.sin(theta);
      arcPoints.push({ y, z, u: i / segments });
    }

    // Superficie curva convexa (extruida a lo largo de X de -0.5 a 0.5)
    for (let i = 0; i < segments; i++) {
      const p0 = arcPoints[i];
      const p1 = arcPoints[i + 1];
      positions.push(-0.5, p0.y, p0.z,  0.5, p0.y, p0.z,  0.5, p1.y, p1.z);
      uvs.push(0, p0.u,  1, p0.u,  1, p1.u);
      positions.push(-0.5, p0.y, p0.z,  0.5, p1.y, p1.z, -0.5, p1.y, p1.z);
      uvs.push(0, p0.u,  1, p1.u,  0, p1.u);
    }

    // Cara inferior plana (y = -0.5)
    positions.push(-0.5, -0.5, -0.5,  0.5, -0.5,  0.5,  0.5, -0.5, -0.5);
    uvs.push(0, 0,  1, 1,  1, 0);
    positions.push(-0.5, -0.5, -0.5, -0.5, -0.5,  0.5,  0.5, -0.5,  0.5);
    uvs.push(0, 0,  0, 1,  1, 1);

    // Cara trasera vertical (z = -0.5)
    positions.push( 0.5, -0.5, -0.5, -0.5,  0.5, -0.5, -0.5, -0.5, -0.5);
    uvs.push(1, 0,  0, 1,  0, 0);
    positions.push( 0.5, -0.5, -0.5,  0.5,  0.5, -0.5, -0.5,  0.5, -0.5);
    uvs.push(1, 0,  1, 1,  0, 1);

    // Caras laterales izquierda y derecha
    for (let i = 0; i < segments; i++) {
      const p0 = arcPoints[i];
      const p1 = arcPoints[i + 1];
      // Izquierda (x = -0.5)
      positions.push(-0.5, -0.5, -0.5, -0.5, p0.y, p0.z, -0.5, p1.y, p1.z);
      uvs.push(0, 0, p0.z + 0.5, p0.y + 0.5, p1.z + 0.5, p1.y + 0.5);
      // Derecha (x = 0.5)
      positions.push( 0.5, -0.5, -0.5,  0.5, p1.y, p1.z,  0.5, p0.y, p0.z);
      uvs.push(0, 0, p1.z + 0.5, p1.y + 0.5, p0.z + 0.5, p0.y + 0.5);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 2. Esquina Redondeada (Octavo de esfera para vértices de 3 aristas curvas)
  createRoundCornerGeometry(segments = 8) {
    const positions = [];
    const uvs = [];

    const grid = [];
    for (let i = 0; i <= segments; i++) {
      const row = [];
      const phi = (i / segments) * (Math.PI / 2);
      for (let j = 0; j <= segments; j++) {
        const theta = (j / segments) * (Math.PI / 2);
        const x = -0.5 + Math.sin(phi) * Math.cos(theta);
        const z = -0.5 + Math.sin(phi) * Math.sin(theta);
        const y = -0.5 + Math.cos(phi);
        row.push({ x, y, z, u: j / segments, v: i / segments });
      }
      grid.push(row);
    }

    // Triángulos de la cúpula esférica
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < segments; j++) {
        const p00 = grid[i][j];
        const p01 = grid[i][j + 1];
        const p10 = grid[i + 1][j];
        const p11 = grid[i + 1][j + 1];

        positions.push(p00.x, p00.y, p00.z,  p10.x, p10.y, p10.z,  p01.x, p01.y, p01.z);
        uvs.push(p00.u, p00.v,  p10.u, p10.v,  p01.u, p01.v);
        positions.push(p01.x, p01.y, p01.z,  p10.x, p10.y, p10.z,  p11.x, p11.y, p11.z);
        uvs.push(p01.u, p01.v,  p10.u, p10.v,  p11.u, p11.v);
      }
    }

    // 3 caras planas de cierre en los planos ortogonales
    // Cara inferior (y = -0.5)
    for (let j = 0; j < segments; j++) {
      const pA = grid[segments][j];
      const pB = grid[segments][j + 1];
      positions.push(-0.5, -0.5, -0.5,  pB.x, -0.5, pB.z,  pA.x, -0.5, pA.z);
      uvs.push(0, 0,  pB.x + 0.5, pB.z + 0.5,  pA.x + 0.5, pA.z + 0.5);
    }

    // Cara trasera (z = -0.5)
    for (let i = 0; i < segments; i++) {
      const pA = grid[i][0];
      const pB = grid[i + 1][0];
      positions.push(-0.5, -0.5, -0.5,  pA.x, pA.y, -0.5,  pB.x, pB.y, -0.5);
      uvs.push(0, 0,  pA.x + 0.5, pA.y + 0.5,  pB.x + 0.5, pB.y + 0.5);
    }

    // Cara lateral izquierda (x = -0.5)
    for (let i = 0; i < segments; i++) {
      const pA = grid[i][segments];
      const pB = grid[i + 1][segments];
      positions.push(-0.5, -0.5, -0.5,  -0.5, pB.y, pB.z,  -0.5, pA.y, pA.z);
      uvs.push(0, 0,  pB.z + 0.5, pB.y + 0.5,  pA.z + 0.5, pA.y + 0.5);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 3. Esquina de Rampa Exterior (Techo a 4 aguas / Remate exterior a 45°)
  createCornerWedgeGeometry() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      // Cara inferior (y = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,   0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,
      // Cara trasera vertical (z = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,
      // Cara izquierda vertical (x = -0.5)
      -0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,  -0.5, -0.5,  0.5,
      // Cara inclinada 1 (cae a +X)
      -0.5,  0.5, -0.5,   0.5, -0.5, -0.5,   0.5, -0.5,  0.5,
      // Cara inclinada 2 (cae a +Z)
      -0.5,  0.5, -0.5,   0.5, -0.5,  0.5,  -0.5, -0.5,  0.5
    ]);
    const uvs = new Float32Array([
      0, 0,  1, 1,  1, 0,
      0, 0,  0, 1,  1, 1,
      0, 0,  1, 0,  0, 1,
      0, 0,  0, 1,  1, 0,
      0, 1,  1, 0,  1, 1,
      0, 1,  1, 1,  0, 0
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 4. Rincón Interior de Rampa (Limahoya / Encuentro interior a 45°)
  createInnerWedgeGeometry() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      // Cara inferior (y = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,   0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,
      // Cara trasera vertical (z = -0.5)
      -0.5, -0.5, -0.5,   0.5,  0.5, -0.5,   0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,   0.5,  0.5, -0.5,
      // Cara izquierda vertical (x = -0.5)
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,  -0.5,  0.5,  0.5,
      -0.5, -0.5, -0.5,  -0.5,  0.5,  0.5,  -0.5,  0.5, -0.5,
      // Cara inclinada trasera
      -0.5,  0.5, -0.5,   0.5,  0.5, -0.5,   0.5, -0.5,  0.5,
      // Cara inclinada lateral
      -0.5,  0.5, -0.5,   0.5, -0.5,  0.5,  -0.5,  0.5,  0.5,
      // Cara frontal derecha (x = 0.5)
       0.5, -0.5, -0.5,   0.5,  0.5, -0.5,   0.5, -0.5,  0.5,
      // Cara frontal delantera (z = 0.5)
      -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,  -0.5,  0.5,  0.5
    ]);
    const uvs = new Float32Array([
      0, 0,  1, 1,  1, 0,
      0, 0,  0, 1,  1, 1,
      0, 0,  1, 1,  1, 0,
      0, 0,  0, 1,  1, 1,
      0, 0,  1, 1,  1, 0,
      0, 0,  1, 1,  0, 1,
      0, 1,  1, 1,  1, 0,
      0, 1,  1, 0,  0, 0,
      0, 0,  0, 1,  1, 0,
      0, 0,  1, 0,  0, 1
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 5. Borde Cóncavo / Moldura interior
  createConcaveEdgeGeometry(segments = 12) {
    const positions = [];
    const uvs = [];

    const arcPoints = [];
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * (Math.PI / 2);
      const z = 0.5 - Math.cos(theta);
      const y = 0.5 - Math.sin(theta);
      arcPoints.push({ y, z, u: i / segments });
    }

    // Superficie curva cóncava
    for (let i = 0; i < segments; i++) {
      const p0 = arcPoints[i];
      const p1 = arcPoints[i + 1];
      positions.push(-0.5, p0.y, p0.z,  0.5, p1.y, p1.z,  0.5, p0.y, p0.z);
      uvs.push(0, p0.u,  1, p1.u,  1, p0.u);
      positions.push(-0.5, p0.y, p0.z, -0.5, p1.y, p1.z,  0.5, p1.y, p1.z);
      uvs.push(0, p0.u,  0, p1.u,  1, p1.u);
    }

    // Cara inferior (y = -0.5)
    positions.push(-0.5, -0.5, -0.5,  0.5, -0.5,  0.5,  0.5, -0.5, -0.5);
    uvs.push(0, 0, 1, 1, 1, 0);
    positions.push(-0.5, -0.5, -0.5, -0.5, -0.5,  0.5,  0.5, -0.5,  0.5);
    uvs.push(0, 0, 0, 1, 1, 1);

    // Cara trasera (z = -0.5)
    positions.push( 0.5, -0.5, -0.5, -0.5,  0.5, -0.5, -0.5, -0.5, -0.5);
    uvs.push(1, 0, 0, 1, 0, 0);
    positions.push( 0.5, -0.5, -0.5,  0.5,  0.5, -0.5, -0.5,  0.5, -0.5);
    uvs.push(1, 0, 1, 1, 0, 1);

    // Caras laterales
    for (let i = 0; i < segments; i++) {
      const p0 = arcPoints[i];
      const p1 = arcPoints[i + 1];
      positions.push(-0.5, -0.5, -0.5, -0.5, p1.y, p1.z, -0.5, p0.y, p0.z);
      uvs.push(0, 0, p1.z + 0.5, p1.y + 0.5, p0.z + 0.5, p0.y + 0.5);
      positions.push( 0.5, -0.5, -0.5,  0.5, p0.y, p0.z,  0.5, p1.y, p1.z);
      uvs.push(0, 0, p0.z + 0.5, p0.y + 0.5, p1.z + 0.5, p1.y + 0.5);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 6. Escalera Arquitectónica (2 peldaños proporcionales)
  createStairsGeometry() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      // Cara inferior (y = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,   0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,
      // Cara trasera (z = -0.5)
       0.5, -0.5, -0.5,  -0.5,  0.5, -0.5,  -0.5, -0.5, -0.5,
       0.5, -0.5, -0.5,   0.5,  0.5, -0.5,  -0.5,  0.5, -0.5,
      // Huella superior (y = 0.5, z de -0.5 a 0)
      -0.5,  0.5, -0.5,   0.5,  0.5,  0.0,   0.5,  0.5, -0.5,
      -0.5,  0.5, -0.5,  -0.5,  0.5,  0.0,   0.5,  0.5,  0.0,
      // Contrahuella superior (z = 0, y de 0 a 0.5)
       0.5,  0.0,  0.0,  -0.5,  0.5,  0.0,  -0.5,  0.0,  0.0,
       0.5,  0.0,  0.0,   0.5,  0.5,  0.0,  -0.5,  0.5,  0.0,
      // Huella inferior (y = 0, z de 0 a 0.5)
      -0.5,  0.0,  0.0,   0.5,  0.0,  0.5,   0.5,  0.0,  0.0,
      -0.5,  0.0,  0.0,  -0.5,  0.0,  0.5,   0.5,  0.0,  0.5,
      // Contrahuella inferior (z = 0.5, y de -0.5 a 0)
       0.5, -0.5,  0.5,  -0.5,  0.0,  0.5,  -0.5, -0.5,  0.5,
       0.5, -0.5,  0.5,   0.5,  0.0,  0.5,  -0.5,  0.0,  0.5,
      // Lateral izquierdo (x = -0.5)
      -0.5, -0.5, -0.5,  -0.5,  0.0,  0.5,  -0.5, -0.5,  0.5,
      -0.5, -0.5, -0.5,  -0.5,  0.0, -0.5,  -0.5,  0.0,  0.5,
      -0.5,  0.0, -0.5,  -0.5,  0.5,  0.0,  -0.5,  0.0,  0.0,
      -0.5,  0.0, -0.5,  -0.5,  0.5, -0.5,  -0.5,  0.5,  0.0,
      // Lateral derecho (x = 0.5)
       0.5, -0.5, -0.5,   0.5, -0.5,  0.5,   0.5,  0.0,  0.5,
       0.5, -0.5, -0.5,   0.5,  0.0,  0.5,   0.5,  0.0, -0.5,
       0.5,  0.0, -0.5,   0.5,  0.0,  0.0,   0.5,  0.5,  0.0,
       0.5,  0.0, -0.5,   0.5,  0.5,  0.0,   0.5,  0.5, -0.5
    ]);
    const uvs = new Float32Array((positions.length / 3) * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  // 7. Pirámide Cuadrangular
  createPyramidGeometry() {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array([
      // Cara inferior (y = -0.5)
      -0.5, -0.5, -0.5,   0.5, -0.5,  0.5,   0.5, -0.5, -0.5,
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,
      // Cara delantera (+Z)
      -0.5, -0.5,  0.5,   0.5, -0.5,  0.5,   0.0,  0.5,  0.0,
      // Cara trasera (-Z)
       0.5, -0.5, -0.5,  -0.5, -0.5, -0.5,   0.0,  0.5,  0.0,
      // Cara derecha (+X)
       0.5, -0.5,  0.5,   0.5, -0.5, -0.5,   0.0,  0.5,  0.0,
      // Cara izquierda (-X)
      -0.5, -0.5, -0.5,  -0.5, -0.5,  0.5,   0.0,  0.5,  0.0
    ]);
    const uvs = new Float32Array((positions.length / 3) * 2);
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  }

  createVoxelEdgeTexture() {
    const size = 256;
    const border = 7;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    // Centro blanco puro (multiplica 1.0 con instanceColor)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);

    // Bisel interior suave
    ctx.strokeStyle = '#EBE6DC';
    ctx.lineWidth = border * 2;
    ctx.strokeRect(border, border, size - border * 2, size - border * 2);

    // Borde exterior técnico nítido
    ctx.strokeStyle = '#B8B2A6';
    ctx.lineWidth = border;
    ctx.strokeRect(border / 2, border / 2, size - border, size - border);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  }

  createMaterials() {
    const tex = this.edgeTexture;

    const matte = new THREE.MeshStandardMaterial({
      roughness: 0.78,
      metalness: 0.06,
      map: tex
    });

    const metal = new THREE.MeshStandardMaterial({
      roughness: 0.22,
      metalness: 0.86,
      map: tex
    });

    const glass = new THREE.MeshPhysicalMaterial({
      roughness: 0.12,
      metalness: 0.08,
      transparent: true,
      opacity: 0.52,
      transmission: 0.25,
      ior: 1.45,
      depthWrite: false,
      map: tex
    });

    const emissive = new THREE.MeshStandardMaterial({
      roughness: 0.3,
      metalness: 0.0,
      emissive: new THREE.Color('#FFFFFF'),
      emissiveIntensity: 1.45,
      map: tex
    });

    // Hacer que el color de instancia controle también la radiancia emisiva
    emissive.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        'vec3 totalEmissiveRadiance = emissive;',
        'vec3 totalEmissiveRadiance = emissive * vColor;'
      );
    };

    return { matte, metal, glass, emissive };
  }

  setShowEdges(showEdges) {
    const mapTex = showEdges ? this.edgeTexture : null;
    for (const mat of Object.values(this.materials)) {
      mat.map = mapTex;
      mat.needsUpdate = true;
    }
    this.sceneManager.requestRender();
  }

  // Calcula un factor de oclusión ambiental rápido según vecinos inmediatos
  computeVoxelAO(x, y, z) {
    if (!this.sceneManager.settings.enableAO) return 1.0;

    let occluders = 0;
    // Vecinos superiores y diagonales superiores generan sombra de cavidad
    if (this.store.hasVoxel(x, y + 1, z)) occluders += 2.2;
    if (this.store.hasVoxel(x + 1, y + 1, z)) occluders += 0.7;
    if (this.store.hasVoxel(x - 1, y + 1, z)) occluders += 0.7;
    if (this.store.hasVoxel(x, y + 1, z + 1)) occluders += 0.7;
    if (this.store.hasVoxel(x, y + 1, z - 1)) occluders += 0.7;

    // Vecinos laterales directos
    let sideNeighbors = 0;
    if (this.store.hasVoxel(x + 1, y, z)) sideNeighbors++;
    if (this.store.hasVoxel(x - 1, y, z)) sideNeighbors++;
    if (this.store.hasVoxel(x, y, z + 1)) sideNeighbors++;
    if (this.store.hasVoxel(x, y, z - 1)) sideNeighbors++;

    if (sideNeighbors >= 3) occluders += 1.2;

    // Sombra de contacto contra el suelo (y = 0)
    if (y === 0) occluders += 0.45;

    const attenuation = Math.min(0.26, occluders * 0.045);
    return 1.0 - attenuation;
  }

  rebuild() {
    // Limpiar mallas previas
    for (const mesh of this.instancedMeshes) {
      this.voxelGroup.remove(mesh);
      mesh.dispose();
    }
    this.instancedMeshes = [];
    this.sceneManager.requestRender(true);

    if (this.store.voxels.size === 0) {
      this.rebuildSelectionOverlay();
      return;
    }

    // Agrupar piezas por combinación de forma geométrica y material
    const buckets = new Map();

    for (const [key, data] of this.store.voxels.entries()) {
      const shape = this.geometries[data.shape] ? data.shape : 'box';
      const matType = this.materials[data.material] ? data.material : 'matte';
      const bucketKey = `${shape}:${matType}`;

      let bucket = buckets.get(bucketKey);
      if (!bucket) {
        bucket = { shape, matType, items: [] };
        buckets.set(bucketKey, bucket);
      }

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

      bucket.items.push({ key, data, pos, size, rot, shape });
    }

    // Construir InstancedMesh para cada bucket de forma y material
    for (const [bucketKey, bucket] of buckets.entries()) {
      const { shape, matType, items } = bucket;
      if (items.length === 0) continue;

      const geo = this.geometries[shape] || this.unitBoxGeo;
      const mat = this.materials[matType];

      const instMesh = new THREE.InstancedMesh(geo, mat, items.length);
      instMesh.castShadow = matType !== 'glass';
      instMesh.receiveShadow = true;
      instMesh.userData.items = new Array(items.length);
      instMesh.userData.coords = new Array(items.length);
      instMesh.userData.materialType = matType;
      instMesh.userData.shapeType = shape;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        this.dummy.position.set(item.pos.x, item.pos.y, item.pos.z);
        this.dummy.rotation.set(item.rot.x, item.rot.y, item.rot.z);
        this.dummy.scale.set(item.size.x, item.size.y, item.size.z);
        this.dummy.updateMatrix();
        instMesh.setMatrixAt(i, this.dummy.matrix);

        this.tempColor.set(item.data.color);
        if (matType !== 'emissive') {
          const ao = this.computeVoxelAO(item.pos.x, Math.max(0, item.pos.y - item.size.y / 2), item.pos.z);
          this.tempColor.multiplyScalar(ao);
        }
        instMesh.setColorAt(i, this.tempColor);

        const pieceInfo = {
          x: Math.round(item.pos.x),
          y: Math.round(item.pos.y - item.size.y / 2),
          z: Math.round(item.pos.z),
          key: item.key,
          id: item.key,
          piece: item
        };
        instMesh.userData.coords[i] = pieceInfo;
        instMesh.userData.items[i] = pieceInfo;
      }

      instMesh.instanceMatrix.needsUpdate = true;
      if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
      instMesh.computeBoundingSphere();

      this.voxelGroup.add(instMesh);
      this.instancedMeshes.push(instMesh);
    }

    this.rebuildSelectionOverlay();
  }

  initSelectionOverlay() {
    this.selectionMat = new THREE.MeshBasicMaterial({
      color: '#CB4B16',
      wireframe: true,
      transparent: true,
      opacity: 0.85
    });
    this.selectionInstanced = null;
    this.selectionBoundsHelper = null;
  }

  rebuildSelectionOverlay() {
    const hadSelection = this.selectionInstanced !== null;
    if (this.selectionInstanced) {
      this.selectionGroup.remove(this.selectionInstanced);
      this.selectionInstanced.dispose();
      this.selectionInstanced = null;
    }
    if (this.selectionBoundsHelper) {
      this.selectionGroup.remove(this.selectionBoundsHelper);
      this.selectionBoundsHelper.geometry.dispose();
      this.selectionBoundsHelper = null;
    }

    const count = this.store.selectedKeys.size;
    if (hadSelection || count > 0) this.sceneManager.requestRender();
    if (count === 0) return;

    this.selectionInstanced = new THREE.InstancedMesh(
      this.selectionBoxGeo,
      this.selectionMat,
      count
    );

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    let idx = 0;
    for (const key of this.store.selectedKeys) {
      const piece = this.store.voxels.get(key);
      if (!piece) continue;

      let cx = 0, cy = 0.5, cz = 0;
      let sx = 1, sy = 1, sz = 1;
      let rx = 0, ry = 0, rz = 0;

      if (piece.position) {
        cx = piece.position.x;
        cy = piece.position.y;
        cz = piece.position.z;
        if (piece.size) {
          sx = piece.size.x;
          sy = piece.size.y;
          sz = piece.size.z;
        }
        if (piece.rotation) {
          rx = piece.rotation.x;
          ry = piece.rotation.y;
          rz = piece.rotation.z;
        }
      } else if (key.includes(',')) {
        const p = parseKey(key);
        cx = p.x;
        cy = p.y + 0.5;
        cz = p.z;
      }

      this.dummy.position.set(cx, cy, cz);
      this.dummy.rotation.set(rx, ry, rz);
      this.dummy.scale.set(sx * 1.025, sy * 1.025, sz * 1.025);
      this.dummy.updateMatrix();
      this.selectionInstanced.setMatrixAt(idx++, this.dummy.matrix);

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

    this.selectionInstanced.count = idx;
    this.selectionInstanced.instanceMatrix.needsUpdate = true;
    this.selectionGroup.add(this.selectionInstanced);

    if (idx > 0) {
      const w = maxX - minX + 0.08;
      const h = maxY - minY + 0.08;
      const d = maxZ - minZ + 0.08;
      const boxGeo = new THREE.BoxGeometry(w, h, d);
      const edges = new THREE.EdgesGeometry(boxGeo);
      boxGeo.dispose();

      this.selectionBoundsHelper = new THREE.LineSegments(
        edges,
        new THREE.LineBasicMaterial({ color: '#CB4B16' })
      );
      this.selectionBoundsHelper.position.set(
        (minX + maxX) / 2,
        (minY + maxY) / 2,
        (minZ + maxZ) / 2
      );
      this.selectionGroup.add(this.selectionBoundsHelper);
    }
  }

  initGhostPool() {
    this.maxGhostInstances = 8000;
    this.ghostMat = new THREE.MeshBasicMaterial({
      color: '#CB4B16',
      transparent: true,
      opacity: 0.45,
      depthWrite: false
    });

    this.ghostInstanced = new THREE.InstancedMesh(
      this.ghostBoxGeo,
      this.ghostMat,
      this.maxGhostInstances
    );
    this.ghostInstanced.count = 0;
    this.ghostGroup.add(this.ghostInstanced);

    // Malla individual para previsualización fantasma de piezas paramétricas
    this.ghostPieceMesh = new THREE.Mesh(this.unitBoxGeo, this.ghostMat);
    this.ghostPieceMesh.visible = false;
    this.ghostGroup.add(this.ghostPieceMesh);

    // Indicador visual de punto de anclaje (esfera pequeña de contacto)
    this.anchorIndicator = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 12, 12),
      new THREE.MeshBasicMaterial({ color: '#CB4B16', depthTest: false })
    );
    this.anchorIndicator.visible = false;
    this.ghostGroup.add(this.anchorIndicator);

    // Cursor de borde nítido para el vóxel bajo el puntero
    const cursorEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.03, 1.03, 1.03));
    this.cursorOutline = new THREE.LineSegments(
      cursorEdges,
      new THREE.LineBasicMaterial({ color: '#435155' })
    );
    this.cursorOutline.visible = false;
    this.ghostGroup.add(this.cursorOutline);
  }

  updateGhostPiece(transform, options = {}) {
    const { color = this.store.activeBrush.color, opacity = 0.45 } = options;
    this.ghostMat.color.set(color);
    this.ghostMat.opacity = opacity;

    const geo = this.geometries[transform.shape] || this.unitBoxGeo;
    if (this.ghostPieceMesh.geometry !== geo) {
      this.ghostPieceMesh.geometry = geo;
    }

    this.ghostPieceMesh.position.set(transform.position.x, transform.position.y, transform.position.z);
    this.ghostPieceMesh.rotation.set(transform.rotation.x, transform.rotation.y, transform.rotation.z);
    this.ghostPieceMesh.scale.set(transform.size.x, transform.size.y, transform.size.z);
    this.ghostPieceMesh.visible = true;

    if (transform.anchorPoint) {
      this.anchorIndicator.position.set(transform.anchorPoint.x, transform.anchorPoint.y, transform.anchorPoint.z);
      this.anchorIndicator.visible = true;
    } else {
      this.anchorIndicator.visible = false;
    }

    this.ghostInstanced.count = 0;
    this.cursorOutline.visible = false;
    this.sceneManager.requestRender();
  }

  updateGhostPreview(coords, options = {}) {
    this.sceneManager.requestRender();
    const {
      color = '#CB4B16',
      opacity = 0.42,
      includeSymmetry = true,
      primaryCursor = null
    } = options;

    if (this.ghostPieceMesh) this.ghostPieceMesh.visible = false;
    if (this.anchorIndicator) this.anchorIndicator.visible = false;

    if (primaryCursor) {
      this.cursorOutline.position.set(primaryCursor.x, primaryCursor.y + 0.5, primaryCursor.z);
      this.cursorOutline.visible = true;
    } else if (coords && coords.length === 1) {
      this.cursorOutline.position.set(coords[0].x, coords[0].y + 0.5, coords[0].z);
      this.cursorOutline.visible = true;
    } else {
      this.cursorOutline.visible = false;
    }

    if (!coords || coords.length === 0) {
      this.ghostInstanced.count = 0;
      return;
    }

    this.ghostMat.color.set(color);
    this.ghostMat.opacity = opacity;

    const unique = new Map();
    for (const c of coords) {
      if (includeSymmetry) {
        const symList = this.store.getSymmetricCoords(c.x, c.y, c.z);
        for (const sc of symList) {
          unique.set(keyOf(sc.x, sc.y, sc.z), sc);
        }
      } else {
        unique.set(keyOf(c.x, c.y, c.z), c);
      }
      if (unique.size >= this.maxGhostInstances) break;
    }

    let idx = 0;
    for (const c of unique.values()) {
      if (idx >= this.maxGhostInstances) break;
      this.dummy.position.set(c.x, c.y + 0.5, c.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(1, 1, 1);
      this.dummy.updateMatrix();
      this.ghostInstanced.setMatrixAt(idx++, this.dummy.matrix);
    }

    this.ghostInstanced.count = idx;
    this.ghostInstanced.instanceMatrix.needsUpdate = true;
  }

  clearGhostPreview() {
    if (this.ghostInstanced.count || this.cursorOutline.visible ||
        this.ghostPieceMesh?.visible || this.anchorIndicator?.visible) {
      this.sceneManager.requestRender();
    }
    this.ghostInstanced.count = 0;
    this.cursorOutline.visible = false;
    if (this.ghostPieceMesh) this.ghostPieceMesh.visible = false;
    if (this.anchorIndicator) this.anchorIndicator.visible = false;
  }

  getRaycastTargets() {
    return [...this.instancedMeshes, this.sceneManager.raycastPlane];
  }
}
