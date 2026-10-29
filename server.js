const http = require('http');
const fs = require('fs');
const path = require('path');

// Cargar variables de entorno desde .env si existe (sin dependencias externas)
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  try {
    const envContent = fs.readFileSync(envPath, 'utf8');
    for (const line of envContent.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx > 0) {
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (!process.env[key]) {
          process.env[key] = val;
        }
      }
    }
  } catch (err) {
    console.warn('No se pudo leer .env:', err.message);
  }
}

// Cargar controlador serverless de sincronización con GitHub
let syncHandler = null;
try {
  syncHandler = require('./api/sync.js');
} catch (e) {
  console.warn('Módulo api/sync.js no cargado:', e.message);
}

const PORT = 4173;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

const server = http.createServer((req, res) => {
  let urlPath = req.url.split('?')[0];

  // Enrutar llamadas a la API Serverless
  if (urlPath === '/api/sync' || urlPath.startsWith('/api/sync/')) {
    if (typeof syncHandler === 'function') {
      syncHandler(req, res);
      return;
    } else {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Controlador de sincronización no disponible.' }));
      return;
    }
  }

  if (urlPath === '/' || urlPath === '') {
    urlPath = '/index.html';
  }

  let filePath = path.join(process.cwd(), urlPath);

  if (!fs.existsSync(filePath) && urlPath === '/favicon.ico') {
    filePath = path.join(process.cwd(), 'favicon.svg');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 No Encontrado');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME[ext] || 'application/octet-stream';

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate'
    });
    res.end(data);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Servidor HTTP activo en http://localhost:${PORT}`);
});
