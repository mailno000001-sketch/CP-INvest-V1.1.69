import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { fundOverlap, multiFundOverlap, type CombinedHoldingRow } from "@/lib/engine/fund-overlap";

export const dynamic = "force-dynamic";

const MAX_MULTI_FUNDS = 4;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const mode = (url.searchParams.get("mode") ?? "").trim().toLowerCase();
    if (mode === "" || mode === "pair") return await pairMode(url);
    if (mode === "multi") return await multiMode(url);
    if (mode === "portfolio") return await portfolioMode(url);
    return NextResponse.json({ ok: false, error: `unknown mode "${mode}" — use pair (default), multi or portfolio` }, { status: 400 });
  } catch (error) {
    console.error("fund-overlap error", error);
    return NextResponse.json({ ok: false, error: "Failed to compute the fund overlap" }, { status: 500 });
  }
}

async function pairMode(url: URL): Promise<Response> {
  const a = url.searchParams.get("a")?.trim();
  const b = url.searchParams.get("b")?.trim();
  if (!a || !b) {
    return NextResponse.json({ ok: false, error: "both ?a= and ?b= fund ids are required" }, { status: 400 });
  }
  if (a === b) {
    return NextResponse.json({ ok: false, error: "a fund cannot overlap itself — pick two different funds" }, { status: 400 });
  }
  const [fundA, fundB, holdingsA, holdingsB] = await Promise.all([
    db.mutualFund.findUnique({ where: { id: a }, select: { schemeName: true } }),
    db.mutualFund.findUnique({ where: { id: b }, select: { schemeName: true } }),
    db.fundHolding.findMany({ where: { fundId: a }, select: { ticker: true, stockName: true, weightPct: true } }),
    db.fundHolding.findMany({ where: { fundId: b }, select: { ticker: true, stockName: true, weightPct: true } }),
  ]);
  if (!fundA || !fundB) {
    return NextResponse.json({ ok: false, error: "one of the fund ids does not resolve to a stored fund" }, { status: 404 });
  }
  if (holdingsA.length === 0 || holdingsB.length === 0) {
    return NextResponse.json({
      fundA: fundA.schemeName,
      fundB: fundB.schemeName,
      overlap: null,
      note: "at least one fund has no stored holdings yet (the deep sweep persists them) — the overlap stays unsaid rather than guessed",
    });
  }
  return NextResponse.json({
    fundA: fundA.schemeName,
    fundB: fundB.schemeName,
    overlap: fundOverlap(holdingsA, holdingsB),
    note: "the disclosed portfolios as swept (monthly/quarterly disclosures lag; the weights are the fund's own)",
  });
}

async function resolveFund(token: string): Promise<{ id: string; schemeName: string } | null> {
  const byId = await db.mutualFund.findUnique({ where: { id: token }, select: { id: true, schemeName: true } });
  if (byId) return byId;
  if (token.trim().length > 0) {
    const byAmfi = await db.mutualFund.findUnique({ where: { amfiCode: token }, select: { id: true, schemeName: true } });
    if (byAmfi) return byAmfi;
  }
  return null;
}

