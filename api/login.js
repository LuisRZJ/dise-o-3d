const {
  checkOrigin,
  limitRate,
  equal,
  body,
  setSession,
  reply,
  fail,
  handleError,
} = require("../lib/security");
module.exports = async function login(req, res) {
  try {
    if (req.method !== "POST") fail(405, "Método no permitido.");
    checkOrigin(req);
    limitRate("login", 8, req);
    const data = await body(req, 4096);
    if (
      typeof data.password !== "string" ||
      !equal(data.password, process.env.SYNC_PASSWORD)
    )
      fail(401, "Contraseña incorrecta.");
    reply(res, 200, {
      success: true,
      expiresAt: setSession(res),
      repo: process.env.GITHUB_REPO,
      branch: process.env.GITHUB_BRANCH || "main",
    });
  } catch (err) {
    handleError(res, err);
  }
};
