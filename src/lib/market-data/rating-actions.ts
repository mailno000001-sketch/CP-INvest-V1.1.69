import { db } from "@/lib/db";

import { logVerificationRowForKind } from "@/lib/market-data/verification-service";
import { autoFetchEnabled, continuousSweepCoordinatorAlive } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";

import { resolveCompanies } from "@/lib/market-data/company-resolver";
import { canonicalAgency, isPlausibleRating, extractLeadingGrade } from "./credit-ratings";
import { rowCells } from "./surveillance";
import { parseRegisterDateMs } from "./bulk-block-deals";
import { httpFetch, readBodyBounded } from "./http";

export const TRENDLYNE_RATINGS_URL = "https://trendlyne.com/credit-ratings/";

const DESKTOP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 12_000;
const FETCH_ATTEMPTS = 2;
const FETCH_RETRY_GAP_MS = 750;
const PAGE_GAP_MS = 400;

const RATING_ACTIONS_PAGES_PER_SWEEP = 5;

export const RATING_ACTIONS_WINDOW_DAYS = 1095;
const RATING_DATE_FUTURE_SLACK_DAYS = 2;

const RATING_ACTIONS_SWEEP_MIN_INTERVAL_MS = 6 * 60 * 60_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type RatingActionKind = "DOWNGRADE" | "UPGRADE" | "RETAIN" | "WATCH" | "WITHDRAW";
const RATING_ACTION_KINDS: readonly RatingActionKind[] = ["DOWNGRADE", "UPGRADE", "RETAIN", "WATCH", "WITHDRAW"];

const ACTION_WORDS: Array<{ re: RegExp; kind: RatingActionKind }> = [
  { re: /down\s*grad|lower/i, kind: "DOWNGRADE" },
  { re: /up\s*grad|rais/i, kind: "UPGRADE" },
  { re: /re\s*affirm|retain|maintain|unchanged|revis(?:ed|ion)\s*up|stable/i, kind: "RETAIN" },
  { re: /watch/i, kind: "WATCH" },
  { re: /with\s*draw|withdrawn/i, kind: "WITHDRAW" },
];

export function parseRatingActionWord(raw: string): RatingActionKind | null {
  const s = (raw ?? "").trim();
  if (!s) return null;
  for (const { re, kind } of ACTION_WORDS) {
    if (re.test(s)) return kind;
  }
  return null;
}

export interface RatingPageLeg {
  ok: boolean;
  status: number | null;
  text: string;
  note: string;
}

async function fetchRatingsPage(url: string, referer: string): Promise<RatingPageLeg> {
  const headers: Record<string, string> = {
    "User-Agent": DESKTOP_UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: referer,
  };
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt++) {
    try {
      const res = await httpFetch(url, { timeoutMs: REQUEST_TIMEOUT_MS, cache: "no-store", headers });
      if (res.ok) {
        const text = await readBodyBounded(res, REQUEST_TIMEOUT_MS);
        return { ok: true, status: res.status, text, note: `HTTP ${res.status} — ${text.length} bytes` };
      }

      if (res.status === 403 || res.status === 401 || res.status === 405) {
        return {
          ok: false,
          status: res.status,
          text: "",
          note: `HTTP ${res.status} bot-challenge wall (AWS WAF) — datacenter IPs get the Human Verification page; the desktop build on a residential network may reach this page`,
        };
      }
      if (attempt < FETCH_ATTEMPTS) {
        await sleep(FETCH_RETRY_GAP_MS);
        continue;
      }
      return { ok: false, status: res.status, text: "", note: `HTTP ${res.status} after ${FETCH_ATTEMPTS} attempt(s)` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < FETCH_ATTEMPTS) {
        await sleep(FETCH_RETRY_GAP_MS);
        continue;
      }
      return { ok: false, status: null, text: "", note: `network error: ${msg.slice(0, 120)}` };
    }
  }
  return { ok: false, status: null, text: "", note: "unreachable" };
}

export interface ParsedRatingAction {
  ticker: string | null;
  companyName: string;
  agency: string;
  action: RatingActionKind;
  rating: string;
  outlook: "POSITIVE" | "NEGATIVE" | "STABLE" | null;
  dateKey: string;
  sourceUrl: string | null;
  source: string;
}

