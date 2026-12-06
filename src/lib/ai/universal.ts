import ZAI from "z-ai-web-dev-sdk";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { db } from "@/lib/db";
import { httpFetch, readBodyBounded } from "@/lib/market-data/http";
import { parseGoogleNewsRss } from "@/lib/market-data/google-news-rss";

export interface AiProviderInfo {

  id: string;

  label: string;

  defaultBaseUrl: string;

  defaultModel: string;

  webSearch: "zai-native" | "duckduckgo";

  hint: string;

  keyUrl: string | null;

  keyGuide: string[];
}

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    id: "zai",
    label: "Z.AI (GLM) — native",
    defaultBaseUrl: "https://api.z.ai/api/paas/v4",
    defaultModel: "glm-4.6",
    webSearch: "zai-native",
    hint: "Built-in sandbox key or your own Z.AI key. Full SDK path incl. native web search.",
    keyUrl: "https://z.ai/manage-apikey/apikey-overview",
    keyGuide: [
      "Sign up / log in at z.ai (email or Google account).",
      "Open the API keys page: z.ai → your avatar (top right) → API Keys.",
      "Press \"Create API Key\", give it any name, copy the key shown (it starts with a hex string — copy it immediately, it is shown once).",
      "Optional: add credits under Billing/Credits so the key can spend.",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openrouter/auto",
    webSearch: "duckduckgo",
    hint: "One key, hundreds of models. Default model 'openrouter/auto' auto-routes to a capable model.",
    keyUrl: "https://openrouter.ai/settings/keys",
    keyGuide: [
      "Sign up / log in at openrouter.ai (email, Google or GitHub).",
      "Open Settings → Keys (openrouter.ai/settings/keys).",
      "Press \"Create Key\", give it a name, copy the key (sk-or-v1-…).",
      "Add a few dollars of credit under Credits (or use any model tagged \":free\").",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "openai",
    label: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5-mini",
    webSearch: "duckduckgo",
    hint: "api.openai.com — GPT models.",
    keyUrl: "https://platform.openai.com/api-keys",
    keyGuide: [
      "Sign up / log in at platform.openai.com.",
      "Add a payment method under Settings → Billing (or claim any free trial credit offered).",
      "Open API Keys (platform.openai.com/api-keys) → \"Create new secret key\".",
      "Copy the key (sk-…) — it is shown only once.",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "groq",
    label: "Groq",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    webSearch: "duckduckgo",
    hint: "Extremely fast LPU inference, generous free tier.",
    keyUrl: "https://console.groq.com/keys",
    keyGuide: [
      "Sign up / log in at console.groq.com (free — no card needed).",
      "Open API Keys (console.groq.com/keys) → \"Create API Key\".",
      "Copy the key (gsk_…).",
      "Paste the key above → Save key. Free daily limits apply.",
    ],
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
    webSearch: "duckduckgo",
    hint: "api.deepseek.com — DeepSeek V3/chat.",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyGuide: [
      "Sign up / log in at platform.deepseek.com.",
      "Top up a small amount under Billing (about $2 lasts a long time at DeepSeek prices).",
      "Open API Keys (platform.deepseek.com/api_keys) → \"Create API key\".",
      "Copy the key (sk-…) and paste it above → Save key.",
    ],
  },
  {
    id: "together",
    label: "Together AI",
    defaultBaseUrl: "https://api.together.xyz/v1",
    defaultModel: "meta-llama/Llama-4-Scout-17B-16E-Instruct",
    webSearch: "duckduckgo",
    hint: "Open models hosted at production scale.",
    keyUrl: "https://api.together.ai/settings/api-keys",
    keyGuide: [
      "Sign up / log in at api.together.ai.",
      "Open Settings → API Keys (api.together.ai/settings/api-keys).",
      "Press \"Create new API key\", copy it.",
      "Add credit under Billing → Payments (new accounts often get trial credit).",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "mistral",
    label: "Mistral AI",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    defaultModel: "mistral-large-latest",
    webSearch: "duckduckgo",
    hint: "api.mistral.ai — Mistral models.",
    keyUrl: "https://console.mistral.ai/api-keys",
    keyGuide: [
      "Sign up / log in at console.mistral.ai.",
      "Open API Keys (console.mistral.ai/api-keys) → \"Create new key\".",
      "Copy the key.",
      "Add a payment method / credit under Billing if you are past the free trial tier.",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "gemini",
    label: "Google Gemini",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    webSearch: "duckduckgo",
    hint: "Gemini via its OpenAI-compatible endpoint.",
    keyUrl: "https://aistudio.google.com/app/apikey",
    keyGuide: [
      "Open aistudio.google.com/app/apikey and sign in with any Google account.",
      "Press \"Get API key\" / \"Create API key\" (free tier — no card needed).",
      "Copy the key (AIza…).",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-5",
    webSearch: "duckduckgo",
    hint: "Claude via Anthropic's OpenAI-compatible endpoint.",
    keyUrl: "https://console.anthropic.com/settings/keys",
    keyGuide: [
      "Sign up / log in at console.anthropic.com.",
      "Buy prepaid credit under Billing → Credits (Claude API is prepaid; a few dollars is enough to start).",
      "Open Settings → API Keys → \"Create Key\".",
      "Copy the key (sk-ant-…) — shown once.",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "ollama",
    label: "Ollama (local)",
    defaultBaseUrl: "http://localhost:11434/v1",
    defaultModel: "qwen3:8b",
    webSearch: "duckduckgo",
    hint: "Fully offline: your own machine's models. No API key needed (paste any placeholder).",
    keyUrl: "https://ollama.com/download",
    keyGuide: [
      "No API key needed — Ollama runs on your own PC, fully offline.",
      "Install Ollama from ollama.com/download (Windows/macOS/Linux).",
      "Download a model once: open a terminal and run `ollama pull qwen3:8b` (any size your RAM allows).",
      "Keep Ollama running (the desktop app, or `ollama serve`).",
      "Leave the Base URL at http://localhost:11434/v1 and paste any placeholder (e.g. local-key) as the API key → Save key.",
    ],
  },
  {
    id: "lmstudio",
    label: "LM Studio (local)",
    defaultBaseUrl: "http://localhost:1234/v1",
    defaultModel: "local-model",
    webSearch: "duckduckgo",
    hint: "Fully offline: LM Studio's local server. No API key needed.",
    keyUrl: "https://lmstudio.ai",
    keyGuide: [
      "No API key needed — LM Studio runs on your own PC, fully offline.",
      "Install LM Studio from lmstudio.ai (Windows/macOS/Linux).",
      "Download a model in the app's Discover tab (e.g. a Qwen or Llama model that fits your RAM).",
      "Open the Developer tab → Start Server (default port 1234 — the Base URL above already points there).",
      "Paste any placeholder (e.g. local-key) as the API key → Save key.",
    ],
  },
  {
    id: "openai-compatible",
    label: "Custom OpenAI-compatible",
    defaultBaseUrl: "",
    defaultModel: "",
    webSearch: "duckduckgo",
    hint: "Any endpoint speaking the /chat/completions protocol (vLLM, llama.cpp, custom gateways).",
    keyUrl: null,
    keyGuide: [
      "This preset is for any provider that speaks the OpenAI /chat/completions protocol (vLLM, llama.cpp, gateways, proxies…).",
      "Find your provider's base URL (it usually ends in /v1) and paste it in Base URL above.",
      "Get the key from that provider's own dashboard/console (or paste a placeholder if it needs none).",
      "Paste the key above → Save key → Test.",
    ],
  },
];

export function providerById(id: string): AiProviderInfo | null {
  return AI_PROVIDERS.find((p) => p.id === id) ?? null;
}

export const AUTO_MODEL_ID = "auto";

export const AUTO_MODEL_TTL_MS = 6 * 60 * 60_000;

export function isAutoModelValue(model: string | null | undefined): boolean {
  const m = (model ?? "").trim().toLowerCase();
  return m.length === 0 || m === AUTO_MODEL_ID;
}

const NON_CHAT_MODEL_ID =
  /embed|rerank|whisper|tts|speech|moderation|dall-?e|imagen|image|video|sora|guard|bge|clip|transcri|voice|audio|diffusion|computer-use|browser/i;

const STANDARD_TIER = /mini|nano|flash|sonnet|air|scout|haiku|lite/i;

const NON_DEFAULT_TIER = /max|pro\b|opus|maverick|thinking|preview|reasoner|xl\b/i;

const AUTO_FAMILIES: Record<string, Array<{ match: RegExp; version: RegExp }>> = {
  openai: [
    { match: /(^|\/)gpt-5\.\d+/, version: /gpt-(\d+)\.(\d+)/ },
    { match: /(^|\/)gpt-5(?![.\d])/, version: /gpt-(\d+)/ },
    { match: /(^|\/)gpt-4\.1/, version: /gpt-(\d+)\.(\d+)/ },
    { match: /(^|\/)gpt-4o/, version: /gpt-(\d+)o/ },
    { match: /(^|\/)o[1-9]\d*(?![a-z])/, version: /o(\d+)/ },
    { match: /(^|\/)gpt-4-turbo/, version: /gpt-(\d+)/ },
  ],
  groq: [
    { match: /(^|\/)gpt-oss-(\d+)b/, version: /gpt-oss-(\d+)b/ },
    { match: /llama-4-scout/, version: /llama-(\d+)/ },
    { match: /llama-4-maverick/, version: /llama-(\d+)/ },
    { match: /llama-3\.3/, version: /llama-(\d+)\.(\d+)/ },
    { match: /qwen3/, version: /qwen(\d+)/ },
    { match: /kimi-k2/, version: /kimi-k(\d+)/ },
  ],
  together: [
    { match: /llama-4-scout/, version: /llama-(\d+)/ },
    { match: /llama-4-maverick/, version: /llama-(\d+)/ },
    { match: /llama-3\.3/, version: /llama-(\d+)\.(\d+)/ },
    { match: /qwen3/, version: /qwen(\d+)/ },
    { match: /deepseek-v3|deepseek-chat/, version: /(?:v|-)(\d+)/ },
  ],
  gemini: [
    { match: /gemini-\d+(\.\d+)?-flash(?![\w-])/, version: /gemini-(\d+)(?:\.(\d+))?/ },
    { match: /gemini-\d+(\.\d+)?-pro(?![\w-])/, version: /gemini-(\d+)(?:\.(\d+))?/ },
    { match: /gemini-\d+(\.\d+)?-flash-lite/, version: /gemini-(\d+)(?:\.(\d+))?/ },
    { match: /gemini-\d+(\.\d+)?(?![\w-])/, version: /gemini-(\d+)(?:\.(\d+))?/ },
  ],
  anthropic: [
    { match: /claude-sonnet-(\d+)(?:-(\d+))?/, version: /claude-sonnet-(\d+)(?:-(\d+))?/ },
    { match: /claude-opus-(\d+)(?:-(\d+))?/, version: /claude-opus-(\d+)(?:-(\d+))?/ },
    { match: /claude-haiku-(\d+)(?:-(\d+))?/, version: /claude-haiku-(\d+)(?:-(\d+))?/ },
  ],
};

function compareVersionTrailsDesc(a: number[], b: number[]): number {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (b[i] ?? -1) - (a[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

function trailFromMatch(m: RegExpMatchArray | null): number[] {
  if (!m) return [0];
  const out: number[] = [];
  for (let i = 1; i < m.length; i++) {
    if (m[i] != null) out.push(Number(m[i]));
  }
  return out.length ? out : [0];
}

export function pickLatestModelFor(
  providerId: string,
  modelIds: string[],
): { model: string | null; family: string | null } {
  const chatIds = modelIds
    .map((id) => (typeof id === "string" ? id.trim() : ""))
    .filter((id) => id.length > 0 && !NON_CHAT_MODEL_ID.test(id.toLowerCase()));
  if (chatIds.length === 0) return { model: null, family: null };
  const families = AUTO_FAMILIES[providerId];
  if (!families) {

    return { model: chatIds[0]!, family: null };
  }
  for (const fam of families) {
    const inFamily = chatIds.filter((id) => fam.match.test(id.toLowerCase()));
    if (inFamily.length === 0) continue;
    const ranked = inFamily
      .map((id) => {
        const low = id.toLowerCase();
        return {
          id,
          v: trailFromMatch(low.match(fam.version)),
          tier: NON_DEFAULT_TIER.test(low) ? -1 : STANDARD_TIER.test(low) ? 1 : 0,
        };
      })
      .sort((a, b) => {
        const byV = compareVersionTrailsDesc(a.v, b.v);
        if (byV !== 0) return byV;
        return b.tier - a.tier;
      });
    return { model: ranked[0]!.id, family: fam.match.source };
  }
  return { model: chatIds[0]!, family: null };
}

export interface AutoModelResolution {

  model: string;
  source: "sdk-default" | "provider-alias" | "listed" | "registry-fallback";

  listedCount: number;

  fromCache: boolean;
}

const AUTO_MODEL_CACHE_KEY = "__aiAutoModelCache";
type CacheHost = typeof globalThis & { [k: string]: unknown };
function autoModelCache(): Map<string, { at: number; res: AutoModelResolution }> {
  const host = globalThis as CacheHost;
  const existing = host[AUTO_MODEL_CACHE_KEY];
  if (existing instanceof Map) {
    return existing as Map<string, { at: number; res: AutoModelResolution }>;
  }
  const fresh = new Map<string, { at: number; res: AutoModelResolution }>();
  host[AUTO_MODEL_CACHE_KEY] = fresh;
  return fresh;
}

export function resetAutoModelCacheForTests(): void {
  delete (globalThis as CacheHost)[AUTO_MODEL_CACHE_KEY];
}

async function readPersistedAutoModel(_providerId: string, _baseUrl: string): Promise<AutoModelResolution | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL_LATEST } });
    if (!row || row.value.trim().length === 0) return null;
    const atRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL_LATEST_AT } });
    const at = atRow != null && /^\d+$/.test(atRow.value.trim()) ? Number(atRow.value.trim()) : 0;
    if (Date.now() - at >= AUTO_MODEL_TTL_MS) return null;
    return { model: row.value.trim(), source: "listed", listedCount: 0, fromCache: true };
  } catch {
    return null;
  }
}

