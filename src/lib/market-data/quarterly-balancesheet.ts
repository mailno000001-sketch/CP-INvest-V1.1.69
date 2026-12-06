import { db } from "@/lib/db";
import type { TableData } from "./screener";
import { getScreenerData } from "./screener";
import { periodColumns, rowMap, pick, at } from "./live-fundamentals";
import { fyAndQuarterFor, periodEndKeyFor } from "./quarterly-results";

const BATCH_GAP_MS = 1_500;

export const BALANCE_SHEET_BATCH_MAX = 5;

export interface ParsedBalanceSheetRow {

  fy: number;

  quarter: number;

  periodLabel: string;

  periodEndKey: string;

  shareCapitalCr: number | null;
  reservesCr: number | null;
  borrowingsCr: number | null;
  otherLiabilitiesCr: number | null;
  totalLiabilitiesCr: number | null;
  fixedAssetsCr: number | null;
  cwipCr: number | null;
  investmentsCr: number | null;
  otherAssetsCr: number | null;
  totalAssetsCr: number | null;

  cashFromOpsCr: number | null;
  cashFromInvestingCr: number | null;
  cashFromFinancingCr: number | null;
  netCashFlowCr: number | null;
  freeCashFlowCr: number | null;
}

export function parseQuarterlyBalanceSheet(
  balanceSheet: TableData,
  cashFlow: TableData,
): ParsedBalanceSheetRow[] {
  const out: ParsedBalanceSheetRow[] = [];
  const bsMap = rowMap(balanceSheet);
  const bsShareCapital = pick(bsMap, "Equity Capital", "Share Capital");
  const bsReserves = pick(bsMap, "Reserves", "Reserves and Surplus");
  const bsBorrowings = pick(bsMap, "Borrowings", "Total Borrowings");
  const bsOtherLiab = pick(bsMap, "Other Liabilities", "Other Liabilities and Provisions");
  const bsTotalLiab = pick(bsMap, "Total Liabilities", "Total Equity and Liabilities");
  const bsFixedAssets = pick(bsMap, "Fixed Assets", "Net Fixed Assets");
  const bsCwip = pick(bsMap, "CWIP", "Capital Work in Progress");
  const bsInvestments = pick(bsMap, "Investments");
  const bsOtherAssets = pick(bsMap, "Other Assets");
  const bsTotalAssets = pick(bsMap, "Total Assets");

  const cfMap = rowMap(cashFlow);
  const cfOps = pick(cfMap, "Cash from Operating Activity", "Cash from Operations");
  const cfInvesting = pick(cfMap, "Cash from Investing Activity");
  const cfFinancing = pick(cfMap, "Cash from Financing Activity");
  const cfNet = pick(cfMap, "Net Cash Flow");
  const cfFree = pick(cfMap, "Free Cash Flow");
  const cfIndexByLabel = new Map<string, number>();
  for (let i = 0; i < cashFlow.headers.length; i++) {
    const label = (cashFlow.headers[i] ?? "").trim();
    if (label && !cfIndexByLabel.has(label)) cfIndexByLabel.set(label, i);
  }
  const cfAt = (vals: (number | null)[] | null, label: string): number | null => {
    const idx = cfIndexByLabel.get(label);
    if (idx === undefined) return null;
    return at(vals, { index: idx });
  };

  for (const col of periodColumns(balanceSheet.headers)) {
    const periodLabel = (balanceSheet.headers[col.index] ?? "").trim();
    const shareCapitalCr = at(bsShareCapital, col);
    const reservesCr = at(bsReserves, col);
    const borrowingsCr = at(bsBorrowings, col);
    const otherLiabilitiesCr = at(bsOtherLiab, col);
    const totalLiabilitiesCr = at(bsTotalLiab, col);
    const fixedAssetsCr = at(bsFixedAssets, col);
    const cwipCr = at(bsCwip, col);
    const investmentsCr = at(bsInvestments, col);
    const otherAssetsCr = at(bsOtherAssets, col);
    const totalAssetsCr = at(bsTotalAssets, col);
    const cashFromOpsCr = cfAt(cfOps, periodLabel);
    const cashFromInvestingCr = cfAt(cfInvesting, periodLabel);
    const cashFromFinancingCr = cfAt(cfFinancing, periodLabel);
    const netCashFlowCr = cfAt(cfNet, periodLabel);
    const freeCashFlowCr = cfAt(cfFree, periodLabel);
    const anyValue = [
      shareCapitalCr, reservesCr, borrowingsCr, otherLiabilitiesCr, totalLiabilitiesCr,
      fixedAssetsCr, cwipCr, investmentsCr, otherAssetsCr, totalAssetsCr,
      cashFromOpsCr, cashFromInvestingCr, cashFromFinancingCr, netCashFlowCr, freeCashFlowCr,
    ].some((v) => v !== null);
    if (!anyValue) continue;
    const { fy, quarter } = fyAndQuarterFor(col.month, col.year);
    out.push({
      fy,
      quarter,
      periodLabel,
      periodEndKey: periodEndKeyFor(col.month, col.year),
      shareCapitalCr,
      reservesCr,
      borrowingsCr,
      otherLiabilitiesCr,
      totalLiabilitiesCr,
      fixedAssetsCr,
      cwipCr,
      investmentsCr,
      otherAssetsCr,
      totalAssetsCr,
      cashFromOpsCr,
      cashFromInvestingCr,
      cashFromFinancingCr,
      netCashFlowCr,
      freeCashFlowCr,
    });
  }
  return out;
}