export function splitCompanyTickerCell(cell: string): { companyName: string; ticker: string | null } {
  const m = cell.match(/^(.*?)\s*\(([^)]{2,20})\)\s*$/);
  if (m && /^[A-Z0-9&.-]+$/.test(m[2].trim()) && m[1].trim().length >= 2) {
    return { companyName: m[1].trim(), ticker: m[2].trim().toUpperCase() };
  }
  return { companyName: cell.trim(), ticker: null };
}

function parseOutlook(raw: string | null): "POSITIVE" | "NEGATIVE" | "STABLE" | null {
  if (!raw) return null;
  const s = raw.trim();
  if (/positiv|improv/i.test(s)) return "POSITIVE";
  if (/negativ|deteriorat/i.test(s)) return "NEGATIVE";
  if (/stable/i.test(s)) return "STABLE";
  return null;
}

export function parseRatingActionsHtml(html: string): {
  rows: ParsedRatingAction[];
  rejected: Array<{ reason: string; company: string | null }>;
  tables: number;
} {
  const out: ParsedRatingAction[] = [];
  const rejected: Array<{ reason: string; company: string | null }> = [];
  let tables = 0;
  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (!trs.length) continue;
    const header = rowCells(trs[0][1]).map((h) => h.toLowerCase());
    const hasCol = (names: string[]): number => {
      for (const n of names) {
        const idx = header.findIndex((h) => h.includes(n));
        if (idx >= 0) return idx;
      }
      return -1;
    };
    const colCompany = hasCol(["company", "security", "stock", "issuer"]);
    const colAgency = hasCol(["agency"]);
    const colAction = hasCol(["action"]);
    const colRating = hasCol(["rating", "grade"]);
    const colOutlook = hasCol(["outlook"]);
    const colDate = hasCol(["date"]);
    if (colAgency < 0 || colRating < 0 || colDate < 0) continue;
    tables++;
    for (let i = 1; i < trs.length; i++) {
      const cells = rowCells(trs[i][1]);
      const at = (idx: number): string | null => (idx >= 0 && idx < cells.length && cells[idx] ? cells[idx] : null);
      const companyCell = at(colCompany) ?? "";
      const { companyName, ticker } = splitCompanyTickerCell(companyCell);
      if (!companyName || companyName.length < 2) {
        rejected.push({ reason: "no company name on the row", company: null });
        continue;
      }
      const agencyRaw = at(colAgency) ?? "";
      const agency = canonicalAgency(agencyRaw);
      if (agency == null) {
        rejected.push({ reason: `agency "${agencyRaw}" is not a known rating agency`, company: companyName });
        continue;
      }
      const actionRaw = at(colAction) ?? "";
      const action = parseRatingActionWord(actionRaw);
      if (action == null) {
        rejected.push({ reason: `action "${actionRaw}" is not one of ${RATING_ACTION_KINDS.join(" / ")}`, company: companyName });
        continue;
      }
      const ratingRaw = at(colRating) ?? "";
      let rating = ratingRaw.trim().slice(0, 100);
      if (!isPlausibleRating(rating)) {
        const led = extractLeadingGrade(rating);
        if (!led) {
          rejected.push({
            reason: `rating "${ratingRaw}" does not match the Indian grade pattern (AAA/AA+/A1+/BBB-/… with optional parenthetical)`,
            company: companyName,
          });
          continue;
        }
        rating = led.rating;
      }
      const dateRaw = at(colDate) ?? "";
      const dateMs = parseRegisterDateMs(dateRaw);
      if (dateMs == null) {
        rejected.push({ reason: `date "${dateRaw}" is not parseable`, company: companyName });
        continue;
      }

      const rowHref = (trs[i]![1].match(/<a[^>]*href=["']([^"']+)["']/i) ?? [])[1];
      out.push({
        ticker,
        companyName: companyName.slice(0, 160),
        agency,
        action,
        rating,
        outlook: parseOutlook(at(colOutlook)),
        dateKey: istDateKey(dateMs),
        sourceUrl: typeof rowHref === "string" && rowHref.length > 0 ? rowHref : null,
        source: "Trendlyne credit-ratings aggregation",
      });
    }
  }
  return { rows: out, rejected, tables };
}

