import { NextResponse } from "next/server";
import { istDateKey } from "@/lib/engine/order-tracking";
import { generateDailyDigest, getStoredDigest } from "@/lib/market-data/alert-digest-service";
import { DIGEST_DISCLAIMER } from "@/lib/engine/alert-digest";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const dateParam = url.searchParams.get("date");
    const dateKey =
      dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : istDateKey(Date.now());
    const stored = await getStoredDigest(dateKey);
    if (!stored) {
      return NextResponse.json({
        date: dateKey,
        digest: null,
        disclaimer: DIGEST_DISCLAIMER,
        note: dateParam
          ? "No briefing stored for that date."
          : "Today's briefing is not written yet — it is written automatically every evening after the research pass, or press \"Regenerate now\" to build it immediately.",
      });
    }
    return NextResponse.json({
      date: dateKey,
      digest: stored.digest,
      createdAt: stored.createdAt,
      disclaimer: DIGEST_DISCLAIMER,
    });
  } catch (err) {
    console.error("alert-digest GET error", err);
    return NextResponse.json({ ok: false, error: "Daily digest load failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ action?: string }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;

    if (body?.action === "generate") {
      const digest = await generateDailyDigest("manual");
      return NextResponse.json({
        ok: true,
        date: digest.date,
        digest,
        disclaimer: DIGEST_DISCLAIMER,
        note:
          "Briefing regenerated from the live local data — " +
          (digest.nothingNeedsAttention
            ? digest.emptyStateText
            : "decisions stay with you; nothing is ever auto-sold."),
      });
    }

    return NextResponse.json({ ok: false, error: 'Expected { action: "generate" }' }, { status: 400 });
  } catch (err) {
    console.error("alert-digest POST error", err);
    return NextResponse.json(
      { ok: false, error: "The action failed — nothing was faked. Try again in a moment." },
      { status: 500 },
    );
  }
}
