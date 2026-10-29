/**
 * RBXMXCodec - Serializador de modelos para Roblox Studio (.rbxmx)
 * 
 * Convierte el almacén de piezas y vóxeles 3D (VoxelStore) en un archivo XML
 * nativo compatible con Roblox Studio, respetando:
 * - Geometrías primitivas nativas (Part Block, Ball, Cylinder, WedgePart, CornerWedgePart).
 * - Descomposición procedural de geometrías (escaleras y pirámides).
 * - Matriz ortonormal CFrame de 3x3 y compensación de coordenadas/pivotes.
 * - Mapeo de paleta de colores (Color3 y Color3uint8).
 * - Presets de materiales de Roblox Studio (SmoothPlastic, Metal, Glass, Neon).
 * - Estabilidad física (Anchored = true, CanCollide = true).
 */

const MATERIAL_TOKEN_MAP = {
  matte: 272,    // Enum.Material.SmoothPlastic
  metal: 1088,   // Enum.Material.Metal
  glass: 1568,   // Enum.Material.Glass
  emissive: 288  // Enum.Material.Neon
};

function escapeXml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function hexToRgb(hex) {
  let clean = (hex || '#CB4B16').replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map(c => c + c).join('');
  }
  const num = parseInt(clean, 16);
  if (isNaN(num)) return { r: 203, g: 75, b: 22 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255
  };
}

function colorToColor3uint8(r, g, b) {
  return ((255 << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

function eulerToMatrix(rx, ry, rz) {
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  return [
    [cy * cz, -cy * sz, sy],
    [sx * sy * cz + cx * sz, -sx * sy * sz + cx * cz, -sx * cy],
    [-cx * sy * cz + sx * sz, cx * sy * sz + sx * cz, cx * cy]
  ];
}

function multiplyMatrices(A, B) {
  const C = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0]
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      C[r][c] = A[r][0] * B[0][c] + A[r][1] * B[1][c] + A[r][2] * B[2][c];
    }
  }
  return C;
}

function transformLocalOffset(pos, R, localOffset) {
  const { x: lx, y: ly, z: lz } = localOffset;
  return {
    x: pos.x + (R[0][0] * lx + R[0][1] * ly + R[0][2] * lz),
    y: pos.y + (R[1][0] * lx + R[1][1] * ly + R[1][2] * lz),
    z: pos.z + (R[2][0] * lx + R[2][1] * ly + R[2][2] * lz)
  };
}

