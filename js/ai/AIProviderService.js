/**
 * Servicio de proveedores de Inteligencia Artificial para VOXEL Studio.
 * Soporta de manera independiente Google AI Studio (Gemini API) y OpenRouter.
 * Gestiona credenciales independientes, validación de modelos en vivo,
 * llamadas estructuradas con herramientas (Function Calling) y gobernador
 * de límites de frecuencia (Rate Limiter / RPM / Enfriamiento).
 */

export const DEFAULT_AI_CONFIG = {
  activeProvider: 'google', // 'google' | 'openrouter'
  providers: {
    google: {
      apiKey: '',
      model: 'gemini-2.5-flash',
      lastValidated: null
    },
    openrouter: {
      apiKey: '',
      model: 'google/gemini-2.5-flash',
      lastValidated: null
    }
  },
  execution: {
    mode: 'agent',            // 'agent' (Multi-paso) | 'single' (1 llamada por mensaje)
    maxIterations: 4,         // Máximo de iteraciones de herramientas por turno (1 a 10)
    maxRequestsPerMinute: 15, // Límite de peticiones por minuto (RPM)
    minDelayMs: 1200,         // Tiempo mínimo de enfriamiento entre llamadas (ms)
    autoRetry429: true,       // Reintento automático con retroceso ante error HTTP 429
    historyExchanges: 4,      // Número de intercambios recientes en memoria (1 a 12)
    temperature: 0.35         // Temperatura de generación (precisión espacial 3D)
  }
};

const STORAGE_KEY = 'voxel_studio_ai_config_v1';

export class AIProviderService {
  constructor(onRateLimitWait = null) {
    this.config = this.loadConfig();
    this.onRateLimitWait = onRateLimitWait; // Callback para informar a la UI de cuenta regresiva
    this.callTimestamps = []; // Registro de llamadas en los últimos 60 segundos
    this.lastCallTime = 0;
  }

  loadConfig() {
    try {
      if (typeof localStorage === 'undefined') {
        return JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
      }
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
      const parsed = JSON.parse(raw);
      return {
        activeProvider: parsed.activeProvider || 'google',
        providers: {
          google: {
            apiKey: parsed.providers?.google?.apiKey || '',
            model: parsed.providers?.google?.model || 'gemini-2.5-flash',
            lastValidated: parsed.providers?.google?.lastValidated || null
          },
          openrouter: {
            apiKey: parsed.providers?.openrouter?.apiKey || '',
            model: parsed.providers?.openrouter?.model || 'google/gemini-2.5-flash',
            lastValidated: parsed.providers?.openrouter?.lastValidated || null
          }
        },
        execution: {
          ...DEFAULT_AI_CONFIG.execution,
          ...(parsed.execution || {})
        }
      };
    } catch (err) {
      console.warn('Error al cargar configuración de IA desde localStorage:', err);
      return JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
    }
  }

  getConfig() {
    return {
      activeProvider: this.config.activeProvider,
      googleApiKey: this.config.providers.google.apiKey,
      googleModel: this.config.providers.google.model,
      openrouterApiKey: this.config.providers.openrouter.apiKey,
      openrouterModel: this.config.providers.openrouter.model,
      governor: {
        mode: this.config.execution.mode,
        maxIterations: this.config.execution.maxIterations,
        rpm: this.config.execution.rpm,
        minDelayMs: this.config.execution.minDelayMs,
        slidingWindow: this.config.execution.slidingWindow,
        autoRetry429: this.config.execution.autoRetry429
      },
      raw: this.config
    };
  }