export interface RatingRowVerification {
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  checks: Array<{ name: string; pass: boolean; detail: string }>;
}

export function verifyRatingRow(
  row: { dateKey: string; agency: string; action: string; rating: string; ticker: string | null },
  opts: { nowMs: number; windowDays?: number } = { nowMs: Date.now() },
): RatingRowVerification {
  const checks: RatingRowVerification["checks"] = [];
  let rejected = false;
  const windowDays = opts.windowDays ?? RATING_ACTIONS_WINDOW_DAYS;

  const agencyOk = canonicalAgency(row.agency) != null;
  checks.push({
    name: "agency",
    pass: agencyOk,
    detail: agencyOk ? `agency "${row.agency}" is in the known set` : `agency "${row.agency}" is not a known rating agency`,
  });
  if (!agencyOk) rejected = true;

  const actionOk = (RATING_ACTION_KINDS as readonly string[]).includes(row.action);
  checks.push({
    name: "action",
    pass: actionOk,
    detail: actionOk ? `action "${row.action}" is in the schema's enum` : `action "${row.action}" is not one of ${RATING_ACTION_KINDS.join(" / ")}`,
  });
  if (!actionOk) rejected = true;

  const dateMs = parseRegisterDateMs(row.dateKey);
  if (dateMs == null) {
    checks.push({ name: "date-window", pass: false, detail: `dateKey "${row.dateKey}" unparseable` });
    rejected = true;
  } else {
    const ageDays = (opts.nowMs - dateMs) / 86_400_000;
    if (ageDays > windowDays) {
      checks.push({ name: "date-window", pass: false, detail: `action date ${row.dateKey} is older than the ${windowDays}-day reach-back window` });
      rejected = true;
    } else if (ageDays < -RATING_DATE_FUTURE_SLACK_DAYS) {
      checks.push({ name: "date-window", pass: false, detail: `action date ${row.dateKey} is more than ${RATING_DATE_FUTURE_SLACK_DAYS} days in the future` });
      rejected = true;
    } else {
      checks.push({ name: "date-window", pass: true, detail: `action date ${row.dateKey} is inside the ${windowDays}-day window` });
    }
  }

  checks.push({
    name: "ticker",
    pass: row.ticker != null,
    detail: row.ticker != null ? `ticker ${row.ticker} present` : "no ticker on the parsed row — the sweep resolves the company name",
  });
  if (rejected) return { verdict: "REJECTED", checks };

  return { verdict: "UNVERIFIED", checks };
}

async function logRatingVerification(entry: {
  entityKey: string;
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  field?: string | null;
  reason?: string | null;
  values?: Record<string, unknown> | null;
}): Promise<void> {
  await logVerificationRowForKind("rating-action", entry, "rating-actions-sweep");
}

function ratingKey(r: { ticker: string; agency: string; dateKey: string; rating: string; action: string }): string {
  return `${r.ticker}|${r.agency}|${r.dateKey}|${r.rating}|${r.action}`;
}

async function persistRatingRows(rows: Array<ParsedRatingAction & { ticker: string }>): Promise<{ written: number; duplicates: number }> {
  if (rows.length === 0) return { written: 0, duplicates: 0 };
  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const agencies = [...new Set(rows.map((r) => r.agency))];
  const dateKeys = [...new Set(rows.map((r) => r.dateKey))];
  const existing = await db.ratingActionRow.findMany({
    where: { ticker: { in: tickers }, agency: { in: agencies }, dateKey: { in: dateKeys } },
    select: { ticker: true, agency: true, dateKey: true, rating: true, action: true },
  });
  const seen = new Set(existing.map(ratingKey));
  const fresh: Array<ParsedRatingAction & { ticker: string }> = [];
  let duplicates = 0;
  for (const r of rows) {
    const k = ratingKey(r);
    if (seen.has(k)) {
      duplicates++;
      continue;
    }
    seen.add(k);
    fresh.push(r);
  }
  if (fresh.length === 0) return { written: 0, duplicates };
  await db.ratingActionRow.createMany({
    data: fresh.map((r) => ({
      ticker: r.ticker,
      agency: r.agency,
      action: r.action,
      rating: r.rating,
      outlook: r.outlook,
      dateKey: r.dateKey,
      sourceUrl: r.sourceUrl,
    })),
  });
  return { written: fresh.length, duplicates };
}

