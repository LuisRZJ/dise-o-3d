import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import login from "../api/login.js";
import sync from "../api/sync.js";
import ai from "../api/ai.js";
import { workspace } from "../js/io/BackupSchema.mjs";
import { VS1Codec } from "../js/io/VS1Codec.js";
import { RBXMXCodec } from "../js/io/RBXMXCodec.js";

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
    if (new URL(url).hostname === "openrouter.ai") {
      assert.equal(options.headers.Authorization, "Bearer router-fixture");
      assert.equal(request.max_tokens, 8192);
    } else {
      assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com");
      assert.equal(options.headers["x-goog-api-key"], "google-fixture");
      assert.equal(request.generationConfig.maxOutputTokens, 8192);
    }
    providerCalls++;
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
    model: "gemini-2.5-flash",
    payload: { contents: [{ role: "user", parts: [{ text: "hola" }] }] },
  };
  assert.equal(
    (
      await post("/api/ai", {
        provider: "openrouter",
        model: "openai/gpt-4o",
        payload: { messages: [{ role: "user", content: "hola" }] },
      })
    ).status,
    200,
  );
  for (let i = 0; i < 14; i++)
    assert.equal((await post("/api/ai", google)).status, 200);
  assert.equal((await post("/api/ai", google)).status, 429);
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
