import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import login from "../api/login.js";
import sync from "../api/sync.js";
import ai from "../api/ai.js";
import { AIProviderService } from "../js/ai/AIProviderService.js";
import { GEMINI_MODELS } from "../js/ai/ModelCatalog.mjs";
import { workspace } from "../js/io/BackupSchema.mjs";
import { VS1Codec } from "../js/io/VS1Codec.js";
import { RBXMXCodec } from "../js/io/RBXMXCodec.js";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";
const pdf = Buffer.from("%PDF-1.7\n").toString("base64");
const deepseek = "deepseek/deepseek-v4.1-flash-1017";

const old = {
  projects: [
    { id: "a", name: "Torre", voxels: [{ x: 0, y: 0, z: 0, c: "#ffffff" }] },
  ],
  aiConfig: {
    providers: { google: { apiKey: "old-fixture", model: "gemini-2.5-flash" } },
  },
};

test("Restauración histórica y exportación conservan geometría sin credenciales", () => {
  const cleaned = workspace(old);
  assert.deepEqual(cleaned.projects[0].voxels, old.projects[0].voxels);
  assert.equal(cleaned.aiConfig.providers.google.model, "gemini-2.5-flash");
  assert.ok(!JSON.stringify(cleaned).includes("old-fixture"));
  assert.match(RBXMXCodec.encode(cleaned.projects[0]), /<roblox/);
  assert.throws(() => VS1Codec.decode("VS1 test 0 0 0\nA m 0 0 0 500 500 500"));
});
test("Acceso, respaldo, restauración y límites con servicios externos simulados", async (t) => {
  const now = Date.now();
  t.mock.method(Date, "now", () => now);
  process.env.VERCEL_ENV = "test";
  const origin = "https://preview.example";
  Object.assign(process.env, {
    APP_ORIGIN: origin,
    SESSION_SECRET: randomBytes(32).toString("hex"),
    SYNC_PASSWORD: "owner-fixture",
    GITHUB_PAT: "git-fixture",
    GITHUB_REPO: "example/test",
    GEMINI_API_KEY: "google-fixture",
    OPENROUTER_API_KEY: "router-fixture",
  });
  const handlers = { "/api/ai": ai, "/api/login": login, "/api/sync": sync };
  const server = createServer((req, res) =>
    handlers[req.url.split("?")[0]](req, res),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const localFetch = globalThis.fetch;
  let stored = old;
  let providerCalls = 0;
  const forwardedAttachments = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (new URL(url).hostname === "api.github.com") {
      if (options.method === "PUT") {
        stored = JSON.parse(
          Buffer.from(JSON.parse(options.body).content, "base64"),
        );
        return Response.json({
          content: { sha: "new" },
          commit: { sha: "commit" },
        });
      }
      if (new URL(url).pathname.endsWith("/git/blobs/old")) {
        return Response.json({
          content: Buffer.from(JSON.stringify(stored)).toString("base64"),
        });
      }
      assert.equal(options.headers.Accept, "application/vnd.github.object+json");
      return Response.json({ sha: "old", size: 2400000, content: "" });
    }
    const request = JSON.parse(options.body);
    providerCalls++;
    if (new URL(url).hostname === "openrouter.ai") {
      assert.equal(options.headers.Authorization, "Bearer router-fixture");
      assert.equal(request.max_tokens, request.model === deepseek ? 64 : 8192);
      if (request.model === "test/vision") {
        forwardedAttachments.push(request);
        if (request.tools?.length) {
          return Response.json({ error: { message: "No endpoints found that support tool use" } }, { status: 404 });
        }
      }
      if (request.model === "test/unavailable") {
        return Response.json({ error: { message: "No endpoints found for this model" } }, { status: 404 });
      }
      if (request.model === "test/private") {
        return Response.json({ error: { message: "No endpoints found matching your data policy" } }, { status: 404 });
      }
      if (request.model === "test/no-tools") {
        return Response.json({ error: { message: "No endpoints found that support tool use" } }, { status: 404 });
      }
      if (request.model === "test/limit") {
        return Response.json({ error: { message: "Rate limit exceeded" } }, { status: 429, headers: { "Retry-After": "17" } });
      }
      if (request.model === "test/daily") {
        return Response.json({ error: { message: "Daily limit exceeded" } }, { status: 429 });
      }
      if (request.model === "test/embedded") {
        return Response.json({ choices: [{ finish_reason: "error", error: { code: 429 } }] });
      }
      return Response.json({ choices: [{ message: { content: "OK" } }] });
    } else {
      assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com");
      assert.equal(options.headers["x-goog-api-key"], "google-fixture");
      assert.equal(request.generationConfig.maxOutputTokens, 8192);
      if (request.contents[0].parts.some((part) => part.inlineData)) {
        forwardedAttachments.push(request);
      }
    }
    return Response.json({ ok: true });
  });
  let cookie = "";
  const post = (path, data, from = origin) =>
    localFetch("http://127.0.0.1:" + server.address().port + path, {
      method: "POST",
      headers: {
        Origin: from,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  assert.equal((await post("/api/sync", { action: "pull" })).status, 401);
  assert.equal((await post("/api/ai", {})).status, 401);
  assert.equal(
    (
      await post(
        "/api/login",
        { password: "owner-fixture" },
        "https://other.example",
      )
    ).status,
    403,
  );
  const auth = await post("/api/login", { password: "owner-fixture" });
  assert.equal(auth.status, 200);
  const setCookie = auth.headers.get("set-cookie");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict"])
    assert.ok(setCookie.includes(flag));
  cookie = setCookie.split(";")[0];
  assert.equal((await auth.json()).token, undefined);
  const pull = await (await post("/api/sync", { action: "pull" })).json();
  assert.equal(pull.bundle.projects[0].name, "Torre");
  assert.ok(!JSON.stringify(pull).includes("old-fixture"));
  assert.equal(
    (await post("/api/sync", { action: "push", bundle: old, lastSha: "old" }))
      .status,
    200,
  );
  assert.ok(!JSON.stringify(stored).includes("old-fixture"));
  assert.equal(
    (await post("/api/ai", { provider: "google", model: "other" })).status,
    400,
  );
  const google = {
    provider: "google",
    model: GEMINI_MODELS[0],
    payload: { contents: [{ role: "user", parts: [{ text: "hola" }] }] },
  };
  assert.equal(
    (
      await post("/api/ai", {
        provider: "openrouter",
        model: "recursive/flint-v1.0:free",
        payload: { messages: [{ role: "user", content: "hola" }] },
      })
    ).status,
    200,
  );
  assert.equal(
    (await post("/api/ai", { ...google, provider: "openrouter", model: "https://example.com" })).status,
    400,
  );
  assert.equal((await post("/api/ai", { ...google, model: GEMINI_MODELS[1] })).status, 200);
  const withImage = {
    ...google,
    payload: { contents: [{ role: "user", parts: [{ text: "Describe" }, { inlineData: { mimeType: "image/png", data: png } }] }] },
  };
  assert.equal((await post("/api/ai", withImage)).status, 200);
  assert.equal((await post("/api/ai", {
    ...google,
    payload: { contents: [{ role: "user", parts: [{ inlineData: { mimeType: "application/pdf", data: png } }] }] },
  })).status, 400);
  const pngPart = withImage.payload.contents[0].parts[1];
  assert.equal((await post("/api/ai", {
    ...google,
    payload: { contents: [{ role: "user", parts: Array(5).fill(pngPart) }] },
  })).status, 413);
  const vision = {
    provider: "openrouter",
    model: "test/vision",
    payload: {
      messages: [{ role: "user", content: [
        { type: "text", text: "Describe" },
        { type: "image_url", image_url: { url: "data:image/png;base64," + png } },
        { type: "file", file: { filename: "prueba.pdf", file_data: "data:application/pdf;base64," + pdf } },
      ] }],
      tools: [{ type: "function", function: { name: "inspect_scene" } }],
    },
  };
  assert.equal((await post("/api/ai", vision)).status, 200);
  assert.equal(forwardedAttachments[0].contents[0].parts[1].inlineData.data, png);
  assert.deepEqual(forwardedAttachments[1].plugins, [{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }]);
  assert.equal(forwardedAttachments[2].tools, undefined);
  assert.equal((await post("/api/ai", {
    ...vision,
    payload: { messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "https://example.test/image.png" } }] }] },
  })).status, 400);
  const chat = { provider: "openrouter", model: deepseek, payload: { messages: [{ role: "user", content: "Hola" }], max_tokens: 64 } };
  const beforeBatch = providerCalls;
  const batch = await post("/api/ai", { ...chat, model: deepseek + ":batch" });
  assert.equal(batch.status, 422);
  assert.match((await batch.json()).error, /asíncrona/);
  assert.equal(providerCalls, beforeBatch);
  assert.equal((await post("/api/ai", chat)).status, 200);
  const unavailable = await post("/api/ai", { ...chat, model: "test/unavailable", payload: { messages: chat.payload.messages } });
  assert.equal(unavailable.status, 404);
  assert.doesNotMatch((await unavailable.json()).error, /herramientas/);
  const policy = await post("/api/ai", { ...chat, model: "test/private", payload: { messages: chat.payload.messages } });
  assert.match((await policy.json()).error, /política de datos/);
  const noTools = await post("/api/ai", { ...chat, model: "test/no-tools", payload: { messages: chat.payload.messages, tools: vision.payload.tools } });
  assert.match((await noTools.json()).error, /herramientas del editor/);
  const quotaPayload = { messages: chat.payload.messages };
  const limited = await post("/api/ai", { ...chat, model: "test/limit", payload: quotaPayload });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "17");
  assert.equal((await limited.json()).code, "OPENROUTER_RATE_LIMIT");
  const daily = await post("/api/ai", { ...chat, model: "test/daily", payload: quotaPayload });
  assert.equal((await daily.json()).retryable, false);
  const embedded = await post("/api/ai", { ...chat, model: "test/embedded", payload: quotaPayload });
  assert.equal(embedded.status, 429);
  for (let i = providerCalls; i < 15; i++)
    assert.equal((await post("/api/ai", google)).status, 200);
  const siteLimit = await post("/api/ai", google);
  assert.equal(siteLimit.status, 429);
  assert.ok(Number(siteLimit.headers.get("Retry-After")) > 0);
  assert.equal((await siteLimit.json()).code, "SITE_RATE_LIMIT");
  assert.equal(providerCalls, 15);
  assert.match(
    (await post("/api/sync", { action: "logout" })).headers.get("set-cookie"),
    /Max-Age=0/,
  );
  for (let i = 0; i < 7; i++)
    assert.equal(
      (await post("/api/login", { password: "invalid-fixture" })).status,
      401,
    );
  assert.equal(
    (await post("/api/login", { password: "invalid-fixture" })).status,
    429,
  );
});

