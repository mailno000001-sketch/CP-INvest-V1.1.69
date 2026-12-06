import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { getPortfolio, PORTFOLIO_TYPES } from "@/lib/portfolio-service";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const p = await getPortfolio(id);
    if (!p) return NextResponse.json({ ok: false, error: "Portfolio not found" }, { status: 404 });
    return NextResponse.json(p);
  } catch (error) {
    console.error("portfolio get error", error);
    return NextResponse.json({ ok: false, error: "Failed to load portfolio" }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const data: Record<string, string> = {};
    if (typeof body?.name === "string" && body.name.trim().length > 0) data.name = body.name.trim().slice(0, 80);
    if (typeof body?.type === "string" && (PORTFOLIO_TYPES as readonly string[]).includes(body.type)) data.type = body.type;
    if (typeof body?.note === "string") data.note = body.note.slice(0, 500);
    if (Object.keys(data).length === 0) return NextResponse.json({ ok: false, error: "Nothing to update" }, { status: 400 });
    const updated = await db.portfolio.update({ where: { id }, data });
    return NextResponse.json({ id: updated.id });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025") return NextResponse.json({ ok: false, error: "Portfolio not found" }, { status: 404 });
    console.error("portfolio patch error", error);
    return NextResponse.json({ ok: false, error: "Failed to update portfolio" }, { status: 500 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<{ confirm?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    if (parsed.body?.confirm !== "DELETE") {
      return NextResponse.json(
        { ok: false, error: "confirm word required — send {\"confirm\":\"DELETE\"} (the portfolio and all its holdings are removed)" },
        { status: 400 },
      );
    }
    await db.portfolio.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "P2025") return NextResponse.json({ ok: false, error: "Portfolio not found" }, { status: 404 });
    console.error("portfolio delete error", error);
    return NextResponse.json({ ok: false, error: "Failed to delete portfolio" }, { status: 500 });
  }
}
