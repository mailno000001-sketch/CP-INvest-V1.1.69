import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { persistenceMatrix, planTypeOfSchemeName } from "@/lib/engine/fund-rolling";
import { managerChangeEffect } from "@/lib/engine/manager-effect";

import { parseExitLoadPct, fetchFundTerms } from "@/lib/market-data/fund-terms";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ fundId?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const fundId = body.fundId?.trim();
    if (!fundId) {
      return NextResponse.json({ ok: false, error: "fundId is required" }, { status: 400 });
    }
    const result = await fetchFundTerms(fundId);
    return NextResponse.json(result, { status: result.ok ? 200 : 502 });
  } catch (error) {
    console.error("fund-terms fetch error", error);
    return NextResponse.json({ ok: false, error: "Failed to fetch the fund terms" }, { status: 500 });
  }
}
export async function GET(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "?id= fund id is required" }, { status: 400 });
    }
    const fund = await db.mutualFund.findUnique({
      where: { id },
      select: {
        schemeName: true,

        exitLoadNote: true,
        benchmarkLabel: true,
        termsSourceUrl: true,
        termsUpdatedAt: true,
      },
    });
    if (!fund) {
      return NextResponse.json({ ok: false, error: "fund id does not resolve to a stored fund" }, { status: 404 });
    }
    const [navRows, styleRows] = await Promise.all([
      db.fundNavPoint.findMany({ where: { fundId: id }, orderBy: { dateKey: "asc" }, select: { dateKey: true, nav: true } }),
      db.fundStyleSnapshot.findMany({ where: { fundId: id }, orderBy: { asOfKey: "asc" }, select: { asOfKey: true, managerName: true } }),
    ]);

    const persistence = persistenceMatrix(navRows, 36);

    const monthlyNav: Array<{ dateKey: string; nav: number }> = [];
    let lastMonthKey = "";
    for (const p of navRows) {
      const mk = p.dateKey.slice(0, 7);
      if (mk === lastMonthKey) monthlyNav[monthlyNav.length - 1] = { dateKey: p.dateKey, nav: p.nav };
      else {
        monthlyNav.push({ dateKey: p.dateKey, nav: p.nav });
        lastMonthKey = mk;
      }
    }

    const managerEffects: ReturnType<typeof managerChangeEffect>[] = [];
    for (let i = 1; i < styleRows.length; i++) {
      const prev = styleRows[i - 1]!;
      const cur = styleRows[i]!;
      const prevManager = prev.managerName?.trim() || null;
      const curManager = cur.managerName?.trim() || null;

      if (prevManager === null || curManager === null || prevManager === curManager) continue;
      managerEffects.push(
        managerChangeEffect({
          navPoints: monthlyNav,
          changeDateKey: cur.asOfKey,
          fromManager: prevManager,
          toManager: curManager,
        }),
      );
    }

    const planType = planTypeOfSchemeName(fund.schemeName);
    return NextResponse.json({
      fundId: id,
      schemeName: fund.schemeName,
      terms: {
        exitLoadNote: fund.exitLoadNote,

        exitLoadSuggestedPct: parseExitLoadPct(fund.exitLoadNote),
        benchmarkLabel: fund.benchmarkLabel,
        sourceUrl: fund.termsSourceUrl,
        updatedAt: fund.termsUpdatedAt?.toISOString() ?? null,
        note: fund.exitLoadNote || fund.benchmarkLabel
          ? "The scheme's terms as AI-extracted from its public documents (the source link rides every extraction); NULL fields were never fetched or failed their sanity gate — never guessed."
          : "The scheme's terms (exit load, benchmark) are NOT fetched yet — press 'Fetch terms' once (one web search + one gated extraction; manual-first, never auto).",
      },
      navPoints: navRows.length,
      persistence,
      managerEffects,
      planType: {
        type: planType,
        note:
          planType === "IDCW"
            ? "An IDCW (payout) scheme: the tracked NAV is a PRICE series — payouts are not reinvested, so every CAGR shown understates the holder's total return by the payout yield. The true-total-return math (payout reinvested at the ex-date NAV) is ready in the fund-rolling engine the day a payout feed lands — nothing is guessed until then."
            : planType === "GROWTH"
              ? "A GROWTH scheme: the NAV is already the total-return series — no payout adjustment needed."
              : "The plan type is not stated in the scheme name — treat the NAV as a price series until the scheme facts confirm GROWTH.",
      },
      note: "The core sleeve's honest math: persistence asks whether the past predicted the future (the answer is usually no — the matrix says so in numbers); the manager effects are before/after READINGS with their caveats verbatim, never verdicts on people.",
    });
  } catch (error) {
    console.error("fund-tools error", error);
    return NextResponse.json({ ok: false, error: "Failed to build the fund tools readout" }, { status: 500 });
  }
}
