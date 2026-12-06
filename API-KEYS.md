# API Keys — AI-Only Doc (AGENTS R26)

Max ONE key needed: an AI key from any provider. ALL market data = keyless free public sources. Zero keys = fully working terminal (honest "AI not configured" notes + keyless deterministic lanes).

## 1. The one AI key — 14 functions

Gateway: `src/lib/ai/universal.ts` (one key powers all). Paste in Settings → AI API key (or `.z-ai-config`). Key stays local; sent only to the chosen provider.

| # | Function | AI does | Keyless behavior |
|---|---|---|---|
| 1 | Deep research (dossier) | report/transcript → plain-English sections | dossier builds from stored numbers; AI sections show honest note |
| 2 | Company intelligence | web-search news/filings → briefing | honest note |
| 3 | News sentiment | score stored news items | scores show "AI not configured" |
| 4 | Order tracker | extract value/client/date | regex fallback (simple orders) |
| 5 | Insider/SAST tracker | extract person/role/shares/type | regex fallback |
| 6 | IPO tracker | extract size/dates | regex fallback + deterministic lanes |
| 7 | Corporate actions tracker | extract action details | regex fallback |
| 8 | MF holdings parse | parse unstructured fund sites | structured sites (Groww etc.) still fill |
| 9 | Analyst estimates +2y/+3y | web-search consensus years | Yahoo's own years only |
| 10 | Credit rating watch | web-search rating actions | deterministic mirror from RatingActionRow |
| 11 | Lender metrics | web-search bank/NBFC cells | screener-parsed cells only |
| 12 | Market-flow fallback | read moneycontrol page | direct fetch tried first |
| 13 | Ask in English (NL screen) | LLM → screener filters | rule-based interpreter (labelled "fallback") |
| 14 | Settings key test | verify key+provider | — |

## 2. Providers (presets in Settings; links + step guides in-app + pinned by test)

| Provider | Key page | Note |
|---|---|---|
| Z.AI (GLM) | z.ai/manage-apikey/apikey-overview | default preset; native web search |
| OpenRouter | openrouter.ai/settings/keys | one key → many models |
| OpenAI | platform.openai.com/api-keys | |
| Groq | console.groq.com/keys | free tier |
| DeepSeek | platform.deepseek.com/api_keys | cheapest heavy use |
| Together AI | api.together.ai/settings/api-keys | |
| Mistral AI | console.mistral.ai/api-keys | |
| Google Gemini | aistudio.google.com/app/apikey | free tier |
| Anthropic | console.anthropic.com/settings/keys | prepaid |
| Ollama (local) | ollama.com/download | no key; offline; no web search |
| LM Studio (local) | lmstudio.ai | no key; offline |
| custom endpoint | provider | OpenAI-compatible baseUrl |

Web search: Z.AI native; all others → keyless DuckDuckGo fallback. Model field empty/`auto` = provider's current latest (live-resolved, re-checked hourly). Windows recommendation: Z.AI or OpenRouter (native/robust search); Ollama/LM Studio = zero cost offline.

Config file override: `CC_AI_CONFIG_FILE` env var points `src/lib/ai/universal.ts` at an explicit config path (else SDK lookup: app folder `.z-ai-config` → `~/.z-ai-config` → /etc).

## 3. Market data — keyless

screener.in (11y fundamentals) · Yahoo (prices/balances/estimates/NIFTY benchmark) · Google Finance (quote tier-3) · tickertape/Yahoo (universe) · AMFI (MF master+NAV) · MFAPI (NAV history) · Groww (fund holdings) · Moneycontrol+public (FII/DII, macro: G-sec/repo/CPI/Brent/USD-INR) · Moneycontrol RSS + exchange filings (news/announcements). Two-source crosscheck rule applies to all (R9). Daily briefing lives in-app (Portfolio → Daily briefing); no delivery credentials exist.
