import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { getFoBasisRead, getFoRolloverRead } from "@/lib/market-data/bhavcopy-fo";
import { buildupWordOf } from "@/lib/market-data/options-oi";
import { rebalanceFlowRead, type PriceBar, type RebalanceEventObs } from "@/lib/engine/rebalance-flow";
import { getSlbRead, type SlbReadRow } from "@/lib/market-data/bhavcopy-slb";

import { subsidiaryStress } from "@/lib/engine/subsidiary-stress";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ force?: boolean; backfill?: boolean; resetBackfill?: boolean; backfillMaxDays?: number }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const { runBulkBlockDealsSweep, getBulkBlockDealsSchedule, getBulkBlockDealsStatus } = await import("@/lib/market-data/bulk-block-deals");
    const res = await runBulkBlockDealsSweep({
      force: body.force !== false,
      backfill: body.backfill !== false,
      resetBackfill: body.resetBackfill === true,
      backfillMaxDays: Number.isFinite(body.backfillMaxDays) && (body.backfillMaxDays ?? 0) > 0 ? Math.floor(body.backfillMaxDays as number) : 120,
    });
    const [schedule, status] = await Promise.all([getBulkBlockDealsSchedule(), getBulkBlockDealsStatus()]);
    return NextResponse.json({
      ok: res.ok,
      sweep: res,
      schedule,
      status,
      note: "Bulk/block deal registers swept (NSE + BSE, rolling 3-day + the crash-safe 3-year backfill walk). NSE legs are Akamai-blocked from datacenter IPs and degrade honestly — BSE legs and search angles still carry the dataset.",
    });
  } catch (error) {
    console.error("corporate-intel POST error", error);
    return NextResponse.json({ ok: false, error: "Bulk/block deals sweep failed" }, { status: 500 });
  }
}

