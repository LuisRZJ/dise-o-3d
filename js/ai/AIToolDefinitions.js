/**
 * Definiciones de herramientas (Function Calling) y ejecutor 3D para el Agente IA de VOXEL Studio.
 * Provee acceso completo al 100% de capacidades de modelado: piezas paramétricas,
 * generadores arquitectónicos de alto nivel, manipulación espacial, iluminación de estudio y cámara.
 */

import { parseKey, keyOf } from '../core/VoxelStore.js';
import { VS1Codec } from '../io/VS1Codec.js';

export const AI_TOOLS_SCHEMA = [
  {
    type: 'function',
    function: {
      name: 'inspect_scene',
      description: 'Consulta el estado detallado del lienzo 3D actual: conteo total de piezas, límites espaciales del modelo (cuadro delimitador / bounding box) y listado de piezas existentes. Permite filtrar por región espacial (min/max), forma geométrica o color.',
      parameters: {
        type: 'object',
        properties: {
          region_min: {
            type: 'object',
            description: 'Límite mínimo de la caja de búsqueda {x, y, z}. Opcional.',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' }
            }
          },
          region_max: {
            type: 'object',
            description: 'Límite máximo de la caja de búsqueda {x, y, z}. Opcional.',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' }
            }
          },
          filter_shape: {
            type: 'string',
            description: 'Filtrar solo piezas de cierta forma: "box", "cylinder", "cone", "sphere", "torus", "wedge", "round_edge", "round_corner", "corner_wedge", "inner_wedge", "concave_edge", "stairs", "pyramid", "triangle_prism", "hexagon", "octagon". Opcional.'
          },
          filter_color: {
            type: 'string',
            description: 'Filtrar piezas que contengan un color hexadecimal específico (ej. "#CB4B16"). Opcional.'
          },
          max_results: {
            type: 'integer',
            description: 'Número máximo de piezas a devolver en la lista detallada (por defecto 80).'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'build_vs1_structure',
      description: 'Construye o reconstruye estructuras 3D masivas utilizando el formato compacto de alta velocidad VS1 (agrupación de cajas del mismo color/material). Es la forma más rápida y económica en tokens de construir cientos o miles de piezas en un solo turno.',
      parameters: {
        type: 'object',
        required: ['vs1_text'],
        properties: {
          vs1_text: {
            type: 'string',
            description: 'Código de estructura en formato VS1 completo (incluyendo cabecera "VS1 <nombre> <ox> <oy> <oz>", paleta "C ...", materiales "M ..." y las líneas de cajas "<letra_color> <letra_mat> x1 y1 z1 [x2 y2 z2]").'
          },
          offset: {
            type: 'object',
            description: 'Desplazamiento traslacional {x, y, z} o [x, y, z] a sumar a las coordenadas de la estructura en el mundo 3D. Opcional.',
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' }
            }
          },
          clear_first: {
            type: 'boolean',
            description: 'Si es true, vacía absolutamente todas las piezas existentes antes de construir la nueva estructura. Por defecto false.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'place_pieces_batch',
      description: 'Coloca de 1 a 500 piezas geométricas paramétricas en el lienzo 3D en una sola operación atómica. Soporta todas las formas geométricas, dimensiones libres continuas, orientación en grados, anclajes y materiales físicos.',
      parameters: {
        type: 'object',
        properties: {
          shape: {
            type: 'string',
            description: 'Forma base por defecto: "box", "cylinder", "cone", "sphere", "torus", "wedge" (rampa 45°), "round_edge" (borde curvo 90°), "round_corner" (esquina redondeada 3D), "corner_wedge" (esquina chaflán exterior), "inner_wedge" (esquina chaflán interior), "concave_edge" (borde cóncavo/moldura), "stairs" (escalón doble), "pyramid" (pirámide 4 caras), "triangle_prism" (prisma triangular), "hexagon" (prisma hexagonal), "octagon" (prisma octogonal).'
          },
          color: {
            type: 'string',
            description: 'Color hexadecimal por defecto para las piezas (ej. "#CB4B16", "#22282A").'
          },
          material: {
            type: 'string',
            description: 'Material físico por defecto ("matte", "metal", "glass", "emissive").'
          },
          anchor: {
            type: 'string',
            description: 'Punto de anclaje por defecto ("bottom", "center", "top", "side", "corner").'
          },
          size: {
            type: 'object',
            description: 'Dimensiones {x, y, z} por defecto para las piezas.'
          },
          pieces: {
            type: 'array',
            description: 'Lista de piezas paramétricas a colocar.',
            items: {
              type: 'object',
              required: ['position'],
              properties: {
                shape: {
                  type: 'string',
                  description: 'Forma geométrica: "box", "cylinder", "cone", "sphere", "torus", "wedge", "round_edge" (borde redondeado 90°), "round_corner" (esquina esférica 3D), "corner_wedge" (chaflán exterior), "inner_wedge" (chaflán interior), "concave_edge" (moldura cóncava), "stairs" (peldaños), "pyramid" (pirámide), "triangle_prism", "hexagon", "octagon".'
                },
                position: {
                  type: 'object',
                  description: 'Coordenada {x, y, z} o [x, y, z] en el espacio 3D donde se anclará la pieza.',
                  required: ['x', 'y', 'z'],
                  properties: {
                    x: { type: 'number' },
                    y: { type: 'number' },
                    z: { type: 'number' }
                  }
                },
                size: {
                  type: 'object',
                  description: 'Dimensiones {x, y, z} de la pieza. Desde láminas finas 0.05 hasta vigas 16.0. Por defecto {x: 1, y: 1, z: 1}.',
                  properties: {
                    x: { type: 'number' },
                    y: { type: 'number' },
                    z: { type: 'number' }
                  }
                },
                rotation_deg: {
                  type: 'object',
                  description: 'Rotación en grados {x, y, z} (ej. {x: 0, y: 90, z: 0}). Por defecto {x: 0, y: 0, z: 0}.',
                  properties: {
                    x: { type: 'number' },
                    y: { type: 'number' },
                    z: { type: 'number' }
                  }
                },
                anchor: {
                  type: 'string',
                  description: 'Punto de anclaje (pivote): "bottom" (la base inferior se posa sobre Y, ideal para suelo o apilar), "center" (pivote en el centro geométrico), "top" (cuelga de techos), "side" (se adosa a pared), "corner" (esquina). Por defecto "bottom".',
                  enum: ['bottom', 'center', 'top', 'side', 'corner']
                },
                color: {
                  type: 'string',
                  description: 'Color hexadecimal de la pieza (ej. "#CB4B16", "#FAF4E5", "#435155", "#6EC1E4", "#FF9F1C"). Por defecto el color activo.'
                },
                material: {
                  type: 'string',
                  description: 'Tipo de material físico: "matte" (mate opaco), "metal" (metálico reflectivo), "glass" (cristal translúcido), "emissive" (luz neón resplandeciente). Por defecto "matte".',
                  enum: ['matte', 'metal', 'glass', 'emissive']
                },
                roughness: { type: 'number', description: 'Rugosidad (0.05 a 1.0). Opcional.' },
                metalness: { type: 'number', description: 'Metalicidad (0.0 a 1.0). Opcional.' },
                opacity: { type: 'number', description: 'Opacidad (0.1 a 1.0). Opcional.' },
                emissive: { type: 'number', description: 'Intensidad de emisión de luz (0.0 a 3.0). Opcional.' }
              }
            }
          }
        },
        required: ['pieces']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'build_parametric_primitive',
      description: 'Generador arquitectónico de alto nivel para construir estructuras volumétricas compuestas de un solo paso: cuartos/edificios huecos, muros, losas de suelo, escaleras con peldaños o rampas, hileras de columnas, cúpulas, arcos y torres cilíndricas.',
      parameters: {
        type: 'object',
        required: ['primitive_type', 'origin'],
        properties: {
          primitive_type: {
            type: 'string',
            description: 'Tipo de estructura: "wall" o "perimeter_wall" (muro individual o 4 paredes perimetrales sin techo conectando esquinas), "hollow_box" (cuarto con paredes y suelo), "solid_box" (bloque macizo), "floor_slab" (losa horizontal), "stairs" (escalera en peldaños), "pillar_row" (fila de columnas cilíndricas o poligonales), "arch" (arco o portal), "dome" (cúpula esférica), "cylinder_tower" (torre circular), "pyramid" (pirámide de gradas o tejado piramidal).',
            enum: ['hollow_box', 'solid_box', 'wall', 'perimeter_wall', 'enclosure', 'floor_slab', 'stairs', 'pillar_row', 'arch', 'dome', 'cylinder_tower', 'pyramid']
          },
          origin: {
            type: 'object',
            description: 'Punto de origen base {x, y, z} de la estructura.',
            required: ['x', 'y', 'z'],
            properties: {
              x: { type: 'number' },
              y: { type: 'number' },
              z: { type: 'number' }
            }
          },
          dimensions: {
            type: 'object',
            description: 'Dimensiones totales {width, height, depth} de la estructura en bloques.',
            required: ['width', 'height', 'depth'],
            properties: {
              width: { type: 'number' },
              height: { type: 'number' },
              depth: { type: 'number' }
            }
          },
          shape: {
            type: 'string',
            description: 'Forma de las piezas a utilizar ("box", "cylinder", "wedge", "round_edge", "hexagon", "octagon", "triangle_prism", "stairs", "pyramid", etc.). Opcional.'
          },
          wall_thickness: {
            type: 'number',
            description: 'Espesor de paredes para estructuras huecas o losas (por defecto 1.0 o 0.5).'
          },
          step_count: {
            type: 'integer',
            description: 'Número de peldaños o columnas en escaleras o hileras (por defecto 6).'
          },
          color: {
            type: 'string',
            description: 'Color hexadecimal principal de la estructura.'
          },
          material: {
            type: 'string',
            description: 'Material físico: "matte", "metal", "glass", "emissive".',
            enum: ['matte', 'metal', 'glass', 'emissive']
          },
          accent_color: {
            type: 'string',
            description: 'Color secundario para remates, marcos o techos. Opcional.'
          },
          accent_material: {
            type: 'string',
            description: 'Material físico secundario (ej. cristal o emisivo para ventanas o linternas). Opcional.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'draw_line_3d',
      description: 'Traza una línea continua o hilera tridimensional de piezas entre dos puntos en el espacio usando el algoritmo de Bresenham 3D.',
      parameters: {
        type: 'object',
        required: ['start', 'end'],
        properties: {
          start: {
            type: 'object',
            required: ['x', 'y', 'z'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          end: {
            type: 'object',
            required: ['x', 'y', 'z'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          shape: {
            type: 'string',
            description: 'Forma geométrica de las piezas en la línea ("box", "cylinder", "sphere", "round_edge", "wedge", "hexagon", "octagon", etc.). Por defecto "box".'
          },
          size: {
            type: 'object',
            description: 'Dimensiones {x, y, z} de cada pieza.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          color: { type: 'string', description: 'Color hexadecimal de la línea.' },
          material: { type: 'string', description: 'Material físico ("matte", "metal", "glass", "emissive").' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'modify_pieces',
      description: 'Modifica o transforma piezas existentes en el lienzo. Permite alterar color, material, proporciones, dimensiones, rotación, o trasladarlas un desplazamiento (dx, dy, dz). Filtra por IDs de pieza, por caja delimitadora o por color/forma actual.',
      parameters: {
        type: 'object',
        properties: {
          piece_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista específica de IDs de piezas a modificar. Opcional.'
          },
          region_min: {
            type: 'object',
            description: 'Límite mínimo de la región a modificar {x, y, z}. Opcional.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          region_max: {
            type: 'object',
            description: 'Límite máximo de la región a modificar {x, y, z}. Opcional.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          filter_color: {
            type: 'string',
            description: 'Filtrar solo piezas que tengan este color actual. Opcional.'
          },
          new_color: {
            type: 'string',
            description: 'Nuevo color hexadecimal para las piezas seleccionadas. Opcional.'
          },
          new_material: {
            type: 'string',
            description: 'Nuevo material físico: "matte", "metal", "glass", "emissive". Opcional.',
            enum: ['matte', 'metal', 'glass', 'emissive']
          },
          new_shape: {
            type: 'string',
            description: 'Nueva forma geométrica para las piezas seleccionadas: "box", "cylinder", "cone", "sphere", "torus", "wedge", "round_edge", "round_corner", "corner_wedge", "inner_wedge", "concave_edge", "stairs", "pyramid", "triangle_prism", "hexagon", "octagon". Opcional.'
          },
          new_size: {
            type: 'object',
            description: 'Nuevas dimensiones {x, y, z} para las piezas seleccionadas. Opcional.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          translate_offset: {
            type: 'object',
            description: 'Desplazamiento vectorial {dx, dy, dz} para mover las piezas en el espacio. Opcional.',
            properties: { dx: { type: 'number' }, dy: { type: 'number' }, dz: { type: 'number' } }
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'remove_pieces',
      description: 'Elimina piezas del lienzo 3D. Puede borrar por lista de IDs, por caja delimitadora tridimensional, por color o vaciar el lienzo completo.',
      parameters: {
        type: 'object',
        properties: {
          clear_all: {
            type: 'boolean',
            description: 'Si es true, vacía absolutamente todas las piezas del proyecto actual para empezar de cero.'
          },
          piece_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista de IDs de piezas específicas a eliminar.'
          },
          region_min: {
            type: 'object',
            description: 'Límite mínimo de la caja de eliminación {x, y, z}.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          region_max: {
            type: 'object',
            description: 'Límite máximo de la caja de eliminación {x, y, z}.',
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          filter_color: {
            type: 'string',
            description: 'Eliminar únicamente las piezas que tengan este color hexadecimal.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'extrude_face',
      description: 'Ejecuta la herramienta de extrusión coplanar sobre la cara de un bloque existente, agregando o recortando capas en la dirección perpendicular.',
      parameters: {
        type: 'object',
        required: ['origin_coord', 'normal_dir', 'steps'],
        properties: {
          origin_coord: {
            type: 'object',
            description: 'Coordenada del bloque base {x, y, z}.',
            required: ['x', 'y', 'z'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          normal_dir: {
            type: 'object',
            description: 'Vector normal de la cara {x, y, z} (ej. {x: 0, y: 1, z: 0} para cara superior).',
            required: ['x', 'y', 'z'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          steps: {
            type: 'integer',
            description: 'Número de capas a extruir (positivo para añadir, negativo para recortar).'
          },
          color: { type: 'string', description: 'Color de la extrusión.' },
          material: { type: 'string', description: 'Material de la extrusión.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'flood_fill_3d',
      description: 'Aplica la cubeta de pintura 3D para reemplazar el color y material de todos los bloques contiguos conectados del mismo tono.',
      parameters: {
        type: 'object',
        required: ['origin_coord', 'new_color'],
        properties: {
          origin_coord: {
            type: 'object',
            required: ['x', 'y', 'z'],
            properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' } }
          },
          new_color: { type: 'string', description: 'Nuevo color hexadecimal a aplicar.' },
          new_material: { type: 'string', description: 'Nuevo material físico. Opcional.' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'configure_studio_and_camera',
      description: 'Controla el ambiente del estudio fotográfico y la cámara: ángulo e intensidad solar, toggles de renderizado (sombras, bordes, oclusión AO, bloom luz neón), modo de visualización (Modelar vs Estudio Render), presets de cámara (isométrica, frente, planta) y encuadre centrado.',
      parameters: {
        type: 'object',
        properties: {
          sun_azimuth_deg: {
            type: 'number',
            description: 'Ángulo solar horizontal en grados (0 a 360). Opcional.'
          },
          sun_elevation_deg: {
            type: 'number',
            description: 'Elevación solar en grados (5 a 85). Opcional.'
          },
          sun_intensity: {
            type: 'number',
            description: 'Intensidad de luz solar (0.2 a 4.0). Opcional.'
          },
          enable_shadows: { type: 'boolean', description: 'Activar sombras suaves.' },
          enable_bloom: { type: 'boolean', description: 'Activar resplandor atmosférico (Bloom) para bloques emisivos.' },
          enable_ao: { type: 'boolean', description: 'Activar oclusión ambiental de cavidades.' },
          show_edges: { type: 'boolean', description: 'Mostrar contornos técnicos en los bloques.' },
          show_grid: { type: 'boolean', description: 'Mostrar cuadrícula del suelo.' },
          view_mode: {
            type: 'string',
            description: 'Modo de visualización: "model" (modelado técnico con fondo crema) o "render" (estudio fotográfico de alto contraste).',
            enum: ['model', 'render']
          },
          camera_preset: {
            type: 'string',
            description: 'Colocar cámara en preset: "iso" (isométrica), "front" (frontal), "top" (planta superior).',
            enum: ['iso', 'front', 'top']
          },
          camera_projection: {
            type: 'string',
            description: 'Proyección de cámara: "perspective" u "orthographic".',
            enum: ['perspective', 'orthographic']
          },
          center_view: {
            type: 'boolean',
            description: 'Si es true, encuadra y centra suavemente la cámara para que toda la construcción sea visible en pantalla.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'configure_symmetry_and_palette',
      description: 'Configura la simetría de modelado en los ejes X, Y, Z, actualiza la paleta de colores del proyecto con nuevos tonos temáticos o renombra el proyecto activo.',
      parameters: {
        type: 'object',
        properties: {
          symmetry_x: { type: 'boolean', description: 'Activar/desactivar simetría bilateral en eje X.' },
          symmetry_y: { type: 'boolean', description: 'Activar/desactivar simetría en eje Y.' },
          symmetry_z: { type: 'boolean', description: 'Activar/desactivar simetría en eje Z.' },
          symmetry_center_y: { type: 'number', description: 'Altura central para simetría Y.' },
          palette_colors: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista de colores hexadecimales (hasta 24) para asignar a la paleta del proyecto.'
          },
          project_name: {
            type: 'string',
            description: 'Nuevo nombre para el proyecto 3D activo.'
          }
        }
      }
    }
  }
];

export class AIToolExecutor {
  constructor(store, sceneManager, meshBuilder, storageManager = null) {
    this.store = store;
    this.sceneManager = sceneManager;
    this.meshBuilder = meshBuilder;
    this.storageManager = storageManager;
  }

  /**
   * Ejecuta una llamada a herramienta y devuelve un objeto de resultado resumido para la IA.
   */
  async executeTool(name, rawArgs) {
    const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs || {});

    switch (name) {
      case 'inspect_scene':
        return this.inspectScene(args);

      case 'build_vs1_structure':
        return this.buildVS1Structure(args);

      case 'place_pieces_batch':
        return this.placePiecesBatch(args);

      case 'build_parametric_primitive':
        return this.buildParametricPrimitive(args);

      case 'draw_line_3d':
        return this.drawLine3D(args);

      case 'modify_pieces':
        return this.modifyPieces(args);

      case 'remove_pieces':
        return this.removePieces(args);

      case 'extrude_face':
        return this.extrudeFace(args);

      case 'flood_fill_3d':
        return this.floodFill3D(args);

      case 'configure_studio_and_camera':
        return this.configureStudioAndCamera(args);

      case 'configure_symmetry_and_palette':
        return this.configureSymmetryAndPalette(args);

      default:
        return { error: `Herramienta desconocida: "${name}"` };
    }
  }

  inspectScene(args) {
    const bounds = this.store.getBoundingBox();
    const count = this.store.voxels.size;
    const maxResults = Math.min(120, args.max_results || 80);

    let matching = [];
    for (const [key, piece] of this.store.voxels.entries()) {
      const pos = piece.position || (key.includes(',') ? parseKey(key) : { x: 0, y: 0, z: 0 });

      // Filtro de región
      if (args.region_min) {
        if (pos.x < args.region_min.x || pos.y < args.region_min.y || pos.z < args.region_min.z) continue;
      }
      if (args.region_max) {
        if (pos.x > args.region_max.x || pos.y > args.region_max.y || pos.z > args.region_max.z) continue;
      }

      // Filtro de forma
      if (args.filter_shape && piece.shape !== args.filter_shape) continue;

      // Filtro de color
      if (args.filter_color && piece.color?.toUpperCase() !== args.filter_color.toUpperCase()) continue;

      matching.push({
        id: piece.id || key,
        shape: piece.shape || 'box',
        pos: { x: Number(pos.x.toFixed(2)), y: Number(pos.y.toFixed(2)), z: Number(pos.z.toFixed(2)) },
        size: piece.size || { x: 1, y: 1, z: 1 },
        rot: piece.rotation || { x: 0, y: 0, z: 0 },
        anchor: piece.anchor || 'bottom',
        color: piece.color || '#CB4B16',
        material: piece.material || 'matte'
      });

      if (matching.length >= maxResults) break;
    }

    let vs1Sample = '';
    if (matching.length > 0) {
      try {
        vs1Sample = VS1Codec.encode({ name: 'inspeccion', voxels: matching });
      } catch (e) {
        vs1Sample = '';
      }
    }

    return {
      success: true,
      totalPiecesInScene: count,
      boundingBox: {
        min: bounds.min,
        max: bounds.max,
        center: bounds.center,
        size: {
          x: bounds.max.x - bounds.min.x + 1,
          y: bounds.max.y - bounds.min.y + 1,
          z: bounds.max.z - bounds.min.z + 1
        }
      },
      returnedPiecesCount: matching.length,
      vs1: vs1Sample,
      samplePieces: matching.slice(0, 30)
    };
  }

  buildVS1Structure(args) {
    const vs1Text = args.vs1_text || args.vs1 || '';
    if (!vs1Text || typeof vs1Text !== 'string') {
      return { error: 'El parámetro "vs1_text" es obligatorio y debe ser una cadena VS1 válida.' };
    }

    try {
      const decoded = VS1Codec.decode(vs1Text, this.store.palette);
      if (!decoded.voxels || decoded.voxels.length === 0) {
        return { error: 'El texto VS1 no contiene vóxeles o no se pudo interpretar ninguna caja.' };
      }

      const offset = this.parseVec3(args.offset, 0);
      const clearFirst = Boolean(args.clear_first);

      this.store.beginTransaction();

      if (clearFirst) {
        for (const k of Array.from(this.store.voxels.keys())) {
          this.store.removePiece(k, true);
        }
      }

      let placedCount = 0;
      for (const v of decoded.voxels) {
        const posX = Math.round(v.x + offset.x);
        const posY = Math.max(0, Math.round(v.y + offset.y));
        const posZ = Math.round(v.z + offset.z);

        const piece = {
          id: keyOf(posX, posY, posZ),
          shape: 'box',
          size: { x: 1, y: 1, z: 1 },
          position: { x: posX, y: posY + 0.5, z: posZ },
          rotation: { x: 0, y: 0, z: 0 },
          anchor: 'bottom',
          color: v.c || '#CB4B16',
          material: v.m || 'matte',
          roughness: v.roughness ?? 0.78,
          metalness: v.metalness ?? 0.05,
          opacity: v.opacity ?? 1.0,
          emissive: v.emissive ?? 0.0
        };

        this.store.addPiece(piece, true);
        placedCount++;
      }

      this.store.commitTransaction();

      if (this.meshBuilder && typeof this.meshBuilder.rebuildAll === 'function') {
        this.meshBuilder.rebuildAll();
      } else if (this.meshBuilder && typeof this.meshBuilder.rebuild === 'function') {
        this.meshBuilder.rebuild();
      }

      const bounds = this.store.getBoundingBox();

      return {
        success: true,
        placedPiecesCount: placedCount,
        clearedPrevious: clearFirst,
        newTotalPieces: this.store.voxels.size,
        boundingBox: bounds
      };
    } catch (err) {
      return { error: `Error al decodificar y construir VS1: ${err.message}` };
    }
  }

  parseVec3(v, defaultVal = 0) {
    if (!v) return { x: defaultVal, y: defaultVal, z: defaultVal };
    if (Array.isArray(v)) {
      return {
        x: Number(v[0]) || defaultVal,
        y: Number(v[1]) || defaultVal,
        z: Number(v[2]) || defaultVal
      };
    }
    if (typeof v === 'object' && v !== null) {
      return {
        x: Number(v.x ?? v.X ?? v.width ?? v[0]) || defaultVal,
        y: Number(v.y ?? v.Y ?? v.height ?? v[1]) || defaultVal,
        z: Number(v.z ?? v.Z ?? v.depth ?? v[2]) || defaultVal
      };
    }
    const n = Number(v);
    const val = Number.isNaN(n) ? defaultVal : n;
    return { x: val, y: val, z: val };
  }

  parseDimensions(d, defaultVal = 1) {
    if (!d) return { width: defaultVal, height: defaultVal, depth: defaultVal };
    if (typeof d === 'number') {
      const v = d === 0 ? defaultVal : d;
      return { width: v, height: v, depth: v };
    }
    if (Array.isArray(d)) {
      const w = Number(d[0]);
      const h = Number(d[1]);
      const dep = Number(d[2]);
      return {
        width: Number.isNaN(w) || w === 0 ? defaultVal : w,
        height: Number.isNaN(h) || h === 0 ? defaultVal : h,
        depth: Number.isNaN(dep) || dep === 0 ? defaultVal : dep
      };
    }
    if (typeof d === 'object' && d !== null) {
      const w = Number(d.width ?? d.w ?? d.x ?? d[0]);
      const h = Number(d.height ?? d.h ?? d.y ?? d[1]);
      const dep = Number(d.depth ?? d.d ?? d.z ?? d[2]);
      return {
        width: Number.isNaN(w) || w === 0 ? defaultVal : w,
        height: Number.isNaN(h) || h === 0 ? defaultVal : h,
        depth: Number.isNaN(dep) || dep === 0 ? defaultVal : dep
      };
    }
    return { width: defaultVal, height: defaultVal, depth: defaultVal };
  }

  parseRotation(r) {
    if (!r) return { x: 0, y: 0, z: 0 };
    let rx = 0, ry = 0, rz = 0;
    if (Array.isArray(r)) {
      rx = Number(r[0]) || 0;
      ry = Number(r[1]) || 0;
      rz = Number(r[2]) || 0;
    } else if (typeof r === 'object' && r !== null) {
      rx = Number(r.x ?? r.pitch ?? 0);
      ry = Number(r.y ?? r.yaw ?? 0);
      rz = Number(r.z ?? r.roll ?? 0);
    }
    return {
      x: rx * (Math.PI / 180),
      y: ry * (Math.PI / 180),
      z: rz * (Math.PI / 180)
    };
  }

  placePiecesBatch(args) {
    const pieces = args.pieces;
    if (!Array.isArray(pieces) || pieces.length === 0) {
      return { success: false, error: 'La lista "pieces" no puede estar vacía.' };
    }

    const defaultShape = args.shape || 'box';
    const defaultColor = (args.color || this.store.activeBrush.color || '#CB4B16').toUpperCase();
    const defaultMaterial = args.material || this.store.activeBrush.material || 'matte';
    const defaultAnchor = args.anchor || 'bottom';
    const defaultDims = this.parseDimensions(args.size || args.dimensions, 1);

    let placedCount = 0;
    const boundsMin = { x: Infinity, y: Infinity, z: Infinity };
    const boundsMax = { x: -Infinity, y: -Infinity, z: -Infinity };

    for (const p of pieces) {
      if (!p) continue;

      const rawPos = p.position || p.pos || p.coord;
      if (!rawPos) continue;

      const pos = this.parseVec3(rawPos, 0);
      if (Number.isNaN(pos.x) || Number.isNaN(pos.y) || Number.isNaN(pos.z)) continue;

      const shape = p.shape || defaultShape;
      const parsedDims = (p.size || p.scale || p.dimensions)
        ? this.parseDimensions(p.size || p.scale || p.dimensions, 1)
        : defaultDims;

      const size = {
        x: Math.max(0.04, Math.abs(parsedDims.width)),
        y: Math.max(0.04, Math.abs(parsedDims.height)),
        z: Math.max(0.04, Math.abs(parsedDims.depth))
      };

      const anchor = p.anchor || defaultAnchor;
      let posX = pos.x;
      let posY = pos.y;
      let posZ = pos.z;

      // Si el anclaje es 'bottom', elevar la mitad de su altura para que repose sobre la cota Y
      if (anchor === 'bottom') {
        posY = posY + size.y / 2;
      } else if (anchor === 'top') {
        posY = posY - size.y / 2;
      }

      const rotation = this.parseRotation(p.rotation_deg || p.rotation || p.rot);
      const color = (p.color || defaultColor).toUpperCase();
      const material = p.material || defaultMaterial;

      this.store.addPieceWithSymmetry({
        shape,
        size,
        position: { x: posX, y: posY, z: posZ },
        rotation,
        anchor,
        color,
        material,
        roughness: typeof p.roughness === 'number' ? p.roughness : undefined,
        metalness: typeof p.metalness === 'number' ? p.metalness : undefined,
        opacity: typeof p.opacity === 'number' ? p.opacity : undefined,
        emissive: typeof p.emissive === 'number' ? p.emissive : undefined
      }, true);

      placedCount++;

      boundsMin.x = Math.min(boundsMin.x, posX - size.x / 2);
      boundsMin.y = Math.min(boundsMin.y, posY - size.y / 2);
      boundsMin.z = Math.min(boundsMin.z, posZ - size.z / 2);
      boundsMax.x = Math.max(boundsMax.x, posX + size.x / 2);
      boundsMax.y = Math.max(boundsMax.y, posY + size.y / 2);
      boundsMax.z = Math.max(boundsMax.z, posZ + size.z / 2);
    }

    this.meshBuilder.rebuild();

    return {
      success: true,
      placedCount,
      totalScenePieces: this.store.voxels.size,
      batchBoundingBox: placedCount > 0 ? { min: boundsMin, max: boundsMax } : null
    };
  }

  buildParametricPrimitive(args = {}) {
    const primitive_type = String(args?.primitive_type || 'solid_box').toLowerCase();
    const origin = this.parseVec3(args?.origin, 0);
    const dims = this.parseDimensions(args?.dimensions, 4);

    let ox = origin.x;
    let oy = Math.max(0, origin.y);
    let oz = origin.z;

    let rawW = dims.width;
    let rawH = dims.height;
    let rawD = dims.depth;

    // Normalizar si se enviaron cotas relativas negativas
    if (rawW < 0) { ox += rawW; rawW = Math.abs(rawW); }
    if (rawH < 0) { oy += rawH; rawH = Math.abs(rawH); }
    if (rawD < 0) { oz += rawD; rawD = Math.abs(rawD); }

    const w = Math.max(1, Math.round(rawW));
    const h = Math.max(1, Math.round(rawH));
    const d = Math.max(1, Math.round(rawD));

    const color = (args.color || '#CB4B16').toUpperCase();
    const material = args.material || 'matte';
    const accentColor = (args.accent_color || '#FAF4E5').toUpperCase();
    const accentMaterial = args.accent_material || 'matte';
    const pieceShape = args.shape || 'box';

    let count = 0;

    switch (primitive_type) {
      case 'solid_box': {
        // Bloque macizo formado por unidades de 1x1x1
        for (let x = 0; x < w; x++) {
          for (let y = 0; y < h; y++) {
            for (let z = 0; z < d; z++) {
              this.store.addPieceWithSymmetry({
                shape: pieceShape,
                size: { x: 1, y: 1, z: 1 },
                position: { x: ox + x, y: oy + y + 0.5, z: oz + z },
                rotation: { x: 0, y: 0, z: 0 },
                anchor: 'bottom',
                color,
                material
              }, true);
              count++;
            }
          }
        }
        break;
      }

      case 'hollow_box': {
        // Cuarto hueco con suelo y perímetro exterior
        const includeFloor = args.include_floor !== false && !args.no_floor;
        if (includeFloor) {
          for (let x = 0; x < w; x++) {
            for (let z = 0; z < d; z++) {
              this.store.addPieceWithSymmetry({
                shape: 'box',
                size: { x: 1, y: 0.2, z: 1 },
                position: { x: ox + x, y: oy + 0.1, z: oz + z },
                anchor: 'bottom',
                color: accentColor,
                material
              }, true);
              count++;
            }
          }
        }
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            for (let z = 0; z < d; z++) {
              const isWall = x === 0 || x === w - 1 || z === 0 || z === d - 1;
              if (isWall) {
                this.store.addPieceWithSymmetry({
                  shape: pieceShape,
                  size: { x: 1, y: 1, z: 1 },
                  position: { x: ox + x, y: oy + y + 0.5, z: oz + z },
                  anchor: 'bottom',
                  color,
                  material
                }, true);
                count++;
              }
            }
          }
        }
        break;
      }

      case 'wall':
      case 'perimeter_wall':
      case 'perimeter':
      case 'enclosure': {
        // Si w > 1 y d > 1, construir las 4 paredes perimetrales conectando las esquinas sin techo ni suelo
        // Si w === 1 o d === 1, construir el muro individual continuo en la longitud correspondiente
        const isPerimeter = w > 1 && d > 1;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            for (let z = 0; z < d; z++) {
              const placeThis = !isPerimeter || (x === 0 || x === w - 1 || z === 0 || z === d - 1);
              if (placeThis) {
                this.store.addPieceWithSymmetry({
                  shape: pieceShape,
                  size: { x: 1, y: 1, z: 1 },
                  position: { x: ox + x, y: oy + y + 0.5, z: oz + z },
                  anchor: 'bottom',
                  color,
                  material
                }, true);
                count++;
              }
            }
          }
        }
        break;
      }

      case 'floor_slab': {
        // Gran losa horizontal continua
        const slabThickness = Math.max(0.1, Number(args.wall_thickness) || 0.5);
        this.store.addPieceWithSymmetry({
          shape: pieceShape,
          size: { x: w, y: slabThickness, z: d },
          position: {
            x: ox + (w - 1) / 2,
            y: oy + slabThickness / 2,
            z: oz + (d - 1) / 2
          },
          anchor: 'center',
          color,
          material
        }, true);
        count++;
        break;
      }

      case 'stairs': {
        // Escalera de peldaños en dirección Z
        const steps = Math.min(h, Math.max(2, args.step_count || h));
        const stepHeight = h / steps;
        const stepDepth = d / steps;
        for (let i = 0; i < steps; i++) {
          this.store.addPieceWithSymmetry({
            shape: 'box',
            size: { x: w, y: stepHeight * (i + 1), z: stepDepth },
            position: {
              x: ox + (w - 1) / 2,
              y: oy + (stepHeight * (i + 1)) / 2,
              z: oz + i * stepDepth + stepDepth / 2
            },
            anchor: 'center',
            color: i % 2 === 0 ? color : accentColor,
            material
          }, true);
          count++;
        }
        break;
      }

      case 'pillar_row': {
        // Fila de columnas cilíndricas o prismáticas
        const numPillars = Math.max(2, args.step_count || 4);
        const spacing = w > 1 ? (w - 1) / (numPillars - 1) : 1;
        for (let i = 0; i < numPillars; i++) {
          this.store.addPieceWithSymmetry({
            shape: args.shape || 'cylinder',
            size: { x: 0.6, y: h, z: 0.6 },
            position: { x: ox + i * spacing, y: oy + h / 2, z: oz },
            anchor: 'center',
            color,
            material
          }, true);
          count++;
        }
        break;
      }

      case 'arch': {
        // Dos columnas laterales y dintel superior
        this.store.addPieceWithSymmetry({
          shape: args.shape || 'cylinder',
          size: { x: 0.8, y: h, z: 0.8 },
          position: { x: ox, y: oy + h / 2, z: oz },
          anchor: 'center',
          color,
          material
        }, true);
        this.store.addPieceWithSymmetry({
          shape: args.shape || 'cylinder',
          size: { x: 0.8, y: h, z: 0.8 },
          position: { x: ox + w, y: oy + h / 2, z: oz },
          anchor: 'center',
          color,
          material
        }, true);
        this.store.addPieceWithSymmetry({
          shape: 'box',
          size: { x: w + 1.2, y: 0.8, z: 1.0 },
          position: { x: ox + w / 2, y: oy + h + 0.4, z: oz },
          anchor: 'center',
          color: accentColor,
          material: accentMaterial
        }, true);
        count += 3;
        break;
      }

      case 'dome': {
        // Cúpula esférica o semiesférica
        this.store.addPieceWithSymmetry({
          shape: 'sphere',
          size: { x: w, y: h, z: d },
          position: { x: ox + (w - 1) / 2, y: oy + h / 2, z: oz + (d - 1) / 2 },
          anchor: 'center',
          color,
          material
        }, true);
        count++;
        break;
      }

      case 'cylinder_tower': {
        // Torre cilíndrica vertical
        this.store.addPieceWithSymmetry({
          shape: 'cylinder',
          size: { x: w, y: h, z: d },
          position: { x: ox + (w - 1) / 2, y: oy + h / 2, z: oz + (d - 1) / 2 },
          anchor: 'center',
          color,
          material
        }, true);
        count++;
        break;
      }

      case 'pyramid': {
        // Pirámide regular o remate piramidal
        if (w === 1 && d === 1) {
          this.store.addPieceWithSymmetry({
            shape: pieceShape === 'box' ? 'pyramid' : pieceShape,
            size: { x: 1, y: h, z: 1 },
            position: { x: ox, y: oy + h / 2, z: oz },
            anchor: 'center',
            color,
            material
          }, true);
          count++;
        } else {
          const maxLayers = Math.min(h, Math.ceil(Math.min(w, d) / 2));
          for (let y = 0; y < maxLayers; y++) {
            const curW = w - y * 2;
            const curD = d - y * 2;
            if (curW <= 0 || curD <= 0) break;
            const isTop = (y === maxLayers - 1) || (curW <= 2 && curD <= 2);
            for (let x = 0; x < curW; x++) {
              for (let z = 0; z < curD; z++) {
                this.store.addPieceWithSymmetry({
                  shape: isTop ? (pieceShape === 'box' ? 'pyramid' : pieceShape) : pieceShape,
                  size: { x: 1, y: 1, z: 1 },
                  position: { x: ox + y + x, y: oy + y + 0.5, z: oz + y + z },
                  anchor: 'bottom',
                  color: isTop ? accentColor : color,
                  material
                }, true);
                count++;
              }
            }
          }
        }
        break;
      }

      default:
        return { success: false, error: `Tipo primitivo no reconocido: ${primitive_type}` };
    }

    this.meshBuilder.rebuild();
    return {
      success: true,
      primitive: primitive_type,
      piecesCreated: count,
      totalScenePieces: this.store.voxels.size
    };
  }

  drawLine3D(args = {}) {
    const { shape, size, color, material } = args || {};
    const p0 = this.parseVec3(args?.start, 0);
    const p1 = this.parseVec3(args?.end, 0);
    const x0 = Math.round(p0.x), y0 = Math.round(p0.y), z0 = Math.round(p0.z);
    const x1 = Math.round(p1.x), y1 = Math.round(p1.y), z1 = Math.round(p1.z);

    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const dz = Math.abs(z1 - z0);

    const xs = x1 > x0 ? 1 : -1;
    const ys = y1 > y0 ? 1 : -1;
    const zs = z1 > z0 ? 1 : -1;

    let cx = x0, cy = y0, cz = z0;
    const points = [{ x: cx, y: cy, z: cz }];

    if (dx >= dy && dx >= dz) {
      let p1 = 2 * dy - dx;
      let p2 = 2 * dz - dx;
      while (cx !== x1) {
        cx += xs;
        if (p1 >= 0) { cy += ys; p1 -= 2 * dx; }
        if (p2 >= 0) { cz += zs; p2 -= 2 * dx; }
        p1 += 2 * dy;
        p2 += 2 * dz;
        points.push({ x: cx, y: cy, z: cz });
      }
    } else if (dy >= dx && dy >= dz) {
      let p1 = 2 * dx - dy;
      let p2 = 2 * dz - dy;
      while (cy !== y1) {
        cy += ys;
        if (p1 >= 0) { cx += xs; p1 -= 2 * dy; }
        if (p2 >= 0) { cz += zs; p2 -= 2 * dy; }
        p1 += 2 * dx;
        p2 += 2 * dz;
        points.push({ x: cx, y: cy, z: cz });
      }
    } else {
      let p1 = 2 * dy - dz;
      let p2 = 2 * dx - dz;
      while (cz !== z1) {
        cz += zs;
        if (p1 >= 0) { cy += ys; p1 -= 2 * dz; }
        if (p2 >= 0) { cx += xs; p2 -= 2 * dz; }
        p1 += 2 * dy;
        p2 += 2 * dx;
        points.push({ x: cx, y: cy, z: cz });
      }
    }

    const pieceShape = shape || 'box';
    const parsedDims = this.parseDimensions(size, 1);
    const pieceSize = { x: parsedDims.width, y: parsedDims.height, z: parsedDims.depth };
    const pieceColor = (color || '#CB4B16').toUpperCase();
    const pieceMat = material || 'matte';

    let placed = 0;
    for (const pt of points) {
      if (pt.y >= 0) {
        this.store.addPieceWithSymmetry({
          shape: pieceShape,
          size: pieceSize,
          position: { x: pt.x, y: pt.y + 0.5, z: pt.z },
          anchor: 'bottom',
          color: pieceColor,
          material: pieceMat
        }, true);
        placed++;
      }
    }

    this.meshBuilder.rebuild();
    return { success: true, pointsCount: placed, start: p0, end: p1 };
  }

  modifyPieces(args) {
    const { piece_ids, region_min, region_max, filter_color, new_color, new_material, new_shape, new_size, translate_offset } = args;

    let modifiedCount = 0;
    const targetKeys = new Set();
    const rMin = region_min ? this.parseVec3(region_min, -Infinity) : null;
    const rMax = region_max ? this.parseVec3(region_max, Infinity) : null;

    if (Array.isArray(piece_ids) && piece_ids.length > 0) {
      for (const id of piece_ids) {
        if (this.store.voxels.has(id)) targetKeys.add(id);
      }
    } else {
      for (const [key, piece] of this.store.voxels.entries()) {
        const pos = piece.position || (key.includes(',') ? parseKey(key) : null);
        if (!pos) continue;

        if (rMin) {
          if (pos.x < rMin.x || pos.y < rMin.y || pos.z < rMin.z) continue;
        }
        if (rMax) {
          if (pos.x > rMax.x || pos.y > rMax.y || pos.z > rMax.z) continue;
        }
        if (filter_color && piece.color?.toUpperCase() !== filter_color.toUpperCase()) continue;

        targetKeys.add(key);
      }
    }

    for (const key of targetKeys) {
      const piece = this.store.voxels.get(key);
      if (!piece) continue;

      const before = { ...piece };
      const after = { ...piece };

      if (new_color) after.color = new_color.toUpperCase();
      if (new_material) after.material = new_material;
      if (new_shape) after.shape = new_shape;
      if (new_size) {
        const s = this.parseDimensions(new_size, 1);
        after.size = { x: s.width, y: s.height, z: s.depth };
      }
      if (translate_offset) {
        const curPos = piece.position || (key.includes(',') ? parseKey(key) : { x: 0, y: 0, z: 0 });
        const delta = this.parseVec3(translate_offset, 0);
        after.position = {
          x: curPos.x + delta.x,
          y: Math.max(0, curPos.y + delta.y),
          z: curPos.z + delta.z
        };
      }

      this.store.recordChange(key, before, after);
      this.store.voxels.set(key, after);
      modifiedCount++;
    }

    if (modifiedCount > 0) {
      this.meshBuilder.rebuild();
      this.store.emit('change', { count: this.store.voxels.size });
    }

    return { success: true, modifiedCount, totalScenePieces: this.store.voxels.size };
  }

  removePieces(args) {
    if (args.clear_all === true) {
      const beforeCount = this.store.voxels.size;
      this.store.clearAll();
      this.meshBuilder.rebuild();
      return { success: true, clearedAll: true, removedPiecesCount: beforeCount };
    }

    let removedCount = 0;
    const toDelete = [];
    const rMin = args.region_min ? this.parseVec3(args.region_min, -Infinity) : null;
    const rMax = args.region_max ? this.parseVec3(args.region_max, Infinity) : null;

    if (Array.isArray(args.piece_ids) && args.piece_ids.length > 0) {
      for (const id of args.piece_ids) {
        if (this.store.voxels.has(id)) toDelete.push(id);
      }
    } else {
      for (const [key, piece] of this.store.voxels.entries()) {
        const pos = piece.position || (key.includes(',') ? parseKey(key) : null);
        if (!pos) continue;

        if (rMin) {
          if (pos.x < rMin.x || pos.y < rMin.y || pos.z < rMin.z) continue;
        }
        if (rMax) {
          if (pos.x > rMax.x || pos.y > rMax.y || pos.z > rMax.z) continue;
        }
        if (args.filter_color && piece.color?.toUpperCase() !== args.filter_color.toUpperCase()) continue;

        toDelete.push(key);
      }
    }

    for (const key of toDelete) {
      this.store.removePiece(key, true);
      removedCount++;
    }

    if (removedCount > 0) {
      this.meshBuilder.rebuild();
    }

    return { success: true, removedCount, remainingScenePieces: this.store.voxels.size };
  }

  extrudeFace(args = {}) {
    const orig = this.parseVec3(args?.origin_coord || args?.coord, 0);
    const norm = this.parseVec3(args?.normal_dir || args?.normal, 0);

    const coords = this.store.getCoplanarConnectedFace(
      orig.x,
      orig.y,
      orig.z,
      norm
    );

    if (coords.length === 0) {
      return { success: false, error: 'No se detectó cara coplanar continua en esa coordenada.' };
    }

    const color = args.color ? args.color.toUpperCase() : this.store.activeBrush.color;
    const material = args.material || this.store.activeBrush.material;

    const stepCount = Number(args.steps) || 1;
    let affected = 0;

    for (let s = 1; s <= Math.abs(stepCount); s++) {
      const mul = stepCount > 0 ? s : -s;
      for (const c of coords) {
        const nx = c.x + norm.x * mul;
        const ny = c.y + norm.y * mul;
        const nz = c.z + norm.z * mul;
        if (ny >= 0) {
          if (stepCount > 0) {
            this.store.setVoxelWithSymmetry(nx, ny, nz, { color, material }, false);
          } else {
            this.store.removeVoxelWithSymmetry(nx, ny, nz, false);
          }
          affected++;
        }
      }
    }

    this.meshBuilder.rebuild();
    this.store.emit('change', { count: this.store.voxels.size });
    return { success: true, faceBlocksCount: coords.length, layersApplied: stepCount, totalAffected: affected };
  }

  floodFill3D(args = {}) {
    const orig = this.parseVec3(args?.origin_coord || args?.coord, 0);
    const { new_color, new_material } = args;
    if (new_material) {
      this.store.activeBrush.material = new_material;
    }
    const color = (new_color || this.store.activeBrush.color).toUpperCase();
    this.store.activeBrush.color = color;

    const painted = this.store.floodFill(orig.x, orig.y, orig.z);
    this.meshBuilder.rebuild();
    return { success: true, paintedPiecesCount: painted, color };
  }

  configureStudioAndCamera(args) {
    const sm = this.sceneManager;
    const applied = {};

    if (typeof args.sun_azimuth_deg === 'number') {
      sm.updateSetting('sunAzimuth', args.sun_azimuth_deg);
      applied.sunAzimuth = args.sun_azimuth_deg;
    }
    if (typeof args.sun_elevation_deg === 'number') {
      sm.updateSetting('sunElevation', args.sun_elevation_deg);
      applied.sunElevation = args.sun_elevation_deg;
    }
    if (typeof args.sun_intensity === 'number') {
      sm.updateSetting('sunIntensity', args.sun_intensity);
      applied.sunIntensity = args.sun_intensity;
    }

    if (typeof args.enable_shadows === 'boolean') {
      sm.updateSetting('enableShadows', args.enable_shadows);
      applied.enableShadows = args.enable_shadows;
    }
    if (typeof args.enable_bloom === 'boolean') {
      sm.updateSetting('enableBloom', args.enable_bloom);
      applied.enableBloom = args.enable_bloom;
    }
    if (typeof args.enable_ao === 'boolean') {
      sm.updateSetting('enableAO', args.enable_ao);
      this.meshBuilder.rebuild();
      applied.enableAO = args.enable_ao;
    }
    if (typeof args.show_edges === 'boolean') {
      sm.updateSetting('showEdges', args.show_edges);
      this.meshBuilder.setShowEdges(args.show_edges);
      applied.showEdges = args.show_edges;
    }
    if (typeof args.show_grid === 'boolean') {
      sm.updateSetting('showGrid', args.show_grid);
      applied.showGrid = args.show_grid;
    }

    if (args.view_mode === 'render' || args.view_mode === 'model') {
      sm.setViewMode(args.view_mode);
      applied.viewMode = args.view_mode;
    }

    if (args.camera_preset) {
      const bounds = this.store.getBoundingBox();
      sm.setCameraPreset(args.camera_preset, bounds.center);
      applied.cameraPreset = args.camera_preset;
    }

    if (args.camera_projection === 'orthographic' && !sm.isOrthographic) {
      sm.toggleProjection();
      applied.projection = 'orthographic';
    } else if (args.camera_projection === 'perspective' && sm.isOrthographic) {
      sm.toggleProjection();
      applied.projection = 'perspective';
    }

    if (args.center_view === true) {
      sm.frameBounds(this.store.getBoundingBox());
      applied.centeredView = true;
    }

    return { success: true, appliedSettings: applied };
  }

  configureSymmetryAndPalette(args) {
    const applied = {};

    if (typeof args.symmetry_x === 'boolean') {
      this.store.setSymmetryAxis('x', args.symmetry_x);
      this.sceneManager.setSymmetryPlane('x', args.symmetry_x, 0);
      applied.symmetryX = args.symmetry_x;
    }
    if (typeof args.symmetry_y === 'boolean') {
      const cy = typeof args.symmetry_center_y === 'number' ? args.symmetry_center_y : this.store.symmetry.centerY;
      this.store.setSymmetryAxis('y', args.symmetry_y, cy);
      this.sceneManager.setSymmetryPlane('y', args.symmetry_y, cy);
      applied.symmetryY = args.symmetry_y;
    }
    if (typeof args.symmetry_z === 'boolean') {
      this.store.setSymmetryAxis('z', args.symmetry_z);
      this.sceneManager.setSymmetryPlane('z', args.symmetry_z, 0);
      applied.symmetryZ = args.symmetry_z;
    }

    if (Array.isArray(args.palette_colors)) {
      for (let i = 0; i < Math.min(24, args.palette_colors.length); i++) {
        if (args.palette_colors[i]) {
          this.store.palette[i] = args.palette_colors[i].toUpperCase();
        }
      }
      applied.paletteUpdated = true;
    }

    if (args.project_name && this.storageManager) {
      if (this.storageManager.activeProjectId) {
        this.storageManager.renameProject(this.storageManager.activeProjectId, args.project_name);
        applied.projectName = args.project_name;
      }
    }

    return { success: true, applied };
  }
}
