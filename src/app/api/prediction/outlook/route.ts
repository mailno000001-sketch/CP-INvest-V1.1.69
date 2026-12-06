import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { scoreSentiment } from "@/lib/market-data/sentiment";

export const dynamic = "force-dynamic";
export const maxDuration = 60;


interface StockOutlookRow {
  ticker: string;
  name: string | null;
  sector: string | null;
  price: number | null;
  asOfKey: string;
  baseAnnualPct: number;
  p10AnnualPct: number | null;
  p50AnnualPct: number | null;
  p90AnnualPct: number | null;
  lossProb1yPct: number | null;
  m6BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y1BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y3BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y5BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  newsTilt: { label: "POSITIVE" | "NEUTRAL" | "NEGATIVE" | null; scorePct: number | null; items: number } | null;
}

interface FundOutlookRow {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  fundScore: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  volPct: number | null;
  outlookLabel: string | null;
  baseAnnualPct: number | null;
  bearAnnualPct: number | null;
  bullAnnualPct: number | null;
  y3BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
  y5BandPct: { bear: number | null; base: number | null; bull: number | null } | null;
}

const compound = (annualPct: number | null, years: number): number | null => {
  if (annualPct == null || !Number.isFinite(annualPct)) return null;
  return (Math.pow(1 + annualPct / 100, years) - 1) * 100;
};

const SENTIMENT_CAP = 25;

