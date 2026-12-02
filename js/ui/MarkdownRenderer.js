import DOMPurify from '../vendor/dompurify/purify.mjs';
/**
 * Motor de renderizado Markdown seguro para el panel de chat con IA de VOXEL Studio.
 * Soporta tablas GFM completas, bloques de código en monospacio, listas, citas,
 * formato inline y sanitización contra inyecciones XSS.
 * Incluye parser nativo autónomo (cero dependencias, 100% offline) y aceleración opcional con marked.
 */

// Intentar precargar marked desde CDN si la conexión lo permite; si no, el parser nativo funciona de forma autónoma.
let externalMarked = null;
if (typeof window !== 'undefined') {
  import('https://cdn.jsdelivr.net/npm/marked@12.0.2/+esm')
    .then((mod) => {
      if (mod && (mod.marked || mod.default)) {
        externalMarked = mod.marked || mod.default;
      }
    })
    .catch(() => {
      // Entorno offline o CDN no alcanzable: el parser nativo asume el 100% de la carga
      externalMarked = null;
    });
}

export class MarkdownRenderer {
  /**
   * Sanitiza caracteres HTML peligrosos
   */
  static escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Limpia URLs no seguras (previene javascript: y data:)
   */
  static sanitizeUrl(url) {
    if (!url) return '#';
    const trimmed = url.trim().toLowerCase();
    if (trimmed.startsWith('javascript:') || trimmed.startsWith('data:') || trimmed.startsWith('vbscript:')) {
      return '#';
    }
    return url.trim();
  }

  /**
   * Renderiza una cadena en Markdown a HTML estilizado y seguro
   * @param {string} rawMarkdown Texto markdown
   * @returns {string} HTML renderizado
   */
  static render(rawMarkdown) {
    if (!rawMarkdown || typeof rawMarkdown !== 'string') {
      return '';
    }

    // Si la librería externa marked está disponible, usarla con opciones GFM
    if (externalMarked && typeof externalMarked.parse === 'function') {
      try {
        const html = externalMarked.parse(rawMarkdown, {
          gfm: true,
          breaks: true
        });
        return this.sanitizeHtml(this.postProcessTablesAndCode(html));
      } catch (e) {
        // Fallback al parser nativo si marked arroja algún error
      }
    }

    return this.sanitizeHtml(this.nativeRender(rawMarkdown));
  }