export async function GET() {
  try {

    const [segments, capex, subsidiaries, deals, ratings, basis, rollover] = await Promise.all([
      db.segmentResult.findMany({
        orderBy: [{ periodEndKey: "desc" }, { ticker: "asc" }],
        take: 120,
        select: { id: true, ticker: true, periodEndKey: true, fy: true, quarter: true, segmentName: true, revenueCr: true, patCr: true, opmPct: true, sourceUrl: true },
      }).catch(() => []),
      db.capexProject.findMany({
        orderBy: [{ createdAt: "desc" }],
        take: 80,
        select: { id: true, ticker: true, name: true, capacity: true, capacityUnit: true, capexCr: true, status: true, announcedDateKey: true, commissioningDateKey: true, sourceUrl: true },
      }).catch(() => []),
      db.subsidiaryFinancial.findMany({
        orderBy: [{ createdAt: "desc" }],
        take: 80,
        select: { id: true, parentTicker: true, subsidiaryName: true, ownershipPct: true, fy: true, revenueCr: true, patCr: true, netWorthCr: true, sourceUrl: true },
      }).catch(() => []),
      db.bulkBlockDeal.findMany({
        orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
        take: 100,
        select: { id: true, dateKey: true, dealType: true, ticker: true, companyName: true, buyerName: true, sellerName: true, quantity: true, priceRupees: true, valueCr: true, sourceUrl: true },
      }).catch(() => []),
      db.ratingActionRow.findMany({
        orderBy: [{ dateKey: "desc" }, { createdAt: "desc" }],
        take: 80,
        select: { id: true, ticker: true, agency: true, action: true, rating: true, outlook: true, dateKey: true, sourceUrl: true, rationale: true, rationaleUrl: true },
      }).catch(() => []),
      getFoBasisRead().catch(() => null),
      getFoRolloverRead().catch(() => null),
    ]);

    let pcr: { value: number; dateKey: string } | null = null;
    let buildup: { word: string; dateKey: string } | null = null;
    try {
      const [latestPcr, latestBuildup] = await Promise.all([
        db.marketIndicatorPoint.findFirst({ where: { name: "OPT_PCR_NIFTY" }, orderBy: { dateKey: "desc" }, select: { value: true, dateKey: true } }),
        db.marketIndicatorPoint.findFirst({ where: { name: "OPT_BUILDUP_NIFTY" }, orderBy: { dateKey: "desc" }, select: { value: true, dateKey: true } }),
      ]);
      if (latestPcr != null && Number.isFinite(latestPcr.value)) pcr = { value: latestPcr.value, dateKey: latestPcr.dateKey };
      if (latestBuildup != null) buildup = { word: buildupWordOf(latestBuildup.value), dateKey: latestBuildup.dateKey };
    } catch {
      pcr = null;
      buildup = null;
    }

    const [rebalance, slb, bearEvidence] = await Promise.all([
      readRebalanceFlowBlock(),
      readSlbBlock(),
      readBearEvidenceBlock(),
    ]);

    const readBounded = async (

      findMany: ((args: { orderBy: Array<Record<string, "desc" | "asc">>; take: number; select: Record<string, true> }) => Promise<Array<Record<string, unknown>>>) | null,
      orderBy: Array<Record<string, "desc" | "asc">>,
      take: number,
      select: Record<string, true>,
    ): Promise<Array<Record<string, unknown>>> => {
      if (findMany == null) return [];
      try {
        return await findMany({ orderBy, take, select });
      } catch {
        return [];
      }
    };
    const [participantOi, fdaApprovals, fdaRecalls, quarterlyBs, legal, sebiOrders] = await Promise.all([
      readParticipantOiBlock(),
      readBounded(db.fdaApprovalRow.findMany.bind(db.fdaApprovalRow), [{ approvalDateKey: "desc" }, { createdAt: "desc" }], 40, {
        id: true, applicationNumber: true, drugName: true, applicantName: true,
        approvalDateKey: true, approvalType: true, dosageForm: true, note: true,
      }),

      readBounded(db.fdaRecallRow?.findMany != null ? db.fdaRecallRow.findMany.bind(db.fdaRecallRow) : null, [{ reportDateKey: "desc" }, { createdAt: "desc" }], 40, {
        id: true, recallNumber: true, recallingFirm: true, brandName: true, genericName: true,
        classification: true, status: true, reportDateKey: true, reasonForRecall: true, country: true,
      }),
      readBounded(db.quarterlyBalanceSheetRow.findMany.bind(db.quarterlyBalanceSheetRow), [{ periodEndKey: "desc" }, { ticker: "asc" }], 60, {
        id: true, ticker: true, fy: true, quarter: true, periodLabel: true, periodEndKey: true,
        shareCapitalCr: true, reservesCr: true, borrowingsCr: true, totalAssetsCr: true,
        cashFromOpsCr: true, netCashFlowCr: true,
      }),

      readBounded(db.legalProceedingRow.findMany.bind(db.legalProceedingRow), [{ dateKey: "desc" }, { createdAt: "desc" }], 40, {
        id: true, ticker: true, body: true, stage: true, caseNumber: true,
        dateKey: true, summary: true, partyName: true, sourceUrl: true, sourceName: true,
      }),

      readBounded(db.sebiOrderRow?.findMany != null ? db.sebiOrderRow.findMany.bind(db.sebiOrderRow) : null, [{ dateKey: "desc" }, { createdAt: "desc" }], 40, {
        id: true, ticker: true, orderNo: true, category: true,
        dateKey: true, summary: true, partyName: true, orderUrl: true, sourceName: true,
      }),
    ]);

    const dealsOut = deals.map((d) => ({ ...d, quantity: d.quantity == null ? null : Number(d.quantity) }));

    return NextResponse.json({
      ok: true,
      segments,
      capex,
      subsidiaries,
      deals: dealsOut,
      ratings,
      fo: {
        basis: basis ?? { asOfKey: null, rows: [], note: "the F&O basis read failed — honest empties, never guesses" },
        rollover: rollover ?? { asOfKey: null, rows: [], note: "the F&O rollover read failed — honest empties, never guesses" },
        pcr,
        buildup,
        note: "Market-wide research reads admitted by the owner's D-A order (2026-11-01): the futures basis, the rollover migration and the NIFTY index-level PCR + OI build-up. Per-strike option rows are NOT stored (zero consumers); the ban on F&O trading features, intraday and leverage stands (AGENTS.md Rule 8.2).",
      },
      rebalance,
      slb,
      bearEvidence,
      participantOi,
      legal,
      sebiOrders,
      fdaApprovals,
      fdaRecalls,
      quarterlyBs,
      note: "Every panel reads its own stored tables — nothing is fetched here. Empty panels mean the nightly fetchers have not run yet (run FETCH ALL or the matching fetch card in Settings → Data).",
    });
  } catch (error) {
    console.error("corporate-intel error", error);
    return NextResponse.json({ ok: false, error: "Corporate intel read failed" }, { status: 500 });
  }
}

