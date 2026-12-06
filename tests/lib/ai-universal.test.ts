import { beforeEach, afterEach, afterAll, describe, expect, mock, test } from "bun:test";
import { armAiTestConfig } from "../helpers/ai-config-fixture";

process.env.CC_SEARCH_MIN_GAP_MS = "0";

const aiArm = armAiTestConfig();
afterAll(() => aiArm.restore());

const appSettingRows = new Map<string, { key: string; value: string }>();

const __dbFactory = () => ({
  db: {
    appSetting: {
      findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.get(where.key) ?? null,
    },
  },
});
mock.module("@/lib/db", __dbFactory);

mock.module(require.resolve("@/lib/db"), __dbFactory);

const sdkChatCreateCalls: Array<Record<string, unknown>> = [];

let sdkInvokeImpl: (name: string, args: unknown) => Promise<unknown> = async () => [];

let sdkCreateImpl: () => Promise<void> = async () => {};
mock.module("z-ai-web-dev-sdk", () => ({
  default: {
    create: async () => {
      await sdkCreateImpl();
      return ({
      chat: {
        completions: {
          create: async (params: Record<string, unknown>) => {
            sdkChatCreateCalls.push(params);
            return { choices: [{ message: { role: "assistant", content: "ok" } }] };
          },
        },
      },
      functions: { invoke: (name: string, args: unknown) => sdkInvokeImpl(name, args) },
    });
    },
  },
}));

const universalPath = require.resolve("../../src/lib/ai/universal");
const U = (await import(universalPath + "?iso=ai-universal-order-robust")) as typeof import("../../src/lib/ai/universal");
const {
  AI_PROVIDERS,
  AI_NOT_CONFIGURED_ERROR,
  aiClient,
  detectProvider,
  invalidateAiClientCache,
  isAiNotConfigured,
  normalizeBaseUrl,
  providerById,
  resolveAiConfig,
  sdkWebSearch,
  duckDuckGoSearch,
} = U;

const realFetch = globalThis.fetch;
const fetchCalls: string[] = [];
let fetchImpl: ((url: string) => Promise<Response>) | null = null;

const ddgCalls = (): string[] => fetchCalls.filter((u) => u.includes("duckduckgo.com"));

beforeEach(() => {
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push(u);
    if (fetchImpl) return fetchImpl(u);
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
  sdkInvokeImpl = async () => [];
  appSettingRows.clear();
  invalidateAiClientCache();

  U.resetAiLayerDeadForTests();
  U.resetAutoModelCacheForTests();
});

describe("v4.16.2 — the saved model override is TRANSMITTED on the Z.AI transport", () => {
  test("aiClient() injects cfg.model into sdk.chat.completions.create; blank → no model key", async () => {
    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.5-air" });
    invalidateAiClientCache();
    const cfg = await resolveAiConfig();
    if (!cfg.apiKey || detectProvider(cfg.baseUrl ?? null).id !== "zai") {

      console.log("[ai-universal-test] no Z.AI-native config on this machine — model-injection pin skipped (config absent, not a regression)");
      return;
    }
    const client = await aiClient();
    await client.chat.completions.create({ messages: [{ role: "user", content: "hi" }] });
    const withModel = sdkChatCreateCalls[sdkChatCreateCalls.length - 1]!;

    expect(withModel.model).toBe("glm-4.5-air");
    expect((withModel.messages as Array<{ content: string }>)[0]!.content).toBe("hi");

    appSettingRows.delete("aiModel");
    invalidateAiClientCache();
    const client2 = await aiClient();
    await client2.chat.completions.create({ messages: [{ role: "user", content: "hi" }] });
    const withoutModel = sdkChatCreateCalls[sdkChatCreateCalls.length - 1]!;
    expect(withoutModel.model).toBeUndefined();

    appSettingRows.set("aiModel", { key: "aiModel", value: "auto" });
    invalidateAiClientCache();
    const client3 = await aiClient();
    await client3.chat.completions.create({ messages: [{ role: "user", content: "hi" }] });
    const autoCall = sdkChatCreateCalls[sdkChatCreateCalls.length - 1]!;
    expect(autoCall.model).toBeUndefined();
    expect(client3.modelAuto).toBe(true);
    expect(client3.model).toBeNull();

    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.5-air" });
    invalidateAiClientCache();
    const client4 = await aiClient();
    await client4.chat.completions.create({ messages: [{ role: "user", content: "hi" }] });
    expect(sdkChatCreateCalls[sdkChatCreateCalls.length - 1]!.model).toBe("glm-4.5-air");
    expect(client4.modelAuto).toBe(false);
  });
});

