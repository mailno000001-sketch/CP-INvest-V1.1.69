import { db } from "@/lib/db";

import { logVerificationBatchForKind } from "@/lib/market-data/verification-service";
import { splitCsvLine as splitCsvLineShared } from "./csv-line";
import { fetchWithTimeout } from "./yahoo";
import { readBodyBounded } from "./http";
import { cached, TTL, cacheClear, cacheDelete } from "./cache";
import { istDateKey } from "./market-indicators";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { isoWeekKey } from "@/lib/engine/peer-benchmark-history";

export interface IndexTarget {

  indexName: string;

  slug: string;
  csvUrl: string;
}

export const INDEX_TARGETS: readonly IndexTarget[] = [
  { indexName: "NIFTY 50", slug: "nifty50", csvUrl: "https://archives.nseindia.com/content/indices/ind_nifty50list.csv" },
  { indexName: "NIFTY 100", slug: "nifty100", csvUrl: "https://archives.nseindia.com/content/indices/ind_nifty100list.csv" },
  { indexName: "NIFTY 500", slug: "nifty500", csvUrl: "https://archives.nseindia.com/content/indices/ind_nifty500list.csv" },
  { indexName: "NIFTY MIDCAP 150", slug: "niftymidcap150", csvUrl: "https://archives.nseindia.com/content/indices/ind_niftymidcap150list.csv" },
  { indexName: "NIFTY SMALLCAP 250", slug: "niftysmallcap250", csvUrl: "https://archives.nseindia.com/content/indices/ind_niftysmallcap250list.csv" },
];

const INDEX_SWEEP_MIN_INTERVAL_MS = 6 * 3600_000;

const CSV_MIN_BYTES = 300;

const INDEX_CACHE_PREFIX = "index:list:";

const INDEX_COMPLETED_WEEK_SETTING = "indexMembership.completedWeek";

const FREE_FLOAT_MIN = 0;
const FREE_FLOAT_MAX = 100;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ParsedIndexConstituent {
  ticker: string;
  companyName: string;
  industry: string | null;
  series: string | null;
  isin: string | null;

  freeFloatPct: number | null;
}

export interface IndexListParseResult {
  ok: boolean;
  rows: ParsedIndexConstituent[];

  rejected: Array<{ ticker: string; reason: string }>;
  note: string;
}

export function splitCsvLine(line: string): string[] {
  return splitCsvLineShared(line);
}

export function plausibleNseSymbol(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9&.-]*$/.test(s)) return null;
  if (s.length < 1 || s.length > 20) return null;
  return s;
}

export function parseNseIndexListCsv(csv: string): IndexListParseResult {
  const empty: IndexListParseResult = { ok: false, rows: [], rejected: [], note: "" };
  if (!csv) return { ...empty, note: "empty payload" };
  const text = csv.replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return { ...empty, note: "no data rows" };

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const col = (name: string): number => header.indexOf(name);
  const iSymbol = col("symbol");
  const iCompany = col("company name");
  if (iSymbol < 0 || iCompany < 0) {
    return {
      ...empty,
      note: `header row does not match the documented NSE list shape (need "Symbol" + "Company Name"; got: ${header.join(", ").slice(0, 120)})`,
    };
  }
  const iIndustry = col("industry");
  const iSeries = col("series");
  const iIsin = col("isin code");

  const rows: ParsedIndexConstituent[] = [];
  const rejected: Array<{ ticker: string; reason: string }> = [];
  const seen = new Set<string>();
  for (let r = 1; r < lines.length; r++) {
    const cells = splitCsvLine(lines[r]);
    const rawSymbol = (cells[iSymbol] ?? "").trim();
    const ticker = plausibleNseSymbol(rawSymbol);
    const companyName = (cells[iCompany] ?? "").trim();
    if (ticker == null) {
      rejected.push({
        ticker: rawSymbol.slice(0, 40) || "(blank)",
        reason: "symbol failed the NSE-charset sanity gate — rejected, not written",
      });
      continue;
    }
    if (!companyName) {
      rejected.push({ ticker, reason: "blank company name — rejected, not written" });
      continue;
    }
    if (seen.has(ticker)) continue;
    seen.add(ticker);
    rows.push({
      ticker,
      companyName: companyName.slice(0, 200),
      industry: iIndustry >= 0 ? (cells[iIndustry] ?? "").trim() || null : null,
      series: iSeries >= 0 ? (cells[iSeries] ?? "").trim() || null : null,
      isin: iIsin >= 0 ? (cells[iIsin] ?? "").trim() || null : null,
      freeFloatPct: null,
    });
  }
  if (rows.length === 0) {
    return { ok: false, rows, rejected, note: "no constituent row survived the sanity gate" };
  }
  return { ok: true, rows, rejected, note: `${rows.length} constituents parsed` };
}

