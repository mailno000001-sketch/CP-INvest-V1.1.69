import { db } from "@/lib/db";
import { istDateKey } from "./market-indicators";
import { splitCsvLine } from "./csv-line";

import { httpFetch, readBodyBounded } from "./http";
import { csvUrlFor } from "./bhavcopy-delivery";
import { classifyDelisted, type DelistedLedger } from "@/lib/engine/truth-archive";

const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const BACKFILL_GAP_MS = 1_500;

export interface ArchiveFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

function toFloat(v: string): number | null {
  if (v === "-" || v === "") return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toInt(v: string): bigint | null {
  if (v === "-" || v === "") return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

export async function fetchBhavcopyArchive(dateKey?: string): Promise<ArchiveFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(csvUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/csv,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (res.status === 403 || res.status === 401) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives refused the request (HTTP ${res.status}) — retry later; the archive day stays honestly absent` };
    }
    if (res.status === 404) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "no bhavcopy for this date (a holiday or ahead of publication) — nothing archived, nothing guessed" };
    }
    if (!res.ok) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `NSE archives returned HTTP ${res.status}` };
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the bhavcopy response had no data rows" };
    }

    const header = splitCsvLine(lines[0]!, true).map((h) => h.toUpperCase());
    const idx = (name: string) => header.indexOf(name);
    const iSym = idx("SYMBOL") >= 0 ? idx("SYMBOL") : idx("SYM");
    const iSer = idx("SER");
    const iIsin = idx("ISIN");
    const iPrev = idx("PREVCLOSE");
    const iOpen = idx("OPENPRIC");
    const iHigh = idx("HGHPRIC");
    const iLow = idx("LWPRIC");
    const iClose = idx("CLSPRIC");
    const iLast = idx("LASTPRIC");
    const iAvg = idx("AVGPRIC");
    const iQty = idx("TOTTRDQTY");
    const iVal = idx("TOTTRDVAL");
    const iTrades = idx("TOTALTRADES");
    const iDelivQty = idx("DELIVQTY");
    const iDelivPct = idx("DELIVPER");
    if (iSym < 0 || iSer < 0 || iClose < 0) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the CSV header did not match the documented bhavcopy format — parse refused rather than mis-archived" };
    }
    const maxIdx = Math.max(iSym, iSer, iClose, iPrev, iOpen, iHigh, iLow, iLast, iAvg, iQty, iVal, iTrades, iDelivQty, iDelivPct, iIsin);
    let rowsSeen = 0;
    let rowsWritten = 0;
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]!, true);
      if (cols.length <= maxIdx) continue;
      const symbol = cols[iSym]!.toUpperCase();
      const series = cols[iSer]!.toUpperCase();
      if (!/^[A-Z0-9.\-_&]{1,32}$/.test(symbol) || !/^[A-Z0-9]{1,6}$/.test(series)) continue;
      const isin = iIsin >= 0 ? cols[iIsin]!.trim() : "";
      const delivPctRaw = iDelivPct >= 0 ? cols[iDelivPct]! : "-";
      const delivPct = delivPctRaw !== "-" && delivPctRaw !== "" ? Number.parseFloat(delivPctRaw) : null;
      if (delivPct !== null && (!Number.isFinite(delivPct) || delivPct < 0 || delivPct > 100)) continue;
      rowsSeen++;
      await db.bhavcopyArchiveRow.upsert({
        where: { symbol_series_dateKey: { symbol, series, dateKey: key } },
        create: {
          symbol,
          series,
          dateKey: key,
          isin: /^[A-Z0-9]{12}$/.test(isin) ? isin : null,
          prevClose: toFloat(cols[iPrev] ?? "-"),
          open: toFloat(cols[iOpen] ?? "-"),
          high: toFloat(cols[iHigh] ?? "-"),
          low: toFloat(cols[iLow] ?? "-"),
          close: toFloat(cols[iClose]!),
          lastPrice: toFloat(cols[iLast] ?? "-"),
          avgPrice: toFloat(cols[iAvg] ?? "-"),
          totalTradedQty: iQty >= 0 ? toInt(cols[iQty]!) : null,
          totalTradedValue: iVal >= 0 ? toFloat(cols[iVal] ?? "-") : null,
          totalTrades: iTrades >= 0 ? toInt(cols[iTrades]!) : null,
          deliverableQty: iDelivQty >= 0 ? toInt(cols[iDelivQty]!) : null,
          deliveryPct: delivPct,
          source: "nse-bhavcopy-archive",
        },
        update: {
          isin: /^[A-Z0-9]{12}$/.test(isin) ? isin : null,
          prevClose: toFloat(cols[iPrev] ?? "-"),
          open: toFloat(cols[iOpen] ?? "-"),
          high: toFloat(cols[iHigh] ?? "-"),
          low: toFloat(cols[iLow] ?? "-"),
          close: toFloat(cols[iClose]!),
          lastPrice: toFloat(cols[iLast] ?? "-"),
          avgPrice: toFloat(cols[iAvg] ?? "-"),
          totalTradedQty: iQty >= 0 ? toInt(cols[iQty]!) : null,
          totalTradedValue: iVal >= 0 ? toFloat(cols[iVal] ?? "-") : null,
          totalTrades: iTrades >= 0 ? toInt(cols[iTrades]!) : null,
          deliverableQty: iDelivQty >= 0 ? toInt(cols[iDelivQty]!) : null,
          deliveryPct: delivPct,
        },
      });
      rowsWritten++;
    }
    if (rowsWritten === 0) {
      return { ok: false, dateKey: key, rowsSeen, rowsWritten: 0, note: `parsed ${rowsSeen} rows but archived none (symbol/series guards)` };
    }
    return { ok: true, dateKey: key, rowsSeen, rowsWritten, note: `${rowsWritten} scrips archived (of ${rowsSeen} parsed, ALL series)` };
  } catch (e) {
    return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `bhavcopy archive fetch failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}

export async function backfillBhavcopyArchive(days = 3): Promise<ArchiveFetchResult[]> {
  const out: ArchiveFetchResult[] = [];
  const d = new Date();
  let tried = 0;
  let calendarDaysWalked = 0;

  while (tried < days && calendarDaysWalked < 14) {
    const key = istDateKey(d);

    const keyDow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (keyDow !== 0 && keyDow !== 6) {
      tried++;
      out.push(await fetchBhavcopyArchive(key));
      if (tried < days) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
    }
    d.setTime(d.getTime() - 86_400_000);
    calendarDaysWalked++;
  }
  return out;
}

const BHAVCOPY_COVERAGE_WINDOW_DAYS = 420;

const BHAVCOPY_COVERAGE_MAX_DAYS = 20;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function planBhavcopyCoverageBackfill(
  priceDateKeys: readonly string[],
  archivedDateKeys: readonly string[],
  todayKey: string,
  maxDays: number,
): string[] {
  const archived = new Set(archivedDateKeys);
  const missing = new Set<string>();
  for (const key of priceDateKeys) {
    if (!ISO_DAY.test(key) || key > todayKey) continue;
    if (archived.has(key)) continue;
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    missing.add(key);
  }
  return [...missing].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)).slice(0, Math.max(0, maxDays));
}

