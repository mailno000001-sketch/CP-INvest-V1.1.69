import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { applyFilters } from "@/lib/engine";
import type { ScreenFilters } from "@/lib/engine/types";
import { getWholeMarketRows, sanitizeScreenFilters } from "@/lib/screener-universe";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let filters: ScreenFilters = {};
    try {
      const parsed = await readJsonBody<Record<string, unknown>>(request);
      if (!parsed.ok) return jsonBodyErrorResponse(parsed);
      const body = parsed.body;
      const sanitized = sanitizeScreenFilters(body);
      if (sanitized) filters = sanitized;
    } catch (err) {
      console.debug("screen body defaults:", err);
    }
    const rows = await getWholeMarketRows();
    const result = applyFilters(rows, filters);
    return NextResponse.json(result);
  } catch (error) {
    console.error("screen error", error);
    return NextResponse.json({ ok: false, error: "Screening failed" }, { status: 500 });
  }
}

export async function GET() {
  try {
    const rows = await getWholeMarketRows();
    return NextResponse.json({
      rows,
      totalUniverse: rows.length,
      matched: rows.length,
      appliedFilterSummary: [],
    });
  } catch (error) {
    console.error("screen error", error);
    return NextResponse.json({ ok: false, error: "Screening failed" }, { status: 500 });
  }
}
