import { upsertRegulatorSeries, type RegulatorSeriesRow } from "./regulator-series-writer";
import { httpGet } from "./official-parse-helpers";
import { dematPeriodOfCell, htmlTablesToRows, parseNumberCell } from "./depository-stats";

export const GST_EWAY_STATS_URL = "https://ewaybillgst.gov.in/Statistics.aspx";

export const GST_EWAY_STATS_URL_ALT = "https://ewaybillgst1.gov.in/Statistics.aspx";

export const GST_EWAY_BILLS_BAND: [number, number] = [0.5, 30];

export const GST_EWAY_VALUE_BAND: [number, number] = [100_000, 20_000_000];

export interface EwayMonthRow {
  periodLabel: string;
  billsCr: number;
  valueCr: number | null;
}

export interface EwaySyncResult {
  ok: boolean;
  note: string;
  rowsWritten: number;
  rejected?: number;
}

export function parseEwayStatsTable(
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
): EwayMonthRow[] {
  const byLabel = new Map<string, EwayMonthRow>();
  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      const period = dematPeriodOfCell(String(row[c] ?? ""));
      if (period == null) continue;

      let billsCr: number | null = null;
      let billsAt = -1;
      for (let k = c + 1; k < row.length; k++) {
        const v = parseNumberCell(row[k] ?? "");
        if (v == null) continue;
        if (v >= GST_EWAY_BILLS_BAND[0] && v <= GST_EWAY_BILLS_BAND[1]) {
          billsCr = v;
          billsAt = k;
        }
        break;
      }
      if (billsCr == null || billsAt === -1) continue;

      let valueCr: number | null = null;
      for (let k = billsAt + 1; k < row.length; k++) {
        const v = parseNumberCell(row[k] ?? "");
        if (v == null) continue;
        if (v >= GST_EWAY_VALUE_BAND[0] && v <= GST_EWAY_VALUE_BAND[1]) valueCr = v;
        break;
      }
      const label = `${period.year}-${String(period.month).padStart(2, "0")}`;
      if (!byLabel.has(label)) byLabel.set(label, { periodLabel: label, billsCr, valueCr });
      break;
    }
  }
  return [...byLabel.values()];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function syncGstEwayStats(): Promise<EwaySyncResult> {
  try {
    let page = await httpGet(GST_EWAY_STATS_URL, "text");
    if (!page || !page.ok) {
      await sleep(2_000);
      page = await httpGet(GST_EWAY_STATS_URL_ALT, "text");
    }
    if (!page) {
      return { ok: false, note: "the e-way bill statistics portal unreachable (network/timeout) — runs on the owner's machine", rowsWritten: 0 };
    }
    if (!page.ok) {
      return { ok: false, note: `the e-way bill statistics portal refused (HTTP ${page.status}${page.status === 403 ? " — the datacenter bot-wall family" : ""}) — runs on the owner's machine`, rowsWritten: 0 };
    }
    const months = parseEwayStatsTable(htmlTablesToRows(page.text));
    if (!months.length) {
      return { ok: false, note: "the statistics page served no parseable monthly (period, bills, value) rows (layout changed or a bot-wall page) — documented shape, never a guess", rowsWritten: 0 };
    }
    const seriesRows: RegulatorSeriesRow[] = [];
    for (const m of months) {
      seriesRows.push({
        regulator: "GSTN",
        metricKey: "GST_EWAY_BILLS_CR",
        periodLabel: m.periodLabel,
        value: m.billsCr,
        unit: "Cr bills",
        band: GST_EWAY_BILLS_BAND,
        sourceUrl: GST_EWAY_STATS_URL,
        sourceName: "ewaybillgst.gov.in",
        note: "e-way bills generated (crore) — the real-economy goods-movement gauge",
      });
      if (m.valueCr != null) {
        seriesRows.push({
          regulator: "GSTN",
          metricKey: "GST_EWAY_VALUE_CR",
          periodLabel: m.periodLabel,
          value: m.valueCr,
          unit: "₹ Cr",
          band: GST_EWAY_VALUE_BAND,
          sourceUrl: GST_EWAY_STATS_URL,
          sourceName: "ewaybillgst.gov.in",
          note: "value of goods moved under e-way bills (₹ crore)",
        });
      }
    }
    const written = await upsertRegulatorSeries(seriesRows);
    return {
      ok: written.written > 0,
      note: written.written > 0 ? `${written.written} GSTN e-way series row(s) stored (${months.length} month(s))` : `all ${written.rejected.length} row(s) rejected by the writer gates`,
      rowsWritten: written.written,
      rejected: written.rejected.length,
    };
  } catch (err) {
    return { ok: false, note: `GST e-way sweep failed (${err instanceof Error ? err.message : String(err)})`, rowsWritten: 0 };
  }
}