export interface CoverageBackfillResult {

  attempted: number;

  okDays: number;

  scripRows: number;

  remainingHoles: number;

  windowDays: number;
  note: string;
}

export async function backfillBhavcopyCoverage(opts?: {
  windowDays?: number;
  maxDays?: number;
}): Promise<CoverageBackfillResult> {
  const windowDays = opts?.windowDays ?? BHAVCOPY_COVERAGE_WINDOW_DAYS;
  const maxDays = opts?.maxDays ?? BHAVCOPY_COVERAGE_MAX_DAYS;
  const windowStart = new Date(Date.now() - windowDays * 86_400_000).toISOString().slice(0, 10);
  const todayKey = new Date().toISOString().slice(0, 10);
  try {
    const [priceDays, archivedDays] = await Promise.all([
      db.stockPricePoint.groupBy({ by: ["dateKey"], where: { dateKey: { gte: windowStart } } }),
      db.bhavcopyArchiveRow.groupBy({ by: ["dateKey"], where: { dateKey: { gte: windowStart } } }),
    ]);
    const priceKeys = priceDays.map((d) => d.dateKey);
    const archivedKeys = archivedDays.map((d) => d.dateKey);
    const planUnbounded = planBhavcopyCoverageBackfill(priceKeys, archivedKeys, todayKey, Number.MAX_SAFE_INTEGER);
    const plan = planUnbounded.slice(0, Math.max(0, maxDays));
    const remainingBefore = planUnbounded.length;
    const coveredDays = priceKeys.filter((k) => archivedKeys.includes(k)).length;
    if (plan.length === 0) {
      return {
        attempted: 0,
        okDays: 0,
        scripRows: 0,
        remainingHoles: remainingBefore,
        windowDays: priceKeys.length,
        note:
          priceKeys.length === 0
            ? "no stored-price days in the coverage window yet — nothing to cover (status, not a defect)"
            : remainingBefore === 0
              ? coveredDays === priceKeys.length
                ? `every one of the ${priceKeys.length} stored-price trading day(s) in the window carries archived highs/lows — the ATR reads real ranges`
                : `all fetchable hole day(s) closed — the ${priceKeys.length - coveredDays} uncovered day(s) are weekends the exchange never published (never fetchable, never a hole)`
              : `${remainingBefore} hole day(s) known, 0 attempted this run (the per-run bound) — the next run takes the newest ${maxDays}`,
      };
    }
    const results: ArchiveFetchResult[] = [];
    for (let i = 0; i < plan.length; i++) {
      results.push(await fetchBhavcopyArchive(plan[i]));
      if (i < plan.length - 1) await new Promise((r) => setTimeout(r, BACKFILL_GAP_MS));
    }
    const ok = results.filter((r) => r.ok);
    const scripRows = ok.reduce((n, r) => n + r.rowsWritten, 0);

    const remainingHoles = Math.max(0, remainingBefore - ok.length);
    return {
      attempted: plan.length,
      okDays: ok.length,
      scripRows,
      remainingHoles,
      windowDays: priceKeys.length,
      note:
        ok.length === plan.length
          ? `H/L coverage lane: closed ${ok.length} hole day(s) (${scripRows.toLocaleString("en-IN")} scrip rows) — ${remainingHoles} hole day(s) remain for the next run`
          : ok.length === 0
            ? `H/L coverage lane: ${plan.length} hole day(s) tried, none archived (the exchange refused or the day has no bhavcopy — ${results[0]?.note?.slice(0, 90) ?? "unreachable"}) — the bars keep the honest close-synthesized note`
            : `H/L coverage lane: closed ${ok.length} of ${plan.length} hole day(s) tried (${scripRows.toLocaleString("en-IN")} scrip rows) — ${remainingHoles} hole day(s) remain for the next run`,
    };
  } catch (e) {
    return {
      attempted: 0,
      okDays: 0,
      scripRows: 0,
      remainingHoles: 0,
      windowDays: 0,
      note: `H/L coverage lane unreadable: ${(e as Error)?.message ?? "unknown error"} — honest degrade, nothing fetched`,
    };
  }
}