test("OpenRouter espera el intervalo indicado y no reintenta una cuota diaria", async (t) => {
  const client = new AIProviderService();
  client.saveConfig({ activeProvider: 'openrouter', openrouterModel: 'google/gemma-4-31b-it:free', governor: { rpm: 4 } });
  assert.equal(client.config.execution.maxRequestsPerMinute, 4);
  const wait = t.mock.method(client, 'waitForRateLimit', async () => {});
  const replies = [
    Response.json({ error: 'Límite temporal', code: 'OPENROUTER_RATE_LIMIT' }, { status: 429, headers: { 'Retry-After': '17' } }),
    Response.json({ choices: [{ message: { content: 'Listo' } }] }),
    Response.json({ error: 'Cuota diaria de OpenRouter', code: 'OPENROUTER_RATE_LIMIT', retryable: false }, { status: 429 }),
  ];
  const request = t.mock.method(client, 'request', async () => replies.shift());
  const args = { systemPrompt: 'Editor', messages: [{ role: 'user', content: 'Hola' }], tools: [] };
  assert.equal((await client.callModel(args)).text, 'Listo');
  assert.equal(wait.mock.calls[0].arguments[0], 17_000);
  assert.equal(wait.mock.calls[0].arguments[2], 'OpenRouter');
  await assert.rejects(client.callModel(args), /Cuota diaria/);
  assert.equal(wait.mock.calls.length, 1);
  assert.equal(request.mock.calls.length, 3);
});

test("Gemini conserva la firma y el ID de la herramienta en el siguiente paso", async (t) => {
  const service = new AIProviderService();
  const signedParts = [
    { text: "Inspección" },
    { functionCall: { id: "call_from_provider", name: "inspect_scene", args: {} }, thoughtSignature: "firma-de-prueba" },
  ];
  const request = t.mock.method(service, "request", async () =>
    Response.json({ candidates: [{ content: { parts: signedParts } }] }),
  );
  const options = {
    model: GEMINI_MODELS[0],
    systemPrompt: "Editor 3D",
    messages: [{ role: "user", content: "Cuenta las piezas" }],
    tools: [],
  };
  const first = await service.callGoogleAI(options);
  await service.callGoogleAI({
    ...options,
    messages: [
      ...options.messages,
      { role: "assistant", geminiParts: first.geminiParts, tool_calls: first.toolCalls },
      { role: "tool", tool_call_id: first.toolCalls[0].id, name: "inspect_scene", content: '{"count":4}' },
    ],
  });
  const contents = request.mock.calls[1].arguments[2].contents;
  assert.deepEqual(contents[1].parts, signedParts);
  assert.equal(contents[2].parts[0].functionResponse.id, "call_from_provider");
});
