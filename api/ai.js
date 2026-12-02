const {
  session,
  checkOrigin,
  body,
  limitRate,
  fail,
  reply,
  handleError,
} = require("../lib/security");

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const OPENROUTER_MODEL = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*(?::[a-z0-9][a-z0-9_.-]*)?$/i;
module.exports = async function ai(req, res) {
  try {
    if (req.method !== "POST") fail(405, "Método no permitido.");
    checkOrigin(req);
    if (!session(req)) fail(401, "Desbloquea la sesión de propietario.");
    const { provider, model, payload } = await body(req, 256 * 1024);
    const google = provider === "google";
    if (google && !GEMINI_MODELS.includes(model))
      fail(400, "Elige un modelo Gemini disponible en Ajustes de IA.");
    if (!google && (provider !== "openrouter" || typeof model !== "string" ||
      model.length > 200 || !OPENROUTER_MODEL.test(model)))
      fail(400, "Usa un identificador de OpenRouter con el formato autor/modelo.");
    const key = google
      ? process.env.GEMINI_API_KEY
      : process.env.OPENROUTER_API_KEY;
    if (!key) fail(503, "Proveedor sin configurar en el servidor.");
    const messages = google ? payload?.contents : payload?.messages;
    if (!Array.isArray(messages) || !messages.length || messages.length > 128)
      fail(400, "Conversación inválida.");
    const temperature = Number(
      google ? payload.generationConfig?.temperature : payload.temperature,
    );
    const temp = Number.isFinite(temperature)
      ? Math.min(2, Math.max(0, temperature))
      : 0.35;
    const tools = Array.isArray(payload.tools) ? payload.tools : undefined;
    if (
      tools &&
      !tools.every((tool) =>
        google
          ? Array.isArray(tool?.functionDeclarations) &&
            Object.keys(tool).length === 1
          : tool?.type === "function",
      )
    )
      fail(400, "Herramientas no permitidas.");
    // El cliente del editor sólo genera partes de texto y llamadas a funciones.
    if (
      google &&
      messages.some(
        (m) =>
          !Array.isArray(m?.parts) ||
          m.parts.some(
            (p) =>
              !p ||
              Object.keys(p).some(
                (k) =>
                  ![
                    "text",
                    "thought",
                    "thoughtSignature",
                    "functionCall",
                    "functionResponse",
                  ].includes(k),
              ),
          ),
      )
    )
      fail(400, "Formato de mensaje no permitido.");
    if (
      !google &&
      messages.some(
        (m) => !m || (m.content != null && typeof m.content !== "string"),
      )
    )
      fail(400, "Se requiere contenido de texto.");
    const googleConfig = { temperature: temp, maxOutputTokens: 8192 };
    if (payload.generationConfig?.thinkingConfig?.includeThoughts)
      googleConfig.thinkingConfig = { includeThoughts: true };
    const upstream = google
      ? {
          contents: messages,
          tools,
          systemInstruction: payload.systemInstruction
            ? {
                parts: [
                  {
                    text: String(
                      payload.systemInstruction.parts?.[0]?.text || "",
                    ),
                  },
                ],
              }
            : undefined,
          generationConfig: googleConfig,
        }
      : {
          model,
          messages,
          tools,
          temperature: temp,
          max_tokens: 8192,
          include_reasoning: true,
        };
    limitRate("ai", 15, req);
    const url = google
      ? "https://generativelanguage.googleapis.com/v1beta/models/" +
        model +
        ":generateContent"
      : "https://openrouter.ai/api/v1/chat/completions";
    const headers = google
      ? { "x-goog-api-key": key }
      : { Authorization: "Bearer " + key };
    const response = await fetch(url, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(upstream),
      redirect: "error",
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) {
      if (google && response.status === 400 && googleConfig.thinkingConfig)
        fail(400, "Modelo incompatible con thinkingConfig.");
      if (!google && response.status === 404)
        fail(
          404,
          "OpenRouter no encontró un endpoint para ese modelo y esta solicitud. Para operar el editor, el modelo debe admitir herramientas.",
        );
      if (response.status === 401 || response.status === 403)
        fail(502, "El proveedor rechazó la credencial o el acceso al modelo.");
      if (response.status === 402)
        fail(502, "El proveedor indicó que faltan créditos para este modelo.");
      fail(
        response.status === 429 ? 429 : 502,
        "El proveedor rechazó la solicitud.",
      );
    }
    reply(res, 200, await response.json());
  } catch (error) {
    handleError(res, error);
  }
};
