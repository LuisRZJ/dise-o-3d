const crypto = require("node:crypto");

const lifetime = 12 * 3600;
const localLimits = new Map();
function fail(status, message, details) {
  throw Object.assign(new Error(message), { status, details });
}

function reply(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(JSON.stringify(body));
}

function secure() {
  return Boolean(
    process.env.VERCEL ||
      process.env.NODE_ENV === "production" ||
      process.env.APP_ORIGIN?.startsWith("https://"),
  );
}
function origin() {
  if (process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL)
    return "https://" + process.env.VERCEL_URL;
  return (
    process.env.APP_ORIGIN?.replace(/\/$/, "") ||
    (!secure() && "http://localhost:4173")
  );
}
function configured() {
  return Boolean(
    origin() &&
      (!secure() || origin().startsWith("https://")) &&
      process.env.SYNC_PASSWORD &&
      process.env.SESSION_SECRET?.length >= 32,
  );
}
function checkOrigin(req) {
  if (!configured()) fail(503, "Falta configurar la sesión de propietario.");
  if (req.headers.origin !== origin()) fail(403, "Origen no autorizado.");
}
function equal(a, b) {
  const digest = (value) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}
function sign(exp) {
  return crypto
    .createHmac("sha256", process.env.SESSION_SECRET)
    .update("owner:" + exp)
    .digest("base64url");
}
function cookieName() {
  return secure() ? "__Host-voxel_owner" : "voxel_owner";
}
function setSession(res, clear = false) {
  const exp = Math.floor(Date.now() / 1000) + lifetime;
  const value = clear ? "" : exp + "." + sign(exp);
  res.setHeader(
    "Set-Cookie",
    cookieName() +
      "=" +
      value +
      "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
      (clear ? 0 : lifetime) +
      (secure() ? "; Secure" : ""),
  );
  return exp;
}
function session(req) {
  if (!configured()) return null;
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(cookieName() + "="));
  const match = cookie
    ?.slice(cookieName().length + 1)
    .match(/^(\d{10})\.([\w-]{43})$/);
  if (
    !match ||
    Number(match[1]) <= Date.now() / 1000 ||
    !equal(match[2], sign(match[1]))
  )
    return null;
  return Number(match[1]);
}
async function body(req, limit) {
  if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] || ""))
    fail(415, "Se requiere JSON.");
  if (Number(req.headers["content-length"]) > limit)
    fail(413, "Solicitud demasiado grande.");
  let value = req.body;
  if (value === undefined) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += Buffer.byteLength(chunk);
      if (size > limit) fail(413, "Solicitud demasiado grande.");
      chunks.push(Buffer.from(chunk));
    }
    value = Buffer.concat(chunks).toString();
  }
  if (
    Buffer.byteLength(
      typeof value === "string" ? value : JSON.stringify(value),
    ) > limit
  )
    fail(413, "Solicitud demasiado grande.");
  try {
    if (typeof value === "string") value = JSON.parse(value);
  } catch {
    fail(400, "JSON inválido.");
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    fail(400, "Se esperaba un objeto.");
  return value;
}

// Límite por instancia, adicional a la regla distribuida del Firewall de Vercel.
let windowMinute;
function limitRate(operation, maximum, req) {
  const minute = Math.floor(Date.now() / 60000);
  if (minute !== windowMinute) {
    localLimits.clear();
    windowMinute = minute;
  }
  const ip = process.env.VERCEL
    ? req.headers["x-vercel-forwarded-for"]
    : req.socket?.remoteAddress;
  const bucket =
    operation === "login" ? "login:" + (ip || "unknown") : operation;
  const count = (localLimits.get(bucket) || 0) + 1;
  if (count > maximum || (!localLimits.has(bucket) && localLimits.size >= 8192))
    fail(429, "El sitio alcanzó su límite de solicitudes por minuto.", {
      code: "SITE_RATE_LIMIT",
      retryAfterSeconds: Math.max(1, Math.ceil(((minute + 1) * 60000 - Date.now()) / 1000)),
    });
  localLimits.set(bucket, count);
}
function handleError(res, err) {
  if (err.details?.retryAfterSeconds > 0) {
    res.setHeader("Retry-After", String(err.details.retryAfterSeconds));
  }
  reply(res, err.status || 502, {
    error: err.status ? err.message : "Servicio temporalmente no disponible.",
    ...err.details,
  });
}
module.exports = {
  fail,
  reply,
  configured,
  checkOrigin,
  equal,
  setSession,
  session,
  body,
  limitRate,
  handleError,
};