export interface BalanceSheetPersistResult {
  ok: boolean;

  written: number;

  updated: number;

  unchanged: number;
  note?: string;
}

const NUMERIC_LEGS = [
  "shareCapitalCr", "reservesCr", "borrowingsCr", "otherLiabilitiesCr", "totalLiabilitiesCr",
  "fixedAssetsCr", "cwipCr", "investmentsCr", "otherAssetsCr", "totalAssetsCr",
  "cashFromOpsCr", "cashFromInvestingCr", "cashFromFinancingCr", "netCashFlowCr", "freeCashFlowCr",
] as const;

export async function persistQuarterlyBalanceSheet(
  ticker: string,
  rows: ParsedBalanceSheetRow[],
): Promise<BalanceSheetPersistResult> {
  const out: BalanceSheetPersistResult = { ok: true, written: 0, updated: 0, unchanged: 0 };
  if (!rows.length) return out;
  try {
    const t = ticker.trim().toUpperCase();
    const existing = await db.quarterlyBalanceSheetRow.findMany({ where: { ticker: t } });
    const byKey = new Map(existing.map((r) => [r.periodEndKey, r]));

    for (const q of rows) {
      const prior = byKey.get(q.periodEndKey);
      const data: Record<string, unknown> = {};
      for (const leg of NUMERIC_LEGS) {
        const fresh = q[leg];
        const stored = prior ? (prior as unknown as Record<string, number | null>)[leg] : null;
        if (fresh != null && (stored == null || Math.abs(fresh - stored) > 0.005)) {
          data[leg] = fresh;
        }
      }

      if (!prior) {
        await db.quarterlyBalanceSheetRow.upsert({
          where: { ticker_periodEndKey: { ticker: t, periodEndKey: q.periodEndKey } },
          create: {
            ticker: t,
            fy: q.fy,
            quarter: q.quarter,
            periodLabel: q.periodLabel,
            periodEndKey: q.periodEndKey,
            shareCapitalCr: q.shareCapitalCr,
            reservesCr: q.reservesCr,
            borrowingsCr: q.borrowingsCr,
            otherLiabilitiesCr: q.otherLiabilitiesCr,
            totalLiabilitiesCr: q.totalLiabilitiesCr,
            fixedAssetsCr: q.fixedAssetsCr,
            cwipCr: q.cwipCr,
            investmentsCr: q.investmentsCr,
            otherAssetsCr: q.otherAssetsCr,
            totalAssetsCr: q.totalAssetsCr,
            cashFromOpsCr: q.cashFromOpsCr,
            cashFromInvestingCr: q.cashFromInvestingCr,
            cashFromFinancingCr: q.cashFromFinancingCr,
            netCashFlowCr: q.netCashFlowCr,
            freeCashFlowCr: q.freeCashFlowCr,
          },
          update: {},
        });
        out.written++;
      } else if (Object.keys(data).length > 0) {
        await db.quarterlyBalanceSheetRow.update({ where: { id: prior.id }, data });
        out.updated++;
      } else {
        out.unchanged++;
      }
    }
    if (out.written || out.updated) {
      console.log(
        `[quarterly-balancesheet] ${t}: ${out.written} written, ${out.updated} updated (screener #balance-sheet + #cash-flow tables)`,
      );
    }
  } catch (err) {
    console.warn(
      `[quarterly-balancesheet] persist failed for ${ticker} (non-fatal):`,
      (err as Error).message?.slice(0, 120),
    );
    return { ...out, ok: false, note: (err as Error).message?.slice(0, 160) ?? "persist failed" };
  }
  return out;
}