const REBALANCE_MAX_EVENTS = 200;
const REBALANCE_PRICE_BARS = 500;

interface RebalanceStudyOut {
  ticker: string;
  kind: "ADD" | "REMOVE";
  effectiveDateKey: string | null;
  indexName: string | null;
  preWindowPct: number | null;
  postWindowPct: number | null;
  sample: boolean;
}

interface RebalancePanelBlock {
  eventCount: number;
  adds: RebalanceStudyOut[];
  removes: RebalanceStudyOut[];
  addPostDriftMedianPct: number | null;
  removePostDriftMedianPct: number | null;
  tilt: number | null;
  verdict: string;
  notes: string[];
  sourceNote: string;
  error: string | null;
}

const REBALANCE_SOURCE_NOTE =
  "Source: the terminal's own weekly NSE index-membership diffs (IndexRebalanceEvent) × stored daily closes (StockPricePoint — split/dividend-adjusted where backfilled, the latest ~500 bars per affected ticker), measured at read time by the rebalance-flow engine. Nothing is fetched here; empty lists mean the weekly membership-diff sweep has not stored events yet (run FETCH ALL or the index-rebalances card in Settings → Data).";

const emptyRebalanceBlock = (error: string): RebalancePanelBlock => ({
  eventCount: 0,
  adds: [],
  removes: [],
  addPostDriftMedianPct: null,
  removePostDriftMedianPct: null,
  tilt: null,
  verdict: "the index-rebalance flow read failed — nothing measured, nothing guessed",
  notes: [],
  sourceNote: REBALANCE_SOURCE_NOTE,
  error,
});

