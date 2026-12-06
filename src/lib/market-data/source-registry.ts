import { db } from "@/lib/db";
import type { DataSourceFlag as DbDataSourceFlag } from "@prisma/client";

export const MF_DEEP_FIELDS = [
  "aumCr",
  "expenseRatioPct",
  "portfolioTurnoverPct",
  "return1yPct",
  "return3yCagrPct",
  "return5yCagrPct",
  "returnSiP5yXirrPct",
  "riskLevel",
  "fundManager",
  "inceptionDateKey",
  "holdings",
] as const;

const MF_MASTER_FIELDS = ["nav", "navDate", "category", "fundHouse"] as const;

export const STOCK_FIELDS = [
  "quote",
  "profile",
  "fundamentals",
  "shareholding",
  "news",
  "deepDossier",
] as const;

export type MfDeepField = (typeof MF_DEEP_FIELDS)[number];
export type StockField = (typeof STOCK_FIELDS)[number];
export type EntityKind = "mf" | "stock";

export interface SourceInfo {

  id: string;

  label: string;

  site: string;

  priority: number;

  fields: readonly string[];

  structured: boolean;
}

export const MF_SOURCE_CATALOG: readonly SourceInfo[] = [
  {
    id: "amfi",
    label: "AMFI India",
    site: "amfiindia.com",
    priority: 0,
    fields: MF_MASTER_FIELDS,
    structured: true,
  },
  {
    id: "mfapi-in",
    label: "MFAPI.in",
    site: "api.mfapi.in",
    priority: 1,
    fields: MF_MASTER_FIELDS,
    structured: true,
  },
  {
    id: "groww",
    label: "Groww",
    site: "groww.in",
    priority: 2,
    fields: [...MF_DEEP_FIELDS],
    structured: true,
  },
  {
    id: "tickertape-mf",
    label: "Tickertape",
    site: "tickertape.in",
    priority: 3,
    fields: [...MF_DEEP_FIELDS],
    structured: true,
  },
  {
    id: "et-money",
    label: "Economic Times (ET Money)",
    site: "economictimes.indiatimes.com",
    priority: 4,
    fields: [...MF_DEEP_FIELDS],
    structured: true,
  },
  {
    id: "advisorkhoj",
    label: "Advisorkhoj",
    site: "advisorkhoj.com",
    priority: 5,
    fields: [...MF_DEEP_FIELDS],
    structured: true,
  },
  {
    id: "paisabazaar-mf",
    label: "Paisabazaar",
    site: "paisabazaar.com",
    priority: 6,
    fields: [...MF_DEEP_FIELDS],
    structured: true,
  },
  {
    id: "ai-web",
    label: "AI web search",
    site: "(provider web_search)",
    priority: 90,
    fields: [...MF_DEEP_FIELDS],
    structured: false,
  },
];

export const STOCK_SOURCE_CATALOG: readonly SourceInfo[] = [
  {
    id: "screener-in",
    label: "Screener.in",
    site: "screener.in",
    priority: 1,
    fields: ["fundamentals", "shareholding", "profile"],
    structured: true,
  },
  {
    id: "yahoo",
    label: "Yahoo Finance",
    site: "finance.yahoo.com",
    priority: 2,
    fields: ["quote", "profile", "fundamentals"],
    structured: true,
  },
  {
    id: "tradingview",
    label: "TradingView India",
    site: "in.tradingview.com",
    priority: 3,
    fields: ["quote"],
    structured: true,
  },
  {
    id: "google-finance",
    label: "Google Finance",
    site: "google.com/finance",
    priority: 4,
    fields: ["quote"],
    structured: true,
  },
  {
    id: "tickertape",
    label: "Tickertape",
    site: "tickertape.in",
    priority: 5,
    fields: ["quote", "profile"],
    structured: true,
  },
  {
    id: "groww-stock",
    label: "Groww",
    site: "groww.in",
    priority: 6,
    fields: ["quote", "profile"],
    structured: true,
  },
  {
    id: "et-markets",
    label: "Economic Times Markets",
    site: "economictimes.indiatimes.com",
    priority: 8,
    fields: ["quote", "news"],
    structured: true,
  },
  {
    id: "bse-india",
    label: "BSE India",
    site: "bseindia.com",
    priority: 9,
    fields: ["quote"],
    structured: true,
  },
  {
    id: "nse-india",
    label: "NSE India",
    site: "nseindia.com",
    priority: 10,
    fields: ["quote"],
    structured: true,
  },
  {
    id: "ai-web",
    label: "AI web search",
    site: "(provider web_search)",
    priority: 90,
    fields: ["deepDossier", "news", "quote", "profile", "fundamentals", "shareholding"],
    structured: false,
  },
];