const ENTITY_KIND = "index-membership";

interface IndexVerificationEntry {
  entityKey: string;
  field?: string | null;
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  reason: string;
  values?: Record<string, unknown> | null;
}

async function logIndexVerification(entries: IndexVerificationEntry[]): Promise<void> {
  await logVerificationBatchForKind(ENTITY_KIND, entries, "index-membership");
}

interface IndexListFetch {
  csv: string | null;
  note: string | null;
}

async function fetchIndexListOnce(url: string): Promise<{ status: number; body: string | null }> {
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: "text/csv,application/csv,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.nseindia.com/",
      },
    });
    const body = res.ok ? await readBodyBounded(res, 12_000) : null;
    return { status: res.status, body };
  } catch {
    return { status: -1, body: null };
  }
}

export async function fetchNseIndexList(
  target: IndexTarget,
  opts?: { force?: boolean },
): Promise<IndexListFetch> {
  const cacheKey = `${INDEX_CACHE_PREFIX}${target.slug}`;
  const load = async (): Promise<IndexListFetch> => {
    let attempt = await fetchIndexListOnce(target.csvUrl);
    if (attempt.status >= 500 || attempt.status === -1) {
      await sleep(800);
      attempt = await fetchIndexListOnce(target.csvUrl);
    }
    if (attempt.status === 200 && attempt.body && attempt.body.length >= CSV_MIN_BYTES) {
      return { csv: attempt.body, note: null };
    }
    return {
      csv: null,
      note:
        attempt.status === 403
          ? "HTTP 403 (Akamai-blocked from datacenter IPs — the desktop build on a residential network may reach it; see the module header)"
          : `endpoint did not serve a usable list (status ${attempt.status}${attempt.body ? `, ${attempt.body.length} bytes` : ""})`,
    };
  };
  try {
    if (opts?.force) cacheDelete(cacheKey);
    const hit = await cached(cacheKey, TTL.fundamentals, load);
    return hit.value;
  } catch (err) {
    return { csv: null, note: `fetch failed: ${(err as Error).message?.slice(0, 120)}` };
  }
}

export interface IndexPersistResult {
  ok: boolean;
  written: number;
  updated: number;
  unchanged: number;
}