describe("detectProvider — hostname → transport routing", () => {
  test("empty / null baseUrl → the Z.AI default chain (SDK path)", () => {
    expect(detectProvider(null)?.id).toBe("zai");
    expect(detectProvider(undefined)?.id).toBe("zai");
    expect(detectProvider("")?.id).toBe("zai");
    expect(detectProvider("   ")?.id).toBe("zai");
  });

  test("Z.AI hosts (public + internal) → zai native", () => {
    expect(detectProvider("https://api.z.ai/v1")?.id).toBe("zai");
    expect(detectProvider("https://internal-api.z.ai/v1")?.id).toBe("zai");
  });

  test("OpenRouter (the explicitly requested provider) → openai-compatible transport", () => {
    expect(detectProvider("https://openrouter.ai/api/v1")?.id).toBe("openrouter");
  });

  test("every documented cloud provider maps to its registry row", () => {
    expect(detectProvider("https://api.openai.com/v1")?.id).toBe("openai");
    expect(detectProvider("https://api.groq.com/openai/v1")?.id).toBe("groq");
    expect(detectProvider("https://api.deepseek.com")?.id).toBe("deepseek");
    expect(detectProvider("https://api.together.xyz/v1")?.id).toBe("together");
    expect(detectProvider("https://api.mistral.ai/v1")?.id).toBe("mistral");
    expect(detectProvider("https://generativelanguage.googleapis.com/v1beta/openai")?.id).toBe("gemini");
    expect(detectProvider("https://api.anthropic.com/v1")?.id).toBe("anthropic");
  });

  test("local servers: port tells Ollama from LM Studio", () => {
    expect(detectProvider("http://localhost:11434/v1")?.id).toBe("ollama");
    expect(detectProvider("http://127.0.0.1:1234/v1")?.id).toBe("lmstudio");
  });

  test("unknown host → generic openai-compatible (never crashes)", () => {
    expect(detectProvider("https://llama.my-gateway.example.com/v1")?.id).toBe("openai-compatible");
    expect(detectProvider("https://not a url at all")?.id).toBe("openai-compatible");
  });

  test("scheme-less URLs still route by host", () => {
    expect(detectProvider("openrouter.ai/api/v1")?.id).toBe("openrouter");
    expect(detectProvider("api.groq.com/openai/v1")?.id).toBe("groq");
  });
});

