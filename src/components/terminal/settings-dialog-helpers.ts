import { DATA_SOURCE_DIRECTORY, DATA_SOURCE_DIRECTORY_COUNT, dataSourceDirectoryByCategory, dataSourceActiveCount, type DirectoryIntegration } from "@/lib/market-data/data-source-directory";
import { sourcePriorityView, type ChainEntry } from "@/lib/market-data/source-priority";

const PLAIN_AREAS: Record<string, string> = {
  "api-health": "Functions working",
  "data-completeness": "Data status",
  "fetch-reliability": "Fetch reliability",
  "website-integration": "Websites wired",
  "engine-automation": "Automatic engines",
  "test-sync": "Tests",
  "feature-gap": "Feature ideas",
};

const INTEGRATION_LABELS: Record<DirectoryIntegration, string> = {
  "LIVE-FETCH": "live fetch",
  "SEARCH-ANGLE": "search angle",
  "AI-SOURCED": "AI-sourced",
  DOCUMENTED: "documented",
};
const INTEGRATION_TONES: Record<DirectoryIntegration, string> = {
  "LIVE-FETCH": "text-emerald-700 border-emerald-500/40 bg-emerald-500/10 dark:text-emerald-300",
  "SEARCH-ANGLE": "text-teal-700 border-teal-500/40 bg-teal-500/10 dark:text-teal-300",
  "AI-SOURCED": "text-amber-700 border-amber-500/40 bg-amber-500/10 dark:text-amber-300",
  DOCUMENTED: "text-term-subtle border-term-border-strong bg-term-inset",
};
const DIRECTORY = {
  total: DATA_SOURCE_DIRECTORY_COUNT,
  categories: dataSourceDirectoryByCategory(),
  active: dataSourceActiveCount(),
  sources: DATA_SOURCE_DIRECTORY,
};

const PRIORITY = sourcePriorityView();
const ROLE_LABELS: Record<ChainEntry["role"], string> = {
  primary: "primary",
  fallback: "fallback",
  "live-leg": "live leg",
  "search-angle": "search angle",
  "ai-transport": "AI layer",
  reference: "reference",
};
const ROLE_TONES: Record<ChainEntry["role"], string> = {
  primary: "text-emerald-700 border-emerald-500/40 bg-emerald-500/10 dark:text-emerald-300",
  fallback: "text-teal-700 border-teal-500/40 bg-teal-500/10 dark:text-teal-300",
  "live-leg": "text-amber-700 border-amber-500/40 bg-amber-500/10 dark:text-amber-300",
  "search-angle": "text-violet-700 border-violet-500/40 bg-violet-500/10 dark:text-violet-300",
  "ai-transport": "text-rose-700 border-rose-500/40 bg-rose-500/10 dark:text-rose-300",
  reference: "text-term-subtle border-term-border-strong bg-term-inset",
};
const LIVE_TONE: Record<ChainEntry["liveGrade"], string> = {
  A: "text-emerald-600 dark:text-emerald-400",
  B: "text-teal-600 dark:text-teal-400",
  C: "text-amber-600 dark:text-amber-400",
  D: "text-term-faint",
};

const PROVIDER_PRESETS: Array<{ id: string; label: string; baseUrl: string; model: string; local?: boolean; keyUrl: string | null; keyGuide: string[] }> = [
  {
    id: "zai", label: "Z.AI (GLM) — native web search", baseUrl: "https://api.z.ai/v1", model: "auto",
    keyUrl: "https://z.ai/manage-apikey/apikey-overview",
    keyGuide: [
      "Sign up / log in at z.ai (email or Google account).",
      "Open the API keys page: z.ai → your avatar (top right) → API Keys.",
      "Press \"Create API Key\", give it any name, copy the key shown (it is shown only once).",
      "Optional: add credits under Billing/Credits so the key can spend.",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "openrouter", label: "OpenRouter — one key, many models", baseUrl: "https://openrouter.ai/api/v1", model: "auto",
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
    id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "auto",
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
    id: "groq", label: "Groq — fastest", baseUrl: "https://api.groq.com/openai/v1", model: "auto",
    keyUrl: "https://console.groq.com/keys",
    keyGuide: [
      "Sign up / log in at console.groq.com (free — no card needed).",
      "Open API Keys (console.groq.com/keys) → \"Create API Key\".",
      "Copy the key (gsk_…).",
      "Paste the key above → Save key. Free daily limits apply.",
    ],
  },
  {
    id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "auto",
    keyUrl: "https://platform.deepseek.com/api_keys",
    keyGuide: [
      "Sign up / log in at platform.deepseek.com.",
      "Top up a small amount under Billing (about $2 lasts a long time at DeepSeek prices).",
      "Open API Keys (platform.deepseek.com/api_keys) → \"Create API key\".",
      "Copy the key (sk-…) and paste it above → Save key.",
    ],
  },
  {
    id: "together", label: "Together AI", baseUrl: "https://api.together.xyz/v1", model: "auto",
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
    id: "mistral", label: "Mistral AI", baseUrl: "https://api.mistral.ai/v1", model: "auto",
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
    id: "gemini", label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "auto",
    keyUrl: "https://aistudio.google.com/app/apikey",
    keyGuide: [
      "Open aistudio.google.com/app/apikey and sign in with any Google account.",
      "Press \"Get API key\" / \"Create API key\" (free tier — no card needed).",
      "Copy the key (AIza…).",
      "Paste the key above → Save key.",
    ],
  },
  {
    id: "anthropic", label: "Anthropic (Claude)", baseUrl: "https://api.anthropic.com/v1", model: "auto",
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
    id: "ollama", label: "Ollama — local, offline (no key)", baseUrl: "http://localhost:11434/v1", model: "auto", local: true,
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
    id: "lmstudio", label: "LM Studio — local, offline (no key)", baseUrl: "http://localhost:1234/v1", model: "auto", local: true,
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
    id: "custom", label: "Custom OpenAI-compatible endpoint", baseUrl: "", model: "",
    keyUrl: null,
    keyGuide: [
      "This preset is for any provider that speaks the OpenAI /chat/completions protocol (vLLM, llama.cpp, gateways, proxies…).",
      "Find your provider's base URL (it usually ends in /v1) and paste it in Base URL above.",
      "Get the key from that provider's own dashboard/console (or paste a placeholder if it needs none).",
      "Paste the key above → Save key → Test.",
    ],
  },
];

const FETCH_EVENT = "cc-settings-changed";

function broadcastChange(autoFetch?: boolean) {
  window.dispatchEvent(new CustomEvent(FETCH_EVENT, { detail: { autoFetch } }));
}

export { PLAIN_AREAS, INTEGRATION_LABELS, INTEGRATION_TONES, DIRECTORY, PRIORITY, ROLE_LABELS, ROLE_TONES, LIVE_TONE, PROVIDER_PRESETS, FETCH_EVENT, broadcastChange };
