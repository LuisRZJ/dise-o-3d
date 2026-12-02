const {
  fail,
  reply,
  session,
  configured,
  checkOrigin,
  setSession,
  body,
  handleError,
} = require("../lib/security");
const file = "backup/voxel-workspace.json";
const maxBytes = 4 * 1024 * 1024;

async function github(path, method = "GET", data) {
  const url =
    "https://api.github.com/repos/" + process.env.GITHUB_REPO + "/" + path;
  const response = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: "Bearer " + process.env.GITHUB_PAT,
      Accept: method === "GET" && path.startsWith("contents/")
        ? "application/vnd.github.object+json"
        : "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "VOXEL-Studio",
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  if (response.status === 404 && method === "GET") return null;
  if (!response.ok)
    fail(
      response.status === 409 || response.status === 422 ? 409 : 502,
      "GitHub no pudo completar la operación.",
    );
  return response.json();
}
module.exports = async function sync(req, res) {
  try {
    const isPost = req.method === "POST";
    if (!isPost && req.method !== "GET") fail(405, "Método no permitido.");
    if (isPost) checkOrigin(req);
    const data = isPost ? await body(req, maxBytes) : {};
    const action = isPost
      ? data.action
      : new URL(req.url, "http://localhost").searchParams.get("action") ||
        "status";
    const repo = process.env.GITHUB_REPO;
    const branch = process.env.GITHUB_BRANCH || "main";
    const available = Boolean(repo && process.env.GITHUB_PAT);
    const exp = session(req);
    if (!isPost && action === "status")
      return reply(res, 200, {
        serverConfigured: configured(),
        authenticated: Boolean(exp),
        tokenExp: exp,
        repo: exp ? repo : undefined,
        branch: exp ? branch : undefined,
      });
    if (isPost && action === "logout") {
      setSession(res, true);
      return reply(res, 200, { success: true });
    }
    if (!exp) fail(401, "Sesión expirada o no autorizada.");
    if (!available) fail(503, "Falta configurar el respaldo en GitHub.");
    const path = "contents/" + file;
    const { workspace } = await import("../js/io/BackupSchema.mjs");
    if ((!isPost && action === "head") || (isPost && action === "pull")) {
      const info = await github(path + "?ref=" + encodeURIComponent(branch));
      if (!info)
        return reply(res, 200, {
          exists: false,
          remoteSha: null,
          bundle: null,
        });
      const result = {
        exists: true,
        remoteSha: info.sha,
        size: info.size,
        name: info.name,
      };
      if (action === "pull") {
        if (info.size > maxBytes) fail(413, "Respaldo demasiado grande.");
        const blob = info.content
          ? info
          : await github("git/blobs/" + encodeURIComponent(info.sha));
        if (!blob?.content) fail(502, "GitHub no devolvió el respaldo.");
        result.bundle = workspace(
          JSON.parse(Buffer.from(blob.content, "base64").toString("utf8")),
        );
      }
      return reply(res, 200, result);
    }
    if (isPost && action === "push") {
      let clean;
      try {
        clean = workspace(data.bundle);
      } catch {
        fail(400, "Respaldo inválido.");
      }
      const serialized = JSON.stringify(clean);
      if (Buffer.byteLength(serialized) > maxBytes)
        fail(413, "Respaldo demasiado grande.");
      const saved = await github(path, "PUT", {
        branch,
        message: "VOXEL Studio: respaldo del espacio de trabajo",
        content: Buffer.from(serialized).toString("base64"),
        sha: data.lastSha || undefined,
      });
      return reply(res, 200, {
        success: true,
        newSha: saved.content.sha,
        commit: saved.commit.sha,
        updatedAt: new Date().toISOString(),
      });
    }
    fail(405, "Operación no permitida.");
  } catch (error) {
    handleError(res, error);
  }
};
