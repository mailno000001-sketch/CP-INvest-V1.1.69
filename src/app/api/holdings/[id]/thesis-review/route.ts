import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import { buildThesisReview } from "@/lib/engine";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const notes = typeof body?.notes === "string" ? body.notes.slice(0, 2000) : null;
    const save = body?.save !== false;

    const holding = await db.holding.findUnique({ where: { id } });
    if (!holding) return NextResponse.json({ ok: false, error: "Holding not found" }, { status: 404 });

    const detail = await getStockDetail(holding.companyId);
    if (!detail) return NextResponse.json({ ok: false, error: "Company analytics unavailable" }, { status: 404 });

    const review = buildThesisReview(detail);

    let savedId: string | null = null;
    if (save) {
      const saved = await db.thesisReview.create({
        data: {
          holdingId: id,
          date: new Date().toISOString(),
          status: review.status,
          notes,
          factorsJson: JSON.stringify(review.factors),
        },
      });
      savedId = saved.id;
    }

    return NextResponse.json({ ...review, savedId, notes });
  } catch (error) {
    console.error("thesis review error", error);
    return NextResponse.json({ ok: false, error: "Thesis review failed" }, { status: 500 });
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const reviews = await db.thesisReview.findMany({
      where: { holdingId: id },
      orderBy: { date: "desc" },
    });
    return NextResponse.json({
      reviews: reviews.map((r) => {
        let factors: unknown = null;
        try {
          factors = JSON.parse(r.factorsJson);
        } catch {
          factors = null;
        }
        return {
          id: r.id,
          date: r.date,
          status: r.status,
          notes: r.notes,
          factors,
        };
      }),
    });
  } catch (error) {
    console.error("thesis review history error", error);
    return NextResponse.json({ ok: false, error: "Failed to load review history" }, { status: 500 });
  }
}
