import { NextResponse } from "next/server";
import { getCompanyBundle } from "@/lib/analytics-service";
import { buildDcfBundle } from "@/lib/engine";
import { db } from "@/lib/db";
import type { DcfInputs, DcfScenarioName } from "@/lib/engine/types";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const id = typeof body?.id === "string" ? body.id : null;
    if (!id) return NextResponse.json({ ok: false, error: "Company id required" }, { status: 400 });

    const bundle = await getCompanyBundle(id);
    if (!bundle) return NextResponse.json({ ok: false, error: "Company not found" }, { status: 404 });

    const overrides = body?.scenarios as Partial<Record<DcfScenarioName, Partial<DcfInputs>>> | undefined;

    let gsecYieldPct: number | null = null;
    try {
      const g = await db.marketIndicatorPoint.findFirst({
        where: { name: "GSEC_10Y" },
        orderBy: { dateKey: "desc" },
        select: { value: true },
      });
      if (g && Number.isFinite(g.value)) gsecYieldPct = g.value;
    } catch {
      gsecYieldPct = null;
    }

    const clean = (o: unknown): Partial<DcfInputs> | undefined => {
      if (!o || typeof o !== "object") return undefined;
      const src = o as Record<string, unknown>;
      const out: Partial<DcfInputs> = {};
      const numKeys: (keyof DcfInputs)[] = [
        "growthPct", "ebitMarginPct", "taxRatePct", "reinvestmentPct", "waccPct", "terminalGrowthPct", "projectionYears",
      ];
      let any = false;
      for (const k of numKeys) {
        if (typeof src[k] === "number" && Number.isFinite(src[k] as number)) {
          (out[k] as number) = src[k] as number;
          any = true;
        }
      }
      return any ? out : undefined;
    };

    const bundleResult = buildDcfBundle(bundle.profile, bundle.financials, {
      bear: clean(overrides?.bear),
      base: clean(overrides?.base),
      bull: clean(overrides?.bull),
    }, gsecYieldPct);

    return NextResponse.json(bundleResult);
  } catch (error) {
    console.error("dcf error", error);
    return NextResponse.json({ ok: false, error: "DCF failed" }, { status: 500 });
  }
}
