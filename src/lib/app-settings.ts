import { db } from "@/lib/db";
import { existsSync, readFileSync, rmSync, chmodSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { detectProvider, normalizeBaseUrl, invalidateAiClientCache, isAutoModelValue, resolveAndPersistLatestModel, type AiProviderInfo } from "@/lib/ai/universal";

const SETTING_AI_API_KEY = "aiApiKey";
export const SETTING_AI_BASE_URL = "aiApiBaseUrl";
export const SETTING_AI_MODEL = "aiModel";
const SETTING_AI_MODEL_LATEST = "aiModelLatest";
const SETTING_AI_MODEL_LATEST_AT = "aiModelLatestAt";
const SETTING_TOUR_COMPLETED_AT = "tourCompletedAt";

function projectConfigPath(): string {
  return path.join(process.cwd(), ".z-ai-config");
}

function activeConfigPath(): string {
  return process.env.NODE_ENV === "production" ? path.join(homedir(), ".z-ai-config") : projectConfigPath();
}

function configCandidates(): Array<{ source: "project" | "home" | "system"; file: string }> {
  return [
    { source: "project", file: projectConfigPath() },
    { source: "home", file: path.join(homedir(), ".z-ai-config") },
    { source: "system", file: "/etc/.z-ai-config" },
  ];
}

export interface AiConfigStatus {

  configured: boolean;

  source: "project" | "home" | "system" | "app" | null;
  baseUrl: string | null;

  maskedKey: string | null;

  savedInApp: boolean;

  provider: { id: string; label: string; defaultModel: string; webSearch: string; hint: string; keyUrl: string | null; keyGuide: string[] } | null;

  model: string | null;

  modelAuto: boolean;

  modelLatest: string | null;

  modelLatestAt: string | null;
}

interface RawConfig {
  baseUrl?: string;
  apiKey?: string;
  [k: string]: unknown;
}

function readConfigFile(file: string): RawConfig | null {
  try {
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, "utf-8")) as RawConfig;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

function maskKey(key: string): string {
  if (key.length <= 4) return "****";
  return `…${key.slice(-4)}`;
}

export async function getAiConfigStatus(): Promise<AiConfigStatus> {
  let active: { source: AiConfigStatus["source"]; cfg: RawConfig } | null = null;
  for (const c of configCandidates()) {
    const cfg = readConfigFile(c.file);
    if (cfg && typeof cfg.apiKey === "string" && cfg.apiKey.length > 0) {
      active = { source: c.source, cfg };
      break;
    }
  }

  let savedInApp = false;
  let model: string | null = null;
  let dbKey: string | null = null;
  let dbBaseUrl: string | null = null;
  let modelLatest: string | null = null;
  let modelLatestAt: string | null = null;
  try {
    const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_API_KEY } });
    dbKey = row && row.value.length > 0 ? row.value : null;
    savedInApp = dbKey != null;
    const modelRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL } });
    model = modelRow && modelRow.value.trim().length > 0 ? modelRow.value.trim() : null;
    const baseRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_BASE_URL } });
    dbBaseUrl = baseRow && baseRow.value.trim().length > 0 ? baseRow.value.trim() : null;
    const latestRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL_LATEST } });
    modelLatest = latestRow && latestRow.value.trim().length > 0 ? latestRow.value.trim() : null;
    const latestAtRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL_LATEST_AT } });
    if (latestAtRow && /^\d+$/.test(latestAtRow.value.trim())) {
      modelLatestAt = new Date(Number(latestAtRow.value.trim())).toISOString();
    }
  } catch {
  }

  if (!active && dbKey != null) {
    const url = dbBaseUrl ?? "https://api.z.ai/v1";
    const provDb: AiProviderInfo = detectProvider(url);
    return {
      configured: true,
      source: "app",
      baseUrl: url,
      maskedKey: maskKey(dbKey),
      savedInApp,
      provider: {
        id: provDb.id,
        label: provDb.label,
        defaultModel: provDb.defaultModel,
        webSearch: provDb.webSearch,
        hint: provDb.hint,
        keyUrl: provDb.keyUrl,
        keyGuide: provDb.keyGuide,
      },
      model,
      modelAuto: isAutoModelValue(model),
      modelLatest,
      modelLatestAt,
    };
  }
  if (!active) {
    return { configured: false, source: null, baseUrl: null, maskedKey: null, savedInApp, provider: null, model, modelAuto: isAutoModelValue(model), modelLatest, modelLatestAt };
  }
  const prov: AiProviderInfo = detectProvider(
    typeof active.cfg.baseUrl === "string" && active.cfg.baseUrl.length > 0 ? active.cfg.baseUrl : null,
  );
  return {
    configured: true,
    source: active.source,
    baseUrl: typeof active.cfg.baseUrl === "string" && active.cfg.baseUrl.length > 0 ? active.cfg.baseUrl : null,
    maskedKey: maskKey(active.cfg.apiKey as string),
    savedInApp,
    provider: {
      id: prov.id,
      label: prov.label,
      defaultModel: prov.defaultModel,
      webSearch: prov.webSearch,
      hint: prov.hint,
      keyUrl: prov.keyUrl,
      keyGuide: prov.keyGuide,
    },
    model,
    modelAuto: isAutoModelValue(model),
    modelLatest,
    modelLatestAt,
  };
}