describe("normalizeBaseUrl — endpoint form for the fetch path", () => {
  test("bare provider hosts get their OpenAI-compatible path appended", () => {
    expect(normalizeBaseUrl("openrouter.ai")).toBe("https://openrouter.ai/api/v1");
    expect(normalizeBaseUrl("https://api.groq.com")).toBe("https://api.groq.com/openai/v1");
    expect(normalizeBaseUrl("api.together.xyz")).toBe("https://api.together.xyz/v1");
    expect(normalizeBaseUrl("api.mistral.ai")).toBe("https://api.mistral.ai/v1");
    expect(normalizeBaseUrl("api.anthropic.com")).toBe("https://api.anthropic.com/v1");
    expect(normalizeBaseUrl("generativelanguage.googleapis.com")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
    expect(normalizeBaseUrl("https://api.z.ai")).toBe("https://api.z.ai/api/paas/v4");
  });

  test("explicit paths are NEVER rewritten (the user knows their endpoint)", () => {
    expect(normalizeBaseUrl("https://custom.gateway.internal/llama/v3")).toBe(
      "https://custom.gateway.internal/llama/v3",
    );
    expect(normalizeBaseUrl("https://api.openai.com/v1")).toBe("https://api.openai.com/v1");
    expect(normalizeBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/openai",
    );
  });

  test("trailing slashes are stripped; empty stays empty", () => {
    expect(normalizeBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");
    expect(normalizeBaseUrl("https://openrouter.ai/api/v1///")).toBe("https://openrouter.ai/api/v1");
    expect(normalizeBaseUrl("")).toBe("");
  });

  test("localhost keeps http and gains /v1 for the known local ports", () => {
    expect(normalizeBaseUrl("localhost:11434")).toBe("http://localhost:11434/v1");
    expect(normalizeBaseUrl("http://localhost:1234")).toBe("http://localhost:1234/v1");
    expect(normalizeBaseUrl("http://localhost:11434/v1")).toBe("http://localhost:11434/v1");
  });

  test("deepseek is left exactly as entered (both forms work upstream)", () => {
    expect(normalizeBaseUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com");
    expect(normalizeBaseUrl("https://api.deepseek.com/v1")).toBe("https://api.deepseek.com/v1");
  });

  test("scheme-less non-localhost input gets https://", () => {
    expect(normalizeBaseUrl("api.openai.com/v1")).toBe("https://api.openai.com/v1");
  });
});

describe("provider registry integrity", () => {
  test("providerById resolves every id and nulls on junk", () => {
    for (const p of AI_PROVIDERS) {
      expect(providerById(p.id)?.id).toBe(p.id);
    }
    expect(providerById("nope")).toBeNull();
  });

  test("every provider row is fully specified (label, transport, search mode)", () => {
    for (const p of AI_PROVIDERS) {
      expect(p.label.length).toBeGreaterThan(0);
      expect(["zai-native", "duckduckgo"]).toContain(p.webSearch);
      expect(p.hint.length).toBeGreaterThan(0);
    }
  });

  test("every provider row carries a key link + step guide (the V1.1.20 order)", () => {
    for (const p of AI_PROVIDERS) {
      expect(Array.isArray(p.keyGuide)).toBe(true);
      expect(p.keyGuide.length).toBeGreaterThanOrEqual(3);
      for (const step of p.keyGuide) expect(step.length).toBeGreaterThan(0);
      if (p.id === "openai-compatible") {
        expect(p.keyUrl).toBeNull();
      } else {
        expect(p.keyUrl).toMatch(/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i);
      }
    }

    expect(providerById("zai")?.keyUrl).toBe("https://z.ai/manage-apikey/apikey-overview");
    expect(providerById("openrouter")?.keyUrl).toBe("https://openrouter.ai/settings/keys");
    expect(providerById("openai")?.keyUrl).toBe("https://platform.openai.com/api-keys");
    expect(providerById("groq")?.keyUrl).toBe("https://console.groq.com/keys");
    expect(providerById("deepseek")?.keyUrl).toBe("https://platform.deepseek.com/api_keys");
    expect(providerById("together")?.keyUrl).toBe("https://api.together.ai/settings/api-keys");
    expect(providerById("mistral")?.keyUrl).toBe("https://console.mistral.ai/api-keys");
    expect(providerById("gemini")?.keyUrl).toBe("https://aistudio.google.com/app/apikey");
    expect(providerById("anthropic")?.keyUrl).toBe("https://console.anthropic.com/settings/keys");
    expect(providerById("ollama")?.keyUrl).toBe("https://ollama.com/download");
    expect(providerById("lmstudio")?.keyUrl).toBe("https://lmstudio.ai");
  });

  test("only the Z.AI path uses native web search — everything else DuckDuckGo", () => {
    expect(providerById("zai")?.webSearch).toBe("zai-native");
    for (const p of AI_PROVIDERS) {
      if (p.id !== "zai") expect(p.webSearch).toBe("duckduckgo");
    }
  });

  test("default models are the 2026-11 latest tier (the v1.0.95 advance)", () => {
    expect(providerById("zai")?.defaultModel).toBe("glm-4.6");
    expect(providerById("openrouter")?.defaultModel).toBe("openrouter/auto");
    expect(providerById("openai")?.defaultModel).toBe("gpt-5-mini");
    expect(providerById("groq")?.defaultModel).toBe("openai/gpt-oss-120b");
    expect(providerById("deepseek")?.defaultModel).toBe("deepseek-chat");
    expect(providerById("together")?.defaultModel).toBe("meta-llama/Llama-4-Scout-17B-16E-Instruct");
    expect(providerById("mistral")?.defaultModel).toBe("mistral-large-latest");
    expect(providerById("gemini")?.defaultModel).toBe("gemini-2.5-flash");
    expect(providerById("anthropic")?.defaultModel).toBe("claude-sonnet-4-5");
    expect(providerById("ollama")?.defaultModel).toBe("qwen3:8b");
    expect(providerById("lmstudio")?.defaultModel).toBe("local-model");
  });
});

describe("isAutoModelValue — blank or \"auto\" requests always-latest", () => {
  test("blank/whitespace/\"auto\" (any case) → true; explicit ids → false", () => {
    expect(U.isAutoModelValue(null)).toBe(true);
    expect(U.isAutoModelValue(undefined)).toBe(true);
    expect(U.isAutoModelValue("")).toBe(true);
    expect(U.isAutoModelValue("   ")).toBe(true);
    expect(U.isAutoModelValue("auto")).toBe(true);
    expect(U.isAutoModelValue(" AUTO ")).toBe(true);
    expect(U.isAutoModelValue("glm-4.6")).toBe(false);
    expect(U.isAutoModelValue("gpt-5-mini")).toBe(false);
  });

  test("the AUTO_MODEL_ID / TTL constants pin their contract", () => {
    expect(U.AUTO_MODEL_ID).toBe("auto");
    expect(U.AUTO_MODEL_TTL_MS).toBe(6 * 60 * 60_000);
  });
});

describe("pickLatestModelFor — the CURRENT default-tier picker (pure)", () => {
  test("openai: newest generation first, the default (mini) tier at equal version", () => {

    expect(
      U.pickLatestModelFor("openai", ["gpt-5.2", "gpt-5.2-mini", "gpt-4.1-mini", "gpt-4o", "text-embedding-3-large"]).model,
    ).toBe("gpt-5.2-mini");

    expect(U.pickLatestModelFor("openai", ["gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini"]).model).toBe("gpt-4.1-mini");

    expect(U.pickLatestModelFor("openai", ["gpt-5.2-mini", "gpt-5.9-mini"]).model).toBe("gpt-5.9-mini");
  });

  test("gemini: flash (the default tier) over pro, version-descending, previews never picked", () => {
    expect(
      U.pickLatestModelFor("gemini", [
        "gemini-3.1-pro",
        "gemini-3.1-flash",
        "gemini-2.0-flash",
        "gemini-2.5-flash-preview",
        "imagen-4.0",
      ]).model,
    ).toBe("gemini-3.1-flash");
  });

  test("anthropic: sonnet (the default tier) over opus/haiku; legacy orderings never match", () => {
    expect(
      U.pickLatestModelFor("anthropic", [
        "claude-opus-4-1",
        "claude-sonnet-4-5",
        "claude-haiku-4-5",
        "claude-3-5-sonnet-20241022",
      ]).model,
    ).toBe("claude-sonnet-4-5");
  });

  test("groq: gpt-oss first (higher variant), then llama-4 scout (default) over maverick", () => {
    expect(
      U.pickLatestModelFor("groq", [
        "meta-llama/Llama-4-Scout-17B-16E-Instruct",
        "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "text-embedding-gte-...",
      ]).model,
    ).toBe("openai/gpt-oss-120b");
    expect(
      U.pickLatestModelFor("groq", [
        "meta-llama/Llama-4-Scout-17B-16E-Instruct",
        "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
      ]).model,
    ).toBe("meta-llama/Llama-4-Scout-17B-16E-Instruct");
  });

  test("no family table (custom/local) → the FIRST chat-capable id (the operator's order)", () => {
    expect(U.pickLatestModelFor("openai-compatible", ["whatever-gateway-model", "another-model"]).model).toBe(
      "whatever-gateway-model",
    );
    expect(U.pickLatestModelFor("ollama", ["qwen3:8b", "llama3.2:latest"]).model).toBe("qwen3:8b");
  });

  test("an all-non-chat listing → the honest null (never fabricates a model)", () => {
    expect(U.pickLatestModelFor("openai", ["text-embedding-3-small", "whisper-1"]).model).toBeNull();
    expect(U.pickLatestModelFor("openai", []).model).toBeNull();
  });
});

describe("resolveAutoModel — the ladder (SDK default, aliases, live listing, fallback)", () => {

  const modelsCalls = () => fetchCalls.filter((u) => u.includes("/models"));

  test("zai → sdk-default: NO model key, no listing (the Z.AI service routes to its current flagship)", async () => {
    const res = await U.resolveAutoModel(providerById("zai")!, "https://api.z.ai/v1", "key");
    expect(res.model).toBe("");
    expect(res.source).toBe("sdk-default");
    expect(res.fromCache).toBe(false);
    expect(modelsCalls().length).toBe(0);
  });

  test("openrouter / deepseek / mistral → the always-current provider aliases (no listing)", async () => {
    expect((await U.resolveAutoModel(providerById("openrouter")!, "https://openrouter.ai/api/v1", "key")).model).toBe(
      "openrouter/auto",
    );
    expect((await U.resolveAutoModel(providerById("deepseek")!, "https://api.deepseek.com", "key")).model).toBe(
      "deepseek-chat",
    );
    expect((await U.resolveAutoModel(providerById("mistral")!, "https://api.mistral.ai/v1", "key")).model).toBe(
      "mistral-large-latest",
    );
    expect(modelsCalls().length).toBe(0);
  });

  test("openai → LIVE listing: {baseUrl}/models fetched, the picker's current default tier returned", async () => {
    fetchImpl = (url: string) =>
      url.includes("/models")
        ? Promise.resolve(
            new Response(
              JSON.stringify({
                data: [{ id: "gpt-5.2" }, { id: "gpt-5.2-mini" }, { id: "gpt-4.1-mini" }, { id: "text-embedding-3-large" }],
              }),
              { status: 200 },
            ),
          )
        : Promise.resolve(new Response("{}", { status: 200 }));
    const res = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(res.model).toBe("gpt-5.2-mini");
    expect(res.source).toBe("listed");
    expect(res.listedCount).toBe(4);
    expect(res.fromCache).toBe(false);
    expect(modelsCalls().length).toBe(1);
    expect(modelsCalls()[0]).toBe("https://api.openai.com/v1/models");
  });

  test("a listing with only non-chat families → the honest registry fallback, never fabricated", async () => {
    fetchImpl = (url: string) =>
      url.includes("/models")
        ? Promise.resolve(new Response(JSON.stringify({ data: [{ id: "text-embedding-3-small" }] }), { status: 200 }))
        : Promise.resolve(new Response("{}", { status: 200 }));
    const res = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(res.model).toBe(providerById("openai")!.defaultModel);
    expect(res.source).toBe("registry-fallback");
    expect(res.listedCount).toBe(1);
  });

  test("listing failure → the honest registry fallback (NEVER throws; not cached — the next call retries)", async () => {
    fetchImpl = () => Promise.reject(new Error("network down"));
    const res = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(res.model).toBe(providerById("openai")!.defaultModel);
    expect(res.source).toBe("registry-fallback");
    expect(res.listedCount).toBe(0);

    fetchImpl = (url: string) =>
      url.includes("/models")
        ? Promise.resolve(new Response(JSON.stringify({ data: [{ id: "gpt-5.2-mini" }] }), { status: 200 }))
        : Promise.resolve(new Response("{}", { status: 200 }));
    const retry = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(retry.model).toBe("gpt-5.2-mini");
    expect(retry.source).toBe("listed");
  });

  test("legacy/plain-array listing shapes parse too (id OR name rows)", async () => {
    fetchImpl = (url: string) =>
      url.includes("/models")
        ? Promise.resolve(
            new Response(JSON.stringify([{ id: "local-model-a" }, { name: "local-model-b" }]), { status: 200 }),
          )
        : Promise.resolve(new Response("{}", { status: 200 }));
    const res = await U.resolveAutoModel(providerById("lmstudio")!, "http://localhost:1234/v1", "local-key");
    expect(res.model).toBe("local-model-a");
    expect(res.source).toBe("listed");
    expect(res.listedCount).toBe(2);
  });

  test("the TTL cache: ONE listing serves repeated calls; the #87 reset hook clears it", async () => {
    const modelsJson = JSON.stringify({ data: [{ id: "gpt-5.2-mini" }, { id: "gpt-4.1" }] });
    fetchImpl = (url: string) =>
      url.includes("/models")
        ? Promise.resolve(new Response(modelsJson, { status: 200 }))
        : Promise.resolve(new Response("{}", { status: 200 }));
    const first = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    const second = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(first.fromCache).toBe(false);
    expect(second.fromCache).toBe(true);
    expect(second.model).toBe("gpt-5.2-mini");
    expect(second.source).toBe("listed");
    expect(modelsCalls().length).toBe(1);

    const other = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1beta", "sk-test");
    expect(other.fromCache).toBe(false);
    U.resetAutoModelCacheForTests();
    const third = await U.resolveAutoModel(providerById("openai")!, "https://api.openai.com/v1", "sk-test");
    expect(third.fromCache).toBe(false);
    expect(modelsCalls().length).toBe(3);
  });
});

describe("not-configured error keeps matching the trackers' detector", () => {

  const detector = /configuration file not found|\.z-ai-config|zai-config/i;

  test("the universal error message is detected as 'config missing' (honest degrade, never 502)", () => {
    expect(detector.test(AI_NOT_CONFIGURED_ERROR)).toBe(true);
  });

  test("the message tells the user where to fix it", () => {
    expect(AI_NOT_CONFIGURED_ERROR).toContain("Settings");
  });
});

const DDG_HTML = [
  "<html><body>",
  '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.livemint.com%2Fmarkets%2Farticle&amp;rut=abc">HDFC Bank Q2 results — Livemint</a>',
  '<a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Feconomictimes.indiatimes.com%2Fhdfc-bank&q=1">HDFC Bank net profit rises — ET</a>',
  '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.livemint.com%2Fmarkets%2Farticle&amp;rut=xyz">HDFC Bank Q2 results — Livemint (dup URL)</a>',
  '<a class="result__a" href="javascript:void(0)">junk href (dropped)</a>',
  '<div class="result__snippet">Net profit rises 11% to &#x27;18,641 crore, NII grows.</div>',
  '<div class="result__snippet">Standalone net profit up 11% YoY.</div>',
  "</body></html>",
].join("\n");

describe("duckDuckGoSearch — the keyless web-search fallback", () => {
  test("parses anchors + snippets, decodes uddg redirects, dedups, caps at num", async () => {
    fetchImpl = () => Promise.resolve(new Response(DDG_HTML, { status: 200 }));
    const hits = (await duckDuckGoSearch("HDFC Bank Q2 results", 2)) as Array<{
      url: string;
      name: string;
      snippet: string;
      host_name: string;
      date: string;
    }>;
    expect(hits.length).toBe(2);
    expect(hits[0]?.url).toBe("https://www.livemint.com/markets/article");
    expect(hits[0]?.host_name).toBe("livemint.com");
    expect(hits[0]?.name).toContain("HDFC Bank Q2 results");
    expect(typeof hits[0]?.snippet).toBe("string");
    expect(typeof hits[0]?.date).toBe("string");

    expect(hits[1]?.url).toBe("https://economictimes.indiatimes.com/hdfc-bank");
  });

  test("result shape matches the SDK web_search hits (url/name/snippet/host_name/date keys)", async () => {
    fetchImpl = () => Promise.resolve(new Response(DDG_HTML, { status: 200 }));
    const hits = (await duckDuckGoSearch("q", 5)) as unknown as Array<Record<string, unknown>>;
    expect(hits.length).toBeGreaterThan(0);
    expect(Object.keys(hits[0]!).sort()).toEqual(["date", "host_name", "name", "snippet", "url"]);
  });

  test("empty query → [] without any fetch", async () => {
    const hits = await duckDuckGoSearch("   ");
    expect(hits).toEqual([]);

    expect(ddgCalls().length).toBe(0);
  });

  test("network failure → [] (never throws — callers treat empty as degraded)", async () => {
    fetchImpl = () => Promise.reject(new Error("network down"));
    const errSpy = mock(() => {});
    const orig = console.error;
    console.error = errSpy as unknown as typeof console.error;
    try {
      const hits = await duckDuckGoSearch("query");
      expect(hits).toEqual([]);
    } finally {
      console.error = orig;
    }
  });

  test("HTTP 500 everywhere → the engine ladder exhausts (html ×2, lite ×1) and returns [] honestly", async () => {
    fetchImpl = () => Promise.resolve(new Response("oops", { status: 500 }));
    const hits = await duckDuckGoSearch("query");
    expect(hits).toEqual([]);
    expect(ddgCalls().length).toBe(3);
    expect(fetchCalls.some((u) => u.includes("mojeek.com"))).toBe(true);
    expect(fetchCalls.some((u) => u.includes("bing.com"))).toBe(true);
  });

  test("ddg-html down (500) → the ddg-lite fallback serves the results (search never dies on one engine)", async () => {
    fetchImpl = (url: string) => {
      if (url.includes("html.duckduckgo.com")) return Promise.resolve(new Response("throttled", { status: 500 }));
      if (url.includes("lite.duckduckgo.com")) {
        return Promise.resolve(
          new Response(
            [
              "<html><body><table>",
              '<tr><td><a rel="nofollow" href="https://www.livemint.com/markets/article">HDFC Bank Q2 results — Livemint</a></td></tr>',
              '<tr><td class="result-snippet">Net profit rises 11%.</td></tr>',
              '<tr><td><a rel="nofollow" href="https://economictimes.indiatimes.com/hdfc-bank">HDFC Bank Q2 — ET</a></td></tr>',
              '<tr><td class="result-snippet">Standalone net profit up 11% YoY.</td></tr>',
              "</table></body></html>",
            ].join("\n"),
            { status: 200 },
          ),
        );
      }
      return Promise.resolve(new Response("no", { status: 500 }));
    };
    const hits = (await duckDuckGoSearch("HDFC Bank Q2 results", 5)) as Array<{ url: string; host_name: string }>;
    expect(hits.length).toBe(2);
    expect(hits[0]?.url).toBe("https://www.livemint.com/markets/article");
    expect(hits[0]?.host_name).toBe("livemint.com");
    expect(hits[1]?.url).toBe("https://economictimes.indiatimes.com/hdfc-bank");
  });

  test("recency_days maps to DuckDuckGo's coarse df filter in the request URL", async () => {
    fetchImpl = () => Promise.resolve(new Response(DDG_HTML, { status: 200 }));
    await duckDuckGoSearch("recent", 8, 5);
    expect(ddgCalls()[0]).toContain("df=w");
    await duckDuckGoSearch("recent", 8, 20);
    expect(ddgCalls()[1]).toContain("df=m");
    await duckDuckGoSearch("recent", 8, 300);
    expect(ddgCalls()[2]).toContain("df=y");
    await duckDuckGoSearch("recent", 8);
    expect(ddgCalls()[3]).not.toContain("df=");
  });
});

describe("sdkWebSearch — the ONE 429-aware web_search wrapper (7 tracker twins deduplicated)", () => {
  test("invoke receives { query, num, recency_days? } verbatim; array result passes through", async () => {
    const calls: Array<[string, Record<string, unknown>]> = [];
    sdkInvokeImpl = async (name, args) => {
      calls.push([name, args as Record<string, unknown>]);
      return [{ url: "https://x", name: "n", snippet: "s", host_name: "x", date: "d" }];
    };
    try {
      const hits = await sdkWebSearch("RELIANCE order", 5, 30);
      expect(hits).toHaveLength(1);
      expect(hits[0]!.url).toBe("https://x");
      expect(calls[0]![0]).toBe("web_search");
      expect(calls[0]![1].query).toBe("RELIANCE order");
      expect(calls[0]![1].num).toBe(5);
      expect(calls[0]![1].recency_days).toBe(30);

      await sdkWebSearch("plain");
      expect(calls[1]![1].num).toBe(8);
      expect("recency_days" in calls[1]![1]).toBe(false);
    } finally {
      sdkInvokeImpl = async () => [];
    }
  });

  test("non-array invoke result → [] (the honest degraded answer)", async () => {
    sdkInvokeImpl = async () => ({ not: "an array" });
    try {
      expect(await sdkWebSearch("q")).toEqual([]);
    } finally {
      sdkInvokeImpl = async () => [];
    }
  });

  test("non-429 invoke error → [] (degrade, never throw)", async () => {
    sdkInvokeImpl = async () => {
      throw new Error("connection reset");
    };
    try {
      expect(await sdkWebSearch("q", 8, undefined, { tag: "[unit-test]" })).toEqual([]);
    } finally {
      sdkInvokeImpl = async () => [];
    }
  });

  test("propagateNotConfigured stays a defensive pass-through — the Z.AI client's own invoke already degrades config-missing to DuckDuckGo", async () => {

    sdkInvokeImpl = async () => {
      throw new Error("configuration file not found: .z-ai-config");
    };
    try {
      const hits = await sdkWebSearch("q", 8, undefined, { propagateNotConfigured: true });
      expect(Array.isArray(hits)).toBe(true);
    } finally {
      sdkInvokeImpl = async () => [];
    }
  });

  test("isAiNotConfigured matches the trackers' historical regex family", () => {
    expect(isAiNotConfigured(new Error("configuration file not found"))).toBe(true);
    expect(isAiNotConfigured(new Error("cannot read .z-ai-config"))).toBe(true);
    expect(isAiNotConfigured(new Error("ZAI-CONFIG missing"))).toBe(true);
    expect(isAiNotConfigured(new Error(AI_NOT_CONFIGURED_ERROR))).toBe(true);
    expect(isAiNotConfigured(new Error("429 too many requests"))).toBe(false);
    expect(isAiNotConfigured("just a string")).toBe(false);
  });
});

describe("sdkWebSearch — v4.16.4 creation-path not-configured contract", () => {
  test("propagateNotConfigured:false (the 7 trackers' contract) degrades to [] — never throws", async () => {
    sdkCreateImpl = async () => {
      throw new Error(AI_NOT_CONFIGURED_ERROR);
    };
    try {
      expect(await sdkWebSearch("q", 8, undefined, { tag: "[unit-test]" })).toEqual([]);
    } finally {
      sdkCreateImpl = async () => {};
    }
  });

  test("propagateNotConfigured:true (ai-deep-research's contract) rethrows the not-configured error", async () => {
    sdkCreateImpl = async () => {
      throw new Error("configuration file not found: .z-ai-config");
    };
    try {
      await expect(sdkWebSearch("q", 8, undefined, { propagateNotConfigured: true })).rejects.toThrow(
        /z-ai-config|not configured/i,
      );
    } finally {
      sdkCreateImpl = async () => {};
    }
  });

  test("a NON-config client-creation failure degrades to [] per the wrapper's documented contract (\"Returns [] on failure\")", async () => {
    sdkCreateImpl = async () => {
      throw new Error("boom: provider unreachable");
    };
    try {
      expect(await sdkWebSearch("q", 8, undefined, { tag: "[unit-test]" })).toEqual([]);
    } finally {
      sdkCreateImpl = async () => {};
    }
  });
});

describe("the AI-layer-dead circuit breaker (the 2026-11-15 fetch-run order)", () => {
  test("markAiLayerDead arms for the cooldown: dead true, reason carried, cooldownMsLeft ≈ 10m", () => {
    U.markAiLayerDead("web_search 429 after 3 attempt(s): Too many requests (unit)");
    const info = U.aiLayerDeadInfo();
    expect(info.dead).toBe(true);
    expect(info.reason).toContain("web_search 429");
    expect(info.cooldownMsLeft).toBeGreaterThan(U.AI_LAYER_DEAD_COOLDOWN_MS - 1000);
    expect(info.cooldownMsLeft).toBeLessThanOrEqual(U.AI_LAYER_DEAD_COOLDOWN_MS);
    expect(U.AI_LAYER_DEAD_COOLDOWN_MS).toBe(10 * 60_000);
  });

  test("expiry = half-open: after the cooldown the consult says alive (the next real call is the probe)", () => {
    U.markAiLayerDead("unit arm");
    const after = U.aiLayerDeadInfo(Date.now() + U.AI_LAYER_DEAD_COOLDOWN_MS + 1000);
    expect(after.dead).toBe(false);
    expect(after.cooldownMsLeft).toBe(0);

    U.markAiLayerDead("probe failed again");
    expect(U.aiLayerDeadInfo().dead).toBe(true);
    expect(U.aiLayerDeadInfo().reason).toBe("probe failed again");
  });

  test("resetAiLayerDeadForTests clears everything (the #87 reset hook)", () => {
    U.markAiLayerDead("unit arm");
    U.resetAiLayerDeadForTests();
    const info = U.aiLayerDeadInfo();
    expect(info.dead).toBe(false);
    expect(info.reason).toBeNull();
    expect(info.cooldownMsLeft).toBe(0);
  });

  test("the search transport ABSORBS invoke 429s into the DDG fallback — the sdkWebSearch 429-give-up arm is the DEFENSIVE layer (the production-reachable arm is the forward-EPS LLM leg's give-up, which has no fallback transport)", async () => {

    expect(U.aiLayerDeadInfo().dead).toBe(false);
    sdkInvokeImpl = async () => {
      throw new Error("Function invoke failed with status 429: {\"error\":\"Too many requests, please try again later\"}");
    };
    try {
      const res = await sdkWebSearch("q", 8, undefined, { tag: "[unit-test]", backoffMs: 1 });
      expect(res).toEqual([]);
      expect(U.aiLayerDeadInfo().dead).toBe(false);
    } finally {
      sdkInvokeImpl = async () => [];
      U.resetAiLayerDeadForTests();
    }
  });

  test("a NON-429 give-up NEVER arms the memo (the honest per-caller degrade is unchanged)", async () => {
    expect(U.aiLayerDeadInfo().dead).toBe(false);
    sdkInvokeImpl = async () => {
      throw new Error("connection reset by peer");
    };
    try {
      const res = await sdkWebSearch("q", 8, undefined, { tag: "[unit-test]" });
      expect(res).toEqual([]);
      expect(U.aiLayerDeadInfo().dead).toBe(false);
    } finally {
      sdkInvokeImpl = async () => [];
    }
  });
});
