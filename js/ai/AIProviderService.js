import { preferences } from '../io/BackupSchema.mjs';
import { GEMINI_MODELS } from './ModelCatalog.mjs';
/**
 * Servicio de proveedores de Inteligencia Artificial para VOXEL Studio.
 * Soporta de manera independiente Google AI Studio (Gemini API) y OpenRouter.
 * Gestiona preferencias del editor, validación de modelos en el servidor,
 * llamadas estructuradas con herramientas (Function Calling) y gobernador
 * de límites de frecuencia (Rate Limiter / RPM / Enfriamiento).
 */

export const DEFAULT_AI_CONFIG = {
  activeProvider: 'google', // 'google' | 'openrouter'
  providers: {
    google: {
      model: GEMINI_MODELS[0],
      lastValidated: null
    },
    openrouter: {
      model: 'google/gemini-2.5-flash',
      lastValidated: null
    }
  },
  execution: {
    mode: 'agent',            // 'agent' (Multi-paso) | 'single' (1 llamada por mensaje)
    maxIterations: 4,         // Máximo de iteraciones de herramientas por turno (1 a 25)
    maxRequestsPerMinute: 15, // Límite de peticiones por minuto (RPM)
    minDelayMs: 1200,         // Tiempo mínimo de enfriamiento entre llamadas (ms)
    autoRetry429: true,       // Reintento automático con retroceso ante error HTTP 429
    historyExchanges: 4,      // Número de intercambios recientes en memoria (1 a 12)
    temperature: 0.35         // Temperatura de generación (precisión espacial 3D)
  }
};

const STORAGE_KEY = 'voxel_studio_ai_config_v1';

export function openRouterChatModelError(model) {
  if (!model) return 'Escribe el identificador de un modelo del catálogo de OpenRouter.';
  if (/:batch$/i.test(model)) {
    return `La variante :batch es asíncrona. Para este chat usa ${model.slice(0, -6)}.`;
  }
  return '';
}

function normalizeRate(execution) {
  const rpm = Number(execution.rpm ?? execution.maxRequestsPerMinute);
  execution.maxRequestsPerMinute = Number.isFinite(rpm) ? Math.min(15, Math.max(1, Math.floor(rpm))) : 15;
  delete execution.rpm;
}

