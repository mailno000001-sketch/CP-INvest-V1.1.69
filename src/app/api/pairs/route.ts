import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { COINT_MIN_OBS, engleGranger } from "@/lib/engine/cointegration";
import { persistPairsReads } from "@/lib/signal-ledger-service";

export const dynamic = "force-dynamic";

const UNIVERSE_SIZE = 120;

const CLOSES_PER_TICKER = 300;

const MAX_PAIR_CALLS = 600;

const HALF_LIFE_MIN_DAYS = 3;
const HALF_LIFE_MAX_DAYS = 60;

const TOP_PAIRS = 12;

const CACHE_TTL_MS = 15 * 60 * 1000;

interface PairRow {
  tickerA: string;
  nameA: string;
  tickerB: string;
  nameB: string;
  sector: string;
  hedgeRatio: number;
  adfStat: number;
  halfLifeDays: number;
  spreadZ: number;
  laggingTicker: string;
  entryNote: string;
}

interface PairsPayload {
  ok: boolean;
  pairs: PairRow[];
  nTested: number;
  capHit: boolean;
  note: string;
}

interface EligibleLeg {
  ticker: string;
  name: string;
  sector: string;
  marketCapCr: number;

  dates: string[];

  byDate: Map<string, number>;
}

const MEMO_GLOBAL = globalThis as typeof globalThis & {
  __pairsCointMemo?: { at: number; payload: PairsPayload };
};

async function computePairs(): Promise<PairsPayload> {

  const companies = await db.company.findMany({
    orderBy: { marketCapCr: "desc" },
    take: UNIVERSE_SIZE,
    select: { ticker: true, name: true, sector: true, marketCapCr: true },
  });

  const eligible: EligibleLeg[] = [];
  let withAnyCloses = 0;
  for (const c of companies) {
    const rows = await db.stockPricePoint.findMany({
      where: { ticker: c.ticker },
      orderBy: { dateKey: "desc" },
      take: CLOSES_PER_TICKER,
      select: { dateKey: true, close: true, adjustedClose: true },
    });
    if (rows.length > 0) withAnyCloses++;
    const byDate = new Map<string, number>();
    for (let i = rows.length - 1; i >= 0; i--) {

      const r = rows[i];
      const adj =
        typeof r.adjustedClose === "number" && Number.isFinite(r.adjustedClose) && r.adjustedClose > 0
          ? r.adjustedClose
          : null;
      const px = adj ?? (Number.isFinite(r.close) && r.close > 0 ? r.close : null);
      if (px === null) continue;
      byDate.set(r.dateKey, px);
    }
    if (byDate.size >= COINT_MIN_OBS) {
      eligible.push({
        ticker: c.ticker,
        name: c.name,
        sector: c.sector,
        marketCapCr: c.marketCapCr ?? 0,
        dates: [...byDate.keys()],
        byDate,
      });
    }
  }

  if (eligible.length < 2) {
    const why =
      companies.length === 0
        ? "no companies are loaded yet, so there is no universe to pair"
        : withAnyCloses === 0
          ? "no closes are stored for the top-120 universe, so no pair can be tested"
          : `only ${eligible.length} of ${companies.length} top-market-cap companies carry the ≥ ${COINT_MIN_OBS} stored closes a pair leg needs, and a pair needs two same-sector legs`;
    return {
      ok: false,
      pairs: [],
      nTested: 0,
      capHit: false,
      note: `needs stored daily closes — run FETCH ALL DATA first (${why}).`,
    };
  }

  const sectorMcap = new Map<string, number>();
  const sectorMembers = new Map<string, EligibleLeg[]>();
  for (const e of eligible) {
    sectorMcap.set(e.sector, (sectorMcap.get(e.sector) ?? 0) + e.marketCapCr);
    const bucket = sectorMembers.get(e.sector) ?? [];
    bucket.push(e);
    sectorMembers.set(e.sector, bucket);
  }
  const sectors = [...sectorMembers.entries()]
    .map(([sector, members]) => ({
      sector,
      members: members.sort((a, b) => (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0)),
    }))
    .sort((a, b) => {
      const d = (sectorMcap.get(b.sector) ?? 0) - (sectorMcap.get(a.sector) ?? 0);
      return d !== 0 ? d : a.sector < b.sector ? -1 : a.sector > b.sector ? 1 : 0;
    });

  let nTested = 0;
  let capHit = false;
  const survivors: PairRow[] = [];
  outer: for (const { sector, members } of sectors) {
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        if (nTested >= MAX_PAIR_CALLS) {
          capHit = true;
          break outer;
        }
        const legY = members[i];
        const legX = members[j];
        const yLogs: number[] = [];
        const xLogs: number[] = [];
        for (const d of legY.dates) {
          const pxX = legX.byDate.get(d);
          const pxY = legY.byDate.get(d);
          if (pxX !== undefined && pxY !== undefined) {
            yLogs.push(Math.log(pxY));
            xLogs.push(Math.log(pxX));
          }
        }
        const r = engleGranger(yLogs, xLogs);
        nTested++;
        const hr = r.hedgeRatio;
        const adf = r.adfStat;
        const hl = r.halfLifeDays;
        const z = r.spreadZ;
        const ls = r.lastSpread;
        if (r.cointegrated !== true || hr === null || adf === null || hl === null || z === null || ls === null) continue;
        if (hl < HALF_LIFE_MIN_DAYS || hl > HALF_LIFE_MAX_DAYS) continue;

        const laggard = ls > 0 ? legX : legY;
        const leader = ls > 0 ? legY : legX;
        survivors.push({
          tickerA: legY.ticker,
          nameA: legY.name,
          tickerB: legX.ticker,
          nameB: legX.name,
          sector,
          hedgeRatio: hr,
          adfStat: adf,
          halfLifeDays: hl,
          spreadZ: z,
          laggingTicker: laggard.ticker,
          entryNote:
            `${laggard.ticker} has drifted below its historical relationship with ${leader.ticker} (z = ${z.toFixed(1)}); ` +
            "the reading suggests the LAGGING side as the delivery-based swing candidate — both legs real shares, never a short.",
        });
      }
    }
  }

  const pairs = [...survivors]
    .sort((a, b) => Math.abs(b.spreadZ) - Math.abs(a.spreadZ))
    .slice(0, TOP_PAIRS);

  const capText = capHit
    ? `The ${MAX_PAIR_CALLS}-test cap was HIT — the tail of the sector list went untested this pass (sectors are walked largest-mcap-first and pairs alphabetical, so the cut is deterministic, never random).`
    : `The ${MAX_PAIR_CALLS}-test cap was not hit — every eligible same-sector pair was tested.`;
  const emptyWhy =
    nTested === 0
      ? `No sector in the top-${UNIVERSE_SIZE} universe carries two legs with ≥ ${COINT_MIN_OBS} stored closes each, so no same-sector pair exists to test yet — run FETCH ALL DATA.`
      : "";
  const note =
    `Engle-Granger over same-sector log-price pairs of the top ${UNIVERSE_SIZE} by market cap ` +
    `(newest ≤ ${CLOSES_PER_TICKER} stored closes per leg, calendars aligned, ${COINT_MIN_OBS}-pair floor): ` +
    `${nTested} pair test(s), ${survivors.length} cleared the 5% MacKinnon rail with a ${HALF_LIFE_MIN_DAYS}–${HALF_LIFE_MAX_DAYS}-trading-day half-life and a readable z. ` +
    `${emptyWhy}${capText} ` +
    "Delivery-based read: the swing takes the LAGGING side only, both legs real shares — no shorting, no derivatives.";
  return { ok: true, pairs, nTested, capHit, note };
}