async function readRebalanceFlowBlock(): Promise<RebalancePanelBlock> {
  try {
    const rows = await db.indexRebalanceEvent.findMany({
      orderBy: [{ effectiveDateKey: "desc" }, { createdAt: "desc" }],
      take: REBALANCE_MAX_EVENTS,
      select: { indexName: true, symbol: true, eventName: true, effectiveDateKey: true },
    });

    const events: RebalanceEventObs[] = rows.map((r) => ({
      ticker: r.symbol,
      kind: r.eventName === "ADDED" ? "ADD" : "REMOVE",
      effectiveDateKey: r.effectiveDateKey,
    }));

    const prices: Record<string, PriceBar[]> = {};
    await Promise.all(
      [...new Set(events.map((e) => e.ticker))].map(async (ticker) => {
        try {
          const pts = await db.stockPricePoint.findMany({
            where: { ticker },
            orderBy: { dateKey: "desc" },
            take: REBALANCE_PRICE_BARS,
            select: { dateKey: true, close: true, adjustedClose: true },
          });
          prices[ticker] = pts.reverse().map((p) => ({ dateKey: p.dateKey, close: p.adjustedClose ?? p.close }));
        } catch (priceError) {
          console.error("corporate-intel rebalance price read failed", ticker, priceError);
          prices[ticker] = [];
        }
      }),
    );
    const read = rebalanceFlowRead(events, prices);

    const addRows = rows.filter((r) => r.eventName === "ADDED");
    const removeRows = rows.filter((r) => r.eventName !== "ADDED");
    const adds: RebalanceStudyOut[] = read.adds.map((s, i) => ({
      ticker: s.ticker,
      kind: s.kind,
      effectiveDateKey: addRows[i]?.effectiveDateKey ?? null,
      indexName: addRows[i]?.indexName ?? null,
      preWindowPct: s.preWindowPct,
      postWindowPct: s.postWindowPct,
      sample: s.sample,
    }));
    const removes: RebalanceStudyOut[] = read.removes.map((s, i) => ({
      ticker: s.ticker,
      kind: s.kind,
      effectiveDateKey: removeRows[i]?.effectiveDateKey ?? null,
      indexName: removeRows[i]?.indexName ?? null,
      preWindowPct: s.preWindowPct,
      postWindowPct: s.postWindowPct,
      sample: s.sample,
    }));
    return {
      eventCount: rows.length,
      adds,
      removes,
      addPostDriftMedianPct: read.addPostDriftMedianPct,
      removePostDriftMedianPct: read.removePostDriftMedianPct,
      tilt: read.tilt,
      verdict: read.verdict,
      notes: read.notes,
      sourceNote: REBALANCE_SOURCE_NOTE,
      error: null,
    };
  } catch (error) {
    console.error("corporate-intel rebalance-flow read failed", error);
    return emptyRebalanceBlock("the index-rebalance flow read failed — honest empties, never guesses");
  }
}

interface SlbRowOut {
  symbol: string;
  lendableQty: number | null;
  borrowedQty: number | null;
  demandQty: number | null;
  lendingFeePct: number | null;
}

interface SlbPanelBlock {
  asOfKey: string | null;
  topBorrowed: SlbRowOut[];
  topFees: SlbRowOut[];
  note: string;
  sourceNote: string;
  error: string | null;
}

const SLB_SOURCE_NOTE =
  "Source: the NSE securities-lending-&-borrowing session bhavcopy (SlbBhavcopyRow) — fetched daily by FETCH ALL's market stage / the auto-fetch-gated 21:00 pass and stored per session; this panel is that read's FIRST consumer. Nothing is fetched here, and until the owner's desktop live-probe confirms the candidate URL the read can stay honestly empty.";

const slbQtyOut = (v: bigint | null): number | null => (v == null ? null : Number(v));

async function readSlbBlock(): Promise<SlbPanelBlock> {
  try {

    const read = await getSlbRead();
    const toOut = (r: SlbReadRow): SlbRowOut => ({
      symbol: r.symbol,
      lendableQty: slbQtyOut(r.lendableQty),
      borrowedQty: slbQtyOut(r.borrowedQty),
      demandQty: slbQtyOut(r.demandQty),
      lendingFeePct: r.lendingFeePct,
    });
    return {
      asOfKey: read.asOfKey,
      topBorrowed: read.topBorrowed.map(toOut),
      topFees: read.topFees.map(toOut),
      note: read.note,
      sourceNote: SLB_SOURCE_NOTE,
      error: null,
    };
  } catch (error) {
    console.error("corporate-intel SLB read failed", error);
    return {
      asOfKey: null,
      topBorrowed: [],
      topFees: [],
      note: "the SLB read failed — honest empties, never guesses",
      sourceNote: SLB_SOURCE_NOTE,
      error: "the SLB read failed — honest empties, never guesses",
    };
  }
}

const BEAR_SHORT_TAKE = 200;

const BEAR_TOP_ROWS = 10;

const BEAR_SUBS_TAKE = 80;

interface BearShortRowOut {
  symbol: string;
  dateKey: string;
  shortQty: number;
  shortValueCr: number | null;
  pctOfEquity: number | null;

  change30dPct: number | null;
}

interface BearSubsidiaryRowOut {
  parentTicker: string;
  stressScore: 0 | 1 | 2 | null;
  lossPct: number | null;
  lossMakers: string[];
  note: string;
}