export interface RatingActionsSweepResult {
  ok: boolean;
  pages: number;
  parsed: number;

  unresolved: number;
  written: number;
  duplicates: number;

  rejected: number;
  tables: number;
  legs: Array<{ label: string; ok: boolean; note: string; rows: number }>;
  error?: string;
}

interface RatingActionsGlobalState {
  sweepInFlight: Promise<RatingActionsSweepResult> | null;
  lastSweepAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;
  bootDeferLogged?: boolean;
}
const SWEEP_GLOBAL = globalThis as typeof globalThis & { __ccRatingActionsSweep?: RatingActionsGlobalState };

function sweepGlobal(): RatingActionsGlobalState {
  return (SWEEP_GLOBAL.__ccRatingActionsSweep ??= {
    sweepInFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
  });
}

export function getLastRatingActionsSweepMs(): number {
  return sweepGlobal().lastSweepAtMs;
}

export function runRatingActionsSweep(options?: { force?: boolean; pages?: number }): Promise<RatingActionsSweepResult> {
  const force = options?.force === true;
  const g = sweepGlobal();
  if (g.sweepInFlight) return g.sweepInFlight;
  if (!force && Date.now() - g.lastSweepAtMs < RATING_ACTIONS_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, pages: 0, parsed: 0, unresolved: 0, written: 0, duplicates: 0, rejected: 0, tables: 0, legs: [],
      error: "rate-limited (swept recently)",
    });
  }
  g.sweepInFlight = (async (): Promise<RatingActionsSweepResult> => {
    const result: RatingActionsSweepResult = {
      ok: true, pages: 0, parsed: 0, unresolved: 0, written: 0, duplicates: 0, rejected: 0, tables: 0, legs: [],
    };
    try {

      try {
        const { fetchBseCreditRatingDirect } = await import("./bse-deterministic-lanes");
        const direct = await fetchBseCreditRatingDirect();
        result.legs.push({ label: "BSE Credit-Rating category feed (deterministic)", ok: direct.ok, note: direct.note, rows: direct.rowsWritten });
      } catch (e) {
        result.legs.push({ label: "BSE Credit-Rating category feed (deterministic)", ok: false, note: `leg failed: ${(e as Error).message?.slice(0, 120)}`, rows: 0 });
      }
      const maxPages = Math.max(1, options?.pages ?? RATING_ACTIONS_PAGES_PER_SWEEP);
      const candidates: ParsedRatingAction[] = [];
      for (let page = 1; page <= maxPages; page++) {
        const url = page === 1 ? TRENDLYNE_RATINGS_URL : `${TRENDLYNE_RATINGS_URL}?page=${page}`;
        const leg = await fetchRatingsPage(url, TRENDLYNE_RATINGS_URL);
        result.pages++;
        let rows = 0;
        if (leg.ok) {
          const parsedPage = parseRatingActionsHtml(leg.text);
          rows = parsedPage.rows.length;
          result.tables += parsedPage.tables;
          result.rejected += parsedPage.rejected.length;
          for (const rej of parsedPage.rejected) {
            void logRatingVerification({
              entityKey: rej.company ?? "(no company on the row)",
              verdict: "REJECTED",
              field: "agency/action/rating/date",
              reason: rej.reason,
            });
          }

          for (const row of parsedPage.rows) row.sourceUrl = row.sourceUrl ?? TRENDLYNE_RATINGS_URL;
          candidates.push(...parsedPage.rows);
        } else if (page > 1) {

          result.legs.push({ label: `Trendlyne credit-ratings page ${page}`, ok: false, note: `${leg.note} — stopping the page walk here`, rows: 0 });
          break;
        }
        result.legs.push({ label: `Trendlyne credit-ratings page ${page}`, ok: leg.ok, note: leg.note, rows });
        if (!leg.ok) break;
        if (rows === 0 && page > 1) break;
        if (page < maxPages) await sleep(PAGE_GAP_MS);
      }
      result.parsed = candidates.length;

      const names = [...new Set(candidates.map((c) => c.companyName))];
      const resolutions = new Map<string, { ticker: string } | null>();
      if (names.length > 0) {
        try {
          const resolved = await resolveCompanies(names);
          for (const [name, r] of resolved) resolutions.set(name, r != null ? { ticker: r.ticker } : null);
        } catch (e) {
          console.error("[rating-actions-sweep] name resolution failed:", (e as Error).message?.slice(0, 120));
        }
      }

      const nowMs = Date.now();
      const writable: Array<ParsedRatingAction & { ticker: string }> = [];
      for (const row of candidates) {
        const ticker = row.ticker ?? resolutions.get(row.companyName)?.ticker ?? null;
        if (ticker == null) {
          result.unresolved++;
          continue;
        }
        const v = verifyRatingRow({ ...row, ticker }, { nowMs });
        if (v.verdict === "REJECTED") {
          result.rejected++;
          void logRatingVerification({
            entityKey: `${ticker} | ${row.agency} | ${row.dateKey}`,
            verdict: "REJECTED",
            field: "agency/action/date",
            reason: v.checks.filter((c) => !c.pass).map((c) => `${c.name}: ${c.detail}`).join("; ").slice(0, 400),
            values: { agency: row.agency, action: row.action, rating: row.rating, dateKey: row.dateKey },
          });
          continue;
        }

        void logRatingVerification({
          entityKey: `${ticker} | ${row.agency} | ${row.dateKey}`,
          verdict: "UNVERIFIED",
          field: "rating",
          reason: "single-source parse (Trendlyne aggregation) — agency/action/grade/date gates passed; no second source exists to crosscheck",
          values: { agency: row.agency, action: row.action, rating: row.rating },
        });
        writable.push({ ...row, ticker });
      }

      const persisted = await persistRatingRows(writable);
      result.written = persisted.written;
      result.duplicates = persisted.duplicates;
      sweepGlobal().lastSweepAtMs = Date.now();
      console.log(
        `[rating-actions-sweep] done: ${result.pages} page(s) · ${result.tables} table(s) · ${result.parsed} action(s) parsed · ${result.written} written · ${result.duplicates} duplicates · ${result.unresolved} unresolved · ${result.rejected} rejected (gates)`,
      );
      return result;
    } catch (err) {
      sweepGlobal().lastSweepAtMs = Date.now();
      const msg = (err as Error).message?.slice(0, 160) ?? "sweep failed";
      console.error("[rating-actions-sweep] failed:", msg);
      return { ...result, ok: false, error: msg };
    }
  })().finally(() => {
    sweepGlobal().sweepInFlight = null;
  });
  return g.sweepInFlight;
}