export const RETIRED_SOURCE_IDS: readonly string[] = ["moneycontrol-mf", "moneycontrol-stock", "vro", "morningstar-in"];

export function sourceCatalog(kind: EntityKind): readonly SourceInfo[] {
  return kind === "mf" ? MF_SOURCE_CATALOG : STOCK_SOURCE_CATALOG;
}

export function sourceInfo(kind: EntityKind, sourceId: string): SourceInfo | null {
  return sourceCatalog(kind).find((s) => s.id === sourceId) ?? null;
}

const HOST_SOURCE_MAP: ReadonlyArray<[RegExp, string]> = [
  [/^(?:www\.)?amfiindia\.com$|^portal\.amfiindia\.com$/i, "amfi"],
  [/^(?:www\.)?mfapi\.in$|^api\.mfapi\.in$/i, "mfapi-in"],
  [/^(?:www\.)?groww\.in$/i, "groww"],
  [/^(?:www\.)?tickertape\.in$/i, "tickertape-mf"],
  [/^(?:www\.)?paisabazaar\.com$/i, "paisabazaar-mf"],
  [/^(?:www\.)?economictimes\.indiatimes\.com$|^(?:www\.)?etmoney\.com$|^(?:www\.)?et\.moneycontrol\.com$/i, "et-money"],
  [/^(?:www\.)?advisorkhoj\.com$/i, "advisorkhoj"],
  [/^(?:www\.)?screener\.in$/i, "screener-in"],
  [/^finance\.yahoo\.com$|^query1\.finance\.yahoo\.com$|^query2\.finance\.yahoo\.com$/i, "yahoo"],

  [/^(?:in\.|www\.)?tradingview\.com$|^scanner\.tradingview\.com$/i, "tradingview"],
  [/^(?:www\.)?google\.com$/i, "google-finance"],
  [/^(?:www\.)?bseindia\.com$|^api\.bseindia\.com$/i, "bse-india"],
  [/^(?:www\.)?nseindia\.com$/i, "nse-india"],
  [/^(?:www\.)?economictimes\.indiatimes\.com$|^economictimes\.indiatimes\.com$/i, "et-markets"],
];