async function persistAutoModel(model: string): Promise<void> {
  try {
    const at = String(Date.now());
    await db.appSetting.upsert({
      where: { key: SETTING_AI_MODEL_LATEST },
      update: { value: model },
      create: { key: SETTING_AI_MODEL_LATEST, value: model },
    });
    await db.appSetting.upsert({
      where: { key: SETTING_AI_MODEL_LATEST_AT },
      update: { value: at },
      create: { key: SETTING_AI_MODEL_LATEST_AT, value: at },
    });
  } catch {
  }
}

export async function resolveAutoModel(
  provider: AiProviderInfo,
  baseUrl: string,
  apiKey: string,
): Promise<AutoModelResolution> {
  const cacheKey = `${provider.id}|${baseUrl}`;
  const cache = autoModelCache();
  if (provider.id === "zai") {
    return { model: "", source: "sdk-default", listedCount: 0, fromCache: false };
  }
  if (provider.id === "openrouter") {
    const alias: AutoModelResolution = { model: "openrouter/auto", source: "provider-alias", listedCount: 0, fromCache: false };
    return alias;
  }
  if (provider.id === "deepseek") {
    return { model: "deepseek-chat", source: "provider-alias", listedCount: 0, fromCache: false };
  }
  if (provider.id === "mistral") {
    return { model: "mistral-large-latest", source: "provider-alias", listedCount: 0, fromCache: false };
  }

  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.at < AUTO_MODEL_TTL_MS) {
    return { ...hit.res, fromCache: true };
  }
  const persisted = await readPersistedAutoModel(provider.id, baseUrl);
  if (persisted != null) {
    cache.set(cacheKey, { at: Date.now(), res: persisted });
    return persisted;
  }

  let res: AutoModelResolution;
  try {
    const url = `${baseUrl.replace(/\/+$/, "")}/models`;
    const r = await httpFetch(url, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      timeoutMs: 10_000,
      noCircuit: true,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const txt = await readBodyBounded(r, 10_000);
    const json = JSON.parse(txt) as { data?: Array<{ id?: unknown; name?: unknown }>; [k: string]: unknown };
    const rows: Array<{ id?: unknown; name?: unknown }> = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json)
        ? (json as unknown as Array<{ id?: unknown; name?: unknown }>)
        : [];
    const ids = rows
      .map((row) =>
        typeof row?.id === "string" ? row.id : typeof row?.name === "string" ? row.name : "",
      )
      .filter((id): id is string => id.length > 0);
    const pick = pickLatestModelFor(provider.id, ids);
    res = pick.model
      ? { model: pick.model, source: "listed", listedCount: ids.length, fromCache: false }
      : { model: provider.defaultModel, source: "registry-fallback", listedCount: ids.length, fromCache: false };
  } catch (err) {
    console.warn(
      `[ai-universal] auto-model listing failed for ${provider.label} (${(err as Error).message.slice(0, 80)}) — using the registry default "${provider.defaultModel || "(none)"}"`,
    );
    res = { model: provider.defaultModel, source: "registry-fallback", listedCount: 0, fromCache: false };
  }

  if (res.source === "listed") {
    cache.set(cacheKey, { at: Date.now(), res });
    await persistAutoModel(res.model);
  }
  return res;
}