function requestError(response, label, body) {
  const limited = response.status === 429;
  const retryHeader = response.headers.get('Retry-After');
  const headerSeconds = retryHeader && /^\d+$/.test(retryHeader)
    ? Number(retryHeader)
    : Math.ceil((Date.parse(retryHeader) - Date.now()) / 1000);
  const seconds = body?.retryAfterSeconds ?? headerSeconds;
  const retryAfterSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
  const description = typeof body?.error === 'string' ? body.error
    : limited ? 'El sitio o su red limitó temporalmente las solicitudes.'
    : `Error HTTP ${response.status}.`;
  const wait = limited && retryAfterSeconds
    ? ` Tiempo indicado para reintentar: ${retryAfterSeconds <= 60 ? `${retryAfterSeconds} s` : `${Math.ceil(retryAfterSeconds / 60)} min`}.`
    : '';
  return Object.assign(new Error((label ? `${label}: ` : '') + description + wait), {
    status: response.status,
    code: body?.code,
    retryAfterSeconds,
    retryable: body?.retryable !== false,
  });
}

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
      const stored = preferences(JSON.parse(raw));
      const config = structuredClone(DEFAULT_AI_CONFIG);
      if (stored) {
        config.activeProvider = stored.activeProvider;
        Object.assign(config.execution, stored.execution);
        for (const name of Object.keys(config.providers)) Object.assign(config.providers[name],stored.providers[name]);
      }
      normalizeRate(config.execution);
      if (!GEMINI_MODELS.includes(config.providers.google.model)) config.providers.google.model = GEMINI_MODELS[0];
      localStorage.setItem(STORAGE_KEY,JSON.stringify(config));
      return config;
    } catch (err) {
      console.warn('Error al cargar configuración de IA desde localStorage:', err);
      return JSON.parse(JSON.stringify(DEFAULT_AI_CONFIG));
    }
  }

  getConfig() {
    return {
      activeProvider: this.config.activeProvider,
      googleModel: this.config.providers.google.model,
      openrouterModel: this.config.providers.openrouter.model,
      governor: {
        mode: this.config.execution.mode,
        maxIterations: this.config.execution.maxIterations,
        rpm: this.config.execution.maxRequestsPerMinute,
        minDelayMs: this.config.execution.minDelayMs,
        slidingWindow: this.config.execution.slidingWindow,
        autoRetry429: this.config.execution.autoRetry429
      },
      raw: this.config
    };
  }

  saveConfig(newConfig) {
    if (newConfig.googleModel !== undefined || newConfig.openrouterModel !== undefined) {
      if (newConfig.activeProvider) this.config.activeProvider = newConfig.activeProvider;
      if (newConfig.googleModel !== undefined) this.config.providers.google.model = newConfig.googleModel;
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

    this.config = preferences(this.config);
    normalizeRate(this.config.execution);
    if (!GEMINI_MODELS.includes(this.config.providers.google.model)) this.config.providers.google.model = GEMINI_MODELS[0];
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
      model: (this.config.providers[p]?.model || '').trim(),
      lastValidated: this.config.providers[p]?.lastValidated || null,
      execution: this.config.execution
    };
  }

  async validateConnection({provider,model}) {
    const modelError = provider === 'openrouter' && openRouterChatModelError(model);
    if (modelError) return { ok: false, error: modelError };
    const start = performance.now();
    const payload = provider === 'google' ? { contents:[{role:'user',parts:[{text:'Responde OK.'}]}] }
      : { messages:[{role:'user',content:'Responde OK.'}], max_tokens:64 };
    const res = await this.request(provider,model,payload);
    if (!res.ok) {
      const error = await res.json().catch(() => null);
      return {ok:false,error:requestError(res, '', error).message};
    }
    return {ok:true,model,latencyMs:Math.round(performance.now()-start)};
  }

  async request(provider,model,payload,signal) {
    await this.throttleBeforeRequest(signal);
    signal?.throwIfAborted();
    return fetch('/api/ai',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({provider,model,payload}),signal});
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
      await this.waitForRateLimit(waitMs, signal, 'límite del editor');
    }

    const execTime = Date.now();
    this.lastCallTime = execTime;
    this.callTimestamps.push(execTime);
  }

  sleep(ms, signal = null) {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted();
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', abort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  async waitForRateLimit(ms, signal, source) {
    this.onRateLimitWait?.(Math.ceil(ms / 1000), source);
    try {
      await this.sleep(ms, signal);
    } finally {
      this.onRateLimitWait?.(0);
    }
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
    if (!active.model) {
      throw new Error(`No se ha definido el modelo para ${active.provider === 'google' ? 'Google AI Studio' : 'OpenRouter'}. Abre Ajustes API.`);
    }

    const maxRetries = this.config.execution.autoRetry429 ? 2 : 0;
    let attempt = 0;

    while (attempt <= maxRetries) {
      try {
        if (active.provider === 'google') {
          return await this.callGoogleAI({
            model: active.model,
            systemPrompt,
            messages,
            tools,
            temperature: this.config.execution.temperature,
            signal
          });
        } else {
          return await this.callOpenRouter({
            model: active.model,
            systemPrompt,
            messages,
            tools,
            temperature: this.config.execution.temperature,
            signal
          });
        }
      } catch (err) {
        if (err.status === 429 && err.retryable && attempt < maxRetries && !(err.retryAfterSeconds > 60)) {
          const backoffSeconds = err.retryAfterSeconds ??
            (err.code === 'OPENROUTER_RATE_LIMIT' || err.code === 'GOOGLE_RATE_LIMIT' ? 10 * 2 ** attempt : 60);
          const source = err.code === 'OPENROUTER_RATE_LIMIT' ? 'OpenRouter'
            : err.code === 'GOOGLE_RATE_LIMIT' ? 'Google AI Studio' : 'límite del sitio';
          attempt++;
          await this.waitForRateLimit(backoffSeconds * 1000, signal, source);
          continue;
        }
        throw err;
      }
    }
  }

  /**
   * Adaptador nativo para Google AI Studio / Gemini API
   */
  async callGoogleAI({ model, systemPrompt, messages, tools, temperature, signal }) {

    // Convertir mensajes al formato contents de Gemini API asegurando alternancia estricta de roles ('user' y 'model')
    const contents = [];
    const providerCallIds = new Set();

    for (const msg of messages) {
      if (msg.role === 'user') {
        const parts = [{ text: msg.content || '' }];
        for (const file of msg.attachments || []) {
          if (file.type === 'text/plain') {
            parts.push({ text: `Archivo adjunto: ${file.name}\n${file.data}` });
          } else {
            parts.push({ text: `Archivo adjunto: ${file.name}` });
            parts.push({ inlineData: { mimeType: file.type, data: file.data } });
          }
        }
        const lastContent = contents[contents.length - 1];
        if (lastContent && lastContent.role === 'user') {
          lastContent.parts.push(...parts);
        } else {
          contents.push({
            role: 'user',
            parts
          });
        }
      } else if (msg.role === 'assistant') {
        if (Array.isArray(msg.geminiParts)) {
          for (const part of msg.geminiParts) {
            if (part.functionCall?.id) providerCallIds.add(part.functionCall.id);
          }
          contents.push({ role: 'model', parts: msg.geminiParts });
          continue;
        }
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
            ...(providerCallIds.has(msg.tool_call_id) ? { id: msg.tool_call_id } : {}),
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

    let res = await this.request('google',model,payload,signal);

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      const errorMsg = typeof errData?.error === 'string' ? errData.error : '';

      // Si el modelo específico no soporta thinkingConfig, reintentar sin thinkingConfig
      if (res.status === 400 && payload.generationConfig?.thinkingConfig && (errorMsg.includes('thinkingConfig') || errorMsg.includes('unknown field'))) {
        delete payload.generationConfig.thinkingConfig;
        res = await this.request('google',model,payload,signal);
        if (!res.ok) {
          throw requestError(res, `Google AI Studio (${model})`, await res.json().catch(() => null));
        }
      } else {
        throw requestError(res, `Google AI Studio (${model})`, errData);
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
          id: part.functionCall.id || 'call_' + Math.random().toString(36).slice(2, 11),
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
      ...(toolCalls.length > 0 ? { geminiParts: parts } : {}),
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
  async callOpenRouter({ model, systemPrompt, messages, tools, temperature, signal }) {

    const formattedMessages = [
      { role: 'system', content: systemPrompt }
    ];

    for (const m of messages) {
      if (m.role === 'user') {
        let content = m.content;
        if (m.attachments?.length) {
          content = [{ type: 'text', text: m.content }];
          for (const file of m.attachments) {
            if (file.type === 'text/plain') {
              content.push({ type: 'text', text: `Archivo adjunto: ${file.name}\n${file.data}` });
            } else {
              const url = `data:${file.type};base64,${file.data}`;
              content.push(file.type === 'application/pdf'
                ? { type: 'file', file: { filename: file.name, file_data: url } }
                : { type: 'image_url', image_url: { url } });
            }
          }
        }
        formattedMessages.push({ role: 'user', content });
      } else if (m.role === 'assistant') {
        const item = { role: 'assistant', content: m.content || null };
        if (m.tool_calls && m.tool_calls.length > 0) {
          item.tool_calls = m.tool_calls;
        }
        if (Array.isArray(m.reasoning_details)) item.reasoning_details = m.reasoning_details;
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

    const res = await this.request('openrouter',model,payload,signal);

    if (!res.ok) {
      throw requestError(res, `OpenRouter (${model})`, await res.json().catch(() => null));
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
      ...(Array.isArray(message.reasoning_details) ? { reasoning_details: message.reasoning_details } : {}),
      finishReason: choice?.finish_reason || 'stop',
      usage: {
        inputTokens,
        outputTokens,
        totalTokens
      }
    };
  }
}