export async function GET() {
  try {
    const memo = MEMO_GLOBAL.__pairsCointMemo;
    if (memo && Date.now() - memo.at < CACHE_TTL_MS) {
      return NextResponse.json(memo.payload);
    }
    const payload = await computePairs();
    if (payload.ok) {
      MEMO_GLOBAL.__pairsCointMemo = { at: Date.now(), payload };

      try {
        const top = payload.pairs.slice(0, 10);
        if (top.length > 0) {
          await persistPairsReads(
            new Date(),
            top.map((p) => ({
              leaderTicker: p.tickerA === p.laggingTicker ? p.tickerB : p.tickerA,
              laggingTicker: p.laggingTicker,
              sector: p.sector,
              hedgeRatio: p.hedgeRatio,
              spreadZ: p.spreadZ,
              halfLifeDays: p.halfLifeDays,
              entryNote: p.entryNote,
            })),
          );
        }
      } catch (err) {
        console.error("[pairs] persist failed:", (err as Error).message?.slice(0, 120));
      }
    } else {
      delete MEMO_GLOBAL.__pairsCointMemo;
    }
    return NextResponse.json(payload);
  } catch (error) {
    console.error("pairs route error", error);
    return NextResponse.json({
      ok: false,
      pairs: [],
      nTested: 0,
      capHit: false,
      note: "The cointegration pairs read failed on an unexpected error — nothing is fabricated; try again in a moment.",
    } satisfies PairsPayload);
  }
}
