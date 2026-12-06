import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { addHolding, type HoldingInput } from "@/lib/portfolio-service";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const input: HoldingInput = {
      companyId: typeof body?.companyId === "string" ? body.companyId : "",
      allocationPct: typeof body?.allocationPct === "number" ? body.allocationPct : NaN,
      purchasePrice: typeof body?.purchasePrice === "number" ? body.purchasePrice : NaN,
      purchaseDate: typeof body?.purchaseDate === "string" ? body.purchaseDate : null,
      quantity: typeof body?.quantity === "number" ? body.quantity : null,
      thesis: typeof body?.thesis === "string" ? body.thesis : "",
    };
    if (!input.companyId) return NextResponse.json({ ok: false, error: "companyId required" }, { status: 400 });
    if (!Number.isFinite(input.allocationPct) || input.allocationPct <= 0)
      return NextResponse.json({ ok: false, error: "allocationPct must be a positive number" }, { status: 400 });
    if (!Number.isFinite(input.purchasePrice) || input.purchasePrice <= 0)
      return NextResponse.json({ ok: false, error: "purchasePrice must be a positive number" }, { status: 400 });
    if (input.thesis.trim().length < 20)
      return NextResponse.json(
        { ok: false, error: "Write the investment thesis first (at least 20 characters) — no thesis, no holding." },
        { status: 400 }
      );
    const created = await addHolding(id, input);
    return NextResponse.json({ id: created.id }, { status: 201 });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Failed to add holding";
    console.error("holding create error", error);
    if (msg === "Company not found" || msg === "Portfolio not found") return NextResponse.json({ ok: false, error: msg }, { status: 404 });

    if (msg.includes("Quantity") || msg.includes("Allocation") || msg.includes("Purchase date"))
      return NextResponse.json({ ok: false, error: msg }, { status: 400 });
    return NextResponse.json({ ok: false, error: "Failed to add holding" }, { status: 500 });
  }
}
