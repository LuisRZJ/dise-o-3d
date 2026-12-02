/**
 * VS1Codec: Motor de Codificación y Decodificación de Formato Compacto VS1 (Sin Pérdida).
 * Agrupa vóxeles contiguos del mismo color y material en cajas tridimensionales delimitadas,
 * reduciendo drásticamente el tamaño en caracteres y el consumo de tokens en contextos de IA.
 */

export const VS1_MAT = {
  matte:    { roughness: 0.78, metalness: 0.05, opacity: 1.0,  emissive: 0.0, r: 0.78, mt: 0.05, o: 1.0,  e: 0.0 },
  glass:    { roughness: 0.12, metalness: 0.1,  opacity: 0.48, emissive: 0.0, r: 0.12, mt: 0.1,  o: 0.48, e: 0.0 },
  emissive: { roughness: 0.35, metalness: 0.0,  opacity: 1.0,  emissive: 1.6, r: 0.35, mt: 0.0,  o: 1.0,  e: 1.6 },
  metal:    { roughness: 0.22, metalness: 0.88, opacity: 1.0,  emissive: 0.0, r: 0.22, mt: 0.88, o: 1.0,  e: 0.0 },
};

export const VS1_MCODE = { matte: 'm', glass: 'g', emissive: 'e', metal: 'x' };
export const VS1_MREV = { m: 'matte', g: 'glass', e: 'emissive', x: 'metal' };

// Alfabeto extendido de 52 identificadores de color ordenados (a-z, A-Z)
const COLOR_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

export class VS1Codec {
  /**
   * Determina si un texto plano corresponde al formato VS1.
   * @param {string} text
   * @returns {boolean}
   */
  static isVS1(text) {
    if (!text || typeof text !== 'string') return false;
    const trimmed = text.trimStart();
    return trimmed.startsWith('VS1 ') || trimmed.startsWith('VS1\t');
  }

  /**
   * Normaliza una colección de vóxeles o piezas a vóxeles unitarios enteros.
   * @param {Array} rawVoxels
   * @returns {Array<{x: number, y: number, z: number, c: string, m: string}>}
   */
  static normalizeVoxels(rawVoxels) {
    if (!Array.isArray(rawVoxels)) return [];
    const normalized = [];

    for (const v of rawVoxels) {
      if (!v) continue;
      const rawColor = v.c || v.color || '#CB4B16';
      const c = (rawColor.startsWith('#') ? rawColor : '#' + rawColor).toUpperCase();
      const m = v.m || v.material || 'matte';

      if (typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number') {
        normalized.push({
          x: Math.round(v.x),
          y: Math.round(v.y),
          z: Math.round(v.z),
          c,
          m
        });
        continue;
      }

      // Si viene con formato de pieza tridimensional (pos, size)
      let px = 0, py = 0.5, pz = 0;
      let sx = 1, sy = 1, sz = 1;

      if (Array.isArray(v.pos)) {
        px = Number(v.pos[0]) || 0;
        py = Number(v.pos[1]) || 0.5;
        pz = Number(v.pos[2]) || 0;
      } else if (v.position) {
        px = Number(v.position.x) || 0;
        py = Number(v.position.y) || 0.5;
        pz = Number(v.position.z) || 0;
      }

      if (Array.isArray(v.size)) {
        sx = Math.max(1, Math.round(Number(v.size[0]) || 1));
        sy = Math.max(1, Math.round(Number(v.size[1]) || 1));
        sz = Math.max(1, Math.round(Number(v.size[2]) || 1));
      } else if (v.size) {
        sx = Math.max(1, Math.round(Number(v.size.x) || 1));
        sy = Math.max(1, Math.round(Number(v.size.y) || 1));
        sz = Math.max(1, Math.round(Number(v.size.z) || 1));
      }

      const baseX = Math.round(px - sx / 2 + 0.5);
      const baseY = Math.max(0, Math.round(py - sy / 2));
      const baseZ = Math.round(pz - sz / 2 + 0.5);

      for (let dx = 0; dx < sx; dx++) {
        for (let dy = 0; dy < sy; dy++) {
          for (let dz = 0; dz < sz; dz++) {
            normalized.push({
              x: baseX + dx,
              y: baseY + dy,
              z: baseZ + dz,
              c,
              m
            });
          }
        }
      }
    }

    return normalized;
  }

