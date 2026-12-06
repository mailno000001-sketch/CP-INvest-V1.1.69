import { db } from "@/lib/db";
import { logVerificationBatchForKind } from "./verification-service";
import { fetchWithTimeout } from "./yahoo";
import { readBodyBounded } from "./http";
import { cached, TTL, cacheClear, cacheDelete } from "./cache";
import { rowCells } from "./surveillance";
import { parseQuarterLabel } from "./lender-metrics";
import { fyAndQuarterFor, periodEndKeyFor } from "./quarterly-results";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { isoWeekKey } from "@/lib/engine/peer-benchmark-history";

const SEGMENT_SWEEP_MIN_INTERVAL_MS = 6 * 3600_000;

const SEGMENT_SWEEP_WAVE_SIZE = 30;

const SEGMENT_FETCH_GAP_MS = 1_200;

export const SEGMENT_FRESH_DAYS = 200;

const TWO_DECIMAL_TOL = 0.005;

const SEGMENT_COMPLETED_WEEK_SETTING = "segmentResults.completedWeek";

const SEGMENT_CACHE_PREFIX = "segment:page:";

export const SEGMENT_SANITY_BANDS = {
  revenueCr: { min: 0, max: 10_000_000, label: "Segment revenue ₹ cr band" },
  patCr: { min: -10_000_000, max: 10_000_000, label: "Segment PAT ₹ cr band" },
  opmPct: { min: -100, max: 500, label: "Segment OPM % band" },
} as const;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function trendlyneSlugFor(companyName: string): string {
  return companyName
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function trendlyneSegmentsUrl(nseCode: string, companySlug?: string): string {
  const code = nseCode.trim().toUpperCase();
  const slug = companySlug?.trim().toLowerCase();
  if (slug) return `https://trendlyne.com/stocks/${slug}/${code}/segments/`;
  return `https://trendlyne.com/stocks/${code}/segments/`;
}

export function parseSegmentCell(raw: string): number | null {
  const s = raw.trim();
  if (!s || /^[-–—]$/.test(s) || /^(?:n\.?\s*a\.?|nan|null)$/i.test(s)) return null;
  let body = s.replace(/,/g, "").replace(/%\s*$/, "").trim();
  let negative = false;
  const paren = body.match(/^\((.*)\)$/);
  if (paren) {
    negative = true;
    body = paren[1].trim();
  }
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const REVENUE_ROW_RE = /^(?:segment\s+)?(?:sales|revenue|revenues|income)\b/i;
const PAT_ROW_RE = /^(?:reported\s+)?(?:net\s+profit|profit\s+after\s+tax|pat|segment\s+profit|profit)\b/i;
const OPM_ROW_RE = /^(?:opm|operating\s+(?:profit\s+)?margin|margin)\b/i;

const TOTAL_BLOCK_RE = /^(?:total|total\s+company|consolidated|all\s+segments)$/i;

export interface ParsedSegmentRow {
  segmentName: string;

  periodEndKey: string;

  fy: number;

  quarter: number;

  revenueCr: number | null;
  patCr: number | null;
  opmPct: number | null;

  periodLabel: string;
}

export interface SegmentParseResult {
  rows: ParsedSegmentRow[];

  skipped: number;

  tables: number;
}

export function parseTrendlyneSegmentsHtml(html: string): SegmentParseResult {
  const rows: ParsedSegmentRow[] = [];
  let skipped = 0;
  let tables = 0;

  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (trs.length < 2) continue;

    const header = rowCells(trs[0][1]);
    const cols: Array<{ index: number; label: string; fy: number; quarter: number; periodEndKey: string }> = [];
    for (let i = 1; i < header.length; i++) {
      const parsed = parseQuarterLabel(header[i]);
      if (!parsed) continue;
      const { fy, quarter } = fyAndQuarterFor(parsed.month, parsed.year);
      cols.push({
        index: i,
        label: header[i].trim(),
        fy,
        quarter,
        periodEndKey: periodEndKeyFor(parsed.month, parsed.year),
      });
    }
    if (cols.length < 2) continue;
    tables++;

    let openSegment: string | null = null;
    for (let r = 1; r < trs.length; r++) {
      const cells = rowCells(trs[r][1]);
      const first = (cells[0] ?? "").trim();
      if (!first) {
        skipped++;
        continue;
      }
      const quarterCells = cols.map((c) => cells[c.index] ?? "");
      const hasNumber = quarterCells.some((q) => parseSegmentCell(q) != null);
      const isMetric = REVENUE_ROW_RE.test(first) || PAT_ROW_RE.test(first) || OPM_ROW_RE.test(first);

      if (!hasNumber && !isMetric) {

        const name = first.replace(/\s+/g, " ").trim();
        if (TOTAL_BLOCK_RE.test(name)) {
          openSegment = null;
          skipped++;
        } else {
          openSegment = name;
        }
        continue;
      }
      if (!hasNumber) {
        skipped++;
        continue;
      }
      if (openSegment == null) {
        skipped++;
        continue;
      }
      for (const col of cols) {
        const cell = cells[col.index] ?? "";
        const value = parseSegmentCell(cell);
        if (value == null) continue;
        const base: ParsedSegmentRow = {
          segmentName: openSegment,
          periodEndKey: col.periodEndKey,
          fy: col.fy,
          quarter: col.quarter,
          revenueCr: null,
          patCr: null,
          opmPct: null,
          periodLabel: col.label,
        };

        const key = `${openSegment}|${col.periodEndKey}`;
        const existing = rows.find((x) => `${x.segmentName}|${x.periodEndKey}` === key);
        const target = existing ?? base;
        if (REVENUE_ROW_RE.test(first)) target.revenueCr = value;
        else if (PAT_ROW_RE.test(first)) target.patCr = value;
        else if (OPM_ROW_RE.test(first)) target.opmPct = value;
        if (!existing) rows.push(target);
      }
    }
  }

  return { rows, skipped, tables };
}

export interface SegmentFieldReject {
  ticker: string;
  segmentName: string;
  periodEndKey: string;
  field: "revenueCr" | "patCr" | "opmPct";
  value: number;
  band: string;
}

export interface SegmentSanityResult {
  rows: ParsedSegmentRow[];
  rejects: SegmentFieldReject[];
}

export function applySegmentSanity(
  ticker: string,
  parsed: ParsedSegmentRow[],
): SegmentSanityResult {
  const rejects: SegmentFieldReject[] = [];
  const rows: ParsedSegmentRow[] = [];
  for (const r of parsed) {
    const row: ParsedSegmentRow = { ...r };
    for (const field of ["revenueCr", "patCr", "opmPct"] as const) {
      const v = row[field];
      if (v == null) continue;
      const band = SEGMENT_SANITY_BANDS[field];
      if (!Number.isFinite(v) || v < band.min || v > band.max) {
        rejects.push({
          ticker,
          segmentName: r.segmentName,
          periodEndKey: r.periodEndKey,
          field,
          value: v,
          band: `${band.label} ${band.min.toLocaleString("en-IN")}–${band.max.toLocaleString("en-IN")}`,
        });
        row[field] = null;
      }
    }
    if (row.revenueCr != null || row.patCr != null || row.opmPct != null) rows.push(row);
  }
  return { rows, rejects };
}

export function isSegmentFresh(latestPeriodEndKey: string | null, nowKey: string): boolean {
  if (latestPeriodEndKey == null) return false;
  const latest = Date.parse(latestPeriodEndKey);
  const now = Date.parse(nowKey);
  if (!Number.isFinite(latest) || !Number.isFinite(now)) return false;
  const days = (now - latest) / 86_400_000;
  if (days < 0) return true;
  return days <= SEGMENT_FRESH_DAYS;
}

const ENTITY_KIND = "segment-result";

interface SegmentVerificationEntry {
  entityKey: string;
  field?: string | null;
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  reason: string;
  values?: Record<string, unknown> | null;
}

async function logSegmentVerification(entries: SegmentVerificationEntry[]): Promise<void> {
  await logVerificationBatchForKind(ENTITY_KIND, entries, "segment-results");
}

interface SegmentPageFetch {
  html: string | null;
  url: string | null;
  note: string | null;
}

const SEGMENT_PAGE_MIN_BYTES = 2_000;

async function fetchSegmentPageOnce(url: string): Promise<{ status: number; body: string | null }> {
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml,*/*",
        Referer: "https://trendlyne.com/",
      },
    });
    const body = res.ok ? await readBodyBounded(res, 12_000) : null;
    return { status: res.status, body };
  } catch {
    return { status: -1, body: null };
  }
}

export async function fetchTrendlyneSegments(
  ticker: string,
  companyName?: string | null,
  opts?: { force?: boolean },
): Promise<SegmentPageFetch> {
  const t = ticker.trim().toUpperCase();
  const slug = companyName ? trendlyneSlugFor(companyName) : undefined;
  const primary = trendlyneSegmentsUrl(t, slug);
  const fallback = slug ? trendlyneSegmentsUrl(t) : null;
  const cacheKey = `${SEGMENT_CACHE_PREFIX}${t}`;

  const load = async (): Promise<SegmentPageFetch> => {
    const urls = [primary, ...(fallback && fallback !== primary ? [fallback] : [])];
    for (const url of urls) {
      let attempt = await fetchSegmentPageOnce(url);
      if (attempt.status >= 500 || attempt.status === -1) {
        await sleep(800);
        attempt = await fetchSegmentPageOnce(url);
      }
      if (attempt.status === 200 && attempt.body && attempt.body.length >= SEGMENT_PAGE_MIN_BYTES) {
        return { html: attempt.body, url, note: null };
      }

    }
    return {
      html: null,
      url: urls[0] ?? null,
      note: "page unreachable from this network (blocked/timeout/empty — the desktop build on a residential network may reach it; see the module header)",
    };
  };

  try {
    if (opts?.force) cacheDelete(cacheKey);
    const hit = await cached(cacheKey, TTL.fundamentals, load);
    return hit.value;
  } catch (err) {
    return {
      html: null,
      url: primary,
      note: `fetch failed: ${(err as Error).message?.slice(0, 120)}`,
    };
  }
}

export interface SegmentPersistResult {
  ok: boolean;
  written: number;
  updated: number;
  unchanged: number;
}

export async function persistSegmentResults(
  ticker: string,
  rows: ParsedSegmentRow[],
  sourceUrl: string | null,
): Promise<SegmentPersistResult> {
  const out: SegmentPersistResult = { ok: true, written: 0, updated: 0, unchanged: 0 };
  if (!rows.length) return out;
  try {
    const t = ticker.trim().toUpperCase();
    const existing = await db.segmentResult.findMany({ where: { ticker: t } });
    const byKey = new Map(
      existing.map((r) => [`${r.periodEndKey}|${r.segmentName}`, r]),
    );

    for (const row of rows) {
      const prior = byKey.get(`${row.periodEndKey}|${row.segmentName}`);
      const data: Partial<{ revenueCr: number; patCr: number; opmPct: number; sourceUrl: string }> = {};
      if (row.revenueCr != null && (prior?.revenueCr == null || Math.abs(row.revenueCr - prior.revenueCr) > TWO_DECIMAL_TOL)) {
        data.revenueCr = row.revenueCr;
      }
      if (row.patCr != null && (prior?.patCr == null || Math.abs(row.patCr - prior.patCr) > TWO_DECIMAL_TOL)) {
        data.patCr = row.patCr;
      }
      if (row.opmPct != null && (prior?.opmPct == null || Math.abs(row.opmPct - prior.opmPct) > TWO_DECIMAL_TOL)) {
        data.opmPct = row.opmPct;
      }
      if (sourceUrl && prior?.sourceUrl !== sourceUrl) data.sourceUrl = sourceUrl;

      if (!prior) {
        await db.segmentResult.upsert({
          where: {
            ticker_periodEndKey_segmentName: {
              ticker: t,
              periodEndKey: row.periodEndKey,
              segmentName: row.segmentName,
            },
          },
          create: {
            ticker: t,
            periodEndKey: row.periodEndKey,
            fy: row.fy,
            quarter: row.quarter,
            segmentName: row.segmentName,
            revenueCr: row.revenueCr,
            patCr: row.patCr,
            opmPct: row.opmPct,
            sourceUrl,
          },
          update: {},
        });
        out.written++;
      } else if (Object.keys(data).length > 0) {
        await db.segmentResult.update({ where: { id: prior.id }, data });
        out.updated++;
      } else {
        out.unchanged++;
      }
    }
    if (out.written || out.updated) {
      console.log(
        `[segment-results] ${t}: ${out.written} written, ${out.updated} updated, ${out.unchanged} unchanged (Trendlyne segment page)`,
      );
    }
  } catch (err) {
    console.warn(
      `[segment-results] persist failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false };
  }
  return out;
}

export interface SegmentSweepCandidate {
  ticker: string;
  name: string;
  marketCapCr: number | null;
}

export interface SegmentSweepPlan {

  due: SegmentSweepCandidate[];

  fresh: number;

  universe: number;
}

async function planSegmentSweep(nowKey?: string): Promise<SegmentSweepPlan> {
  const key = nowKey ?? new Date().toISOString().slice(0, 10);
  const companies = await db.company.findMany({
    select: { ticker: true, name: true, marketCapCr: true },
  });
  const segRows = await db.segmentResult.findMany({
    select: { ticker: true, periodEndKey: true },
  });
  const latestByTicker = new Map<string, string>();
  for (const r of segRows) {
    const prior = latestByTicker.get(r.ticker);
    if (prior == null || r.periodEndKey > prior) latestByTicker.set(r.ticker, r.periodEndKey);
  }
  const due = companies
    .filter((c) => !isSegmentFresh(latestByTicker.get(c.ticker) ?? null, key))
    .sort((a, b) => {
      const am = a.marketCapCr ?? -1;
      const bm = b.marketCapCr ?? -1;
      if (bm !== am) return bm - am;
      return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
    });
  return { due, fresh: companies.length - due.length, universe: companies.length };
}

export interface SegmentSweepResult {
  ok: boolean;

  planned: number;

  swept: number;

  parsed: number;
  written: number;
  updated: number;
  unchanged: number;

  rejectedFields: number;
  universe: number;

  remaining: number;
  notes: string[];
  error?: string;
}

interface SegmentSweepState {
  inFlight: Promise<SegmentSweepResult> | null;
  lastSweepAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  bootDeferLogged?: boolean;
}

const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccSegmentSweep?: SegmentSweepState };

function sweepGlobal(): SegmentSweepState {
  return (SWEEP_GLOBAL.__ccSegmentSweep ??= {
    inFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
  });
}

export function __resetSegmentResultsStateForTests(): void {
  const g = SWEEP_GLOBAL.__ccSegmentSweep;
  if (g) {
    g.inFlight = null;
    g.lastSweepAtMs = 0;
    g.timer = null;
    g.armed = false;
    g.bootDeferLogged = false;
  }
  cacheClear(SEGMENT_CACHE_PREFIX);
}

export function runSegmentResultsSweep(
  options?: { tickers?: string[]; force?: boolean; gapMs?: number },
): Promise<SegmentSweepResult> {
  const force = options?.force === true;
  const gap = options?.gapMs ?? SEGMENT_FETCH_GAP_MS;
  const g = sweepGlobal();
  if (g.inFlight) return g.inFlight;
  if (!force && g.lastSweepAtMs && Date.now() - g.lastSweepAtMs < SEGMENT_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, planned: 0, swept: 0, parsed: 0, written: 0, updated: 0, unchanged: 0,
      rejectedFields: 0, universe: 0, remaining: 0,
      notes: [], error: "rate-limited (swept recently — force bypasses)",
    });
  }
  g.inFlight = (async (): Promise<SegmentSweepResult> => {
    const result: SegmentSweepResult = {
      ok: true, planned: 0, swept: 0, parsed: 0, written: 0, updated: 0, unchanged: 0,
      rejectedFields: 0, universe: 0, remaining: 0, notes: [],
    };
    try {
      const plan = await planSegmentSweep();
      result.universe = plan.universe;

      let wave: SegmentSweepCandidate[];
      if (options?.tickers?.length) {
        const wanted = [...new Set(options.tickers.map((t) => t.trim().toUpperCase()))];
        const known = await db.company.findMany({
          where: { ticker: { in: wanted } },
          select: { ticker: true, name: true, marketCapCr: true },
        });
        const universeByTicker = new Map(known.map((c) => [c.ticker, c]));

        wave = wanted
          .map((t) => universeByTicker.get(t))
          .filter((c): c is SegmentSweepCandidate => c != null);
        for (const t of wanted) {
          if (!universeByTicker.has(t)) result.notes.push(`${t}: not in the terminal's company universe — skipped`);
        }
        const sweptDue = wave.filter((c) => plan.due.some((d) => d.ticker === c.ticker)).length;
        result.remaining = Math.max(0, plan.due.length - sweptDue);
      } else {
        wave = plan.due.slice(0, SEGMENT_SWEEP_WAVE_SIZE);
        result.remaining = Math.max(0, plan.due.length - wave.length);
      }
      result.planned = wave.length;

      for (const cand of wave) {
        const page = await fetchTrendlyneSegments(cand.ticker, cand.name);
        if (page.html == null) {
          result.swept++;
          result.notes.push(`${cand.ticker}: ${page.note ?? "no page"}`);
          await logSegmentVerification([
            {
              entityKey: cand.ticker,
              verdict: "UNVERIFIED",
              reason: `segment page unreachable this pass (${page.note ?? "no page"}) — nothing written, honestly retried on a later sweep`,
            },
          ]);
        } else {
          const parsed = parseTrendlyneSegmentsHtml(page.html);
          const sane = applySegmentSanity(cand.ticker, parsed.rows);
          result.swept++;
          if (sane.rows.length > 0) result.parsed++;
          if (sane.rejects.length > 0) {
            result.rejectedFields += sane.rejects.length;
            await logSegmentVerification(
              sane.rejects.map((r) => ({
                entityKey: `${r.ticker}|${r.periodEndKey}|${r.segmentName}`,
                field: r.field,
                verdict: "REJECTED" as const,
                reason: `${r.band} — the parsed ${r.value} is outside it (likely a unit/table misread); rejected, not written`,
                values: { value: r.value, band: r.band },
              })),
            );
          }
          const persist = await persistSegmentResults(cand.ticker, sane.rows, page.url);
          result.written += persist.written;
          result.updated += persist.updated;
          result.unchanged += persist.unchanged;
          if (persist.ok && sane.rows.length > 0) {

            await logSegmentVerification([
              {
                entityKey: cand.ticker,
                verdict: "UNVERIFIED",
                reason: `segment table parsed from a single source (Trendlyne segment page); ${persist.written} written, ${persist.updated} updated, ${persist.unchanged} unchanged; sanity bands passed for every written field${sane.rejects.length ? `; ${sane.rejects.length} out-of-band field(s) rejected and NOT written` : ""}`,
                values: { rows: sane.rows.length, url: page.url },
              },
            ]);
          }
          if (parsed.rows.length === 0) {
            result.notes.push(`${cand.ticker}: page served but no quarterly segment table parsed (no segment disclosure or a shape drift — nothing fabricated)`);
          }
        }
        if (gap > 0) await sleep(gap);
      }

      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[segment-results] wave done: ${result.swept} swept · ${result.parsed} parsed · ${result.written} written · ${result.updated} updated · ${result.rejectedFields} field reject(s) · ${result.remaining} remaining` +
          (result.notes.length ? ` — ${result.notes.length} note(s)` : ""),
      );
      return result;
    } catch (err) {
      result.ok = false;
      result.error = (err as Error).message?.slice(0, 160) ?? "unknown error";
      console.warn("[segment-results] sweep failed:", result.error);
      return result;
    } finally {
      sweepGlobal().lastSweepAtMs = Date.now();
      sweepGlobal().inFlight = null;
    }
  })();
  return g.inFlight;
}

export interface SegmentResultsStatus {
  rows: number;
  companies: number;
  latestPeriodEndKey: string | null;
  lastSweepAt: string | null;
  inFlight: boolean;
}

export async function getSegmentResultsStatus(): Promise<SegmentResultsStatus> {
  try {
    const [rows, byTicker, latest] = await Promise.all([
      db.segmentResult.count(),
      db.segmentResult.groupBy({ by: ["ticker"], _count: { _all: true } }),
      db.segmentResult.findFirst({ orderBy: { periodEndKey: "desc" }, select: { periodEndKey: true } }),
    ]);
    return {
      rows,
      companies: byTicker.length,
      latestPeriodEndKey: latest?.periodEndKey ?? null,
      lastSweepAt: sweepGlobal().lastSweepAtMs ? new Date(sweepGlobal().lastSweepAtMs).toISOString() : null,
      inFlight: sweepGlobal().inFlight != null,
    };
  } catch (err) {
    console.warn("[segment-results] status read failed:", (err as Error).message?.slice(0, 120));
    return { rows: 0, companies: 0, latestPeriodEndKey: null, lastSweepAt: null, inFlight: false };
  }
}

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;

const WEEKLY_DUE_MINUTES = 21 * 60 + 15;
const IST_OFFSET_MS = 5.5 * 3600_000;

export function istMinutesSinceWeekStart(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const isoWeekday = (ist.getUTCDay() + 6) % 7 + 1;
  return (isoWeekday - 1) * 1440 + ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function isSegmentSweepDue(now: Date = new Date()): boolean {
  return istMinutesSinceWeekStart(now) >= WEEKLY_DUE_MINUTES;
}

export async function getSegmentCompletedWeek(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: SEGMENT_COMPLETED_WEEK_SETTING } });
  return row?.value ?? null;
}

async function setCompletedWeek(weekKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: SEGMENT_COMPLETED_WEEK_SETTING },
    create: { key: SEGMENT_COMPLETED_WEEK_SETTING, value: weekKey },
    update: { value: weekKey },
  });
}

export async function segmentResultsSchedTick(now: Date = new Date()): Promise<void> {
  const g = sweepGlobal();
  try {

    if (!(await autoFetchEnabled())) return;

    if (continuousSweepCoordinatorAlive()) return;

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.deepHistory);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("segment-results weekly wave", graceLeft);
      }
      return;
    }
    const weekKey = isoWeekKey(now);
    const completed = await getSegmentCompletedWeek();
    if (completed !== weekKey && isSegmentSweepDue(now)) {
      console.log("[segment-sweep] weekly slot Monday 21:15 IST — sweeping one segment-results wave…");
      const res = await runSegmentResultsSweep();

      if (res.ok && res.universe > 0) await setCompletedWeek(weekKey);
    }
  } catch (err) {
    console.error("[segment-sweep] scheduler tick error (re-arming anyway):", (err as Error)?.message ?? err);
  } finally {
    if (sweepGlobal().armed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  const g = sweepGlobal();
  if (g.timer) clearTimeout(g.timer);
  g.timer = setTimeout(() => void segmentResultsSchedTick(), delayMs);
  g.armed = true;
}

export interface SegmentSchedule {
  armed: boolean;
  slot: string;
  nextRunAt: string | null;
  lastSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
}

export function ensureSegmentResultsScheduler(): void {
  const g = sweepGlobal();
  if (g.armed) return;
  g.armed = true;
  console.log(
    `[segment-sweep] weekly segment-results scheduler armed (Monday 21:15 IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · auto-fetch gated, wave size ${SEGMENT_SWEEP_WAVE_SIZE})`,
  );
  setTimeout(() => void segmentResultsSchedTick(), FIRST_TICK_DELAY_MS);
}