export async function persistIndexMembership(
  asOfKey: string,
  indexName: string,
  rows: ParsedIndexConstituent[],
  sourceUrl: string,
): Promise<IndexPersistResult> {
  const out: IndexPersistResult = { ok: true, written: 0, updated: 0, unchanged: 0 };
  if (!rows.length) return out;
  try {
    const index = indexName.trim();
    for (const r of rows) {
      const existing = await db.indexMembershipRow.findUnique({
        where: {
          asOfKey_indexName_ticker: { asOfKey, indexName: index, ticker: r.ticker },
        },
        select: { freeFloatPct: true },
      });
      const freshFloatDiffers =
        r.freeFloatPct != null &&
        (existing?.freeFloatPct == null || Math.abs(r.freeFloatPct - existing.freeFloatPct) > 0.005);
      if (!existing) {
        await db.indexMembershipRow.create({
          data: {
            asOfKey,
            indexName: index,
            ticker: r.ticker,
            isMember: true,
            freeFloatPct: r.freeFloatPct,
            sourceUrl,
          },
        });
        out.written++;
      } else if (freshFloatDiffers) {
        await db.indexMembershipRow.update({
          where: {
            asOfKey_indexName_ticker: { asOfKey, indexName: index, ticker: r.ticker },
          },
          data: { freeFloatPct: r.freeFloatPct },
        });
        out.updated++;
      } else {
        out.unchanged++;
      }
    }
    if (out.written || out.updated) {
      console.log(
        `[index-membership] ${index} @ ${asOfKey}: ${out.written} written, ${out.updated} updated, ${out.unchanged} unchanged (NSE archive list CSV)`,
      );
    }
  } catch (err) {
    console.warn(
      `[index-membership] persist failed for ${indexName}@${asOfKey} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false };
  }
  return out;
}

export interface IndexSweepIndexResult {
  indexName: string;

  status: "written" | "skipped" | "failed";
  rows: number;
  note: string;
}

export interface IndexMembershipSweepResult {
  ok: boolean;
  asOfKey: string;
  written: number;
  updated: number;
  unchanged: number;
  rejected: number;
  perIndex: IndexSweepIndexResult[];
  error?: string;
}

interface IndexSweepState {
  inFlight: Promise<IndexMembershipSweepResult> | null;
  lastSweepAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  bootDeferLogged?: boolean;
}

const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccIndexSweep?: IndexSweepState };

function sweepGlobal(): IndexSweepState {
  return (SWEEP_GLOBAL.__ccIndexSweep ??= {
    inFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
  });
}

export function __resetIndexMembershipStateForTests(): void {
  const g = SWEEP_GLOBAL.__ccIndexSweep;
  if (g) {
    g.inFlight = null;
    g.lastSweepAtMs = 0;
    g.timer = null;
    g.armed = false;
    g.bootDeferLogged = false;
  }
  cacheClear(INDEX_CACHE_PREFIX);
}

export function runIndexMembershipSweep(options?: { force?: boolean }): Promise<IndexMembershipSweepResult> {
  const force = options?.force === true;
  const g = sweepGlobal();
  if (g.inFlight) return g.inFlight;
  if (!force && g.lastSweepAtMs && Date.now() - g.lastSweepAtMs < INDEX_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, asOfKey: "", written: 0, updated: 0, unchanged: 0, rejected: 0, perIndex: [],
      error: "rate-limited (swept recently — force bypasses)",
    });
  }
  g.inFlight = (async (): Promise<IndexMembershipSweepResult> => {
    const result: IndexMembershipSweepResult = {
      ok: true,
      asOfKey: istDateKey(new Date()),
      written: 0,
      updated: 0,
      unchanged: 0,
      rejected: 0,
      perIndex: [],
    };
    try {
      for (const target of INDEX_TARGETS) {

        const already = await db.indexMembershipRow.findFirst({
          where: { asOfKey: result.asOfKey, indexName: target.indexName },
          select: { ticker: true },
        });
        if (already && !force) {
          result.perIndex.push({
            indexName: target.indexName,
            status: "skipped",
            rows: 0,
            note: `snapshot for ${result.asOfKey} already stored (idempotent skip; force re-runs)`,
          });
          continue;
        }

        const fetched = await fetchNseIndexList(target, { force });
        if (fetched.csv == null) {
          result.perIndex.push({
            indexName: target.indexName,
            status: "failed",
            rows: 0,
            note: fetched.note ?? "no list served",
          });
          await logIndexVerification([
            {
              entityKey: `${target.indexName}|${result.asOfKey}`,
              verdict: "UNVERIFIED",
              reason: `constituent list unreachable this pass (${fetched.note ?? "no list"}) — nothing written, honestly retried on a later sweep`,
            },
          ]);
          continue;
        }

        const parsed = parseNseIndexListCsv(fetched.csv);
        if (!parsed.ok) {
          result.perIndex.push({
            indexName: target.indexName,
            status: "failed",
            rows: 0,
            note: parsed.note,
          });
          result.rejected += parsed.rejected.length;
          await logIndexVerification([
            {
              entityKey: `${target.indexName}|${result.asOfKey}`,
              verdict: "REJECTED",
              reason: `list did not parse against the documented shape (${parsed.note}) — nothing written, nothing fabricated`,
            },
          ]);
          continue;
        }

        const gated: ParsedIndexConstituent[] = [];
        const floatRejects: Array<{ ticker: string; reason: string }> = [...parsed.rejected];
        for (const r of parsed.rows) {
          if (
            r.freeFloatPct != null &&
            (!Number.isFinite(r.freeFloatPct) || r.freeFloatPct < FREE_FLOAT_MIN || r.freeFloatPct > FREE_FLOAT_MAX)
          ) {
            floatRejects.push({
              ticker: r.ticker,
              reason: `free-float % ${r.freeFloatPct} outside the 0–100 band — rejected, not written`,
            });
            continue;
          }
          gated.push(r);
        }

        const persist = await persistIndexMembership(result.asOfKey, target.indexName, gated, target.csvUrl);
        result.written += persist.written;
        result.updated += persist.updated;
        result.unchanged += persist.unchanged;
        result.rejected += floatRejects.length;
        result.perIndex.push({
          indexName: target.indexName,
          status: "written",
          rows: gated.length,
          note: persist.ok
            ? `${gated.length} constituents snapshotted${floatRejects.length ? `, ${floatRejects.length} row(s) rejected by the sanity gate` : ""}`
            : `persist error: ${gated.length} parsed rows, ${persist.written} landed (see console)`,
        });

        await logIndexVerification([
          {
            entityKey: `${target.indexName}|${result.asOfKey}`,
            verdict: "UNVERIFIED",
            reason: `constituent list parsed from a single source (NSE archive CSV); ${persist.written} written, ${persist.updated} updated, ${persist.unchanged} unchanged; symbol sanity gate passed for every written row${floatRejects.length ? `; ${floatRejects.length} row(s) rejected and NOT written` : ""}`,
            values: { rows: gated.length, url: target.csvUrl },
          },
          ...floatRejects.map((r) => ({
            entityKey: `${target.indexName}|${result.asOfKey}|${r.ticker}`,
            verdict: "REJECTED" as const,
            reason: r.reason,
          })),
        ]);
      }

      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[index-membership] sweep done @ ${result.asOfKey}: ${result.written} written · ${result.updated} updated · ${result.rejected} rejected · ` +
          result.perIndex.map((p) => `${p.indexName}=${p.status}`).join(" "),
      );
      return result;
    } catch (err) {
      result.ok = false;
      result.error = (err as Error).message?.slice(0, 160) ?? "unknown error";
      console.warn("[index-membership] sweep failed:", result.error);
      return result;
    } finally {
      sweepGlobal().lastSweepAtMs = Date.now();
      sweepGlobal().inFlight = null;
    }
  })();
  return g.inFlight;
}