export interface ArchiveStatus {
  rows: number;
  dayCount: number;
  symbolCount: number;
  firstDay: string | null;
  lastDay: string | null;
  note: string;
}

export async function getArchiveStatus(): Promise<ArchiveStatus> {
  try {
    const [rows, days, symbols] = await Promise.all([
      db.bhavcopyArchiveRow.count(),
      db.bhavcopyArchiveRow.groupBy({ by: ["dateKey"] }),
      db.bhavcopyArchiveRow.groupBy({ by: ["symbol"] }),
    ]);
    if (days.length === 0) {
      return { rows: 0, dayCount: 0, symbolCount: 0, firstDay: null, lastDay: null, note: "no bhavcopy days archived yet — run FETCH ALL (the archive leg); every day planted from now on is a permanent fact" };
    }
    const sorted = days.map((d) => d.dateKey).sort();
    return {
      rows,
      dayCount: sorted.length,
      symbolCount: symbols.length,
      firstDay: sorted[0] ?? null,
      lastDay: sorted[sorted.length - 1] ?? null,
      note: `${rows.toLocaleString("en-IN")} archived row(s) over ${sorted.length} trading day(s) — ${symbols.length.toLocaleString("en-IN")} distinct symbols (ALL series, kept forever by design)`,
    };
  } catch {
    return { rows: 0, dayCount: 0, symbolCount: 0, firstDay: null, lastDay: null, note: "the archive status read failed — honest zeros, never guesses" };
  }
}

