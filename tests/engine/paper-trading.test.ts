import { describe, expect, test } from "bun:test";
import {
  replayPaperOrders,
  paperEquityOf,
  paperValidateOrder,
  PAPER_DEFAULT_STARTING_CASH_INR,
  type PaperOrderLike,
} from "../../src/lib/engine/paper-trading";

function o(
  id: string,
  ticker: string,
  side: "BUY" | "SELL",
  qty: number,
  priceInr: number,
  dateKey: string,
  feeInr = 0,
  createdAt?: string,
): PaperOrderLike {
  return { id, ticker, side, qty, priceInr, feeInr, dateKey, createdAt };
}

describe("replayPaperOrders — the FIFO virtual ledger", () => {
  test("empty account: full cash, zero positions, zero realized", () => {
    const r = replayPaperOrders([], 1_000_000);
    expect(r.cashInr).toBe(1_000_000);
    expect(r.positions).toHaveLength(0);
    expect(r.realizedPnlInr).toBe(0);
    expect(r.orderCount).toBe(0);
  });

  test("a single BUY: cash drops by qty×price + fee; the position carries the avg cost", () => {
    const r = replayPaperOrders([o("b1", "RELIANCE", "BUY", 100, 50, "2026-12-01", 20)], 100_000);
    expect(r.cashInr).toBe(100_000 - 100 * 50 - 20);
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ ticker: "RELIANCE", qty: 100, avgCostInr: 50, investedInr: 5000 });
    expect(r.realizedPnlInr).toBe(0);
  });

  test("FIFO across two lots: BUY 100@50 then BUY 100@60, SELL 150@80 ⇒ cost 5000+3000=8000, proceeds 12000, realized +4000 (net of ₹100 fee)", () => {
    const r = replayPaperOrders(
      [
        o("b1", "TCS", "BUY", 100, 50, "2026-12-01"),
        o("b2", "TCS", "BUY", 100, 60, "2026-12-02"),
        o("s1", "TCS", "SELL", 150, 80, "2026-12-03", 100),
      ],
      200_000,
    );
    expect(r.realizedPnlInr).toBe(12000 - 8000 - 100);
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ ticker: "TCS", qty: 50, avgCostInr: 60, investedInr: 3000 });
    expect(r.cashInr).toBe(200_000 - 5000 - 6000 + 150 * 80 - 100);
    expect(r.realizedWins).toBe(1);
    expect(r.realizedLosses).toBe(0);
    expect(r.closedSales).toHaveLength(1);
    expect(r.closedSales[0]).toMatchObject({ ticker: "TCS", soldQty: 150, entryAvgInr: 53.33, exitPriceInr: 80, realizedPnlInr: 3900 });
  });

  test("a losing close counts a loss: BUY 100@50, SELL 100@45 ⇒ realized −500", () => {
    const r = replayPaperOrders(
      [o("b1", "INFY", "BUY", 100, 50, "2026-12-01"), o("s1", "INFY", "SELL", 100, 45, "2026-12-02")],
      50_000,
    );
    expect(r.realizedPnlInr).toBe(-500);
    expect(r.realizedLosses).toBe(1);
    expect(r.realizedWins).toBe(0);
    expect(r.positions).toHaveLength(0);
    expect(r.cashInr).toBe(50_000 - 5000 + 4500);
  });

  test("orders replay in (dateKey, createdAt, id) order regardless of array order — determinism", () => {
    const orders = [
      o("s1", "TCS", "SELL", 100, 80, "2026-12-03"),
      o("b2", "TCS", "BUY", 100, 60, "2026-12-02", 0, "2026-12-02T10:00:00Z"),
      o("b1", "TCS", "BUY", 100, 50, "2026-12-01", 0, "2026-12-01T10:00:00Z"),
    ];
    const a = replayPaperOrders(orders, 200_000);
    const b = replayPaperOrders([...orders].reverse(), 200_000);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.realizedPnlInr).toBe((80 - 50) * 100);
  });

  test("multi-ticker isolation: lots never leak across tickers", () => {
    const r = replayPaperOrders(
      [
        o("b1", "A", "BUY", 10, 100, "2026-12-01"),
        o("b2", "B", "BUY", 20, 200, "2026-12-01"),
        o("s1", "A", "SELL", 10, 120, "2026-12-02"),
      ],
      100_000,
    );
    expect(r.positions).toHaveLength(1);
    expect(r.positions[0]).toMatchObject({ ticker: "B", qty: 20 });
    expect(r.openQtyByTicker["A"]).toBeUndefined();
    expect(r.openQtyByTicker["B"]).toBe(20);
  });

  test("a SELL beyond the open qty fills what is there (defensive replay; the service rejects such orders before writing)", () => {
    const r = replayPaperOrders(
      [o("b1", "X", "BUY", 10, 100, "2026-12-01"), o("s1", "X", "SELL", 15, 110, "2026-12-02")],
      10_000,
    );
    expect(r.positions).toHaveLength(0);
    expect(r.closedSales[0]?.soldQty).toBe(10);
  });

  test("invalid rows (qty ≤ 0 or price ≤ 0) are skipped, never crash the replay", () => {
    const r = replayPaperOrders(
      [o("bad", "X", "BUY", 0, 100, "2026-12-01"), o("bad2", "X", "BUY", 10, -5, "2026-12-01"), o("ok", "X", "BUY", 10, 100, "2026-12-01")],
      10_000,
    );
    expect(r.positions).toHaveLength(1);
    expect(r.cashInr).toBe(10_000 - 1000);
  });
});