async function multiMode(url: URL): Promise<Response> {
  const tokens = [...new Set(
    (url.searchParams.get("amfiCodes") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
  )];
  if (tokens.length < 2) {
    return NextResponse.json({ ok: false, error: "mode=multi needs 2–4 distinct funds (?amfiCodes=A,B,C — each the fund id or the AMFI scheme code)" }, { status: 400 });
  }
  if (tokens.length > MAX_MULTI_FUNDS) {
    return NextResponse.json({ ok: false, error: `at most ${MAX_MULTI_FUNDS} funds in the multi overlap (got ${tokens.length})` }, { status: 400 });
  }
  const funds: Array<{ id: string; schemeName: string }> = [];
  for (const token of tokens) {
    const fund = await resolveFund(token);
    if (!fund) {
      return NextResponse.json({ ok: false, error: `fund "${token}" does not resolve to a stored fund (id or AMFI code)` }, { status: 404 });
    }
    funds.push(fund);
  }
  const holdingsByFund = await Promise.all(
    funds.map((f) => db.fundHolding.findMany({ where: { fundId: f.id }, select: { ticker: true, stockName: true, weightPct: true } })),
  );

  const fundsOut = funds.map((f, i) => ({ id: f.id, schemeName: f.schemeName, holdingsCount: holdingsByFund[i]!.length }));
  const missing = fundsOut.filter((f) => f.holdingsCount === 0);
  if (missing.length > 0) {

    const pairs: unknown[] = [];
    for (let i = 0; i < funds.length; i++) {
      for (let j = i + 1; j < funds.length; j++) {
        const eitherMissing = holdingsByFund[i]!.length === 0 || holdingsByFund[j]!.length === 0;
        const cell = eitherMissing ? null : fundOverlap(holdingsByFund[i]!, holdingsByFund[j]!);
        pairs.push({
          aId: funds[i]!.id,
          bId: funds[j]!.id,
          aIndex: i,
          bIndex: j,
          coefficient: cell ? cell.overlapCoefficient : null,
          verdict: cell ? cell.verdict : null,
          commonCount: cell ? cell.common.length : null,
          note: eitherMissing ? "one of these funds has no stored holdings yet (the deep sweep persists them) — unsaid, not zero" : undefined,
        });
      }
    }
    return NextResponse.json({
      ok: true,
      mode: "multi",
      funds: fundsOut,
      pairs,
      aggregate: {
        overlapCoefficient: null,
        avgPairwise: null,
        verdict: null,
        note: `${
          missing.length === funds.length
            ? "none of these funds has any stored holdings yet"
            : missing.length === 1
              ? "one of these funds has no stored holdings yet"
              : `${missing.length} of these funds have no stored holdings yet`
        } — the equal-weight aggregate abstains rather than guessing`,
      },
      combinedTopHoldings: null,
      combinedSectors: null,
      sectorNote: "sector exposure needs the combined portfolio — unavailable until every fund's holdings are stored",
      note: "equal weights (each fund 1/n of the combined portfolio — stated, not AUM-weighted); the disclosed portfolios as swept (monthly/quarterly disclosures lag)",
    });
  }

  const multi = multiFundOverlap(funds.map((f, i) => ({ key: f.id, holdings: holdingsByFund[i]! })));
  const pairs = multi.pairs.map((p) => {
    const aIndex = funds.findIndex((f) => f.id === p.aKey);
    const bIndex = funds.findIndex((f) => f.id === p.bKey);
    return { aId: p.aKey, bId: p.bKey, aIndex, bIndex, coefficient: p.coefficient, verdict: p.verdict, commonCount: p.commonCount };
  });

  const resolvedTickers = [...new Set(
    holdingsByFund
      .flat()
      .filter((h) => typeof h.ticker === "string" && h.ticker.length > 0)
      .map((h) => h.ticker!.toUpperCase()),
  )];
  const sectorByTicker = new Map<string, string>();
  if (resolvedTickers.length > 0) {
    const companies = await db.company.findMany({ where: { ticker: { in: resolvedTickers } }, select: { ticker: true, sector: true } });
    for (const c of companies) sectorByTicker.set(c.ticker.toUpperCase(), c.sector);
  }
  const combinedTotalWeight = multi.combinedHoldings.reduce((s, h) => s + h.combinedWeightPct, 0);
  const sectorWeights = new Map<string, number>();
  let resolvedWeight = 0;
  for (const h of multi.combinedHoldings) {
    const sector = h.byTicker ? sectorByTicker.get(h.key) : undefined;
    if (sector) {
      sectorWeights.set(sector, (sectorWeights.get(sector) ?? 0) + h.combinedWeightPct);
      resolvedWeight += h.combinedWeightPct;
    }
  }
  const combinedSectors = [...sectorWeights.entries()]
    .map(([sector, weightPct]) => ({ sector, weightPct: Math.round(weightPct * 100) / 100 }))
    .sort((a, b) => b.weightPct - a.weightPct);
  const resolvedSharePct = combinedTotalWeight > 0 ? Math.round((resolvedWeight / combinedTotalWeight) * 1000) / 10 : null;
  const sectorNote =
    combinedSectors.length === 0
      ? "no combined holding resolves to a ticker with a stored sector — the sector view stays unsaid (FundHolding carries no sector column; sectors come from the ticker→Company join)"
      : `sectors via the ticker→Company join over the ${resolvedSharePct}% of the combined portfolio whose tickers resolved (the rest are disclosed-name-only rows — never guessed into a sector)`;

  return NextResponse.json({
    ok: true,
    mode: "multi",
    funds: fundsOut,
    pairs,
    aggregate: {
      overlapCoefficient: multi.aggregateOverlapCoefficient,
      avgPairwise: multi.avgPairwiseOverlap,
      verdict: multi.aggregateVerdict,
      note: multi.note,
    },
    combinedTopHoldings: multi.combinedHoldings.slice(0, 10) as CombinedHoldingRow[],
    combinedSectors,
    resolvedSharePct,
    sectorNote,
    note: "the disclosed portfolios as swept (monthly/quarterly disclosures lag; the weights are the funds' own)",
  });
}

async function portfolioMode(url: URL): Promise<Response> {
  const token = url.searchParams.get("amfiCode")?.trim();
  if (!token) {
    return NextResponse.json({ ok: false, error: "mode=portfolio needs ?amfiCode=<fund id or AMFI scheme code>" }, { status: 400 });
  }
  const fund = await resolveFund(token);
  if (!fund) {
    return NextResponse.json({ ok: false, error: `fund "${token}" does not resolve to a stored fund (id or AMFI code)` }, { status: 404 });
  }

  const scopeParam = url.searchParams.get("portfolio")?.trim();
  let scopeWhere: { id: string } | { type: { in: string[] } };
  let scopeLabel: string;
  if (scopeParam) {
    const scope = await db.portfolio.findFirst({ where: { OR: [{ id: scopeParam }, { name: scopeParam }] }, select: { id: true, name: true } });
    if (!scope) {
      return NextResponse.json({ ok: false, error: `portfolio "${scopeParam}" not found (id or exact name)` }, { status: 404 });
    }
    scopeWhere = { id: scope.id };
    scopeLabel = `portfolio "${scope.name}"`;
  } else {
    scopeWhere = { type: { in: ["coffee-can", "quality", "value", "custom"] } };
    scopeLabel = "all your stock portfolios combined (Saurabh Mukherjea · Quality · Value · Custom)";
  }

  const [fundHoldings, holdingRows] = await Promise.all([
    db.fundHolding.findMany({ where: { fundId: fund.id }, select: { ticker: true, stockName: true, weightPct: true } }),
    db.holding.findMany({
      where: { archivedAt: null, portfolio: scopeWhere },
      select: { quantity: true, allocationPct: true, company: { select: { ticker: true, name: true, price: true } } },
    }),
  ]);

  let liveValuedCount = 0;
  let allocationFallbackCount = 0;
  let skippedCount = 0;
  const byName = new Map<string, { ticker: string | null; stockName: string; value: number }>();
  for (const h of holdingRows) {
    const qty = h.quantity;
    const price = h.company?.price ?? null;
    let value: number | null = null;
    if (qty != null && qty > 0 && price != null && price > 0) {
      value = qty * price;
      liveValuedCount++;
    } else if (Number.isFinite(h.allocationPct) && h.allocationPct > 0) {
      value = h.allocationPct;
      allocationFallbackCount++;
    } else {
      skippedCount++;
      continue;
    }
    const ticker = h.company?.ticker ?? null;
    const key = ticker != null ? ticker.toUpperCase() : `name:${h.company?.name ?? ""}`;
    const existing = byName.get(key);
    if (existing) existing.value += value;
    else byName.set(key, { ticker, stockName: h.company?.name ?? "", value });
  }
  const totalValue = [...byName.values()].reduce((s, n) => s + n.value, 0);

  if (fundHoldings.length === 0 || byName.size === 0 || totalValue <= 0) {
    const why =
      fundHoldings.length === 0
        ? "the fund has no stored holdings yet (the deep sweep persists them)"
        : byName.size === 0 || totalValue <= 0
          ? "your portfolio book has no weight to read (holdings need a quantity × live price, or at least a stated allocation %)"
          : "";
    return NextResponse.json({
      ok: true,
      mode: "portfolio",
      fund: { id: fund.id, schemeName: fund.schemeName },
      portfolio: {
        scope: scopeLabel,
        holdingsCount: holdingRows.length,
        liveValuedCount,
        allocationFallbackCount,
        skippedCount,
        note: "live weights = quantity × current price; allocation % only where no quantity exists (stated, never guessed)",
      },
      overlap: null,
      note: `${why} — the overlap stays unsaid rather than guessed`,
    });
  }

  const portfolioList = [...byName.values()].map((n) => ({
    ticker: n.ticker,
    stockName: n.stockName,
    weightPct: (n.value / totalValue) * 100,
  }));
  const overlap = fundOverlap(fundHoldings, portfolioList);
  const perHolding = overlap.common.map((c) => ({
    key: c.key,
    byTicker: c.byTicker,
    fundWeightPct: c.weightPctA,
    portfolioWeightPct: c.weightPctB,
    contributionPct: Math.round(Math.min(c.weightPctA, c.weightPctB) * 100) / 100,
  }));

  return NextResponse.json({
    ok: true,
    mode: "portfolio",
    fund: { id: fund.id, schemeName: fund.schemeName },
    portfolio: {
      scope: scopeLabel,
      holdingsCount: holdingRows.length,
      liveValuedCount,
      allocationFallbackCount,
      skippedCount,
      note:
        `live weights = quantity × current price (${liveValuedCount} holding${liveValuedCount === 1 ? "" : "s"})` +
        (allocationFallbackCount > 0 ? `; ${allocationFallbackCount} by stated allocation % (no quantity stored — the fallback, said)` : "") +
        (skippedCount > 0 ? `; ${skippedCount} unweightable (neither) and excluded` : ""),
    },
    overlap: {
      positionsCountFund: overlap.positionsCountA,
      positionsCountPortfolio: overlap.positionsCountB,
      common: overlap.common,
      perHolding,
      overlapCoefficient: overlap.overlapCoefficient,
      verdict: overlap.verdict,
      uniqueToFund: overlap.uniqueToA,
      uniqueToPortfolio: overlap.uniqueToB,
      note: overlap.note,
    },
    note: "the fund's disclosed portfolio as swept vs your live book; matching is by resolved NSE ticker where the sweep resolved the fund's names, else the normalized disclosed name (the weaker key)",
  });
}