  /**
   * Codifica un documento de vóxeles al formato compacto VS1.
   * @param {{name?: string, voxels: Array}} doc
   * @returns {string} Texto codificado en VS1
   */
  static encode(doc) {
    const rawVoxels = doc && Array.isArray(doc.voxels) ? doc.voxels : [];
    const name = ((doc && doc.name) ? doc.name : 'proyecto-voxel')
      .trim()
      .replace(/\s+/g, '-');

    if (rawVoxels.length === 0) {
      return [
        `VS1 ${name} 0 0 0`,
        'C',
        'M ' + Object.entries(VS1_MCODE).map(([k, v]) => `${v}=${k}`).join(' ')
      ].join('\n');
    }

    const voxels = this.normalizeVoxels(rawVoxels);
    if (voxels.length === 0) {
      return [
        `VS1 ${name} 0 0 0`,
        'C',
        'M ' + Object.entries(VS1_MCODE).map(([k, v]) => `${v}=${k}`).join(' ')
      ].join('\n');
    }

    const V = new Map(voxels.map(v => [`${v.x},${v.y},${v.z}`, v]));
    const cols = [...new Set(voxels.map(v => v.c))].sort();

    // Mapeo de paleta a letras
    const cc = {};
    cols.forEach((col, idx) => {
      if (idx < COLOR_ALPHABET.length) {
        cc[col] = COLOR_ALPHABET[idx];
      } else {
        cc[col] = `c${idx}`;
      }
    });

    const minX = Math.min(...voxels.map(v => v.x));
    const minY = Math.min(...voxels.map(v => v.y));
    const minZ = Math.min(...voxels.map(v => v.z));
    const [ox, oy, oz] = [minX, minY, minZ];

    const same = (a, b) => b && b.c === a.c && b.m === a.m;
    const used = new Set();
    const get = (x, y, z) => {
      const k = `${x},${y},${z}`;
      return used.has(k) ? null : V.get(k);
    };

    const sorted = [...voxels].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);

    const out = [
      `VS1 ${name} ${ox} ${oy} ${oz}`,
      'C ' + cols.map(c => `${cc[c]}=${c.replace(/^#/, '')}`).join(' '),
      'M ' + Object.entries(VS1_MCODE).map(([k, v]) => `${v}=${k}`).join(' ')
    ];

    for (const p of sorted) {
      const pKey = `${p.x},${p.y},${p.z}`;
      if (used.has(pKey)) continue;

      let x2 = p.x;
      while (same(p, get(x2 + 1, p.y, p.z))) x2++;

      const rowOk = (y, z) => {
        for (let x = p.x; x <= x2; x++) {
          if (!same(p, get(x, y, z))) return false;
        }
        return true;
      };

      let z2 = p.z;
      while (rowOk(p.y, z2 + 1)) z2++;

      const planeOk = (y) => {
        for (let z = p.z; z <= z2; z++) {
          if (!rowOk(y, z)) return false;
        }
        return true;
      };

      let y2 = p.y;
      while (planeOk(y2 + 1)) y2++;

      for (let x = p.x; x <= x2; x++) {
        for (let y = p.y; y <= y2; y++) {
          for (let z = p.z; z <= z2; z++) {
            used.add(`${x},${y},${z}`);
          }
        }
      }

      const matCode = VS1_MCODE[p.m] || 'm';
      const colCode = cc[p.c] || 'a';
      const a = [colCode, matCode, p.x - ox, p.y - oy, p.z - oz];
      if (x2 !== p.x || y2 !== p.y || z2 !== p.z) {
        a.push(x2 - ox, y2 - oy, z2 - oz);
      }
      out.push(a.join(' '));
    }