const SLOT_DAY_IST = 1;
const SLOT_MINUTES_IST = 21 * 60;
const SLOT_WINDOW_MIN = 48 * 60;
const AUTO_TICK_MS = 30 * 60_000;

const LOCAL_BOOT_STAGGER_MS = 11 * 60_000;

function lastWeeklySlotStartMs(nowMs: number): number {
  const ist = new Date(nowMs + 5.5 * 3600_000);
  const daysBack = (ist.getUTCDay() - SLOT_DAY_IST + 7) % 7;
  const slotIstMidnight = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysBack, 0, SLOT_MINUTES_IST);
  return slotIstMidnight - 5.5 * 3600_000;
}

export async function ratingActionsAutoTick(nowMs: number = Date.now()): Promise<{ ran: boolean }> {
  const g = sweepGlobal();
  try {
    if (!g.armed) return { ran: false };

    if (!(await autoFetchEnabled())) return { ran: false };

    if (continuousSweepCoordinatorAlive()) return { ran: false };

    const graceLeft = bootGraceRemainingMs(LOCAL_BOOT_STAGGER_MS);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("Rating actions", graceLeft);
      }
      return { ran: false };
    }

    const slotStartMs = lastWeeklySlotStartMs(nowMs);
    const sinceSlotMin = (nowMs - slotStartMs) / 60_000;
    const inSlotWindow = sinceSlotMin >= 0 && sinceSlotMin < SLOT_WINDOW_MIN;

    const slotKey = `${istDateKey(slotStartMs)}#weekly#${SLOT_MINUTES_IST}`;
    if (inSlotWindow && g.lastSlotKey !== slotKey) {
      console.log("[rating-actions-sweep] weekly auto slot Monday 21:00 IST — sweeping the credit-rating actions feed…");
      const res = await runRatingActionsSweep({ force: true });

      const rationaleRes = await runRatingRationalesPass({ force: true });
      g.lastAutoSweepAtMs = Date.now();
      console.log(
        `[rating-actions-sweep] auto sweep done: ${res.written} written · ${res.duplicates} duplicates · ${res.unresolved} unresolved · ${res.rejected} rejected · rationales ${rationaleRes.filled} filled${res.error ? ` · ${res.error}` : ""}`,
      );
      if (res.ok) g.lastSlotKey = slotKey;
      return { ran: true };
    }
    return { ran: false };
  } catch (err) {
    console.error("[rating-actions-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false };
  } finally {
    const g2 = sweepGlobal();
    if (g2.armed) autoSchedule(AUTO_TICK_MS);
  }
}