export interface DelistedLedgerRead {
  ledger: DelistedLedger;

  vanished: Array<{ symbol: string; lastSeenKey: string; firstSeenKey: string; why: string }>;
  note: string;
}

export async function getDelistedLedger(): Promise<DelistedLedgerRead> {
  try {
    const status = await getArchiveStatus();
    if (status.dayCount === 0) {

      const readFailed = status.note.includes("failed");
      return {
        ledger: classifyDelisted([], [], 10),
        vanished: [],
        note: readFailed
          ? "the delisted ledger read failed — the reading abstains"
          : "nothing archived yet — the delisted ledger is the archive's fruit; plant days first (FETCH ALL's market stage)",
      };
    }
    const EQUITY_SERIES = new Set(["EQ", "BE", "BZ", "SM", "ST", "RL", "BL", "IL", "OL"]);
    const rows = await db.bhavcopyArchiveRow.findMany({
      where: { series: { in: [...EQUITY_SERIES] } },
      select: { symbol: true, series: true, dateKey: true },
      orderBy: { dateKey: "asc" },
    });
    const facts = new Map<string, { symbol: string; firstSeenKey: string; lastSeenKey: string; lastSeries: string }>();
    for (const r of rows) {
      const f = facts.get(r.symbol);
      if (!f) facts.set(r.symbol, { symbol: r.symbol, firstSeenKey: r.dateKey, lastSeenKey: r.dateKey, lastSeries: r.series });
      else {
        f.lastSeenKey = r.dateKey;
        f.lastSeries = r.series;
      }
    }
    const symbols = [...facts.keys()];
    const companies = symbols.length
      ? await db.company.findMany({ where: { ticker: { in: symbols } }, select: { ticker: true } })
      : [];
    const companySet = new Set(companies.map((c) => c.ticker));
    const days = await db.bhavcopyArchiveRow.groupBy({ by: ["dateKey"] }).then((gs) => gs.map((g) => g.dateKey).sort());
    const ledger = classifyDelisted(
      [...facts.values()].map((f) => ({ ...f, inCompanyTable: companySet.has(f.symbol) })),
      days,
      10,
    );
    const vanished = ledger.entries
      .filter((e) => e.verdict === "VANISHED_FROM_EXCHANGE")
      .map((e) => ({ symbol: e.symbol, lastSeenKey: e.lastSeenKey, firstSeenKey: e.firstSeenKey, why: e.why }))
      .sort((a, b) => (a.lastSeenKey < b.lastSeenKey ? 1 : -1));
    return { ledger, vanished, note: ledger.note };
  } catch {
    return {
      ledger: classifyDelisted([], [], 10),
      vanished: [],
      note: "the delisted ledger read failed — the reading abstains",
    };
  }
}