  saveConfig(newConfig) {
    if (newConfig.googleApiKey !== undefined || newConfig.openrouterApiKey !== undefined) {
      if (newConfig.activeProvider) this.config.activeProvider = newConfig.activeProvider;
      if (newConfig.googleApiKey !== undefined) this.config.providers.google.apiKey = newConfig.googleApiKey;
      if (newConfig.googleModel !== undefined) this.config.providers.google.model = newConfig.googleModel;
      if (newConfig.openrouterApiKey !== undefined) this.config.providers.openrouter.apiKey = newConfig.openrouterApiKey;
      if (newConfig.openrouterModel !== undefined) this.config.providers.openrouter.model = newConfig.openrouterModel;
      if (newConfig.governor) {
        this.config.execution = {
          ...this.config.execution,
          ...newConfig.governor
        };
      }
    } else {
      this.config = {
        ...this.config,
        ...newConfig,
        providers: {
          google: { ...this.config.providers.google, ...(newConfig.providers?.google || {}) },
          openrouter: { ...this.config.providers.openrouter, ...(newConfig.providers?.openrouter || {}) }
        },
        execution: {
          ...this.config.execution,
          ...(newConfig.execution || {})
        }
      };
    }

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.config));
      }
      return true;
    } catch (err) {
      console.error('Error al guardar configuración de IA en localStorage:', err);
      return false;
    }
  }

  getActiveProviderConfig() {
    const p = this.config.activeProvider;
    return {
      provider: p,
      apiKey: this.config.providers[p]?.apiKey || '',
      model: (this.config.providers[p]?.model || '').trim(),
      lastValidated: this.config.providers[p]?.lastValidated || null,
      execution: this.config.execution
    };
  }

  /**
   * Validación en vivo de la conexión con el proveedor y el modelo especificado.
   * Soporta tanto validateConnection('google', key, model) como validateConnection({ provider, apiKey, model }).
   */
  async validateConnection(providerOrOptions, maybeApiKey, maybeModel) {
    let provider = providerOrOptions;
    let apiKey = maybeApiKey;
    let model = maybeModel;

    if (typeof providerOrOptions === 'object' && providerOrOptions !== null) {
      provider = providerOrOptions.provider;
      apiKey = providerOrOptions.apiKey;
      model = providerOrOptions.model;
    }

    const cleanKey = (apiKey || '').trim();
    const cleanModel = (model || '').trim();

    if (!cleanKey) {
      return { ok: false, error: 'La clave de API no puede estar vacía.' };
    }
    if (!cleanModel) {
      return { ok: false, error: 'El identificador del modelo no puede estar vacío.' };
    }

    const t0 = (typeof performance !== 'undefined' ? performance : Date).now();

    try {
      if (provider === 'google') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'Hola, responde únicamente con la palabra OK.' }] }],
            generationConfig: {
              maxOutputTokens: 8,
              temperature: 0.1
            }
          })
        });

        const latencyMs = Math.round(performance.now() - t0);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const msg = errData?.error?.message || `Error HTTP ${res.status}: ${res.statusText}`;
          return { ok: false, error: msg, status: res.status, latencyMs };
        }

        const data = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return { ok: true, latencyMs, text: text.trim(), model: cleanModel };
      } else if (provider === 'openrouter') {
        const url = 'https://openrouter.ai/api/v1/chat/completions';
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${cleanKey}`,
            'HTTP-Referer': window.location.origin || 'http://localhost:4173',
            'X-Title': 'VOXEL Studio 3D'
          },
          body: JSON.stringify({
            model: cleanModel,
            messages: [{ role: 'user', content: 'Ping. Responde únicamente con OK.' }],
            max_tokens: 8,
            temperature: 0.1
          })
        });

        const latencyMs = Math.round(performance.now() - t0);
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          const msg = errData?.error?.message || `Error HTTP ${res.status}: ${res.statusText}`;
          return { ok: false, error: msg, status: res.status, latencyMs };
        }

        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content || '';
        return { ok: true, latencyMs, text: text.trim(), model: cleanModel };
      } else {
        return { ok: false, error: `Proveedor desconocido: ${provider}` };
      }
    } catch (err) {
      const latencyMs = Math.round(performance.now() - t0);
      return { ok: false, error: `Error de conexión de red: ${err.message}`, latencyMs };
    }
  }

  /**
   * Gobernador de tasa de peticiones (Rate Limiter).
   * Evalúa el límite de RPM y el enfriamiento mínimo antes de disparar la petición.
   */
  async throttleBeforeRequest(signal = null) {
    const { maxRequestsPerMinute, minDelayMs } = this.config.execution;
    const now = Date.now();

    // Limpiar marcas de tiempo con más de 60 segundos de antigüedad
    this.callTimestamps = this.callTimestamps.filter((t) => now - t < 60000);

    let waitMs = 0;

    // 1. Verificar enfriamiento mínimo desde la última llamada
    const elapsedSinceLast = now - this.lastCallTime;
    if (elapsedSinceLast < minDelayMs) {
      waitMs = Math.max(waitMs, minDelayMs - elapsedSinceLast);
    }

    // 2. Verificar límite de peticiones por minuto (RPM)
    if (this.callTimestamps.length >= maxRequestsPerMinute) {
      const oldestInWindow = this.callTimestamps[0];
      const timeToOldestExpire = 60000 - (now - oldestInWindow);
      if (timeToOldestExpire > 0) {
        waitMs = Math.max(waitMs, timeToOldestExpire + 100);
      }
    }

    if (waitMs > 0) {
      if (this.onRateLimitWait) {
        this.onRateLimitWait(Math.ceil(waitMs / 1000));
      }
      await this.sleep(waitMs, signal);
      if (this.onRateLimitWait) {
        this.onRateLimitWait(0);
      }
    }

    const execTime = Date.now();
    this.lastCallTime = execTime;
    this.callTimestamps.push(execTime);
  }

  sleep(ms, signal = null) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Operación cancelada por el usuario', 'AbortError'));
        });
      }
    });
  }

  /**
   * Llamada al proveedor de IA con soporte unificado de herramientas (Function Calling).
   * @param {Object} options
   * @param {string} options.systemPrompt Instrucciones del sistema y contexto de la escena
   * @param {Array} options.messages Historial de conversación
   * @param {Array} options.tools Definición de herramientas compatibles
   * @param {AbortSignal} options.signal Señal de cancelación
   */
  async callModel({ systemPrompt, messages, tools, signal = null }) {
    const active = this.getActiveProviderConfig();
    if (!active.apiKey) {
      throw new Error(`No se ha configurado la clave de API para ${active.provider === 'google' ? 'Google AI Studio' : 'OpenRouter'}. Abre Ajustes API para configurarla.`);
    }
    if (!active.model) {
      throw new Error(`No se ha definido el modelo para ${active.provider === 'google' ? 'Google AI Studio' : 'OpenRouter'}. Abre Ajustes API.`);
    }

    // Aplicar gobernador de frecuencia
    await this.throttleBeforeRequest(signal);

    const maxRetries = this.config.execution.autoRetry429 ? 2 : 0;
    let attempt = 0;

    while (attempt <= maxRetries) {
      try {
        if (active.provider === 'google') {
          return await this.callGoogleAI({
            apiKey: active.apiKey,
            model: active.model,
            systemPrompt,
            messages,
            tools,
            temperature: this.config.execution.temperature,
            signal
          });
        } else {
          return await this.callOpenRouter({
            apiKey: active.apiKey,
            model: active.model,
            systemPrompt,
            messages,
            tools,
            temperature: this.config.execution.temperature,
            signal
          });
        }
      } catch (err) {
        const is429 = err.status === 429 || String(err.message).includes('429') || String(err.message).toLowerCase().includes('rate limit');
        if (is429 && attempt < maxRetries) {
          attempt++;
          const backoffMs = 2500 * attempt;
          if (this.onRateLimitWait) {
            this.onRateLimitWait(Math.ceil(backoffMs / 1000));
          }
          await this.sleep(backoffMs, signal);
          if (this.onRateLimitWait) {
            this.onRateLimitWait(0);
          }
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * Adaptador nativo para Google AI Studio / Gemini API
   */
  async callGoogleAI({ apiKey, model, systemPrompt, messages, tools, temperature, signal }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    // Convertir mensajes al formato contents de Gemini API asegurando alternancia estricta de roles ('user' y 'model')
    const contents = [];

    for (const msg of messages) {
      if (msg.role === 'user') {
        const textPart = { text: msg.content || '' };
        const lastContent = contents[contents.length - 1];
        if (lastContent && lastContent.role === 'user') {
          lastContent.parts.push(textPart);
        } else {
          contents.push({
            role: 'user',
            parts: [textPart]
          });
        }
      } else if (msg.role === 'assistant') {
        const parts = [];
        if (msg.content) {
          parts.push({ text: msg.content });
        }
        if (msg.tool_calls && Array.isArray(msg.tool_calls)) {
          for (const tc of msg.tool_calls) {
            let parsedArgs = tc.function.arguments;
            if (typeof parsedArgs === 'string') {
              try {
                parsedArgs = JSON.parse(parsedArgs || '{}');
              } catch (e) {
                parsedArgs = {};
              }
            }
            parts.push({
              functionCall: {
                name: tc.function.name,
                args: parsedArgs || {}
              }
            });
          }
        }
        if (parts.length > 0) {
          const lastContent = contents[contents.length - 1];
          if (lastContent && lastContent.role === 'model') {
            lastContent.parts.push(...parts);
          } else {
            contents.push({ role: 'model', parts });
          }
        }
      } else if (msg.role === 'tool') {
        let parsed = msg.content;
        if (typeof parsed === 'string') {
          try {
            parsed = JSON.parse(parsed);
          } catch (e) {
            parsed = { output: msg.content };
          }
        }
        if (typeof parsed !== 'object' || parsed === null) {
          parsed = { output: String(parsed) };
        }

        const functionResponsePart = {
          functionResponse: {
            name: msg.name,
            response: {
              result: parsed
            }
          }
        };

        const lastContent = contents[contents.length - 1];
        if (lastContent && lastContent.role === 'user') {
          lastContent.parts.push(functionResponsePart);
        } else {
          contents.push({
            role: 'user',
            parts: [functionResponsePart]
          });
        }
      }
    }

    // Asegurar que contents no esté vacío y que empiece con el rol 'user'
    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: 'Hola' }] });
    } else if (contents[0].role !== 'user') {
      contents.unshift({ role: 'user', parts: [{ text: 'Iniciar sesión de diseño' }] });
    }

    // Convertir herramientas a functionDeclarations de Gemini
    const functionDeclarations = tools.map((t) => ({
      name: t.function.name,
      description: t.function.description,
      parameters: t.function.parameters
    }));

    const payload = {
      contents,
      systemInstruction: {
        parts: [{ text: systemPrompt }]
      },
      tools: functionDeclarations.length > 0 ? [{ functionDeclarations }] : undefined,
      generationConfig: {
        temperature: typeof temperature === 'number' ? temperature : 0.35,
        thinkingConfig: {
          includeThoughts: true
        }
      }
    };

    let res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const errorMsg = errData?.error?.message || `Error HTTP ${res.status}: ${res.statusText}`;

      // Si el modelo específico no soporta thinkingConfig, reintentar sin thinkingConfig
      if (res.status === 400 && payload.generationConfig?.thinkingConfig && (errorMsg.includes('thinkingConfig') || errorMsg.includes('unknown field'))) {
        delete payload.generationConfig.thinkingConfig;
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal
        });
        if (!res.ok) {
          const retryErrData = await res.json().catch(() => ({}));
          const retryMsg = retryErrData?.error?.message || `Error HTTP ${res.status}: ${res.statusText}`;
          const err = new Error(`Google AI Studio (${model}): ${retryMsg}`);
          err.status = res.status;
          throw err;
        }
      } else {
        const err = new Error(`Google AI Studio (${model}): ${errorMsg}`);
        err.status = res.status;
        throw err;
      }
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];
    if (!candidate) {
      if (data?.promptFeedback?.blockReason) {
        throw new Error(`Google AI Studio (${model}): Solicitud bloqueada por seguridad (${data.promptFeedback.blockReason})`);
      }
      throw new Error(`Google AI Studio (${model}): ${data?.error?.message || 'El modelo no retornó ningún candidato de respuesta.'}`);
    }

    const candidateContent = candidate?.content;
    const parts = candidateContent?.parts || [];

    let textContent = '';
    let thoughtsText = '';
    const toolCalls = [];

    for (const part of parts) {
      if (part.thought) {
        thoughtsText += (thoughtsText ? '\n' : '') + part.text;
      } else if (part.text) {
        textContent += part.text;
      }
      if (part.functionCall) {
        toolCalls.push({
          id: 'call_' + Math.random().toString(36).substr(2, 9),
          type: 'function',
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args || {})
          }
        });
      }
    }

    const usageMeta = data?.usageMetadata || {};
    const inputTokens = Number(usageMeta.promptTokenCount) || 0;
    const outputTokens = Number(usageMeta.candidatesTokenCount) || 0;
    const totalTokens = Number(usageMeta.totalTokenCount) || (inputTokens + outputTokens);

    return {
      text: textContent,
      thoughts: thoughtsText.trim(),
      toolCalls,
      finishReason: candidate?.finishReason || 'STOP',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens
      }
    };
  }

  /**
   * Adaptador nativo para OpenRouter API (OpenAI Tool-Calling Schema con soporte de razonamiento)
   */
  async callOpenRouter({ apiKey, model, systemPrompt, messages, tools, temperature, signal }) {
    const url = 'https://openrouter.ai/api/v1/chat/completions';

    const formattedMessages = [
      { role: 'system', content: systemPrompt }
    ];

    for (const m of messages) {
      if (m.role === 'user') {
        formattedMessages.push({ role: 'user', content: m.content });
      } else if (m.role === 'assistant') {
        const item = { role: 'assistant', content: m.content || null };
        if (m.tool_calls && m.tool_calls.length > 0) {
          item.tool_calls = m.tool_calls;
        }
        formattedMessages.push(item);
      } else if (m.role === 'tool') {
        formattedMessages.push({
          role: 'tool',
          tool_call_id: m.tool_call_id || ('call_' + m.name),
          name: m.name,
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
        });
      }
    }

    const payload = {
      model,
      messages: formattedMessages,
      tools: tools.length > 0 ? tools : undefined,
      tool_choice: tools.length > 0 ? 'auto' : undefined,
      temperature: typeof temperature === 'number' ? temperature : 0.35,
      include_reasoning: true
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
        'HTTP-Referer': window.location.origin || 'http://localhost:4173',
        'X-Title': 'VOXEL Studio 3D'
      },
      body: JSON.stringify(payload),
      signal
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const errorMsg = errData?.error?.message || `Error HTTP ${res.status}: ${res.statusText}`;
      const err = new Error(`OpenRouter (${model}): ${errorMsg}`);
      err.status = res.status;
      throw err;
    }

    const data = await res.json();
    const choice = data?.choices?.[0];
    const message = choice?.message || {};

    let textContent = message.content || '';
    let thoughtsText = message.reasoning || message.reasoning_content || choice?.reasoning || '';

    // Si el razonamiento viene dentro del texto como etiqueta <think>...</think> (ej. DeepSeek R1)
    if (textContent.includes('<think>')) {
      const thinkMatch = textContent.match(/<think>([\s\S]*?)<\/think>/i);
      if (thinkMatch) {
        if (!thoughtsText) {
          thoughtsText = thinkMatch[1].trim();
        }
        textContent = textContent.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      } else if (textContent.startsWith('<think>')) {
        const splitParts = textContent.split('</think>');
        if (splitParts.length > 1) {
          thoughtsText = splitParts[0].replace('<think>', '').trim();
          textContent = splitParts.slice(1).join('').trim();
        }
      }
    }

    const toolCalls = (message.tool_calls || []).map((tc) => ({
      id: tc.id || ('call_' + Math.random().toString(36).substr(2, 9)),
      type: 'function',
      function: {
        name: tc.function.name,
        arguments: typeof tc.function.arguments === 'string'
          ? tc.function.arguments
          : JSON.stringify(tc.function.arguments || {})
      }
    }));

    const usageObj = data?.usage || {};
    const inputTokens = Number(usageObj.prompt_tokens) || 0;
    const outputTokens = Number(usageObj.completion_tokens) || 0;
    const totalTokens = Number(usageObj.total_tokens) || (inputTokens + outputTokens);

    return {
      text: textContent,
      thoughts: thoughtsText.trim(),
      toolCalls,
      finishReason: choice?.finish_reason || 'stop',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens
      }
    };
  }
}
