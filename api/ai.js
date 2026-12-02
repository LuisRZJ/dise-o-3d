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
const NO_TOOL_ENDPOINT = /support (?:tool use|tools)|tool calling|tool use is not supported/i;

function providerRateLimit(response, errorData, google) {
  const retryAfter = response.headers.get("Retry-After");
  let waitSeconds = 0;
  if (retryAfter) {
    waitSeconds = /^\d+$/.test(retryAfter)
      ? Number(retryAfter)
      : Math.ceil((Date.parse(retryAfter) - Date.now()) / 1000);
  }
  if (!google && response.headers.get("X-RateLimit-Remaining") === "0") {
    const reset = Number(response.headers.get("X-RateLimit-Reset"));
    if (reset > 0) {
      const resetMs = reset < 1e12 ? reset * 1000 : reset;
      waitSeconds = Math.max(waitSeconds || 0, Math.ceil((resetMs - Date.now()) / 1000));
    }
  }
  const retryAfterSeconds = Number.isSafeInteger(waitSeconds) && waitSeconds > 0 ? waitSeconds : undefined;
  const daily = !google && /daily|per[ -]day|day.limit/i.test(errorData?.message || "");
  const provider = google ? "Google AI Studio" : "OpenRouter";
  fail(429, daily ? "OpenRouter indicó que se agotó la cuota diaria de este modelo."
    : `${provider} limitó temporalmente las solicitudes a este modelo.`, {
    code: google ? "GOOGLE_RATE_LIMIT" : "OPENROUTER_RATE_LIMIT",
    retryAfterSeconds,
    retryable: !daily,
  });
}

async function readRoutingError(response) {
  if (response.status !== 404) return "";
  const data = await response.json().catch(() => null);
  return typeof data?.error?.message === "string" ? data.error.message : "";
}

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
    if (!google && /:batch$/i.test(model))
      fail(422, `La variante :batch es asíncrona. Para este chat usa ${model.slice(0, -6)}.`);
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
          max_tokens: Number.isInteger(payload.max_tokens)
            ? Math.max(1, Math.min(8192, payload.max_tokens))
            : 8192,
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
    let routingError = google ? "" : await readRoutingError(response);
    // Algunos modelos pueden leer archivos y responder en texto, pero carecen de herramientas.
    if (!google && hasFiles && tools?.length && response.status === 404 &&
        NO_TOOL_ENDPOINT.test(routingError) &&
        !messages.some(message => message.role === "tool" || message.tool_calls?.length)) {
      response = await forward({
        ...upstream,
        tools: undefined,
        messages: [
          { role: "system", content: "Analiza los archivos sin herramientas. Indica que no puedes inspeccionar ni modificar el lienzo en esta solicitud." },
          ...messages,
        ],
      });
      routingError = await readRoutingError(response);
    }
    if (!response.ok) {
      if (response.status === 429) {
        const data = await response.json().catch(() => null);
        providerRateLimit(response, data?.error, google);
      }
      if (google && response.status === 400 && googleConfig.thinkingConfig)
        fail(400, "Modelo incompatible con thinkingConfig.");
      if (!google && response.status === 404) {
        if (/data policy|data collection|privacy|zero data retention/i.test(routingError))
          fail(404, "OpenRouter no encontró un proveedor compatible con la política de datos de tu cuenta para ese modelo.");
        if (tools?.length && NO_TOOL_ENDPOINT.test(routingError))
          fail(404, "OpenRouter no encontró un proveedor de este modelo que admita las herramientas del editor.");
        if (!hasFiles)
          fail(404, "OpenRouter no encontró un proveedor disponible para ese modelo de chat. Verifica el identificador o prueba otro modelo del catálogo.");
      }
      if (hasFiles && [400, 404, 415, 422].includes(response.status)) {
        fail(422, "El modelo no pudo leer el adjunto. Verifica el archivo o elige un modelo compatible con su formato.");
      }
      if (response.status === 401 || response.status === 403)
        fail(502, "El proveedor rechazó la credencial o el acceso al modelo.");
      if (response.status === 402)
        fail(502, "El proveedor indicó que faltan créditos para este modelo.");
      fail(
        502,
        "El proveedor rechazó la solicitud.",
      );
    }
    const result = await response.json();
    if (!google) {
      const embeddedError = result?.error || result?.choices?.[0]?.error;
      if (Number(embeddedError?.code) === 429) providerRateLimit(response, embeddedError, google);
      if (embeddedError || result?.choices?.[0]?.finish_reason === "error")
        fail(502, "OpenRouter interrumpió la respuesta del modelo.");
      if (!result?.choices?.[0]?.message) fail(502, "OpenRouter no devolvió una respuesta del modelo.");
    }
    reply(res, 200, result);
  } catch (error) {
    handleError(res, error);
  }
};