export interface IndexMembershipStatus {
  rows: number;
  indices: Array<{ indexName: string; rows: number; latestAsOfKey: string | null }>;
  lastSweepAt: string | null;
  inFlight: boolean;
}

export async function getIndexMembershipStatus(): Promise<IndexMembershipStatus> {
  try {
    const rows = await db.indexMembershipRow.count();
    const indices: IndexMembershipStatus["indices"] = [];
    for (const t of INDEX_TARGETS) {
      const [count, latest] = await Promise.all([
        db.indexMembershipRow.count({ where: { indexName: t.indexName } }),
        db.indexMembershipRow.findFirst({
          where: { indexName: t.indexName },
          orderBy: { asOfKey: "desc" },
          select: { asOfKey: true },
        }),
      ]);
      indices.push({ indexName: t.indexName, rows: count, latestAsOfKey: latest?.asOfKey ?? null });
    }
    return {
      rows,
      indices,
      lastSweepAt: sweepGlobal().lastSweepAtMs ? new Date(sweepGlobal().lastSweepAtMs).toISOString() : null,
      inFlight: sweepGlobal().inFlight != null,
    };
  } catch (err) {
    console.warn("[index-membership] status read failed:", (err as Error).message?.slice(0, 120));
    return { rows: 0, indices: [], lastSweepAt: null, inFlight: false };
  }
}

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;

