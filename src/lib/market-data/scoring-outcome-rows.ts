import { db } from "@/lib/db";

import { resolveForwardReturn } from "@/lib/market-data/master-evidence-store";

const DAY_MS = 86_400_000;
const MONTH_MS = 30.44 * DAY_MS;

const CLOSE_TOLERANCE_DAYS = 45;

const SCORING_EVIDENCE_READ_CAP = 600;

export interface ScoringOutcomeRow {
  ticker: string;
  dateKey: string;
  ii: number | null;
  quality: number | null;
  compounder: number | null;
  ltis: number | null;
  mastersConsensus: number | null;
  realized12mPct: number | null;

  noPriceAfterWindow?: boolean;
}

export interface ScoringOutcomeRead {

  rows: ScoringOutcomeRow[];

  rowsRead: number;
  distinctTickers: number;

  rowsRealized: number;
  note: string;
}

const dateKeyOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

export async function readScoringOutcomeRows(options?: { take?: number }): Promise<ScoringOutcomeRead> {
  const cap = typeof options?.take === "number" && Number.isFinite(options.take) && options.take > 0 ? Math.floor(options.take) : SCORING_EVIDENCE_READ_CAP;

  const cutoffKey = dateKeyOf(Date.now() - (12 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS));
  const rawRows = await db.scoreSnapshotRow.findMany({
    where: { dateKey: { lte: cutoffKey } },
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: cap,
  });

  const seen = new Set<string>();
  const newest: Array<{
    ticker: string;
    dateKey: string;
    ii: number | null;
    quality: number | null;
    compounder: number | null;
    ltis: number | null;
    mastersConsensus: number | null;
  }> = [];
  for (const r of rawRows) {
    if (seen.has(r.ticker)) continue;
    seen.add(r.ticker);
    newest.push({
      ticker: r.ticker,
      dateKey: r.dateKey,
      ii: typeof r.iiScore === "number" ? r.iiScore : null,
      quality: typeof r.qualityScore === "number" ? r.qualityScore : null,
      compounder: typeof r.compounderScore === "number" ? r.compounderScore : null,
      ltis: typeof r.ltis === "number" ? r.ltis : null,
      mastersConsensus: typeof r.mastersConsensus === "number" ? r.mastersConsensus : null,
    });
  }

  const rows: ScoringOutcomeRow[] = [];
  for (const r of newest) {
    const baseMs = Date.parse(`${r.dateKey}T00:00:00Z`);
    let closes: Array<{ dateKey: string; close: number }> = [];
    if (Number.isFinite(baseMs)) {
      try {

        const pts = await db.stockPricePoint.findMany({
          where: {
            ticker: r.ticker,
            dateKey: {
              gte: dateKeyOf(baseMs - CLOSE_TOLERANCE_DAYS * DAY_MS),
              lte: dateKeyOf(baseMs + 12 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS),
            },
          },
          orderBy: { dateKey: "asc" },
          select: { dateKey: true, close: true },
        });
        closes = pts.map((p) => ({ dateKey: p.dateKey, close: p.close }));
      } catch {
        closes = [];
      }
    }
    const realized = resolveForwardReturn(closes, r.dateKey, 12);

    let noPriceAfterWindow = false;
    if (realized == null && Number.isFinite(baseMs)) {
      const probeKey = dateKeyOf(baseMs + 6 * MONTH_MS);
      noPriceAfterWindow = !closes.some((c) => c.dateKey > probeKey);
    }
    rows.push({ ...r, realized12mPct: realized, ...(noPriceAfterWindow ? { noPriceAfterWindow: true } : {}) });
  }

  const rowsRealized = rows.filter((r) => typeof r.realized12mPct === "number").length;
  const rowsNoPrice = rows.filter((r) => r.noPriceAfterWindow === true).length;
  const note =
    `read the newest matured score snapshot per ticker (capped at ${cap} rows, ${seen.size} distinct tickers; only snapshots ≥ 12 months old — younger ones cannot have a realized 12-month outcome yet) — ` +
    `${rowsRealized} of ${rows.length} rows carry a resolvable 12-month realized return; the rest are counted and dropped by the engines, never guessed` +
    (rowsNoPrice > 0
      ? ` · ${rowsNoPrice} row(s) carry the no-price-after-window mark (the stored close series stops within ~6 months of the snapshot — the DELISTING-shaped survivorship signal; could also be a fetch gap, named either way — the survivorship caveat is now a counted surface, not just a sentence)`
      : " · no no-price-after-window rows in this window (no delisting-shaped signal — the survivorship caveat stands as the usual sentence)");
  return { rows, rowsRead: rawRows.length, distinctTickers: seen.size, rowsRealized, note };
}