function roundDec(val, decimals = 4) {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export class RBXMXCodec {
  /**
   * Codifica el almacén de vóxeles actual o un documento JSON de VOXEL Studio a formato XML .rbxmx.
   * 
   * @param {Object} storeOrDoc Instancia de VoxelStore o documento plano { voxels: [...] }
   * @param {string} [projectName] Nombre de la estructura / modelo
   * @returns {string} Contenido XML completo del archivo .rbxmx
   */
  static encode(storeOrDoc, projectName = 'ModeloVoxel') {
    let pieces = [];
    let title = projectName || 'ModeloVoxel';

    if (storeOrDoc && typeof storeOrDoc.toJSON === 'function') {
      const doc = storeOrDoc.toJSON(title);
      pieces = doc.voxels || [];
      title = doc.name || title;
    } else if (storeOrDoc && Array.isArray(storeOrDoc.voxels)) {
      pieces = storeOrDoc.voxels;
      title = storeOrDoc.name || title;
    } else if (storeOrDoc && storeOrDoc.voxels instanceof Map) {
      // Directo desde Map de VoxelStore
      for (const [key, data] of storeOrDoc.voxels.entries()) {
        pieces.push({
          id: key,
          shape: data.shape || 'box',
          size: [data.size?.x ?? 1, data.size?.y ?? 1, data.size?.z ?? 1],
          pos: data.position ? [data.position.x, data.position.y, data.position.z] : [0, 0.5, 0],
          rot: data.rotation ? [data.rotation.x, data.rotation.y, data.rotation.z] : [0, 0, 0],
          c: data.color || '#CB4B16',
          m: data.material || 'matte',
          o: data.opacity ?? 1.0,
          e: data.emissive ?? 0.0
        });
      }
    }

    let referentCounter = 1;
    const nextReferent = () => `RBX_${referentCounter++}`;

    const lines = [];
    lines.push('<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">');
    lines.push('  <Meta name="ExplicitAutoJoints">true</Meta>');
    lines.push(`  <Item class="Model" referent="RBX_ROOT">`);
    lines.push('    <Properties>');
    lines.push(`      <string name="Name">${escapeXml(title)}</string>`);
    lines.push('    </Properties>');

    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      const shape = piece.shape || 'box';
      const sx = Math.max(0.01, piece.size ? piece.size[0] : 1);
      const sy = Math.max(0.01, piece.size ? piece.size[1] : 1);
      const sz = Math.max(0.01, piece.size ? piece.size[2] : 1);

      let px = piece.pos ? piece.pos[0] : (piece.x ?? 0);
      let py = piece.pos ? piece.pos[1] : ((piece.y ?? 0) + sy / 2);
      let pz = piece.pos ? piece.pos[2] : (piece.z ?? 0);

      const rx = piece.rot ? piece.rot[0] : 0;
      const ry = piece.rot ? piece.rot[1] : 0;
      const rz = piece.rot ? piece.rot[2] : 0;

      const hex = piece.c || piece.color || '#CB4B16';
      const mat = piece.m || piece.material || 'matte';
      const opacity = typeof piece.o === 'number' ? piece.o : (typeof piece.opacity === 'number' ? piece.opacity : 1.0);
      const transparency = opacity < 0.98 ? Math.max(0, Math.min(1, 1.0 - opacity)) : 0.0;

      const rgb = hexToRgb(hex);
      const colorUint8 = colorToColor3uint8(rgb.r, rgb.g, rgb.b);
      const materialToken = MATERIAL_TOKEN_MAP[mat] || MATERIAL_TOKEN_MAP.matte;
      const baseRotation = eulerToMatrix(rx, ry, rz);
      const pos = { x: px, y: py, z: pz };

      // Rutinas según la geometría
      if (shape === 'stairs') {
        // Descomposición procedural de escalera (2 peldaños) en un sub-modelo
        lines.push(`    <Item class="Model" referent="${nextReferent()}">`);
        lines.push('      <Properties>');
        lines.push(`        <string name="Name">${escapeXml(`Escalera_${i + 1}`)}</string>`);
        lines.push('      </Properties>');

        // 1. Base / Peldaño trasero
        const pos1 = transformLocalOffset(pos, baseRotation, { x: 0, y: 0, z: -sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Peldano_Superior',
          itemClass: 'Part',
          shapeToken: 1, // Block
          size: { x: sx, y: sy, z: sz / 2 },
          pos: pos1,
          matrix: baseRotation,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        // 2. Peldaño inferior delantero
        const pos2 = transformLocalOffset(pos, baseRotation, { x: 0, y: -sy / 4, z: sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Peldano_Inferior',
          itemClass: 'Part',
          shapeToken: 1, // Block
          size: { x: sx, y: sy / 2, z: sz / 2 },
          pos: pos2,
          matrix: baseRotation,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        lines.push('    </Item>');
      } else if (shape === 'pyramid') {
        // Descomposición procedural de pirámide de 4 aguas con 4 CornerWedgeParts
        lines.push(`    <Item class="Model" referent="${nextReferent()}">`);
        lines.push('      <Properties>');
        lines.push(`        <string name="Name">${escapeXml(`Piramide_${i + 1}`)}</string>`);
        lines.push('      </Properties>');

        const w = sx / 2;
        const h = sy;
        const d = sz / 2;

        // Cuadrante 1: (-X, -Z)
        const rotQ1 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
        const pQ1 = transformLocalOffset(pos, baseRotation, { x: -sx / 4, y: 0, z: -sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Cuña_NO',
          itemClass: 'CornerWedgePart',
          shapeToken: null,
          size: { x: w, y: h, z: d },
          pos: pQ1,
          matrix: multiplyMatrices(baseRotation, rotQ1),
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        // Cuadrante 2: (+X, -Z) rotado PI/2 en Y
        const rotQ2 = [[0, 0, 1], [0, 1, 0], [-1, 0, 0]];
        const pQ2 = transformLocalOffset(pos, baseRotation, { x: sx / 4, y: 0, z: -sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Cuña_NE',
          itemClass: 'CornerWedgePart',
          shapeToken: null,
          size: { x: d, y: h, z: w },
          pos: pQ2,
          matrix: multiplyMatrices(baseRotation, rotQ2),
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        // Cuadrante 3: (+X, +Z) rotado PI en Y
        const rotQ3 = [[-1, 0, 0], [0, 1, 0], [0, 0, -1]];
        const pQ3 = transformLocalOffset(pos, baseRotation, { x: sx / 4, y: 0, z: sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Cuña_SE',
          itemClass: 'CornerWedgePart',
          shapeToken: null,
          size: { x: w, y: h, z: d },
          pos: pQ3,
          matrix: multiplyMatrices(baseRotation, rotQ3),
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        // Cuadrante 4: (-X, +Z) rotado 3*PI/2 en Y
        const rotQ4 = [[0, 0, -1], [0, 1, 0], [1, 0, 0]];
        const pQ4 = transformLocalOffset(pos, baseRotation, { x: -sx / 4, y: 0, z: sz / 4 });
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: 'Cuña_SO',
          itemClass: 'CornerWedgePart',
          shapeToken: null,
          size: { x: d, y: h, z: w },
          pos: pQ4,
          matrix: multiplyMatrices(baseRotation, rotQ4),
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '      '));

        lines.push('    </Item>');
      } else if (shape === 'cylinder') {
        // En Roblox el cilindro tiene altura a lo largo de X, rotamos 90° en Z y permutamos Size.X y Size.Y
        const cylRotOffset = [
          [0, -1, 0],
          [1,  0, 0],
          [0,  0, 1]
        ];
        const finalMatrix = multiplyMatrices(baseRotation, cylRotOffset);
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: `Cilindro_${i + 1}`,
          itemClass: 'Part',
          shapeToken: 2, // Cylinder
          size: { x: sy, y: sx, z: sz },
          pos,
          matrix: finalMatrix,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '    '));
      } else if (shape === 'sphere') {
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: `Esfera_${i + 1}`,
          itemClass: 'Part',
          shapeToken: 0, // Ball
          size: { x: sx, y: sy, z: sz },
          pos,
          matrix: baseRotation,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '    '));
      } else if (shape === 'wedge' || shape === 'triangle_prism') {
        // Rotación de 180° en Y para alinear la cara trasera vertical (Z- en Three.js a Back en Roblox)
        const wedgeRotOffset = [
          [-1, 0,  0],
          [ 0, 1,  0],
          [ 0, 0, -1]
        ];
        const finalMatrix = multiplyMatrices(baseRotation, wedgeRotOffset);
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: shape === 'triangle_prism' ? `PrismaTriangular_${i + 1}` : `Rampa_${i + 1}`,
          itemClass: 'WedgePart',
          shapeToken: null,
          size: { x: sx, y: sy, z: sz },
          pos,
          matrix: finalMatrix,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '    '));
      } else if (shape === 'corner_wedge') {
        // Esquina exterior: rotación de 180° en Y para alinear el vértice cúspide a (-X, -Z)
        const cornerRotOffset = [
          [-1, 0,  0],
          [ 0, 1,  0],
          [ 0, 0, -1]
        ];
        const finalMatrix = multiplyMatrices(baseRotation, cornerRotOffset);
        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: `EsquinaRampa_${i + 1}`,
          itemClass: 'CornerWedgePart',
          shapeToken: null,
          size: { x: sx, y: sy, z: sz },
          pos,
          matrix: finalMatrix,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '    '));
      } else {
        // box y formas complejas representadas por su caja delimitadora exacta (round_edge, torus, etc.)
        let shapeName = 'Bloque';
        if (shape === 'round_edge') shapeName = 'BordeCurvo';
        else if (shape === 'round_corner') shapeName = 'EsquinaCurva';
        else if (shape === 'inner_wedge') shapeName = 'RinconInterior';
        else if (shape === 'concave_edge') shapeName = 'BordeConcavo';
        else if (shape === 'cone') shapeName = 'Cono';
        else if (shape === 'torus') shapeName = 'Toroide';
        else if (shape === 'hexagon') shapeName = 'Hexagono';
        else if (shape === 'octagon') shapeName = 'Octagono';

        lines.push(this.renderPartXml({
          referent: nextReferent(),
          name: `${shapeName}_${i + 1}`,
          itemClass: 'Part',
          shapeToken: 1, // Block
          size: { x: sx, y: sy, z: sz },
          pos,
          matrix: baseRotation,
          colorUint8,
          rgb,
          materialToken,
          transparency
        }, '    '));
      }
    }

    lines.push('  </Item>');
    lines.push('</roblox>');

    return lines.join('\n');
  }

  /**
   * Renderiza el bloque XML de una instancia BasePart (Part, WedgePart o CornerWedgePart)
   */
  static renderPartXml(params, indent = '    ') {
    const {
      referent,
      name,
      itemClass,
      shapeToken,
      size,
      pos,
      matrix,
      colorUint8,
      rgb,
      materialToken,
      transparency
    } = params;

    const r00 = roundDec(matrix[0][0]);
    const r01 = roundDec(matrix[0][1]);
    const r02 = roundDec(matrix[0][2]);
    const r10 = roundDec(matrix[1][0]);
    const r11 = roundDec(matrix[1][1]);
    const r12 = roundDec(matrix[1][2]);
    const r20 = roundDec(matrix[2][0]);
    const r21 = roundDec(matrix[2][1]);
    const r22 = roundDec(matrix[2][2]);

    const px = roundDec(pos.x);
    const py = roundDec(pos.y);
    const pz = roundDec(pos.z);

    const sx = roundDec(size.x);
    const sy = roundDec(size.y);
    const sz = roundDec(size.z);

    const rNorm = roundDec(rgb.r / 255, 6);
    const gNorm = roundDec(rgb.g / 255, 6);
    const bNorm = roundDec(rgb.b / 255, 6);

    const shapeXml = shapeToken !== null && shapeToken !== undefined
      ? `\n${indent}    <token name="shape">${shapeToken}</token>`
      : '';

    return `${indent}<Item class="${itemClass}" referent="${referent}">
${indent}  <Properties>
${indent}    <string name="Name">${escapeXml(name)}</string>
${indent}    <bool name="Anchored">true</bool>
${indent}    <bool name="CanCollide">true</bool>
${indent}    <bool name="CastShadow">true</bool>${shapeXml}
${indent}    <CoordinateFrame name="CFrame">
${indent}      <X>${px}</X>
${indent}      <Y>${py}</Y>
${indent}      <Z>${pz}</Z>
${indent}      <R00>${r00}</R00>
${indent}      <R01>${r01}</R01>
${indent}      <R02>${r02}</R02>
${indent}      <R10>${r10}</R10>
${indent}      <R11>${r11}</R11>
${indent}      <R12>${r12}</R12>
${indent}      <R20>${r20}</R20>
${indent}      <R21>${r21}</R21>
${indent}      <R22>${r22}</R22>
${indent}    </CoordinateFrame>
${indent}    <Vector3 name="size">
${indent}      <X>${sx}</X>
${indent}      <Y>${sy}</Y>
${indent}      <Z>${sz}</Z>
${indent}    </Vector3>
${indent}    <Color3uint8 name="Color3uint8">${colorUint8}</Color3uint8>
${indent}    <Color3 name="Color">
${indent}      <R>${rNorm}</R>
${indent}      <G>${gNorm}</G>
${indent}      <B>${bNorm}</B>
${indent}    </Color3>
${indent}    <token name="Material">${materialToken}</token>
${indent}    <float name="Transparency">${roundDec(transparency, 3)}</float>
${indent}  </Properties>
${indent}</Item>`;
  }
}
