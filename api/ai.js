const {
  session,
  checkOrigin,
  body,
  limitRate,
  fail,
  reply,
  handleError,
} = require("../lib/security");
const { validateAttachments } = require("../lib/ai-attachments");

const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const OPENROUTER_MODEL = /^[a-z0-9][a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*(?::[a-z0-9][a-z0-9_.-]*)?$/i;
module.exports = async function ai(req, res) {
  try {
    if (req.method !== "POST") fail(405, "Método no permitido.");
    checkOrigin(req);
    if (!session(req)) fail(401, "Desbloquea la sesión de propietario.");
    const { provider, model, payload } = await body(req, 4 * 1024 * 1024);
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
    const { hasFiles, hasPdf } = validateAttachments(messages, google);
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
          ...(hasPdf ? { plugins: [{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }] } : {}),
        };
    const url = google
      ? "https://generativelanguage.googleapis.com/v1beta/models/" +
        model +
        ":generateContent"
      : "https://openrouter.ai/api/v1/chat/completions";
    const headers = google
      ? { "x-goog-api-key": key }
      : { Authorization: "Bearer " + key };
    const signal = AbortSignal.timeout(45000);
    const forward = (request) => {
      limitRate("ai", 15, req);
      return fetch(url, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(request),
        redirect: "error",
        signal,
      });
    };
    let response = await forward(upstream);
    // Algunos modelos pueden leer archivos y responder en texto, pero carecen de herramientas.
    if (!google && hasFiles && tools?.length && response.status === 404 &&
        !messages.some(message => message.role === "tool" || message.tool_calls?.length)) {
      const error = await response.json().catch(() => null);
      if (/support (?:tool use|tools)|tool calling|tool use is not supported/i.test(error?.error?.message || "")) {
        response = await forward({
          ...upstream,
          tools: undefined,
          messages: [
            { role: "system", content: "Analiza los archivos sin herramientas. Indica que no puedes inspeccionar ni modificar el lienzo en esta solicitud." },
            ...messages,
          ],
        });
      }
    }
    if (!response.ok) {
      if (google && response.status === 400 && googleConfig.thinkingConfig)
        fail(400, "Modelo incompatible con thinkingConfig.");
      if (hasFiles && [400, 404, 415, 422].includes(response.status)) {
        fail(422, "El modelo no pudo leer el adjunto. Verifica el archivo o elige un modelo compatible con su formato.");
      }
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
