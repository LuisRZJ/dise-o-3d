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

const {root,files} = require('./lib/public-files');
const allowed = new Set(files.map(file => '/'+file));
const handlers = new Map([['/api/login', require('./api/login')],['/api/sync',require('./api/sync')],['/api/ai',require('./api/ai')]]);
const types = {'.html':'text/html','.css':'text/css','.js':'application/javascript','.mjs':'application/javascript','.svg':'image/svg+xml'};
const headers = Object.fromEntries(require('./vercel.json').headers[0].headers.map(h => [h.key,h.value]));

http.createServer((req,res) => {
  const pathname = req.url.split('?')[0];
  if (handlers.has(pathname)) return handlers.get(pathname)(req,res);
  const file = pathname === '/' ? '/index.html' : pathname;
  if (!allowed.has(file) || !['GET','HEAD'].includes(req.method)) {
    res.writeHead(404);
    return res.end();
  }
  fs.readFile(path.join(root,file),(err,data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200,{...headers,'Content-Type':(types[path.extname(file)] || 'text/plain')+'; charset=utf-8','Cache-Control':'no-store'});
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}).listen(4173,'127.0.0.1',() => console.log('VOXEL Studio en http://localhost:4173'));