export interface BalanceSheetSyncResult {
  ok: boolean;
  ticker: string;
  written: number;
  updated: number;
  unchanged: number;
  note: string;
}

export async function syncQuarterlyBalanceSheet(ticker: string): Promise<BalanceSheetSyncResult> {
  const t = ticker.trim().toUpperCase();
  const fail = (note: string): BalanceSheetSyncResult => ({ ok: false, ticker: t, written: 0, updated: 0, unchanged: 0, note });
  try {
    const sd = await getScreenerData(t);
    const rows = parseQuarterlyBalanceSheet(sd.balanceSheet, sd.cashFlow);
    if (!rows.length) {
      return fail("the page served no balance-sheet/cash-flow period columns — nothing stored, nothing guessed");
    }
    const res = await persistQuarterlyBalanceSheet(t, rows);
    return {
      ok: res.ok,
      ticker: t,
      written: res.written,
      updated: res.updated,
      unchanged: res.unchanged,
      note: res.ok
        ? `${res.written} written, ${res.updated} updated, ${res.unchanged} unchanged (${sd.variant} page, ${rows.length} period column(s))`
        : (res.note ?? "persist failed"),
    };
  } catch (e) {
    return fail(`balance-sheet sync failed: ${(e as Error)?.message ?? "unknown error"}`);
  }
}

export interface BalanceSheetBatchResult {
  ok: boolean;
  processed: number;
  written: number;
  updated: number;
  results: BalanceSheetSyncResult[];
  note: string;
}

export async function syncQuarterlyBalanceSheetBatch(
  tickers: string[],
  opts?: { pauseMs?: number; sync?: (ticker: string) => Promise<BalanceSheetSyncResult> },
): Promise<BalanceSheetBatchResult> {
  const sync = opts?.sync ?? syncQuarterlyBalanceSheet;
  const pause = opts?.pauseMs ?? BATCH_GAP_MS;
  const clean = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))].slice(0, BALANCE_SHEET_BATCH_MAX);
  const out: BalanceSheetBatchResult = { ok: false, processed: 0, written: 0, updated: 0, results: [], note: "" };
  if (!clean.length) {
    out.note = "no tickers to sync";
    return out;
  }
  for (let i = 0; i < clean.length; i++) {
    if (i > 0 && pause > 0) await new Promise((r) => setTimeout(r, pause));
    const res = await sync(clean[i]!);
    out.results.push(res);
    out.processed++;
    if (res.ok) {
      out.ok = true;
      out.written += res.written;
      out.updated += res.updated;
    }
  }
  const failures = out.results.filter((r) => !r.ok).length;
  out.note =
    `${out.processed} ticker(s) synced (batch cap ${BALANCE_SHEET_BATCH_MAX}) — ` +
    `${out.written} row(s) written, ${out.updated} updated, ${failures} failure(s)`;
  return out;
}