export async function resolveAndPersistLatestModel(
  provider: AiProviderInfo,
  baseUrl: string,
  apiKey: string,
): Promise<AutoModelResolution | null> {
  try {
    const res = await resolveAutoModel(provider, baseUrl, apiKey);
    if (res.model.length > 0) {
      await persistAutoModel(res.model);
      return res;
    }
    return res.source === "sdk-default" ? res : null;
  } catch {
    return null;
  }
}

export function normalizeBaseUrl(raw: string): string {
  let url = raw.trim().replace(/\/+$/, "");
  if (!url) return url;
  if (!/^https?:\/\//i.test(url)) {

    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|host\.docker\.internal)(:\d+)?(\/|$)/i.test(url);
    url = `${isLocal ? "http" : "https"}://${url}`;
  }
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.hostname.toLowerCase();
  const hasPath = u.pathname.length > 1;
  const append = (suffix: string) => `${u.origin}${suffix}`;
  if (host.endsWith("z.ai")) return hasPath ? url : append("/api/paas/v4");
  if (host === "openrouter.ai") return hasPath ? url : append("/api/v1");
  if (host === "api.groq.com") return hasPath ? url : append("/openai/v1");
  if (host === "api.together.xyz" || host === "api.mistral.ai" || host === "api.anthropic.com")
    return hasPath ? url : append("/v1");
  if (host === "generativelanguage.googleapis.com")
    return /\/openai/.test(u.pathname) ? url : append("/v1beta/openai");
  if (host === "api.deepseek.com") return url;

  if (host === "api.openai.com") return hasPath ? url : append("/v1");
  if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "host.docker.internal") {
    if ((u.port === "11434" || u.port === "1234" || u.port === "8000") && !hasPath) return append("/v1");
    return url;
  }
  return url;
}