function autoSchedule(ms: number): void {
  const g = sweepGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    sweepGlobal().timer = null;
    void ratingActionsAutoTick();
  }, ms);
}

export function ensureRatingActionsScheduler(): void {
  const g = sweepGlobal();
  g.armed = true;
  if (g.timer != null) return;
  autoSchedule(2_000);
}

export interface RatingActionsSchedule {
  armed: boolean;
  slots: readonly string[];
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
  lastSweepAt: string | null;
  rateLimitMs: number;
  inFlight: boolean;
  windowDays: number;
}

export interface RatingActionsStatus {
  totalRows: number;
  byAction: Record<string, number>;
  byAgency: Record<string, number>;
  distinctTickers: number;
  latestDateKey: string | null;
  oldestDateKey: string | null;

  fetched: boolean;
}

export async function getRatingActionsStatus(): Promise<RatingActionsStatus> {
  const [totalRows, latest, oldest, byActionRaw, byAgencyRaw, byTicker] = await Promise.all([
    db.ratingActionRow.count(),
    db.ratingActionRow.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } }),
    db.ratingActionRow.findFirst({ orderBy: { dateKey: "asc" }, select: { dateKey: true } }),
    db.ratingActionRow.groupBy({ by: ["action"], _count: { action: true } }),
    db.ratingActionRow.groupBy({ by: ["agency"], _count: { agency: true } }),
    db.ratingActionRow.groupBy({ by: ["ticker"], _count: { ticker: true } }),
  ]);
  const byAction: Record<string, number> = {};
  for (const r of byActionRaw) byAction[r.action] = r._count.action;
  const byAgency: Record<string, number> = {};
  for (const r of byAgencyRaw) byAgency[r.agency] = r._count.agency;
  return {
    totalRows,
    byAction,
    byAgency,
    distinctTickers: byTicker.length,
    latestDateKey: latest?.dateKey ?? null,
    oldestDateKey: oldest?.dateKey ?? null,
    fetched: totalRows > 0,
  };
}

export interface ParsedRationale {
  rationale: string | null;
  note: string;
}

export function parseRatingRationaleHtml(html: string): ParsedRationale {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&rsquo;/g, "'")
    .replace(/&lsquo;/g, "'")
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/[ \t]+/g, " ");

  const paras = text
    .split(/\n+/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length > 0);
  const HEADING = /(rationale|credit\s+profile|key\s+rating\s+drivers|rating\s+rationale|detailed\s+rationale)/i;
  const SUBSTANTIVE = (p: string): boolean =>
    p.length >= 160 && /[a-z]/i.test(p) && !HEADING.test(p) && /rating|debt|instrument|outlook|credit|cash\s+flow|liquidity|business|risk|profile/i.test(p);
  const headingIdx = paras.findIndex((p) => HEADING.test(p) && p.length < 160);
  if (headingIdx >= 0) {
    const after = paras.slice(headingIdx + 1).find((p) => SUBSTANTIVE(p));
    if (after) return { rationale: after.slice(0, 2000), note: "" };
  }
  const anywhere = paras.find((p) => SUBSTANTIVE(p));
  if (anywhere) return { rationale: anywhere.slice(0, 2000), note: "" };
  return { rationale: null, note: "no substantive rationale paragraph parsed from the page (shape unmatched or a JS shell) — honestly null, never a guess" };
}