export interface SaveAiResult {
  ok: boolean;
  error: string | null;

  wrote: string;
}

export async function saveAiConfig(
  baseUrl: string | null,
  apiKey: string,
  model?: string | null,
): Promise<SaveAiResult> {
  const key = apiKey.trim();
  if (key.length < 8) {
    return { ok: false, error: "API key looks too short — paste the full key.", wrote: "" };
  }

  let url = (baseUrl ?? "").trim();
  if (!url) {
    const existing = readConfigFile(activeConfigPath());
    if (existing?.baseUrl) url = existing.baseUrl;
  }
  if (!url) {
    try {
      const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_BASE_URL } });
      if (row) url = row.value;
    } catch {
    }
  }
  if (!url) url = "https://api.z.ai/v1";
  url = normalizeBaseUrl(url);

  let mdl = (model ?? "").trim();
  if (!mdl && model === undefined) {
    try {
      const row = await db.appSetting.findUnique({ where: { key: SETTING_AI_MODEL } });
      if (row) mdl = row.value.trim();
    } catch {
    }
  }

  await db.$transaction([
    db.appSetting.upsert({
      where: { key: SETTING_AI_API_KEY },
      update: { value: key },
      create: { key: SETTING_AI_API_KEY, value: key },
    }),
    db.appSetting.upsert({
      where: { key: SETTING_AI_BASE_URL },
      update: { value: url },
      create: { key: SETTING_AI_BASE_URL, value: url },
    }),
    db.appSetting.upsert({
      where: { key: SETTING_AI_MODEL },
      update: { value: mdl },
      create: { key: SETTING_AI_MODEL, value: mdl },
    }),
  ]);

  await writeFile(activeConfigPath(), JSON.stringify({ baseUrl: url, apiKey: key }, null, 2), { encoding: "utf-8", mode: 0o600 });
  try {
    chmodSync(activeConfigPath(), 0o600);
  } catch {
  }

  const prov = detectProvider(url);
  invalidateAiClientCache();

  const autoMode = isAutoModelValue(mdl);
  let latestNote = "";
  if (autoMode) {
    try {
      const res = await resolveAndPersistLatestModel(prov, url, key);
      if (res != null && res.model.length > 0) {
        latestNote = `, latest model discovered and saved: ${res.model}`;
      } else if (res != null) {
        latestNote = ", the provider picks its current model on every call (SDK default)";
      }
    } catch {
    }
  }
  return {
    ok: true,
    error: null,
    wrote:
      `Saved — ${prov.label} (${url})` +
      (autoMode
        ? `, default model auto — always the provider's latest/current${latestNote}`
        : `, model ${mdl}`),
  };
}

