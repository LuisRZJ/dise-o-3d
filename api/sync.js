/**
 * Vercel Serverless Function / Node.js API Handler: /api/sync
 * 
 * Gestiona de forma segura el respaldo y sincronización en GitHub:
 * 1. Autenticación con contraseña (SYNC_PASSWORD) y emisión de tokens de sesión temporales (HMAC-SHA256).
 * 2. Cifrado / descifrado AES-256-GCM para datos sensibles (ej. API keys de IA) antes de tocar GitHub.
 * 3. Comunicación con la API REST de GitHub (Contents API) usando el Personal Access Token (GITHUB_PAT).
 * 
 * No utiliza dependencias externas (usa solo módulos nativos 'crypto' y 'https').
 */

const crypto = require('crypto');
const https = require('https');

const BACKUP_FILE_PATH = 'backup/voxel-workspace.json';

// Cifrado simétrico AES-256-GCM para proteger credenciales sensibles en el repo de GitHub
function deriveCipherKey(password, salt) {
  return crypto.scryptSync(password, salt, 32);
}

function encryptText(text, password) {
  if (!text || typeof text !== 'string') return text;
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = deriveCipherKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${salt.toString('base64')}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptText(encryptedPayload, password) {
  if (!encryptedPayload || typeof encryptedPayload !== 'string' || !encryptedPayload.startsWith('enc:v1:')) {
    return encryptedPayload;
  }
  try {
    const parts = encryptedPayload.split(':');
    if (parts.length !== 6) return '';
    const salt = Buffer.from(parts[2], 'base64');
    const iv = Buffer.from(parts[3], 'base64');
    const tag = Buffer.from(parts[4], 'base64');
    const encrypted = Buffer.from(parts[5], 'base64');
    const key = deriveCipherKey(password, salt);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return decipher.update(encrypted, undefined, 'utf8') + decipher.final('utf8');
  } catch (err) {
    console.warn('Fallo al descifrar campo protegido:', err.message);
    return '';
  }
}

// Cifrado y descifrado recursivo para las credenciales de IA
function processAiKeys(aiConfig, password, encrypt = true) {
  if (!aiConfig || typeof aiConfig !== 'object' || !aiConfig.providers) return aiConfig;
  const clone = JSON.parse(JSON.stringify(aiConfig));
  for (const prov of Object.keys(clone.providers)) {
    const p = clone.providers[prov];
    if (p && typeof p === 'object') {
      if (encrypt && p.apiKey) {
        p.apiKey = encryptText(p.apiKey, password);
      } else if (!encrypt && p.apiKey) {
        p.apiKey = decryptText(p.apiKey, password);
      }
    }
  }
  return clone;
}

// Generación y verificación de tokens de sesión con HMAC-SHA256
function getSigningSecret() {
  const pat = process.env.GITHUB_PAT || '';
  const pwd = process.env.SYNC_PASSWORD || '';
  return crypto.createHash('sha256').update(`${pat}::${pwd}::voxel_studio_salt_2026`).digest('hex');
}

function generateSessionToken(ttlHours = 12) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + Math.max(1, Math.min(168, Number(ttlHours) || 12)) * 3600;
  const payload = JSON.stringify({ role: 'owner', iat, exp });
  const payloadB64 = Buffer.from(payload).toString('base64url');
  const signature = crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
  return `${payloadB64}.${signature}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return { valid: false, reason: 'missing_token' };
  const parts = token.split('.');
  if (parts.length !== 2) return { valid: false, reason: 'invalid_format' };
  const [payloadB64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSigningSecret()).update(payloadB64).digest('base64url');
  
  const bufActual = Buffer.from(sig);
  const bufExpected = Buffer.from(expectedSig);
  if (bufActual.length !== bufExpected.length || !crypto.timingSafeEqual(bufActual, bufExpected)) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return { valid: false, reason: 'token_expired', exp: payload.exp };
    }
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, reason: 'payload_malformed' };
  }
}

// Llamadas a la API REST de GitHub vía HTTPS
function requestGitHub(method, path, body = null) {
  const pat = process.env.GITHUB_PAT;
  const repo = process.env.GITHUB_REPO; // "usuario/nombre-repo"
  if (!pat || !repo) {
    return Promise.reject(new Error('Faltan variables GITHUB_PAT o GITHUB_REPO en el servidor.'));
  }

  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.github.com',
      port: 443,
      path: `/repos/${repo}${path}`,
      method: method,
      headers: {
        'User-Agent': 'VOXEL-Studio-Sync-Agent/2.0',
        'Authorization': `Bearer ${pat}`,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    };

    let postData = null;
    if (body) {
      postData = JSON.stringify(body);
      options.headers['Content-Type'] = 'application/json';
      options.headers['Content-Length'] = Buffer.byteLength(postData);
    }

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let parsed = null;
        try {
          parsed = data ? JSON.parse(data) : {};
        } catch (e) {
          parsed = { raw: data };
        }
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          data: parsed
        });
      });
    });

    req.on('error', err => reject(err));
    if (postData) req.write(postData);
    req.end();
  });
}

// Función principal adaptada para Vercel Serverless Function y Node http
module.exports = async function handler(req, res) {
  // CORS y encabezados de seguridad
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  // Parsear URL y Body
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  let body = {};
  if (req.method === 'POST') {
    if (req.body && typeof req.body === 'object') {
      body = req.body;
    } else {
      try {
        const rawBody = await new Promise((resolve) => {
          let b = '';
          req.on('data', c => b += c);
          req.on('end', () => resolve(b));
        });
        body = rawBody ? JSON.parse(rawBody) : {};
      } catch (err) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'JSON malformado en la petición.' }));
        return;
      }
    }
  }

  const action = body.action || urlObj.searchParams.get('action') || 'status';
  const repoConfigured = Boolean(process.env.GITHUB_PAT && process.env.GITHUB_REPO && process.env.SYNC_PASSWORD);
  const branch = process.env.GITHUB_BRANCH || 'main';

  // 1. Acción: Estado y verificación de configuración en el servidor
  if (action === 'status') {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const authStatus = verifySessionToken(token);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      serverConfigured: repoConfigured,
      repo: process.env.GITHUB_REPO ? process.env.GITHUB_REPO.replace(/:/g, '') : null,
      branch: branch,
      authenticated: authStatus.valid,
      tokenExp: authStatus.payload?.exp || null
    }));
    return;
  }

  // Si el servidor no tiene las variables configuradas
  if (!repoConfigured) {
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      error: 'Servidor no configurado con variables de entorno GITHUB_PAT, GITHUB_REPO y SYNC_PASSWORD.'
    }));
    return;
  }

  // 2. Acción: Autenticación por contraseña
  if (action === 'auth') {
    const providedPassword = String(body.password || '');
    const serverPassword = String(process.env.SYNC_PASSWORD || '');
    const ttlHours = Number(body.ttlHours) || 12;

    const bufProvided = Buffer.from(providedPassword);
    const bufServer = Buffer.from(serverPassword);

    if (bufProvided.length !== bufServer.length || !crypto.timingSafeEqual(bufProvided, bufServer)) {
      // Retardo preventivo contra ataques de fuerza bruta
      await new Promise(r => setTimeout(r, 600));
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Contraseña de sincronización incorrecta.' }));
      return;
    }

    const token = generateSessionToken(ttlHours);
    const decoded = verifySessionToken(token);

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      success: true,
      token,
      expiresAt: decoded.payload.exp,
      repo: process.env.GITHUB_REPO,
      branch: branch
    }));
    return;
  }

  // 3. Verificación de Autorización para acciones de lectura / escritura
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : (body.token || '');
  const authVerification = verifySessionToken(token);

  if (!authVerification.valid) {
    res.statusCode = 401;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      error: 'Sesión expirada o no autorizada. Ingresa tu contraseña nuevamente.',
      reason: authVerification.reason
    }));
    return;
  }

  const syncPassword = process.env.SYNC_PASSWORD;

  // 4. Acción: Consulta ligera de metadatos remotos (HEAD / Comprobación rápida de commit)
  if (action === 'head') {
    try {
      const ghRes = await requestGitHub('GET', `/contents/${BACKUP_FILE_PATH}?ref=${branch}`);
      if (ghRes.statusCode === 404) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ exists: false, remoteSha: null }));
        return;
      }
      if (ghRes.statusCode !== 200) {
        res.statusCode = ghRes.statusCode;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Error al consultar GitHub.', details: ghRes.data }));
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        exists: true,
        remoteSha: ghRes.data.sha,
        size: ghRes.data.size,
        name: ghRes.data.name
      }));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // 5. Acción: Descarga completa desde GitHub (PULL)
  if (action === 'pull') {
    try {
      const ghRes = await requestGitHub('GET', `/contents/${BACKUP_FILE_PATH}?ref=${branch}`);
      if (ghRes.statusCode === 404) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ exists: false, bundle: null, remoteSha: null }));
        return;
      }
      if (ghRes.statusCode !== 200) {
        res.statusCode = ghRes.statusCode;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Error de GitHub al obtener respaldo.', details: ghRes.data }));
        return;
      }

      const contentBase64 = (ghRes.data.content || '').replace(/\s/g, '');
      const rawJson = Buffer.from(contentBase64, 'base64').toString('utf8');
      let bundle = JSON.parse(rawJson);

      // Descifrar claves de IA si vienen cifradas
      if (bundle && bundle.aiConfig) {
        bundle.aiConfig = processAiKeys(bundle.aiConfig, syncPassword, false);
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        exists: true,
        remoteSha: ghRes.data.sha,
        bundle,
        size: ghRes.data.size
      }));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // 6. Acción: Subida / Respaldo en GitHub (PUSH)
  if (action === 'push') {
    const bundle = body.bundle;
    const lastSha = body.lastSha || null;
    const commitMsg = body.commitMessage || `VOXEL Studio: Respaldo automático [${new Date().toISOString()}]`;

    if (!bundle || typeof bundle !== 'object') {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Falta el objeto bundle para respaldar.' }));
      return;
    }

    try {
      // Clonar y cifrar claves de IA antes de enviar a GitHub
      const secureBundle = JSON.parse(JSON.stringify(bundle));
      if (secureBundle.aiConfig) {
        secureBundle.aiConfig = processAiKeys(secureBundle.aiConfig, syncPassword, true);
      }

      const payloadString = JSON.stringify(secureBundle, null, 2);
      const contentBase64 = Buffer.from(payloadString, 'utf8').toString('base64');

      const putBody = {
        message: commitMsg,
        content: contentBase64,
        branch: branch
      };
      if (lastSha) {
        putBody.sha = lastSha;
      }

      const ghRes = await requestGitHub('PUT', `/contents/${BACKUP_FILE_PATH}`, putBody);

      if (ghRes.statusCode === 409) {
        // Conflicto de SHA: Otro commit ocurrió en el repo mientras tanto
        res.statusCode = 409;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({
          error: 'Conflicto de versión en GitHub (remoteSha desactualizado). Descarga primero la versión remota.',
          conflict: true
        }));
        return;
      }

      if (ghRes.statusCode !== 200 && ghRes.statusCode !== 201) {
        res.statusCode = ghRes.statusCode;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Error de GitHub al guardar el archivo.', details: ghRes.data }));
        return;
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        success: true,
        newSha: ghRes.data.content?.sha || null,
        commit: ghRes.data.commit?.sha || null,
        updatedAt: new Date().toISOString()
      }));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  // Acción no reconocida
  res.statusCode = 400;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: `Acción no soportada: ${action}` }));
};