const TUESDAY_DUE_MINUTES = 1 * 1440 + 21 * 60;
const IST_OFFSET_MS = 5.5 * 3600_000;

export function istMinutesSinceWeekStart(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = (ist.getUTCDay() + 6) % 7 + 1;
  return (isoWeekday - 1) * 1440 + ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function isIndexSweepDue(now: Date = new Date()): boolean {
  return istMinutesSinceWeekStart(now) >= TUESDAY_DUE_MINUTES;
}

export async function getIndexCompletedWeek(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: INDEX_COMPLETED_WEEK_SETTING } });
  return row?.value ?? null;
}

async function setCompletedWeek(weekKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: INDEX_COMPLETED_WEEK_SETTING },
    create: { key: INDEX_COMPLETED_WEEK_SETTING, value: weekKey },
    update: { value: weekKey },
  });
}

export async function indexMembershipSchedTick(now: Date = new Date()): Promise<void> {
  const g = sweepGlobal();
  try {

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.peerBenchmark);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("index-membership weekly snapshot", graceLeft);
      }
      return;
    }
    const weekKey = isoWeekKey(now);
    const completed = await getIndexCompletedWeek();
    if (completed !== weekKey && isIndexSweepDue(now)) {
      console.log("[index-sweep] weekly slot Tuesday 21:00 IST — snapshotting index memberships…");
      const res = await runIndexMembershipSweep();

      if (res.ok && res.perIndex.some((p) => p.status === "written" || p.status === "skipped")) {
        await setCompletedWeek(weekKey);
      }
    }
  } catch (err) {
    console.error("[index-sweep] scheduler tick error (re-arming anyway):", (err as Error)?.message ?? err);
  } finally {
    if (sweepGlobal().armed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  const g = sweepGlobal();
  if (g.timer) clearTimeout(g.timer);
  g.timer = setTimeout(() => void indexMembershipSchedTick(), delayMs);
  g.armed = true;
}

export interface IndexSchedule {
  armed: boolean;
  slot: string;
  nextRunAt: string | null;
  lastSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
}

export function getIndexMembershipSchedule(): IndexSchedule {
  const g = sweepGlobal();
  return {
    armed: g.armed,
    slot: "Tue 21:00 IST (weekly — NSE rebalances semi-annually; each snapshot is a new asOfKey row set)",
    nextRunAt: g.armed ? new Date(Date.now() + SCHED_TICK_MS).toISOString() : null,
    lastSweepAt: g.lastSweepAtMs ? new Date(g.lastSweepAtMs).toISOString() : null,
    rateLimitMs: INDEX_SWEEP_MIN_INTERVAL_MS,
    inFlight: g.inFlight != null,
  };
}

export function ensureIndexMembershipScheduler(): void {
  const g = sweepGlobal();
  if (g.armed) return;
  g.armed = true;
  console.log(
    `[index-sweep] weekly index-membership scheduler armed (Tuesday 21:00 IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · auto-fetch gated, ${INDEX_TARGETS.length} indices)`,
  );
  setTimeout(() => void indexMembershipSchedTick(), FIRST_TICK_DELAY_MS);
}
