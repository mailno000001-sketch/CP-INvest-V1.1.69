import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { saurabhMukherjeaTest } from "@/lib/engine/saurabh-mukherjea";
import type { CompanyProfile, CompanyType, YearlyFinancials } from "@/lib/engine/types";

export const dynamic = "force-dynamic";

const UNIVERSE_NOTE =
  "Today's listed universe — survivorship applies: companies that delisted before today are absent; a stock's presence in FY < target uses its stored history (a company with no stored fundamentals for that date is unassessable and excluded — a data requirement, not a cap).";

const fyEndKey = (fy: number): string => `${fy}-03-31`;

function toYearly(r: Record<string, unknown>): YearlyFinancials {
  const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    fiscalYear: String(r.fiscalYear ?? `FY${r.year}`),
    year: r.year as number,
    revenue: n(r.revenue),
    ebit: n(r.ebit),
    pat: n(r.pat),
    eps: n(r.eps),
    cfo: n(r.cfo),
    equity: n(r.equity),
    totalDebt: n(r.totalDebt),
    totalAssets: n(r.totalAssets),
    grossProfit: n(r.grossProfit),
    shares: n(r.shares),
    currentAssets: n(r.currentAssets),
    currentLiabilities: n(r.currentLiabilities),
  };
}

function toProfile(c: Record<string, unknown>): CompanyProfile {
  return {
    id: String(c.id),
    ticker: String(c.ticker),
    name: String(c.name),
    exchanges: String(c.exchanges ?? ""),
    sector: String(c.sector ?? ""),
    industry: String(c.industry ?? ""),
    companyType: (c.companyType === "financial" ? "financial" : "industrial") as CompanyType,
    description: "",
    businessOverview: "",
    moatNotes: "",
    managementNotes: "",
    moatScore: 0,
    riskNotes: "",
    dataProvenance: { source: "replay", asOf: "", methodology: "point-in-time slice", confidence: "illustrative" },
  };
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const fyRaw = url.searchParams.get("fy");

    const [priceFirst, priceLast] = await Promise.all([
      db.stockPricePoint.findFirst({ orderBy: { dateKey: "asc" }, select: { dateKey: true } }),
      db.stockPricePoint.findFirst({ orderBy: { dateKey: "desc" }, select: { dateKey: true } }),
    ]);
    const fyYears = await db.financialYear.findMany({
      distinct: ["year"],
      select: { year: true },
      orderBy: { year: "asc" },
    });
    const availableFys = fyYears
      .map((y) => y.year)
      .filter(
        (year) =>
          priceFirst != null &&
          priceLast != null &&
          fyEndKey(year) >= priceFirst.dateKey &&
          fyEndKey(year) <= priceLast.dateKey,
      );

    if (fyRaw == null || fyRaw.trim() === "") {
      return NextResponse.json({
        availableFys,
        priceCoverage: { from: priceFirst?.dateKey ?? null, to: priceLast?.dateKey ?? null },
        universeNote: UNIVERSE_NOTE,
        note:
          availableFys.length > 0
            ? "Replayable fiscal years (FY ends Mar 31 of the year), derived from the stored 5-year price coverage ∩ the stored fundamentals — pick one and press RUN REPLAY (pure local compute; nothing is fetched)."
            : "No replayable fiscal years yet — the replay needs stored price coverage that spans at least one FY-end (Mar 31) AND stored fundamentals for that year. Run the price backfill / FETCH ALL DATA to fill it.",
      });
    }

    const fy = Number(fyRaw);
    if (!Number.isInteger(fy) || fy < 2000 || fy > 2100) {
      return NextResponse.json(
        { ok: false, error: `Invalid fy "${fyRaw}" — pass an integer fiscal-year END year, e.g. ?fy=2024 for FY2023-24.`, availableFys },
        { status: 400 },
      );
    }
    if (!availableFys.includes(fy)) {
      return NextResponse.json(
        {
          ok: false,
          error: `FY${fy} is not replayable from the stored data — available FYs: ${availableFys.join(", ") || "none"}.`,
          availableFys,
        },
        { status: 400 },
      );
    }
    const fyEnd = fyEndKey(fy);

    const t0 = Date.now();

    const [fyRows, companies, priceRows] = await Promise.all([
      db.financialYear.findMany({
        where: { year: { lte: fy } },
        select: {
          companyId: true,
          fiscalYear: true,
          year: true,
          revenue: true,
          ebit: true,
          pat: true,
          eps: true,
          cfo: true,
          equity: true,
          totalDebt: true,
          totalAssets: true,
          grossProfit: true,
          shares: true,
          currentAssets: true,
          currentLiabilities: true,
        },
        orderBy: { year: "asc" },
      }),
      db.company.findMany({
        select: { id: true, ticker: true, name: true, exchanges: true, sector: true, industry: true, companyType: true },
      }),

      db.$queryRawUnsafe<Array<{ ticker: string; close: number }>>(
        "SELECT ticker, close, MAX(dateKey) FROM StockPricePoint WHERE dateKey <= ? GROUP BY ticker",
        fyEnd,
      ),
    ]);

    const lastCloseByTicker = new Map<string, number>();
    for (const p of priceRows) lastCloseByTicker.set(p.ticker, p.close);
    const fyByCompanyId = new Map<string, Record<string, unknown>[]>();
    for (const r of fyRows) {
      const list = fyByCompanyId.get(r.companyId) ?? [];
      list.push(r);
      fyByCompanyId.set(r.companyId, list);
    }

    let pass = 0;
    let nearPass = 0;
    let fail = 0;
    let insufficient = 0;
    let companiesScored = 0;
    let companiesWithPrice = 0;
    const notableCandidates: {
      ticker: string;
      name: string;
      saurabhMukherjeaStatus: string;
      priceAtFyEnd: number | null;
      peAtFyEnd: number | null;
    }[] = [];

    for (const c of companies) {
      const slice = fyByCompanyId.get(c.id);
      if (!slice || slice.length === 0) continue;
      const profile = toProfile(c);
      const financials = slice.map(toYearly);

      const twin = saurabhMukherjeaTest(profile, financials);
      switch (twin.status) {
        case "SAURABH MUKHERJEA PASS":
          pass++;
          break;
        case "NEAR PASS":
          nearPass++;
          break;
        case "FAIL":
          fail++;
          break;
        default:
          insufficient++;
      }

      const price = lastCloseByTicker.get(c.ticker) ?? null;

      const targetFyRow = slice.find((r) => r.year === fy);
      const targetEps = typeof targetFyRow?.eps === "number" ? (targetFyRow.eps as number) : null;
      const pe = price != null && targetEps != null && targetEps > 0 ? price / targetEps : null;

      companiesScored++;
      if (price != null) companiesWithPrice++;
      notableCandidates.push({
        ticker: c.ticker,
        name: c.name,
        saurabhMukherjeaStatus: twin.status,
        priceAtFyEnd: price,
        peAtFyEnd: pe,
      });
    }

    const statusRank = (s: string): number =>
      s === "SAURABH MUKHERJEA PASS" ? 0 : s === "NEAR PASS" ? 1 : s === "FAIL" ? 2 : 3;
    const notable = notableCandidates
      .sort((a, b) => {
        const ra = statusRank(a.saurabhMukherjeaStatus);
        const rb = statusRank(b.saurabhMukherjeaStatus);
        if (rb !== ra) return ra - rb;
        return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
      })
      .slice(0, 20);

    const computeMs = Date.now() - t0;

    return NextResponse.json({
      fy,
      fyEndDate: fyEnd,
      companiesScored,
      companiesWithPrice,
      saurabhMukherjea: { pass, nearPass, fail, insufficient },
      notable,
      computeMs,
      availableFys,
      universeNote: UNIVERSE_NOTE,
      note: `Point-in-time replay of FY${fy - 1}-${String(fy).slice(2)}: every company's financials were sliced to years ≤ ${fy} (a company whose later rows exist was scored on the ≤ ${fy} rows only), engines ran on the slice, price is the last stored close ≤ ${fyEnd}, and P/E divides by the target FY's own EPS. ${companiesScored - companiesWithPrice} company/companies had no stored price at that date and are listed without one (never dropped). Pure local compute — nothing was fetched.`,
    });
  } catch (err) {
    console.error("[api/replay] GET failed:", err);
    return NextResponse.json(
      { ok: false, error: "Replay failed — could not read the stored history. Try again in a moment." },
      { status: 500 },
    );
  }
}
