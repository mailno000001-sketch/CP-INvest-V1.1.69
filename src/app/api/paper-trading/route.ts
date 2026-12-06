import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { readPaperTrading, placePaperOrder, resetPaperAccount, resolveLiveFillPrice } from "@/lib/paper-trading-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const read = await readPaperTrading();
    return NextResponse.json({ ok: true, ...read });
  } catch (error) {
    console.error("paper-trading GET error", error);
    return NextResponse.json({ ok: false, error: "Paper trading read failed" }, { status: 500 });
  }
}

const isOrderRejection = (e: unknown): e is Error =>
  e instanceof Error && e.name === "OrderRejectedError";

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{
      action?: string; fill?: string; ticker?: string; side?: string; qty?: number; priceInr?: number; feeInr?: number; note?: string; dateKey?: string; startingCashInr?: number;
    } | null>(request, { fallback: null });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    if (body == null || typeof body !== "object") {
      return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
    }
    const action = body.action ?? "order";
    if (action === "reset") {
      const res = await resetPaperAccount(body.startingCashInr ?? null);
      if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, ...res.read });
    }
    if (action !== "order") {
      return NextResponse.json({ ok: false, error: `Unknown action "${action}" — use "order" or "reset"` }, { status: 400 });
    }
    const ticker = typeof body.ticker === "string" ? body.ticker : "";
    const side = body.side === "BUY" || body.side === "SELL" ? body.side : null;
    const qty = typeof body.qty === "number" ? body.qty : NaN;

    let priceInr = typeof body.priceInr === "number" ? body.priceInr : NaN;
    let fillSource: string | null = null;
    let note: string | null = typeof body.note === "string" ? body.note : null;
    if (body.fill === "live") {
      if (!ticker) {
        return NextResponse.json({ ok: false, error: "A market order needs a ticker first" }, { status: 400 });
      }
      const live = await resolveLiveFillPrice(ticker);
      if (!live) {
        return NextResponse.json(
          { ok: false, error: `No live price is available for ${ticker.toUpperCase()} right now — place a limit order with your own price instead (never a guessed fill)` },
          { status: 400 },
        );
      }
      priceInr = live.priceInr;
      fillSource = live.source;
      const marker = `[market fill · ${live.source}${live.source === "yahoo-chart-live" ? " · live at submit" : " · last stored"}]`;
      note = note && note.trim().length > 0 ? `${note.trim()} ${marker}` : marker;
    }

    if (!ticker || side === null || !Number.isFinite(qty) || !Number.isFinite(priceInr)) {
      return NextResponse.json(
        { ok: false, error: "An order needs ticker, side (BUY/SELL), qty and priceInr — all present, never guessed" },
        { status: 400 },
      );
    }
    const res = await placePaperOrder({
      ticker,
      side,
      qty,
      priceInr,
      feeInr: typeof body.feeInr === "number" ? body.feeInr : 0,
      note,
      dateKey: typeof body.dateKey === "string" ? body.dateKey : null,
    });
    if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
    return NextResponse.json({ ok: true, placed: res.placed, fillSource, ...res.read });
  } catch (error) {
    if (isOrderRejection(error)) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }
    console.error("paper-trading POST error", error);
    return NextResponse.json({ ok: false, error: "Paper trading order failed" }, { status: 500 });
  }
}