export async function GET() {
  try {
    const mcRows = await db.monteCarloOutcome.findMany({
      where: { horizonMonths: 12 },
      orderBy: [{ asOfKey: "desc" }, { createdAt: "desc" }],
      select: {
        ticker: true,
        asOfKey: true,
        baseAnnualPct: true,
        p10AnnualPct: true,
        p50AnnualPct: true,
        p90AnnualPct: true,
        lossProbPct: true,
      },
      take: 400,
    });
    const latestByTicker = new Map<string, (typeof mcRows)[number]>();
    for (const row of mcRows) {
      if (!latestByTicker.has(row.ticker)) latestByTicker.set(row.ticker, row);
    }
    const tickers = [...latestByTicker.keys()];
    const companies = tickers.length
      ? await db.company.findMany({
          where: { ticker: { in: tickers } },
          select: { ticker: true, name: true, sector: true, price: true },
        })
      : [];
    const companyByTicker = new Map(companies.map((c) => [c.ticker, c]));

    const stockRows: StockOutlookRow[] = tickers
      .map((t) => {
        const r = latestByTicker.get(t)!;
        const c = companyByTicker.get(t) ?? null;
        return {
          ticker: t,
          name: c?.name ?? null,
          sector: c?.sector ?? null,
          price: c?.price ?? null,
          asOfKey: r.asOfKey,
          baseAnnualPct: r.baseAnnualPct,
          p10AnnualPct: r.p10AnnualPct,
          p50AnnualPct: r.p50AnnualPct,
          p90AnnualPct: r.p90AnnualPct,
          lossProb1yPct: r.lossProbPct,
          m6BandPct: {
            bear: compound(r.p10AnnualPct, 0.5),
            base: compound(r.p50AnnualPct, 0.5),
            bull: compound(r.p90AnnualPct, 0.5),
          },
          y1BandPct: {
            bear: r.p10AnnualPct,
            base: r.p50AnnualPct,
            bull: r.p90AnnualPct,
          },
          y3BandPct: {
            bear: compound(r.p10AnnualPct, 3),
            base: compound(r.p50AnnualPct, 3),
            bull: compound(r.p90AnnualPct, 3),
          },
          y5BandPct: {
            bear: compound(r.p10AnnualPct, 5),
            base: compound(r.p50AnnualPct, 5),
            bull: compound(r.p90AnnualPct, 5),
          },
          newsTilt: null,
        };
      })
      .sort((a, b) => (b.p50AnnualPct ?? b.baseAnnualPct) - (a.p50AnnualPct ?? a.baseAnnualPct))
      .slice(0, 25);

    for (const row of stockRows.slice(0, SENTIMENT_CAP)) {
      try {
        const s = await scoreSentiment(row.ticker);
        if (s.ok && s.snapshot) {
          const tilt: "POSITIVE" | "NEUTRAL" | "NEGATIVE" =
            s.snapshot.label === "POSITIVE" ? "POSITIVE" : s.snapshot.label === "NEGATIVE" ? "NEGATIVE" : "NEUTRAL";
          row.newsTilt = {
            label: tilt,
            scorePct: s.snapshot.scorePct,
            items: s.itemCount,
          };
        }
      } catch {
        row.newsTilt = null;
      }
    }

    const funds = await db.mutualFund.findMany({
      where: { tier: "deep" },
      select: {
        id: true,
        schemeName: true,
        fundHouse: true,
        category: true,
        fundScore: true,
        return3yCagrPct: true,
        return5yCagrPct: true,
        analysisJson: true,
      },
      orderBy: { fundScore: "desc" },
      take: 60,
    });

    const byCat = new Map<string, number[]>();
    for (const f of funds) {
      if (f.return3yCagrPct == null || Number.isFinite(f.return3yCagrPct) === false) continue;
      const cat = f.category ?? "Unclassified";
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat)!.push(f.return3yCagrPct);
    }
    const median = (xs: number[]): number => {
      const s = [...xs].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };
    const catMedian = new Map<string, number>();
    for (const [cat, xs] of byCat) catMedian.set(cat, median(xs));
    const overallMedian = funds.some((f) => f.return3yCagrPct != null)
      ? median(funds.map((f) => f.return3yCagrPct ?? 0).filter((x) => Number.isFinite(x)))
      : null;

    const fundRows: FundOutlookRow[] = funds
      .map((f) => {
        let volPct: number | null = null;
        let outlookLabel: string | null = null;
        try {
          const a = f.analysisJson ? (JSON.parse(f.analysisJson) as { riskMetrics?: { volPct?: number | null }; prediction?: { label?: string | null } }) : null;
          volPct = a?.riskMetrics?.volPct ?? null;
          outlookLabel = a?.prediction?.label ?? null;
        } catch {
          volPct = null;
          outlookLabel = null;
        }
        const anchor = (f.category ? catMedian.get(f.category) : undefined) ?? overallMedian;
        const realized = f.return3yCagrPct ?? null;
        const baseAnnualPct = realized != null && anchor != null ? realized / 2 + anchor / 2 : realized;
        const band = volPct != null && Number.isFinite(volPct) ? Math.max(4, volPct * 1.25) : null;
        return {
          id: f.id,
          schemeName: f.schemeName,
          fundHouse: f.fundHouse,
          category: f.category,
          fundScore: f.fundScore,
          return3yCagrPct: f.return3yCagrPct,
          return5yCagrPct: f.return5yCagrPct,
          volPct,
          outlookLabel,
          baseAnnualPct: baseAnnualPct != null && Number.isFinite(baseAnnualPct) ? Math.round(baseAnnualPct * 10) / 10 : null,
          bearAnnualPct: baseAnnualPct != null && band != null ? Math.round((baseAnnualPct - band) * 10) / 10 : null,
          bullAnnualPct: baseAnnualPct != null && band != null ? Math.round((baseAnnualPct + band) * 10) / 10 : null,
          y3BandPct:
            baseAnnualPct != null && band != null
              ? {
                  bear: compound(baseAnnualPct - band, 3),
                  base: compound(baseAnnualPct, 3),
                  bull: compound(baseAnnualPct + band, 3),
                }
              : null,
          y5BandPct:
            baseAnnualPct != null && band != null
              ? {
                  bear: compound(baseAnnualPct - band, 5),
                  base: compound(baseAnnualPct, 5),
                  bull: compound(baseAnnualPct + band, 5),
                }
              : null,
        };
      })
      .filter((r) => r.baseAnnualPct != null)
      .sort((a, b) => (b.baseAnnualPct ?? -Infinity) - (a.baseAnnualPct ?? -Infinity))
      .slice(0, 20);

    return NextResponse.json({
      ok: true,
      stocks: {
        rows: stockRows,
        note:
          stockRows.length === 0
            ? "No stored forward-return distributions yet — the daily research pass (18:45 IST) writes them for every followed company; the outlook fills itself after the next pass. Nothing is guessed to fill this list."
            : "The engine's stored forward-return distribution (10,000 seeded paths, 12-month horizon) per followed company — the 6-month and 1-year bands are the annualised percentiles; the 3-year and 5-year columns compound the same annual pace. The news tilt is the stored-announcements sentiment (last 90 days). Ranked by the median (p50) pace, best first.",
        asOfKeys: [...new Set(stockRows.map((r) => r.asOfKey))].slice(0, 3),
      },
      funds: {
        rows: fundRows,
        note:
          fundRows.length === 0
            ? "No deep-studied funds yet — press DEEP SWEEP in the Mutual Funds view to fill the facts (returns, volatility, holdings); the fund outlook ranks only on measured data. Nothing is guessed to fill this list."
            : "The deep-studied funds' expected pace: base = the fund's realized 3-year CAGR shrunk halfway toward its category's median (an outperformer is credited for half of it, never all); the bear/bull band is ±1.25× the fund's own measured volatility. 3-year and 5-year columns compound the same annual pace. Ranked by the base pace, best first.",
      },
      disclaimer:
        "A pace reading from stored data and stored news — not advice. The engine never invents a number: rows without stored evidence stay out, and every band names its basis.",
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message?.slice(0, 200) ?? "outlook failed" }, { status: 500 });
  }
}