export function detectProvider(baseUrl: string | null | undefined): AiProviderInfo {
  const raw = (baseUrl ?? "").trim();
  if (!raw) return providerById("zai")!;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return providerById("openai-compatible")!;
  }
  const host = u.hostname.toLowerCase();
  if (host.endsWith("z.ai")) return providerById("zai")!;
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) return providerById("openrouter")!;
  if (host === "api.openai.com") return providerById("openai")!;
  if (host === "api.groq.com") return providerById("groq")!;
  if (host === "api.deepseek.com") return providerById("deepseek")!;
  if (host === "api.together.xyz") return providerById("together")!;
  if (host === "api.mistral.ai") return providerById("mistral")!;
  if (host === "generativelanguage.googleapis.com") return providerById("gemini")!;
  if (host === "api.anthropic.com") return providerById("anthropic")!;
  if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "host.docker.internal") {
    if (u.port === "1234") return providerById("lmstudio")!;
    return providerById("ollama")!;
  }
  return providerById("openai-compatible")!;
}

const SETTING_AI_MODEL = "aiModel";
const SETTING_AI_BASE_URL = "aiApiBaseUrl";
const SETTING_AI_MODEL_LATEST = "aiModelLatest";
const SETTING_AI_MODEL_LATEST_AT = "aiModelLatestAt";

interface RawAiConfig {
  baseUrl?: string;
  apiKey?: string;
  [k: string]: unknown;
}

function readConfigFile(file: string): RawAiConfig | null {
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as RawAiConfig;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

function configCandidates(): string[] {

  const override = (process.env.CC_AI_CONFIG_FILE ?? "").trim();
  if (override) return [override];
  if ((process.env.CC_AI_SIMULATE_KEYLESS ?? "").trim() === "1") return [];
  return [
    path.join(process.cwd(), ".z-ai-config"),
    path.join(homedir(), ".z-ai-config"),
    "/etc/.z-ai-config",
  ];
}

interface ResolvedAiConfig {
  baseUrl: string | null;
  apiKey: string | null;
  model: string | null;
  provider: AiProviderInfo;
}

let resolvedCache: { at: number; cfg: ResolvedAiConfig } | null = null;
const RESOLVED_TTL_MS = 15_000;

export function invalidateAiClientCache(): void {
  resolvedCache = null;
}

async function readModelSetting(): Promise<string | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL } });
    return row && row.value.trim().length > 0 ? row.value.trim() : null;
  } catch {
    return null;
  }
}

async function readBaseUrlSetting(): Promise<string | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_BASE_URL } });
    return row && row.value.trim().length > 0 ? row.value.trim() : null;
  } catch {
    return null;
  }
}