export async function clearAiConfig(confirm: string | null | undefined): Promise<SaveAiResult> {
  if (confirm !== "DELETE") {
    return {
      ok: false,
      error: "the saved key is protected — deleting it is deliberate: send confirm \"DELETE\" (typed by the owner) to remove it permanently",
      wrote: "",
    };
  }
  await db.appSetting.deleteMany({
    where: { key: { in: [SETTING_AI_API_KEY, SETTING_AI_BASE_URL, SETTING_AI_MODEL, SETTING_AI_MODEL_LATEST, SETTING_AI_MODEL_LATEST_AT] } },
  });
  let failed: string | null = null;
  for (const file of [activeConfigPath(), projectConfigPath()]) {
    if (!existsSync(file)) continue;
    try {
      rmSync(file);
    } catch (err) {
      if (!failed) failed = `Could not delete ${file}: ${(err as Error).message}`;
    }
  }
  invalidateAiClientCache();
  if (failed) return { ok: false, error: failed, wrote: "" };
  return { ok: true, error: null, wrote: "Cleared — the saved key was deliberately removed (system config, if any, remains)." };
}

export async function getTourState(): Promise<{ completedAt: string | null }> {
  const row = await db.appSetting.findUnique({ where: { key: SETTING_TOUR_COMPLETED_AT } });
  return { completedAt: row && row.value.trim().length > 0 ? row.value : null };
}

export async function completeTour(): Promise<{ completedAt: string }> {
  const at = new Date().toISOString();
  await db.appSetting.upsert({
    where: { key: SETTING_TOUR_COMPLETED_AT },
    update: { value: at },
    create: { key: SETTING_TOUR_COMPLETED_AT, value: at },
  });
  return { completedAt: at };
}

export async function clearTour(): Promise<{ completedAt: null }> {
  await db.appSetting.upsert({
    where: { key: SETTING_TOUR_COMPLETED_AT },
    update: { value: "" },
    create: { key: SETTING_TOUR_COMPLETED_AT, value: "" },
  });
  return { completedAt: null };
}

export async function ensureAiConfigMaterialized(): Promise<void> {
  try {
    const keyRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_API_KEY } });
    if (!keyRow || keyRow.value.length === 0) return;
    const target = activeConfigPath();
    if (existsSync(target)) return;
    const urlRow = await db.appSetting.findUnique({ where: { key: SETTING_AI_BASE_URL } });
    const url = urlRow?.value ?? "https://api.z.ai/v1";
    await writeFile(target, JSON.stringify({ baseUrl: url, apiKey: keyRow.value }, null, 2), { encoding: "utf-8", mode: 0o600 });
    try {
      chmodSync(target, 0o600);
    } catch {
    }
    console.log(`[app-settings] re-materialised .z-ai-config from the saved API key at ${target}`);
  } catch (err) {
    console.error("[app-settings] ensureAiConfigMaterialized failed:", (err as Error).message);
  }
}

export interface StorageStats {
  dbFile: string;
  companies: number;
  liveStocks: number;
  researchResults: number;
  mutualFunds: number;
  fundNavPoints: number;
  orderWins: number;
  announcements: number;
  deepResearchRows: number;
  ipoEvents: number;
  lastResearchDay: string | null;
  lastDeepResearchAt: string | null;
}

export async function getStorageStats(): Promise<StorageStats> {
  const [
    companies,
    liveStocks,
    researchResults,
    mutualFunds,
    fundNavPoints,
    orderWins,
    announcements,
    deepResearchRows,
    ipoEvents,
    lastDay,
    lastDeep,
  ] = await Promise.all([
    db.company.count(),
    db.liveStock.count(),
    db.researchResult.count(),
    db.mutualFund.count(),
    db.fundNavPoint.count(),
    db.orderWin.count(),
    db.announcement.count(),
    db.deepResearchRow.count(),
    db.ipoEvent.count(),
    db.researchDay.findFirst({ orderBy: { startedAt: "desc" }, select: { dateKey: true } }),
    db.deepResearchRow.findFirst({ orderBy: { refreshedAt: "desc" }, select: { refreshedAt: true } }),
  ]);
  return {
    dbFile: "db/custom.db (SQLite — local, survives restarts; opening the app never re-fetches)",
    companies,
    liveStocks,
    researchResults,
    mutualFunds,
    fundNavPoints,
    orderWins,
    announcements,
    deepResearchRows,
    ipoEvents,
    lastResearchDay: lastDay?.dateKey ?? null,
    lastDeepResearchAt: lastDeep?.refreshedAt?.toISOString() ?? null,
  };
}
