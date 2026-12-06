import { NextResponse } from "next/server";
import { getStockDetail } from "@/lib/analytics-service";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const detail = await getStockDetail(id);
    if (!detail) {
      return NextResponse.json({ ok: false, error: "Company not found" }, { status: 404 });
    }
    return NextResponse.json(detail);
  } catch (error) {
    console.error("company detail error", error);
    return NextResponse.json({ ok: false, error: "Failed to build analytics" }, { status: 500 });
  }
}