async function readApiKeySetting(): Promise<string | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: "aiApiKey" } });
    return row && row.value.trim().length > 0 ? row.value : null;
  } catch {
    return null;
  }
}

export async function resolveAiConfig(): Promise<ResolvedAiConfig> {
  if (resolvedCache && Date.now() - resolvedCache.at < RESOLVED_TTL_MS) return resolvedCache.cfg;
  let baseUrl: string | null = null;
  let apiKey: string | null = null;
  for (const file of configCandidates()) {
    const cfg = readConfigFile(file);
    if (cfg && typeof cfg.apiKey === "string" && cfg.apiKey.length > 0) {
      baseUrl = typeof cfg.baseUrl === "string" && cfg.baseUrl.length > 0 ? cfg.baseUrl : null;
      apiKey = cfg.apiKey;
      break;
    }
  }
  const [model, dbBase, dbKey] = await Promise.all([readModelSetting(), readBaseUrlSetting(), readApiKeySetting()]);

  if (!apiKey && dbKey != null) {
    apiKey = dbKey;
    if (!baseUrl && dbBase) baseUrl = dbBase;
    try {
      const { ensureAiConfigMaterialized } = await import("@/lib/app-settings");
      void ensureAiConfigMaterialized();
    } catch {
    }
  }
  if (!baseUrl && dbBase) baseUrl = dbBase;
  const provider = detectProvider(baseUrl);
  const out: ResolvedAiConfig = { baseUrl, apiKey, model, provider };
  resolvedCache = { at: Date.now(), cfg: out };
  return out;
}

export interface UniversalChatParams {
  messages: Array<{ role?: string; content: string }>;
  temperature?: number;
  maxTokens?: number;
  thinking?: { type: string };
  [k: string]: unknown;
}

export interface UniversalCompletion {
  choices: Array<{ message?: { content?: string; role?: string } }>;
  [k: string]: unknown;
}

export interface WebSearchArgs {
  query: string;
  num?: number;
  recency_days?: number;
  [k: string]: unknown;
}

export interface UniversalClient {
  readonly provider: AiProviderInfo;

  readonly model: string | null;

  readonly modelAuto: boolean;
  readonly baseUrl: string | null;
  chat: {
    completions: {
      create(params: UniversalChatParams): Promise<UniversalCompletion>;
    };
  };
  functions: {
    invoke(name: "web_search", args: WebSearchArgs): Promise<unknown>;
  };
}

export const AI_NOT_CONFIGURED_ERROR =
  "AI not configured — no .z-ai-config found and no key saved in Settings (paste any provider's API key in Settings → AI API key).";

const DDG_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const SEARCH_MIN_GAP_MS = (() => {
  const raw = Number.parseInt((process.env.CC_SEARCH_MIN_GAP_MS ?? "").replace(/_/g, ""), 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : 750;
})();

const searchGapHost = globalThis as typeof globalThis & { __ccSearchLastHitAt?: Map<string, number> };
searchGapHost.__ccSearchLastHitAt ??= new Map<string, number>();

async function searchPace(host: string): Promise<void> {
  if (SEARCH_MIN_GAP_MS <= 0) return;
  const HOST_SEARCH_GAP_MS: Record<string, number> = {
    "news.google.com": 400,
    "html.duckduckgo.com": 2200,
    "lite.duckduckgo.com": 2200,
    "www.mojeek.com": 1200,
    "www.bing.com": 900,
  };
  const gapMs = HOST_SEARCH_GAP_MS[host] ?? SEARCH_MIN_GAP_MS;
  if (gapMs <= 0) return;
  const gapMap = searchGapHost.__ccSearchLastHitAt ?? new Map<string, number>();
  searchGapHost.__ccSearchLastHitAt = gapMap;
  const now = Date.now();
  const last = gapMap.get(host) ?? 0;
  const plannedFireAt = Math.max(last + gapMs, now);
  gapMap.set(host, plannedFireAt);
  const wait = plannedFireAt - now;
  if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, gapMs * 4)));
}

function isCircuitOpenError(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null;
  return e?.name === "HttpCircuitOpenError" || /circuit OPEN/i.test(e?.message ?? "");
}

const ddgClean = (s: string): string =>
  s
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();