  /**
   * Parser nativo autónomo de Markdown con soporte completo para tablas y bloques de código
   */
  static nativeRender(text) {
    const codeBlocks = [];

    // 1. Extraer y proteger bloques de código cercados (```lang ... ```)
    let processed = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
      const id = `@@@CODEBLOCK${codeBlocks.length}@@@`;
      const escapedCode = this.escapeHtml(code.trimEnd());
      const langClass = lang ? ` language-${this.escapeHtml(lang.trim())}` : '';
      codeBlocks.push(`<pre class="chat-code-block"><code class="${langClass}">${escapedCode}</code></pre>`);
      return id;
    });

    // 2. Extraer y proteger código inline (`código`)
    const inlineCodes = [];
    processed = processed.replace(/`([^`\n]+)`/g, (match, code) => {
      const id = `@@@INLINECODE${inlineCodes.length}@@@`;
      inlineCodes.push(`<code class="chat-inline-code">${this.escapeHtml(code)}</code>`);
      return id;
    });

    // 3. Procesar tablas Markdown (| Col 1 | Col 2 |)
    processed = this.parseTables(processed);

    // 4. Dividir en líneas para procesar encabezados, citas, listas y párrafos
    const lines = processed.split('\n');
    const output = [];
    let inList = false;
    let listType = null; // 'ul' o 'ol'
    let inBlockquote = false;
    let currentParagraph = [];

    const flushParagraph = () => {
      if (currentParagraph.length > 0) {
        const pText = currentParagraph.join('<br />');
        output.push(`<p class="chat-p">${pText}</p>`);
        currentParagraph = [];
      }
    };

    const flushList = () => {
      if (inList) {
        output.push(`</${listType}>`);
        inList = false;
        listType = null;
      }
    };

    const flushBlockquote = () => {
      if (inBlockquote) {
        output.push(`</blockquote>`);
        inBlockquote = false;
      }
    };

    for (let i = 0; i < lines.length; i++) {
      let line = lines[i];

      // Si la línea es un marcador de bloque de código o tabla ya procesada
      if (line.includes('@@@CODEBLOCK') || line.includes('<div class="chat-table-wrapper">')) {
        flushParagraph();
        flushList();
        flushBlockquote();
        output.push(line);
        continue;
      }

      const trimmed = line.trim();

      // Línea vacía: separador de bloques
      if (!trimmed) {
        flushParagraph();
        flushList();
        flushBlockquote();
        continue;
      }

      // Encabezados (#, ##, ###, ####)
      const headerMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headerMatch) {
        flushParagraph();
        flushList();
        flushBlockquote();
        const level = headerMatch[1].length;
        const title = this.formatInline(headerMatch[2]);
        output.push(`<h${level + 2} class="chat-heading chat-heading-${level}">${title}</h${level + 2}>`);
        continue;
      }

      // Citas (> texto)
      const quoteMatch = trimmed.match(/^>\s?(.*)$/);
      if (quoteMatch) {
        flushParagraph();
        flushList();
        if (!inBlockquote) {
          output.push(`<blockquote class="chat-blockquote">`);
          inBlockquote = true;
        }
        output.push(`<p class="chat-blockquote-line">${this.formatInline(quoteMatch[1])}</p>`);
        continue;
      } else {
        flushBlockquote();
      }

      // Listas con viñetas (- o *)
      const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
      if (ulMatch) {
        flushParagraph();
        if (!inList || listType !== 'ul') {
          flushList();
          output.push(`<ul class="chat-ul">`);
          inList = true;
          listType = 'ul';
        }
        output.push(`<li>${this.formatInline(ulMatch[1])}</li>`);
        continue;
      }

      // Listas numeradas (1. texto)
      const olMatch = trimmed.match(/^(\d+)\.\s+(.+)$/);
      if (olMatch) {
        flushParagraph();
        if (!inList || listType !== 'ol') {
          flushList();
          output.push(`<ol class="chat-ol">`);
          inList = true;
          listType = 'ol';
        }
        output.push(`<li>${this.formatInline(olMatch[2])}</li>`);
        continue;
      }

      flushList();

      // Línea horizontal (--- o ***)
      if (/^([-*_]){3,}$/.test(trimmed)) {
        flushParagraph();
        output.push(`<hr class="chat-hr" />`);
        continue;
      }

      // Texto de párrafo ordinario
      currentParagraph.push(this.formatInline(trimmed));
    }

    flushParagraph();
    flushList();
    flushBlockquote();

    let resultHtml = output.join('\n');

    // Restaurar códigos inline
    resultHtml = resultHtml.replace(/@@@INLINECODE(\d+)@@@/g, (match, id) => {
      return inlineCodes[Number(id)] || '';
    });

    // Restaurar bloques de código
    resultHtml = resultHtml.replace(/@@@CODEBLOCK(\d+)@@@/g, (match, id) => {
      return codeBlocks[Number(id)] || '';
    });

    return resultHtml;
  }

  /**
   * Parser robusto para tablas GitHub Flavored Markdown
   */
  static parseTables(text) {
    const lines = text.split('\n');
    const result = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();

      // Una tabla comienza con una fila delimitada por plecas '|'
      // y la siguiente línea contiene separadores de columna '|---|---|'
      if (line.startsWith('|') && line.endsWith('|') && i + 1 < lines.length) {
        const nextLine = lines[i + 1].trim();
        const isSeparator = nextLine.startsWith('|') && nextLine.endsWith('|') &&
          nextLine.replace(/[|\s-:]/g, '').length === 0 && nextLine.includes('-');

        if (isSeparator) {
          // Extraer encabezados
          const headers = line
            .slice(1, -1)
            .split('|')
            .map((h) => this.formatInline(h.trim()));

          // Extraer alineaciones de columna si se especificaron con dos puntos
          const aligns = nextLine
            .slice(1, -1)
            .split('|')
            .map((s) => {
              const trimmedSep = s.trim();
              const left = trimmedSep.startsWith(':');
              const right = trimmedSep.endsWith(':');
              if (left && right) return 'center';
              if (right) return 'right';
              if (left) return 'left';
              return 'left';
            });

          i += 2; // Avanzar después de encabezado y separador

          // Extraer filas de datos
          const rows = [];
          while (i < lines.length) {
            const rowLine = lines[i].trim();
            if (rowLine.startsWith('|') && rowLine.endsWith('|')) {
              const cells = rowLine
                .slice(1, -1)
                .split('|')
                .map((c) => this.formatInline(c.trim()));
              rows.push(cells);
              i++;
            } else {
              break;
            }
          }

          // Construir HTML de la tabla
          let tableHtml = `<div class="chat-table-wrapper"><table class="chat-table"><thead><tr>`;
          headers.forEach((h, colIdx) => {
            const align = aligns[colIdx] || 'left';
            tableHtml += `<th style="text-align: ${align}">${h}</th>`;
          });
          tableHtml += `</tr></thead><tbody>`;

          rows.forEach((row) => {
            tableHtml += `<tr>`;
            headers.forEach((_, colIdx) => {
              const cellVal = row[colIdx] !== undefined ? row[colIdx] : '';
              const align = aligns[colIdx] || 'left';
              tableHtml += `<td style="text-align: ${align}">${cellVal}</td>`;
            });
            tableHtml += `</tr>`;
          });

          tableHtml += `</tbody></table></div>`;
          result.push(tableHtml);
          continue;
        }
      }

      result.push(lines[i]);
      i++;
    }

    return result.join('\n');
  }

  /**
   * Formatea elementos inline: negrita, cursiva, tachado, enlaces y entidades
   */
  static formatInline(str) {
    if (!str) return '';

    // Sanitizar texto que no sea un marcador o etiqueta ya procesada
    let s = str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // Negrita + Cursiva (***texto*** o ___texto___)
    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
    s = s.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');

    // Negrita (**texto** o __texto__)
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');

    // Cursiva (*texto* o _texto_)
    s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    s = s.replace(/_([^_]+)_/g, '<em>$1</em>');

    // Tachado (~~texto~~)
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Enlaces Markdown [texto](url)
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, href) => {
      const safeHref = this.sanitizeUrl(href);
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" class="chat-link">${label}</a>`;
    });

    return s;
  }

  /**
   * Envuelve tablas y bloques de código de marked con contenedores estilizados
   */
  static postProcessTablesAndCode(html) {
    if (!html) return '';
    return html
      .replace(/<table>/g, '<div class="chat-table-wrapper"><table class="chat-table">')
      .replace(/<\/table>/g, '</table></div>')
      .replace(/<pre><code>/g, '<pre class="chat-code-block"><code>');
  }

  /**
   * Limpia etiquetas potencialmente peligrosas si provienen de marked
   */
  static sanitizeHtml(html) {
    return DOMPurify.sanitize(html, {
      ALLOWED_TAGS:['a','p','br','hr','div','span','strong','em','del','b','i','ul','ol','li','blockquote','pre','code','h1','h2','h3','h4','h5','h6','table','thead','tbody','tr','th','td'],
      ALLOWED_ATTR:['class','href','title'],
      ALLOWED_URI_REGEXP:new RegExp("^https?://","i"),
      ALLOW_DATA_ATTR:false,
      ALLOW_ARIA_ATTR:false
    });
  }
}