export function sourceIdForUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const [re, id] of HOST_SOURCE_MAP) {
      if (re.test(host)) {

        return id;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function sourceIdForUrlKind(url: string | null | undefined, kind: EntityKind): string | null {
  const raw = sourceIdForUrl(url);
  if (raw == null) return null;
  if (kind === "stock") {
    if (raw === "tickertape-mf") return "tickertape";
    if (raw === "groww") return "groww-stock";
    if (raw === "et-money") return "et-markets";
    return raw;
  }

  const mfIds = new Set(MF_SOURCE_CATALOG.map((s) => s.id));
  return mfIds.has(raw) ? raw : null;
}

export interface SourceFlagLite {
  sourceId: string;

  fields: string[];

  missing: string[];
  complete: boolean;
  sourceUrl: string | null;
  lastServedMs: number;
  lastFailedMs: number | null;
  failCount: number;
  evictions: number;
}

export function flagFromRow(row: DbDataSourceFlag): SourceFlagLite {
  let fields: string[] = [];
  let missing: string[] = [];
  try {
    const parsed = JSON.parse(row.fieldsJson) as unknown;
    if (Array.isArray(parsed)) fields = parsed.filter((f): f is string => typeof f === "string");
  } catch {
  }
  try {
    if (row.missingJson) {
      const parsed = JSON.parse(row.missingJson) as unknown;
      if (Array.isArray(parsed)) missing = parsed.filter((f): f is string => typeof f === "string");
    }
  } catch {
  }
  return {
    sourceId: row.sourceId,
    fields,
    missing,
    complete: row.complete,
    sourceUrl: row.sourceUrl,
    lastServedMs: row.lastServedAt.getTime(),
    lastFailedMs: row.lastFailedAt != null ? row.lastFailedAt.getTime() : null,
    failCount: row.failCount,
    evictions: row.evictions,
  };
}

export interface PlannerConfig {

  completeVerifyMs: number;

  fieldFreshMs: number;

  failRetryMs: number;

  failEvictThreshold: number;
}

const DEFAULT_PLANNER_CONFIG: PlannerConfig = {
  completeVerifyMs: 7 * 24 * 3600_000,
  fieldFreshMs: 7 * 24 * 3600_000,
  failRetryMs: 24 * 3600_000,
  failEvictThreshold: 3,
};

const DAY_MS = 24 * 3600_000;

export interface FetchPlan {

  skipEntirely: boolean;

  singleSource: string | null;

  sourcesToTry: Array<{ sourceId: string; needs: string[] }>;

  targetFields: string[];

  reasons: string[];

  fetchesSkipped: number;

  searchesSaved: number;
}

export function planMultiSourceFetch(args: {
  kind: EntityKind;
  entityKey: string;
  requiredFields: readonly string[];
  flags: SourceFlagLite[];

  dbHas: string[];
  nowMs: number;

  mode?: "gap-fill" | "refresh";
  config?: Partial<PlannerConfig>;
}): FetchPlan {
  const cfg = { ...DEFAULT_PLANNER_CONFIG, ...args.config };
  const catalog = sourceCatalog(args.kind);
  const reasons: string[] = [];

  const owner = new Map<string, string>();
  for (const flag of args.flags) {
    const negBlocked = flag.lastFailedMs != null && flag.lastFailedMs > flag.lastServedMs && args.nowMs - flag.lastFailedMs < cfg.failRetryMs;
    if (negBlocked) continue;
    const fresh = args.nowMs - flag.lastServedMs <= cfg.fieldFreshMs;
    if (!fresh) continue;
    for (const field of flag.fields) {
      const prior = owner.get(field);
      if (prior == null) owner.set(field, flag.sourceId);
    }
  }
  const negBlockedSources = new Set(
    args.flags
      .filter(
        (f) => f.lastFailedMs != null && f.lastFailedMs > f.lastServedMs && args.nowMs - f.lastFailedMs < cfg.failRetryMs,
      )
      .map((f) => f.sourceId),
  );

  const dbHasSet = new Set(args.dbHas);
  const refresh = args.mode === "refresh";
  const missing = refresh
    ? args.requiredFields.filter((f) => !owner.has(f))
    : args.requiredFields.filter((f) => !owner.has(f) && !dbHasSet.has(f));

  const completeFlag = args.flags.find(
    (f) =>
      f.complete &&
      !negBlockedSources.has(f.sourceId) &&
      args.nowMs - f.lastServedMs > cfg.completeVerifyMs,
  );
  if (completeFlag != null) {
    reasons.push(
      `R1 complete (stale ${Math.round((args.nowMs - completeFlag.lastServedMs) / DAY_MS)}d): ${completeFlag.sourceId} served ALL ${args.requiredFields.length} fields — re-verifying from THIS source only`,
    );
    return {
      skipEntirely: false,
      singleSource: completeFlag.sourceId,
      sourcesToTry: [],
      targetFields: [...args.requiredFields],
      reasons,
      fetchesSkipped: catalog.filter((s) => s.structured && s.id !== completeFlag.sourceId).length,
      searchesSaved: 0,
    };
  }

  if (missing.length === 0) {
    reasons.push("all required fields fresh-owned (or persisted + fresh) — no fetch, no other website, no AI (R1)");
    return {
      skipEntirely: true,
      singleSource: null,
      sourcesToTry: [],
      targetFields: [],
      reasons,
      fetchesSkipped: catalog.filter((s) => s.structured).length,
      searchesSaved: 2,
    };
  }

  const targets = new Set<string>(missing);
  const sourcesToTry: Array<{ sourceId: string; needs: string[] }> = [];
  let fetchesSkipped = 0;
  for (const src of [...catalog].sort((a, b) => a.priority - b.priority)) {
    if (!src.structured) continue;
    if (src.id !== "amfi" && negBlockedSources.has(src.id)) {
      reasons.push(`R6 skip ${src.id}: failed recently for this entity (retry after ${Math.round(cfg.failRetryMs / 3600_000)}h)`);
      fetchesSkipped++;
      continue;
    }

    const needs = args.requiredFields.filter((f) => targets.has(f) && src.fields.includes(f));
    if (needs.length === 0) {
      reasons.push(`skip ${src.id}: serves none of the ${targets.size} target fields`);
      fetchesSkipped++;
      continue;
    }
    sourcesToTry.push({ sourceId: src.id, needs });
  }

  return {
    skipEntirely: false,
    singleSource: null,
    sourcesToTry,
    targetFields: [...targets],
    reasons,
    fetchesSkipped,
    searchesSaved: 0,
  };
}

export interface SourceOutcome {
  sourceId: string;
  ok: boolean;

  servedFields: string[];
  sourceUrl?: string | null;

  valueHash?: string | null;
}

export interface FlagUpdatePlan {

  upserts: Array<{
    sourceId: string;
    fields: string[];
    missing: string[];
    complete: boolean;
    sourceUrl: string | null;
    valueHash: string | null;
    lastServedMs: number;
    lastFailedMs: number | null;
    failCount: number;
    evictions: number;
    reason: string;
  }>;

  deletes: Array<{ sourceId: string; reason: string }>;

  evictedFields: Array<{ sourceId: string; field: string }>;

  stillMissing: string[];

  savings: { searchesSaved: number; fetchesSkipped: number };
}

export function nextFlagStates(args: {
  requiredFields: readonly string[];
  flags: SourceFlagLite[];
  outcomes: SourceOutcome[];
  plan: FetchPlan;
  nowMs: number;

  aiSearchesUsed?: number;

  aiLlmCallsUsed?: number;
  config?: Partial<PlannerConfig>;
}): FlagUpdatePlan {
  const cfg = { ...DEFAULT_PLANNER_CONFIG, ...args.config };
  const flagBySource = new Map(args.flags.map((f) => [f.sourceId, f]));
  const upserts: FlagUpdatePlan["upserts"] = [];
  const deletes: FlagUpdatePlan["deletes"] = [];
  const evictedFields: FlagUpdatePlan["evictedFields"] = [];

  const served = new Set<string>();
  for (const o of args.outcomes) {
    if (o.ok) for (const f of o.servedFields) served.add(f);
  }

  for (const o of args.outcomes) {
    const prior = flagBySource.get(o.sourceId);
    if (o.ok) {
      const prevFields = prior?.fields ?? [];

      const evicted = prevFields.filter((f) => !o.servedFields.includes(f) && !served.has(f));
      for (const f of evicted) evictedFields.push({ sourceId: o.sourceId, field: f });
      const fields = [...new Set(o.servedFields)];
      const complete = args.requiredFields.every((r) => fields.includes(r));
      if (fields.length === 0) {
        if (prior != null) deletes.push({ sourceId: o.sourceId, reason: "R4: source returned no fields — flag deleted" });
        continue;
      }
      upserts.push({
        sourceId: o.sourceId,
        fields,
        missing: [],
        complete,
        sourceUrl: o.sourceUrl ?? null,
        valueHash: o.valueHash ?? null,
        lastServedMs: args.nowMs,
        lastFailedMs: null,
        failCount: 0,
        evictions: (prior?.evictions ?? 0) + evicted.length,
        reason: complete
          ? `R1 complete: served all ${fields.length} required fields`
          : `R2 partial: served ${fields.length}/${args.requiredFields.length} fields`,
      });
    } else {

      const failCount = (prior?.failCount ?? 0) + 1;
      const escalate = failCount >= cfg.failEvictThreshold;
      if (escalate) {
        if (prior != null) deletes.push({ sourceId: o.sourceId, reason: `R4: ${failCount} consecutive failures — fields evicted` });
        continue;
      }
      const fields = prior?.fields ?? [];
      upserts.push({
        sourceId: o.sourceId,
        fields,
        missing: [],
        complete: false,
        sourceUrl: prior?.sourceUrl ?? null,
        valueHash: null,
        lastServedMs: prior?.lastServedMs ?? args.nowMs - 1,
        lastFailedMs: args.nowMs,
        failCount,
        evictions: prior?.evictions ?? 0,
        reason: `R6 negative: failed ${failCount}× — skipped for ${Math.round(cfg.failRetryMs / 3600_000)}h`,
      });
    }
  }

  const stillMissing = args.requiredFields.filter((r) => !served.has(r) && !flagBySourceHasFresh(flagBySource, r, args.nowMs, cfg.fieldFreshMs));

  for (const u of upserts) u.missing = stillMissing;

  for (const [sourceId, prior] of flagBySource) {
    if (args.outcomes.some((o) => o.sourceId === sourceId)) continue;
    if (prior.fields.length === 0) continue;
    upserts.push({
      sourceId,
      fields: prior.fields,
      missing: stillMissing,
      complete: prior.complete,
      sourceUrl: prior.sourceUrl,
      valueHash: null,
      lastServedMs: prior.lastServedMs,
      lastFailedMs: prior.lastFailedMs,
      failCount: prior.failCount,
      evictions: prior.evictions,
      reason: "not consulted this sweep (planner skip) — flag retained",
    });
  }

  const savings = {

    searchesSaved: Math.max(0, 2 - (args.aiSearchesUsed ?? 0)),
    fetchesSkipped: args.plan.fetchesSkipped,
  };
  return { upserts, deletes, evictedFields, stillMissing, savings };
}

function flagBySourceHasFresh(
  flagBySource: Map<string, SourceFlagLite>,
  field: string,
  nowMs: number,
  freshMs: number,
): boolean {
  for (const flag of flagBySource.values()) {
    if (flag.fields.includes(field) && nowMs - flag.lastServedMs <= freshMs) return true;
  }
  return false;
}

export async function getEntityFlags(kind: EntityKind, entityKey: string): Promise<SourceFlagLite[]> {
  const rows = await db.dataSourceFlag.findMany({
    where: { entityKind: kind, entityKey },
  });
  return rows.map(flagFromRow);
}

export async function getEntitiesFlags(
  kind: EntityKind,
  entityKeys: string[],
): Promise<Map<string, SourceFlagLite[]>> {
  const out = new Map<string, SourceFlagLite[]>();
  if (entityKeys.length === 0) return out;
  const rows = await db.dataSourceFlag.findMany({
    where: { entityKind: kind, entityKey: { in: entityKeys } },
  });
  for (const row of rows) {
    const list = out.get(row.entityKey) ?? [];
    list.push(flagFromRow(row));
    out.set(row.entityKey, list);
  }
  return out;
}

export async function persistFlagUpdates(args: {
  kind: EntityKind;
  entityKey: string;
  entityName: string | null;
  update: FlagUpdatePlan;
}): Promise<void> {
  const { kind, entityKey, entityName, update } = args;
  if (update.upserts.length === 0 && update.deletes.length === 0) return;

  await db.$transaction(
    async (tx) => {
      for (const u of update.upserts) {
        await tx.dataSourceFlag.upsert({
          where: { entityKind_entityKey_sourceId: { entityKind: kind, entityKey, sourceId: u.sourceId } },
          create: {
            entityKind: kind,
            entityKey,
            entityName,
            sourceId: u.sourceId,
            fieldsJson: JSON.stringify(u.fields),
            missingJson: JSON.stringify(u.missing),
            complete: u.complete,
            sourceUrl: u.sourceUrl,
            lastValueHash: u.valueHash,
            lastServedAt: new Date(u.lastServedMs),
            lastFailedAt: u.lastFailedMs != null ? new Date(u.lastFailedMs) : null,
            failCount: u.failCount,
            evictions: u.evictions,
          },
          update: {
            entityName,
            fieldsJson: JSON.stringify(u.fields),
            missingJson: JSON.stringify(u.missing),
            complete: u.complete,
            sourceUrl: u.sourceUrl,
            lastValueHash: u.valueHash,
            lastServedAt: new Date(u.lastServedMs),
            lastFailedAt: u.lastFailedMs != null ? new Date(u.lastFailedMs) : null,
            failCount: u.failCount,
            evictions: u.evictions,
          },
        });
      }
      for (const d of update.deletes) {
        await tx.dataSourceFlag.deleteMany({
          where: { entityKind: kind, entityKey, sourceId: d.sourceId },
        });
      }
    },
    { timeout: 30_000 },
  );
}

export interface RegistryStats {
  kind: EntityKind;
  entities: number;
  completeEntities: number;

  fundsWithGaps: number;
  flags: number;
  evictions: number;
  perSource: Array<{
    sourceId: string;
    label: string;
    site: string;
    entities: number;
    completeEntities: number;
    fieldsServed: number;
    failures: number;
    evictions: number;
    structured: boolean;
  }>;

  missingFieldCounts: Array<{ field: string; entities: number }>;
}

export async function registryStats(kind: EntityKind): Promise<RegistryStats> {
  const rows = await db.dataSourceFlag.findMany({ where: { entityKind: kind } });
  const catalog = sourceCatalog(kind);
  const bySource = new Map<string, { entities: Set<string>; complete: Set<string>; fieldsServed: number; failures: number; evictions: number }>();
  const entities = new Set<string>();
  const completeEntities = new Set<string>();
  const gapEntities = new Set<string>();
  const missingCounts = new Map<string, number>();
  let totalEvictions = 0;
  for (const row of rows) {
    entities.add(row.entityKey);
    const flag = flagFromRow(row);
    if (flag.complete) completeEntities.add(row.entityKey);
    if (flag.missing.length > 0) gapEntities.add(row.entityKey);
    totalEvictions += row.evictions;
    const entry =
      bySource.get(row.sourceId) ??
      { entities: new Set<string>(), complete: new Set<string>(), fieldsServed: 0, failures: 0, evictions: 0 };
    entry.entities.add(row.entityKey);
    if (flag.complete) entry.complete.add(row.entityKey);
    entry.fieldsServed += flag.fields.length;
    entry.failures += row.failCount > 0 ? 1 : 0;
    entry.evictions += row.evictions;
    bySource.set(row.sourceId, entry);
    for (const f of flag.missing) {
      missingCounts.set(f, (missingCounts.get(f) ?? 0) + 1);
    }
  }
  const perSource = catalog.map((src) => {
    const entry = bySource.get(src.id);
    return {
      sourceId: src.id,
      label: src.label,
      site: src.site,
      entities: entry?.entities.size ?? 0,
      completeEntities: entry?.complete.size ?? 0,
      fieldsServed: entry?.fieldsServed ?? 0,
      failures: entry?.failures ?? 0,
      evictions: entry?.evictions ?? 0,
      structured: src.structured,
    };
  });

  for (const [sourceId, entry] of bySource) {
    if (perSource.some((p) => p.sourceId === sourceId)) continue;
    perSource.push({
      sourceId,
      label: sourceId,
      site: "—",
      entities: entry.entities.size,
      completeEntities: entry.complete.size,
      fieldsServed: entry.fieldsServed,
      failures: entry.failures,
      evictions: entry.evictions,
      structured: true,
    });
  }
  return {
    kind,
    entities: entities.size,
    completeEntities: completeEntities.size,
    fundsWithGaps: gapEntities.size,
    flags: rows.length,
    evictions: totalEvictions,
    perSource,
    missingFieldCounts: [...missingCounts.entries()]
      .map(([field, count]) => ({ field, entities: count }))
      .sort((a, b) => b.entities - a.entities),
  };
}
