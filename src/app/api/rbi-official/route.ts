import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sweepRbiOfficialRates, REPO_RATE_OFFICIAL_NAME, GSEC_10Y_CCIL_NAME } from "@/lib/market-data/rbi-official";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const read = async (name: string) => {
      const row = await db.marketIndicatorPoint.findFirst({
        where: { name },
        orderBy: { dateKey: "desc" },
        select: { value: true, dateKey: true },
      });
      return row && Number.isFinite(row.value)
        ? { value: row.value, asOfKey: row.dateKey }
        : null;
    };
    const repoOfficial = await read(REPO_RATE_OFFICIAL_NAME);
    const gsecOfficial = await read(GSEC_10Y_CCIL_NAME);
    const repoTe = await read("REPO_RATE");
    const gsecTe = await read("GSEC_10Y");
    const gap = (a: number | null, b: number | null) =>
      a != null && b != null ? Number(Math.abs(a - b).toFixed(3)) : null;
    const repoGap = gap(repoOfficial?.value ?? null, repoTe?.value ?? null);
    const gsecGap = gap(gsecOfficial?.value ?? null, gsecTe?.value ?? null);
    return NextResponse.json({
      ok: true,
      legs: {
        repo: {
          label: "Policy repo rate",
          official: repoOfficial,
          sourced: repoTe,
          gapPp: repoGap,
          verdict:
            repoGap == null ? "unavailable" : repoGap <= 0.4 ? "agree" : "differ",
          officialSource: "rbi.org.in (RBI homepage policy-rates table)",
          sourcedSource: "tradingeconomics.com (the daily macro sweep)",
        },
        gsec10y: {
          label: "10-year G-sec yield",
          official: gsecOfficial,
          sourced: gsecTe,
          gapPp: gsecGap,
          verdict:
            gsecGap == null ? "unavailable" : gsecGap <= 0.4 ? "agree" : "differ",
          officialSource: "ccilindia.com tenor-wise indicative yields (central GS 10Y row)",
          sourcedSource: "tradingeconomics.com (the daily macro sweep)",
        },
      },
      tolerancePp: 0.4,
    });
  } catch (err) {
    console.error("[rbi-official] read failed:", (err as Error).message?.slice(0, 160));
    return NextResponse.json(
      { ok: false, legs: null, note: (err as Error).message?.slice(0, 160) ?? "read failed" },
      { status: 500 },
    );
  }
}

export async function POST() {
  try {
    const result = await sweepRbiOfficialRates();
    return NextResponse.json({ ok: result.ok, result });
  } catch (err) {
    console.error("[rbi-official] sweep failed:", (err as Error).message?.slice(0, 160));
    return NextResponse.json(
      { ok: false, note: (err as Error).message?.slice(0, 160) ?? "sweep failed" },
      { status: 500 },
    );
  }
}