function ddgRealUrl(href: string): string | null {
  let url = href.startsWith("//") ? `https:${href}` : href;
  try {
    const u = new URL(url);
    const uddg = u.searchParams.get("uddg");
    if (uddg) url = decodeURIComponent(uddg);
  } catch {
  }
  if (!/^https?:\/\//i.test(url)) return null;
  return url;
}

function ddgDateFilter(recencyDays?: number): string | null {
  if (!recencyDays || recencyDays <= 0) return null;
  if (recencyDays <= 7) return "w";
  if (recencyDays <= 31) return "m";
  if (recencyDays <= 366) return "y";
  return null;
}

export function dedupeSearchHits(hits: SearchHit[]): SearchHit[] {
  const seen = new Set<string>();
  const out: SearchHit[] = [];
  for (const h of hits) {
    const key = h.url || `${h.name}|${h.snippet}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(h);
  }
  return out;
}

export interface SearchHit {
  url: string;
  name: string;
  snippet: string;
  host_name: string;
  date: string;
}

interface SearchEngineSpec {
  id: string;
  host: string;
  build: (q: string, df: string | null) => string;
  parse: (html: string, num: number) => SearchHit[];
  attempts: number;
}

function hitHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

function parseDdgHtml(html: string, num: number): SearchHit[] {
  const anchors = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [
    ...html.matchAll(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/gi),
  ];
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const m of anchors) {
    const url = ddgRealUrl(m[1]);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const idx = hits.length;
    hits.push({
      url,
      name: ddgClean(m[2]).slice(0, 200),
      snippet: idx < snippets.length ? ddgClean(snippets[idx][1]).slice(0, 500) : "",
      host_name: hitHost(url),
      date: "",
    });
    if (hits.length >= num) break;
  }
  return hits;
}

function parseDdgLite(html: string, num: number): SearchHit[] {
  const anchors = [...html.matchAll(/<a[^>]*rel="nofollow"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/class="result-snippet"[^>]*>([\s\S]*?)<\/(?:td|div|span)>/gi)];
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const m of anchors) {
    const url = m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const idx = hits.length;
    hits.push({
      url,
      name: ddgClean(m[2]).slice(0, 200),
      snippet: idx < snippets.length ? ddgClean(snippets[idx][1]).slice(0, 500) : "",
      host_name: hitHost(url),
      date: "",
    });
    if (hits.length >= num) break;
  }
  return hits;
}

function parseMojeek(html: string, num: number): SearchHit[] {
  const blocks = [...html.matchAll(/<li>[\s\S]*?<\/li>/gi)];
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const b of blocks) {
    const a = b[0].match(/<a[^>]*class="ob"[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!a) continue;
    const url = a[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const s = b[0].match(/<p[^>]*class="s"[^>]*>([\s\S]*?)<\/p>/i);
    hits.push({
      url,
      name: ddgClean(a[2]).slice(0, 200),
      snippet: s ? ddgClean(s[1]).slice(0, 500) : "",
      host_name: hitHost(url),
      date: "",
    });
    if (hits.length >= num) break;
  }
  return hits;
}

function parseBing(html: string, num: number): SearchHit[] {
  const blocks = [...html.matchAll(/<li[^>]*class="b_algo"[^>]*>([\s\S]*?)<\/li>/gi)];
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const b of blocks) {
    const a = b[1].match(/<h2[^>]*><a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a><\/h2>/i);
    if (!a) continue;
    const url = a[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const s = b[1].match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    hits.push({
      url,
      name: ddgClean(a[2]).slice(0, 200),
      snippet: s ? ddgClean(s[1]).slice(0, 500) : "",
      host_name: hitHost(url),
      date: "",
    });
    if (hits.length >= num) break;
  }
  return hits;
}

function parseGoogleNewsRssHits(xml: string, num: number): SearchHit[] {
  const items = parseGoogleNewsRss(xml);
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    if (!it.link || seen.has(it.link)) continue;
    seen.add(it.link);
    hits.push({
      url: it.link,
      name: it.title.slice(0, 200),
      snippet: it.source != null ? it.source.slice(0, 500) : "",
      host_name: it.source != null ? it.source.slice(0, 120) : "news.google.com",
      date: it.pubDateKey ?? "",
    });
    if (hits.length >= num) break;
  }
  return hits;
}

const SEARCH_ENGINE_CHAIN: SearchEngineSpec[] = [
  {
    id: "google-news-rss",
    host: "news.google.com",
    attempts: 2,
    build: (q, df) => {
      const when = df === "w" ? " when:7d" : df === "m" ? " when:31d" : df === "y" ? " when:366d" : "";
      return `https://news.google.com/rss/search?q=${encodeURIComponent(q + when)}&hl=en-IN&gl=IN&ceid=IN:en`;
    },
    parse: parseGoogleNewsRssHits,
  },
  {
    id: "ddg-html",
    host: "html.duckduckgo.com",
    attempts: 2,
    build: (q, df) => {
      const params = new URLSearchParams({ q });
      if (df) params.set("df", df);
      return `https://html.duckduckgo.com/html/?${params.toString()}`;
    },
    parse: parseDdgHtml,
  },
  {
    id: "ddg-lite",
    host: "lite.duckduckgo.com",
    attempts: 1,
    build: (q, df) => {
      const params = new URLSearchParams({ q });
      if (df) params.set("df", df);
      return `https://lite.duckduckgo.com/lite/?${params.toString()}`;
    },
    parse: parseDdgLite,
  },
  {
    id: "mojeek",
    host: "www.mojeek.com",
    attempts: 1,
    build: (q) => `https://www.mojeek.com/search?q=${encodeURIComponent(q)}`,
    parse: parseMojeek,
  },
  {
    id: "bing",
    host: "www.bing.com",
    attempts: 1,
    build: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&count=15`,
    parse: parseBing,
  },
];

export async function duckDuckGoSearch(query: string, num = 8, recencyDays?: number): Promise<SearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  const df = ddgDateFilter(recencyDays);
  const failures: string[] = [];
  for (const engine of SEARCH_ENGINE_CHAIN) {
    for (let attempt = 1; attempt <= engine.attempts; attempt++) {
      try {
        await searchPace(engine.host);
        const url = engine.build(q, df);
        const res = await httpFetch(url, {
          headers: { "User-Agent": DDG_UA, Accept: "text/html" },
          timeoutMs: 15_000,
          redirect: "follow",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const html = await readBodyBounded(res, 15_000);
        const hits = engine.parse(html, num);
        if (hits.length) return hits;
        if (attempt === 1 && attempt < engine.attempts) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        failures.push(`${engine.id}: 0 results parsed`);
      } catch (err) {
        if (isCircuitOpenError(err)) {
          failures.push(`${engine.id}: circuit open`);
          break;
        }
        if (attempt < engine.attempts) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        failures.push(`${engine.id}: ${(err as Error).message.slice(0, 90)}`);
      }
    }
  }
  console.error(
    `[ai-universal] web search failed on every engine (${failures.join(" · ")}) (${q.slice(0, 48)}…)`,
  );
  return [];
}

const AI_CHAT_RETRY_BACKOFF_MS = [2_000, 8_000, 20_000];

function isAiRetryableFailure(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null;
  const msg = e?.message ?? "";
  if (e?.name === "HttpCircuitOpenError") return true;
  return /circuit OPEN|HTTP 429|HTTP 5\d\d|too many requests|rate.?limit|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed/i.test(msg);
}

const aiSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function openAiCompatibleChat(
  baseUrl: string,
  apiKey: string,
  model: string,
  params: UniversalChatParams,
): Promise<UniversalCompletion> {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const body: Record<string, unknown> = {
    model,
    messages: params.messages.map((m) => ({ role: m.role ?? "user", content: m.content })),
  };
  if (typeof params.temperature === "number") body.temperature = params.temperature;
  if (typeof params.maxTokens === "number") body.max_tokens = params.maxTokens;

  let lastErr: unknown = null;
  const maxAttempts = AI_CHAT_RETRY_BACKOFF_MS.length + 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      const waitMs = AI_CHAT_RETRY_BACKOFF_MS[attempt - 2]!;
      console.warn(
        `[ai-universal] chat attempt ${attempt - 1}/${maxAttempts} failed (${String((lastErr as Error)?.message ?? lastErr).slice(0, 120)}) — retrying in ${Math.round(waitMs / 1000)}s (the deep read waits, it never skips instantly)`,
      );
      await aiSleep(waitMs);
    }
    try {
      const res = await httpFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "https://local-terminal.app",
          "X-Title": "Indian Equity Research Terminal",
        },
        body: JSON.stringify(body),
        timeoutMs: 120_000,
        noCircuit: true,
      });
      if (!res.ok) {
        const text = (await readBodyBounded(res, 120_000).catch(() => "")).slice(0, 300);
        const err = new Error(`AI provider HTTP ${res.status} from ${url}: ${text}`);
        const retryable = res.status === 429 || res.status >= 500;
        if (retryable && attempt < maxAttempts) {
          lastErr = err;
          continue;
        }
        if (retryable) {
          lastErr = err;
          break;
        }
        throw err;
      }
      const txt = await readBodyBounded(res, 120_000);
      return JSON.parse(txt) as UniversalCompletion;
    } catch (err) {
      if (err instanceof Error && /AI provider HTTP/.test(err.message)) throw err;
      if (isAiRetryableFailure(err) && attempt < maxAttempts) {
        lastErr = err;
        continue;
      }
      throw err;
    }
  }
  const msg = lastErr instanceof Error ? lastErr.message : String(lastErr ?? "unknown AI failure");
  if (/429|too many|rate.?limit/i.test(msg)) markAiLayerDead(`chat rate-limited after ${maxAttempts} attempt(s): ${msg.slice(0, 100)}`);
  throw lastErr ?? new Error("AI provider failed after retries");
}

export async function aiClient(): Promise<UniversalClient> {
  const cfg = await resolveAiConfig();
  const provider = cfg.provider;

  if (!cfg.apiKey) {
    throw new Error(AI_NOT_CONFIGURED_ERROR);
  }

  const rawModel = (cfg.model ?? "").trim();
  const autoModel = isAutoModelValue(rawModel);

  if (provider.id === "zai") {
    const sdk = await ZAI.create();

    const SDK_TIMEOUT_MS = 120_000;
    const withSdkTimeout = <T>(p: Promise<T>, label: string): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer: ReturnType<typeof setTimeout> = setTimeout(
          () => reject(new Error(`${label} timed out after ${SDK_TIMEOUT_MS / 1000}s — no response from the AI service (call abandoned so the sweep cannot hang)`)),
          SDK_TIMEOUT_MS,
        );
        if (typeof timer === "object" && timer != null && "unref" in timer) {
          (timer as { unref(): void }).unref();
        }
        p.then(
          (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          (e) => {
            clearTimeout(timer);
            reject(e);
          },
        );
      });
    return {
      provider,
      model: autoModel ? null : rawModel,
      modelAuto: autoModel,
      baseUrl: cfg.baseUrl,
      chat: {
        completions: {
          create: async (params: UniversalChatParams) =>
            withSdkTimeout(

              sdk.chat.completions.create({
                ...(autoModel ? {} : { model: rawModel }),
                ...params,
              } as Parameters<typeof sdk.chat.completions.create>[0]),
              "Z.AI chat completion",
            ) as Promise<UniversalCompletion>,
        },
      },
      functions: {

        invoke: async (name: "web_search", args: WebSearchArgs) => {
          try {
            return await withSdkTimeout(sdk.functions.invoke(name, args), "Z.AI web_search");
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err ?? "");
            console.warn(
              `[ai-universal] native web_search failed (${msg.slice(0, 80)}) — falling back to DuckDuckGo`,
            );
            const hits = await duckDuckGoSearch(
              String(args.query ?? ""),
              typeof args.num === "number" ? args.num : 8,
              args.recency_days,
            );
            return hits;
          }
        },
      },
    };
  }

  const baseUrl = normalizeBaseUrl(cfg.baseUrl ?? provider.defaultBaseUrl);

  let model: string;
  if (autoModel) {
    const res = await resolveAutoModel(provider, baseUrl, cfg.apiKey!);
    model = res.model;
  } else {
    model = rawModel;
  }
  if (!baseUrl || !model) {
    throw new Error(
      `OpenAI-compatible provider needs a base URL and a model — set both in Settings (provider: ${provider.label}).`,
    );
  }
  return {
    provider,
    model,
    modelAuto: autoModel,
    baseUrl,
    chat: {
      completions: {
        create: (params: UniversalChatParams) => openAiCompatibleChat(baseUrl, cfg.apiKey!, model, params),
      },
    },
    functions: {
      invoke: async (name: "web_search", args: WebSearchArgs) => {
        if (name !== "web_search")
          throw new Error(`function ${String(name)} is not available on provider ${provider.label}`);
        return duckDuckGoSearch(String(args.query ?? ""), typeof args.num === "number" ? args.num : 8, args.recency_days);
      },
    },
  };
}

const searchSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function isAiNotConfigured(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /configuration file not found|\.z-ai-config|zai-config|AI not configured/i.test(msg);
}

export const AI_LAYER_DEAD_COOLDOWN_MS = 10 * 60_000;

export interface AiLayerDeadInfo {
  dead: boolean;
  untilMs: number;
  armedAt: number;
  reason: string | null;
  cooldownMsLeft: number;
}

interface AiLayerDeadMemo {
  untilMs: number;
  reason: string | null;
  armedAt: number;
}
const AI_LAYER_DEAD_KEY = "__aiLayerDeadMemo";
type MemoHost = typeof globalThis & { [k: string]: unknown };

function readAiLayerDeadMemo(): AiLayerDeadMemo | undefined {
  return (globalThis as MemoHost)[AI_LAYER_DEAD_KEY] as AiLayerDeadMemo | undefined;
}

export function markAiLayerDead(reason: string): void {
  const existing = readAiLayerDeadMemo();
  const alreadyOpen = existing != null && Date.now() < existing.untilMs;
  (globalThis as MemoHost)[AI_LAYER_DEAD_KEY] = {
    untilMs: Date.now() + AI_LAYER_DEAD_COOLDOWN_MS,
    reason: reason.slice(0, 160),
    armedAt: Date.now(),
  };
  if (!alreadyOpen) {
    console.warn(
      `[ai-universal] AI layer circuit breaker OPEN — the provider is hard rate-limited (${reason.slice(0, 160)}); AI legs that consult the memo skip for ${Math.round(AI_LAYER_DEAD_COOLDOWN_MS / 60000)}m, then one probe re-opens it`,
    );
  }
}

export function aiLayerDeadInfo(nowMs: number = Date.now()): AiLayerDeadInfo {
  const m = readAiLayerDeadMemo();
  const dead = m != null && nowMs < m.untilMs;
  return {
    dead,
    untilMs: m?.untilMs ?? 0,
    armedAt: m?.armedAt ?? 0,
    reason: m?.reason ?? null,
    cooldownMsLeft: dead ? Math.max(0, m.untilMs - nowMs) : 0,
  };
}

export function resetAiLayerDeadForTests(): void {
  delete (globalThis as MemoHost)[AI_LAYER_DEAD_KEY];
}

export async function sdkWebSearch(
  query: string,
  num = 8,
  recencyDays?: number,
  opts?: { tag?: string; propagateNotConfigured?: boolean; backoffMs?: number },
): Promise<SearchHit[]> {
  const args: { query: string; num: number; recency_days?: number } = { query, num };
  if (recencyDays) args.recency_days = recencyDays;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const client = await aiClient();
      const res = (await client.functions.invoke("web_search", args)) as SearchHit[];
      return Array.isArray(res) ? res : [];
    } catch (err) {
      const msg = (err as Error).message ?? "";
      if (isAiNotConfigured(err)) {
        if (opts?.propagateNotConfigured) throw err;

        if (process.env.CC_TEST_RUNNER !== "1") {
          console.warn(
            `${opts?.tag ?? "[web-search]"} web_search KEYLESS — no AI key configured; DuckDuckGo carries this search leg (LLM legs will use their regex/rule-based fallbacks)`,
          );
          try {
            return await duckDuckGoSearch(query, num, recencyDays);
          } catch {
            return [];
          }
        }
        console.warn(`${opts?.tag ?? "[web-search]"} web_search skipped — AI not configured (paste any provider's key in Settings → AI API key)`);
        return [];
      }
      const is429 = msg.includes("429") || /too many/i.test(msg);
      if (attempt < 3 && is429) {

        await searchSleep((opts?.backoffMs != null && opts.backoffMs >= 0 ? opts.backoffMs : 2500) * attempt);
        continue;
      }
      console.error(
        `${opts?.tag ?? "[web-search]"} web_search failed (${query.slice(0, 40)}…):`,
        msg.slice(0, 120),
      );

      if (is429) markAiLayerDead(`web_search 429 after ${attempt} attempt(s): ${msg.slice(0, 100)}`);

      if (process.env.CC_TEST_RUNNER !== "1") {
        try {
          const carried = await duckDuckGoSearch(query, num, recencyDays);
          if (carried.length > 0) {
            console.warn(
              `${opts?.tag ?? "[web-search]"} z-ai web_search unavailable (${is429 ? "429 rate-limited" : "hard failure"}) — DuckDuckGo chain carried this leg (${carried.length} hit(s) for "${query.slice(0, 48)}…")`,
            );
            return carried;
          }
        } catch {
        }
      }
      return [];
    }
  }
  return [];
}