describe("paperEquityOf — marking the book at the last stored price", () => {
  test("equity = cash + positions marked at the last price; unrealized = now worth − invested", () => {
    const replay = replayPaperOrders([o("b1", "RELIANCE", "BUY", 100, 50, "2026-12-01")], 100_000);
    const eq = paperEquityOf(replay, { RELIANCE: 60 });
    expect(eq.positionValueInr).toBe(6000);
    expect(eq.equityInr).toBe(100_000 - 5000 + 6000);
    expect(eq.unrealizedPnlInr).toBe(1000);
    expect(eq.totalPnlInr).toBe(1000);
    expect(eq.totalReturnPct).toBe(1);
    expect(eq.pricedPositions[0]).toMatchObject({ ticker: "RELIANCE", lastPriceInr: 60, unrealizedPnlInr: 1000, unrealizedPct: 20 });
  });

  test("no stored price ⇒ the position shows cost only, never a guessed mark; equity counts it at zero with the ticker named", () => {
    const replay = replayPaperOrders([o("b1", "ODD", "BUY", 10, 500, "2026-12-01")], 100_000);
    const eq = paperEquityOf(replay, {});
    expect(eq.unpricedTickers).toEqual(["ODD"]);
    expect(eq.pricedPositions[0]?.currentInr).toBeNull();
    expect(eq.positionValueInr).toBe(0);
    expect(eq.equityInr).toBe(95_000);
  });
});

describe("paperValidateOrder — the honest gates", () => {
  const base = replayPaperOrders(
    [o("b1", "RELIANCE", "BUY", 100, 50, "2026-12-01")],
    100_000,
  );

  test("a BUY within cash passes", () => {
    expect(paperValidateOrder(base, { ticker: "TCS", side: "BUY", qty: 10, priceInr: 100, feeInr: 0 })).toEqual({ ok: true });
  });

  test("a BUY beyond cash is rejected with the exact numbers", () => {
    const v = paperValidateOrder(base, { ticker: "TCS", side: "BUY", qty: 100000, priceInr: 100 });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain("Insufficient virtual cash");
  });

  test("a SELL within the open qty passes; beyond it is rejected with the held qty", () => {
    expect(paperValidateOrder(base, { ticker: "reliance", side: "SELL", qty: 100, priceInr: 55 })).toEqual({ ok: true });
    const v = paperValidateOrder(base, { ticker: "RELIANCE", side: "SELL", qty: 101, priceInr: 55 });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain("holds only 100");
  });

  test("junk inputs are rejected up front: bad ticker, bad side, non-positive qty/price, absurd fees", () => {
    expect(paperValidateOrder(base, { ticker: "BAD TICKET!", side: "BUY", qty: 1, priceInr: 1 }).ok).toBe(false);
    expect(paperValidateOrder(base, { ticker: "TCS", side: "SHORT" as "BUY", qty: 1, priceInr: 1 }).ok).toBe(false);
    expect(paperValidateOrder(base, { ticker: "TCS", side: "BUY", qty: 0, priceInr: 1 }).ok).toBe(false);
    expect(paperValidateOrder(base, { ticker: "TCS", side: "BUY", qty: 1, priceInr: 0 }).ok).toBe(false);
    expect(paperValidateOrder(base, { ticker: "TCS", side: "BUY", qty: 1, priceInr: 100, feeInr: 10 }).ok).toBe(false);
  });

  test("the default starting cash is ₹10,00,000", () => {
    expect(PAPER_DEFAULT_STARTING_CASH_INR).toBe(1_000_000);
  });
});