    return out.join('\n');
  }

  /**
   * Decodifica un texto VS1 a la estructura de documento VOXEL_STUDIO_V1.
   * @param {string} txt
   * @param {Array<string>} [palette]
   * @returns {{format: string, name: string, updatedAt: string, palette: Array<string>, voxels: Array}}
   */
  static decode(txt, palette = []) {
    if (!txt || typeof txt !== 'string') {
      throw new Error('El texto VS1 a decodificar está vacío o no es una cadena válida.');
    }

    if (txt.length > 16 * 1024 * 1024) throw new Error('VS1 demasiado grande.');
    const lines = txt.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0 || !lines[0].startsWith('VS1')) {
      throw new Error('Cabecera VS1 no encontrada en la primera línea.');
    }

    const h = lines[0].split(/\s+/);
    const name = h[1] || 'proyecto-voxel';
    const ox = Number(h[2]) || 0;
    const oy = Number(h[3]) || 0;
    const oz = Number(h[4]) || 0;

    let cLine = null;
    let mLine = null;
    let dataStartIdx = 1;

    for (let i = 1; i < lines.length; i++) {
      if (lines[i].startsWith('C ') || lines[i] === 'C') {
        cLine = lines[i];
        dataStartIdx = Math.max(dataStartIdx, i + 1);
      } else if (lines[i].startsWith('M ') || lines[i] === 'M') {
        mLine = lines[i];
        dataStartIdx = Math.max(dataStartIdx, i + 1);
      } else {
        break;
      }
    }

    const cm = {};
    if (cLine && cLine.length > 2) {
      const tokens = cLine.slice(2).trim().split(/\s+/);
      for (const t of tokens) {
        const eq = t.indexOf('=');
        if (eq > 0) {
          const k = t.slice(0, eq);
          const hex = t.slice(eq + 1).replace(/^#/, '');
          cm[k] = '#' + hex.toUpperCase();
        }
      }
    }

    const mm = { ...VS1_MREV };
    if (mLine && mLine.length > 2) {
      const tokens = mLine.slice(2).trim().split(/\s+/);
      for (const t of tokens) {
        const eq = t.indexOf('=');
        if (eq > 0) {
          const code = t.slice(0, eq);
          const mat = t.slice(eq + 1);
          mm[code] = mat;
        }
      }
    }

    const voxels = [];
    for (let i = dataStartIdx; i < lines.length; i++) {
      const ln = lines[i];
      if (!ln || ln.startsWith('#') || ln.startsWith('//')) continue;

      const parts = ln.split(/\s+/);
      if (parts.length < 5) continue;

      const colCode = parts[0];
      const matCode = parts[1];
      const nums = parts.slice(2).map(Number);
      const [x, y, z] = nums;
      const [x2, y2, z2] = nums.length >= 6 ? nums.slice(3, 6) : [x, y, z];

      const matName = mm[matCode] || 'matte';
      const matProps = VS1_MAT[matName] || VS1_MAT.matte;
      const colHex = cm[colCode] || '#CB4B16';

      const minX = Math.min(x, x2), maxX = Math.max(x, x2);
      const minY = Math.min(y, y2), maxY = Math.max(y, y2);
      const minZ = Math.min(z, z2), maxZ = Math.max(z, z2);

      const volume = (maxX-minX+1)*(maxY-minY+1)*(maxZ-minZ+1);
      if (![ox,oy,oz,...nums].every(n => Number.isSafeInteger(n) && Math.abs(n)<=10000000) || volume > 150000-voxels.length) {
        throw new Error('El rango VS1 excede los límites del editor.');
      }
      for (let X = minX; X <= maxX; X++) {
        for (let Y = minY; Y <= maxY; Y++) {
          for (let Z = minZ; Z <= maxZ; Z++) {
            voxels.push({
              x: X + ox,
              y: Y + oy,
              z: Z + oz,
              c: colHex,
              color: colHex,
              m: matName,
              material: matName,
              r: matProps.roughness,
              mt: matProps.metalness,
              o: matProps.opacity,
              e: matProps.emissive,
              roughness: matProps.roughness,
              metalness: matProps.metalness,
              opacity: matProps.opacity,
              emissive: matProps.emissive
            });
          }
        }
      }
    }

    return {
      format: 'VOXEL_STUDIO_V1',
      name,
      updatedAt: new Date().toISOString(),
      palette: Array.isArray(palette) && palette.length > 0 ? palette : Object.values(cm),
      voxels
    };
  }
}
