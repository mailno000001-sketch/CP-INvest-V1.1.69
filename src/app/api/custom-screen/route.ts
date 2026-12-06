import { NextResponse } from "next/server";
import type { CustomNode, CustomScreenResponse } from "@/lib/engine/types";
import { getScreenerRows } from "@/lib/analytics-service";
import { runCustomScreen, validateTree, CUSTOM_METRICS } from "@/lib/engine/custom-filter";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const tree = (body as { tree?: unknown }).tree ?? null;
    if (tree !== null && !validateTree(tree)) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Invalid rule tree: unknown metric, wrong operator for the metric type, or nesting too deep (≤ 6). Build the rule in the builder UI to get a valid tree.",
        },
        { status: 400 }
      );
    }
    const rows = await getScreenerRows();
    const result = runCustomScreen(rows, (tree as CustomNode | null) ?? null);
    const response: CustomScreenResponse = {
      rows: result.rows,
      matched: result.matched,
      totalUniverse: rows.length,
      expression: result.expression,
      note: result.note,
    };
    return NextResponse.json(response);
  } catch (error) {
    console.error("custom-screen error", error);
    return NextResponse.json({ ok: false, error: "Failed to run the custom screen" }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ metrics: CUSTOM_METRICS });
}