export interface RatingRationalesPassResult {
  ok: boolean;

  candidates: number;

  hubOnlySkipped: number;
  fetched: number;
  filled: number;

  shapeMisses: number;
  note: string;
}

const RATIONALE_BATCH_CAP = 10;
const RATIONALE_GAP_MS = 1_500;

type RationaleState = { inflight: Promise<RatingRationalesPassResult> | null; lastRunMs: number };
const gRationale = globalThis as typeof globalThis & { __ratingRationalesState?: RationaleState };
function rationaleState(): RationaleState {
  gRationale.__ratingRationalesState ??= { inflight: null, lastRunMs: 0 };
  return gRationale.__ratingRationalesState;
}

export async function runRatingRationalesPass(options?: { force?: boolean }): Promise<RatingRationalesPassResult> {
  const st = rationaleState();
  if (st.inflight) return st.inflight;
  const now = Date.now();
  if (!options?.force && now - st.lastRunMs < 12 * 60 * 60_000) {
    return { ok: true, candidates: 0, hubOnlySkipped: 0, fetched: 0, filled: 0, shapeMisses: 0, note: "rate-limited (rationale pass ran < 12h ago — non-force no-op)" };
  }
  st.inflight = (async () => {
    const out: RatingRationalesPassResult = { ok: true, candidates: 0, hubOnlySkipped: 0, fetched: 0, filled: 0, shapeMisses: 0, note: "" };
    const notes: string[] = [];
    try {

      const cutoff = new Date(now - 90 * 86_400_000).toISOString().slice(0, 10);
      const recent = await db.ratingActionRow.findMany({
        where: { dateKey: { gte: cutoff }, rationale: null, sourceUrl: { not: null } },
        orderBy: { dateKey: "desc" },
        take: 60,
        select: { id: true, sourceUrl: true, ticker: true },
      });
      for (const r of recent) {
        if (r.sourceUrl === TRENDLYNE_RATINGS_URL) {
          out.hubOnlySkipped++;
          continue;
        }
        out.candidates++;
      }
      const targets = recent.filter((r) => r.sourceUrl && r.sourceUrl !== TRENDLYNE_RATINGS_URL).slice(0, RATIONALE_BATCH_CAP);
      for (let i = 0; i < targets.length; i++) {
        if (i > 0) await new Promise((res) => setTimeout(res, RATIONALE_GAP_MS));
        const t = targets[i]!;
        try {
          const res = await httpFetch(t.sourceUrl!, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
              Accept: "text/html,*/*",
            },
            timeoutMs: 15_000,
          });
          if (!res.ok) {
            notes.push(`${t.ticker}: HTTP ${res.status} on the rationale page — the row keeps its null, honestly retried later`);
            continue;
          }
          out.fetched++;
          const html = await readBodyBounded(res, 15_000);
          const parsed = parseRatingRationaleHtml(html);
          if (parsed.rationale == null) {
            out.shapeMisses++;
            continue;
          }
          await db.ratingActionRow.update({
            where: { id: t.id },
            data: { rationale: parsed.rationale, rationaleUrl: t.sourceUrl },
          });
          out.filled++;
        } catch (e) {
          notes.push(`${t.ticker}: rationale fetch failed (${(e as Error)?.message?.slice(0, 60) ?? "?"}) — the row keeps its null`);
        }
      }
      st.lastRunMs = Date.now();
      out.note =
        notes.length > 0
          ? notes.join("; ")
          : `rationale pass: ${out.candidates} per-row source(s) in the 90-day window${out.hubOnlySkipped ? ` · ${out.hubOnlySkipped} hub-only row(s) skipped (the aggregation page is not a rationale)` : ""} — ${out.fetched} fetched, ${out.filled} filled, ${out.shapeMisses} shape-miss(es)`;
      return out;
    } catch (e) {
      st.lastRunMs = Date.now();
      return { ...out, ok: false, note: `rationale pass failed: ${(e as Error)?.message?.slice(0, 140) ?? "unknown"}` };
    }
  })();
  try {
    return await st.inflight;
  } finally {
    st.inflight = null;
  }
}