interface BearEvidencePanelBlock {
  shortInterest: {
    asOfKey: string | null;
    topRows: BearShortRowOut[];
    note: string;
  };
  slbUtilization: {
    asOfKey: string | null;
    topRows: Array<{ symbol: string; utilizationPct: number; lendingFeePct: number | null; borrowedQty: number; lendableQty: number }>;
    note: string;
  };
  subsidiaryStress: {
    rows: BearSubsidiaryRowOut[];
    note: string;
  };
  sourceNote: string;
  error: string | null;
}

const BEAR_SOURCE_NOTE =
  "Source: the NSE short-selling disclosure (ShortInterestRow — shares sold short and outstanding at day end), the NSE SLB session bhavcopy's own lendable/borrowed quantities (SlbBhavcopyRow — utilization = borrowed ÷ lendable, computed here at read time), and the subsidiary-stress engine over the stored SubsidiaryFinancial rows measured against each parent's own latest consolidated PAT. Nothing is fetched here; every empty list is an honest not-stored-yet state.";

async function readBearEvidenceBlock(): Promise<BearEvidencePanelBlock> {
  const empty: BearEvidencePanelBlock = {
    shortInterest: { asOfKey: null, topRows: [], note: "the short-interest read failed — honest empties, never guesses" },
    slbUtilization: { asOfKey: null, topRows: [], note: "the SLB utilization read failed — honest empties, never guesses" },
    subsidiaryStress: { rows: [], note: "the subsidiary-stress read failed — honest empties, never guesses" },
    sourceNote: BEAR_SOURCE_NOTE,
    error: null,
  };
  try {

    let shortBlock: BearEvidencePanelBlock["shortInterest"] = {
      asOfKey: null,
      topRows: [],
      note: "no short-selling disclosure rows stored yet — the NSE sweep has not stored a session (the fetcher ships against the real endpoint and runs on the owner's machine)",
    };
    try {
      const latestShort = await db.shortInterestRow.findMany({
        orderBy: { dateKey: "desc" },
        take: 1,
        select: { dateKey: true },
      });
      const asOfKey = latestShort[0]?.dateKey ?? null;
      if (asOfKey !== null) {
        const rows = await db.shortInterestRow.findMany({
          where: { dateKey: asOfKey },
          orderBy: [{ shortValueCr: "desc" }, { shortQty: "desc" }],
          take: BEAR_SHORT_TAKE,
          select: { symbol: true, shortQty: true, shortValueCr: true, pctOfEquity: true, dateKey: true },
        });

        const cutoffKey = new Date(Date.parse(`${asOfKey}T00:00:00Z`) - 30 * 86_400_000)
          .toISOString()
          .slice(0, 10);
        const priorRows = await db.shortInterestRow.findMany({
          where: { dateKey: { lte: cutoffKey } },
          orderBy: { dateKey: "desc" },
          take: 1200,
          select: { symbol: true, shortQty: true, dateKey: true },
        });
        const priorBySymbol = new Map<string, number>();
        for (const p of priorRows) {
          if (!priorBySymbol.has(p.symbol)) priorBySymbol.set(p.symbol, Number(p.shortQty));
        }
        const topRows: BearShortRowOut[] = rows
          .map((r) => {
            const qty = Number(r.shortQty);
            const prior = priorBySymbol.get(r.symbol) ?? null;
            return {
              symbol: r.symbol,
              dateKey: r.dateKey,
              shortQty: qty,
              shortValueCr: r.shortValueCr,
              pctOfEquity: r.pctOfEquity,
              change30dPct: prior !== null && prior > 0 ? ((qty - prior) / prior) * 100 : null,
            };
          })
          .sort((a, b) => (b.shortValueCr ?? 0) - (a.shortValueCr ?? 0) || b.shortQty - a.shortQty)
          .slice(0, BEAR_TOP_ROWS);
        shortBlock = {
          asOfKey,
          topRows,
          note:
            topRows.length === 0
              ? `the ${asOfKey} session stored rows but none carry a usable figure`
              : `session ${asOfKey}: the largest disclosed short positions, each vs its own ~30-day-earlier row (null = no honest pair)`,
        };
      }
    } catch (err) {
      console.error("corporate-intel bear short-interest read failed", err);
    }

    let slbBlock: BearEvidencePanelBlock["slbUtilization"] = {
      asOfKey: null,
      topRows: [],
      note: "no SLB session rows stored yet — the daily SLB leg has not stored a session",
    };
    try {
      const latestSlb = await db.slbBhavcopyRow.findMany({
        orderBy: { dateKey: "desc" },
        take: 1,
        select: { dateKey: true },
      });
      const slbAsOf = latestSlb[0]?.dateKey ?? null;
      if (slbAsOf !== null) {
        const rows = await db.slbBhavcopyRow.findMany({
          where: { dateKey: slbAsOf, lendableQty: { not: null }, borrowedQty: { not: null } },
          select: { symbol: true, lendableQty: true, borrowedQty: true, lendingFeePct: true, dateKey: true },
        });
        const topRows = rows
          .map((r) => {
            const lendable = Number(r.lendableQty);
            const borrowed = Number(r.borrowedQty);
            return lendable > 0 && borrowed >= 0
              ? {
                  symbol: r.symbol,
                  utilizationPct: Number(((borrowed / lendable) * 100).toFixed(2)),
                  lendingFeePct: r.lendingFeePct,
                  borrowedQty: borrowed,
                  lendableQty: lendable,
                }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => x !== null)
          .sort((a, b) => b.utilizationPct - a.utilizationPct)
          .slice(0, BEAR_TOP_ROWS);
        slbBlock = {
          asOfKey: slbAsOf,
          topRows,
          note:
            topRows.length === 0
              ? `the ${slbAsOf} session stored rows but none carries a lendable/borrowed pair — utilization is not computable`
              : `session ${slbAsOf}: the highest borrow-utilization names (borrowed ÷ lendable; ≥50% = borrow is hard)`,
        };
      }
    } catch (err) {
      console.error("corporate-intel bear SLB read failed", err);
    }

    let subsBlock: BearEvidencePanelBlock["subsidiaryStress"] = {
      rows: [],
      note: "no subsidiary rows stored yet — the subsidiary-financials sweep has not stored a parent",
    };
    try {
      const subRows = await db.subsidiaryFinancial.findMany({
        orderBy: { createdAt: "desc" },
        take: BEAR_SUBS_TAKE,
        select: { parentTicker: true, subsidiaryName: true, patCr: true, revenueCr: true, ownershipPct: true },
      });
      if (subRows.length > 0) {
        const parents = [...new Set(subRows.map((r) => r.parentTicker))];
        const parentCompanies = await db.company.findMany({
          where: { ticker: { in: parents } },
          include: { financials: { orderBy: { year: "asc" } } },
        });
        const latestFyByParent = new Map<string, { pat: number | null; revenue: number | null }>();
        for (const c of parentCompanies) {
          const latestFy = (c.financials ?? []).filter((f) => f.pat != null || f.revenue != null).slice(-1)[0] ?? null;
          latestFyByParent.set(c.ticker, { pat: latestFy?.pat ?? null, revenue: latestFy?.revenue ?? null });
        }
        const byParent = new Map<string, typeof subRows>();
        for (const r of subRows) {
          const list = byParent.get(r.parentTicker) ?? [];
          list.push(r);
          byParent.set(r.parentTicker, list);
        }
        const outRows: BearSubsidiaryRowOut[] = [];
        for (const [parent, rows] of byParent) {
          const fy = latestFyByParent.get(parent) ?? { pat: null, revenue: null };
          const read = subsidiaryStress(
            { pat: fy.pat, revenue: fy.revenue },
            rows.map((r) => ({ subsidiaryName: r.subsidiaryName, patCr: r.patCr, revenueCr: r.revenueCr, ownershipPct: r.ownershipPct })),
          );
          outRows.push({
            parentTicker: parent,
            stressScore: read.stressScore,
            lossPct: read.lossPct,
            lossMakers: read.lossMakers.slice(0, 5),
            note: read.note,
          });
        }
        outRows.sort((a, b) => (b.stressScore ?? -1) - (a.stressScore ?? -1) || (a.parentTicker < b.parentTicker ? -1 : 1));
        subsBlock = {
          rows: outRows.slice(0, BEAR_TOP_ROWS),
          note: `the subsidiary-stress engine over the newest ${subRows.length} stored subsidiary rows (${byParent.size} parent(s)): loss-makers' Σ|PAT| vs the parent's own latest consolidated PAT — a null score means the parent's consolidated PAT is missing/non-positive (the engine abstains, never guesses)`,
        };
      }
    } catch (err) {
      console.error("corporate-intel bear subsidiary read failed", err);
    }

    return {
      shortInterest: shortBlock,
      slbUtilization: slbBlock,
      subsidiaryStress: subsBlock,
      sourceNote: BEAR_SOURCE_NOTE,
      error: null,
    };
  } catch (error) {
    console.error("corporate-intel bear-evidence read failed", error);
    return { ...empty, error: "the bear-evidence read failed — honest empties, never guesses" };
  }
}

interface ParticipantOiOutRow {
  clientType: string;
  indexFutNet: number | null;
  stockFutNet: number | null;
  indexOptNet: number | null;
  stockOptNet: number | null;
}

interface ParticipantOiBlock {
  asOfKey: string | null;
  rows: ParticipantOiOutRow[];
  note: string;
  error: string | null;
}

const PARTICIPANT_OI_SOURCE_NOTE =
  "Source: the terminal's own NSE participant-wise open-interest rows (ParticipantOiRow — the daily participant-oi sweep). Net = long − short contracts per class; the five classes are the file's own (FII/FPI · DII · PRO · CLIENT · TPL). Nothing is fetched here; empty means the participant-OI sweep has not stored rows yet (run FETCH ALL or the matching fetch card in Settings → Data).";

const emptyParticipantOiBlock = (error: string): ParticipantOiBlock => ({
  asOfKey: null,
  rows: [],
  note: PARTICIPANT_OI_SOURCE_NOTE,
  error,
});

const oiNet = (l: number | null, s: number | null): number | null =>
  l != null && s != null ? l - s : null;

async function readParticipantOiBlock(): Promise<ParticipantOiBlock> {
  try {
    const latest = await db.participantOiRow.findFirst({
      orderBy: { dateKey: "desc" },
      select: { dateKey: true },
    });
    if (latest == null) return emptyParticipantOiBlock("no participant-OI rows stored yet");
    const rows = await db.participantOiRow.findMany({
      where: { dateKey: latest.dateKey },
      orderBy: { clientType: "asc" },
      select: {
        clientType: true,
        indexFutLong: true, indexFutShort: true,
        stockFutLong: true, stockFutShort: true,
        indexOptLong: true, indexOptShort: true,
        stockOptLong: true, stockOptShort: true,
      },
    });
    const out: ParticipantOiOutRow[] = rows.map((r) => ({
      clientType: r.clientType,
      indexFutNet: oiNet(r.indexFutLong, r.indexFutShort),
      stockFutNet: oiNet(r.stockFutLong, r.stockFutShort),
      indexOptNet: oiNet(r.indexOptLong, r.indexOptShort),
      stockOptNet: oiNet(r.stockOptLong, r.stockOptShort),
    }));
    return {
      asOfKey: latest.dateKey,
      rows: out,
      note: PARTICIPANT_OI_SOURCE_NOTE,
      error: null,
    };
  } catch (err) {
    console.error("corporate-intel participant-OI read failed", err);
    return emptyParticipantOiBlock("the participant-OI read failed — honest empties, never guesses");
  }
}
