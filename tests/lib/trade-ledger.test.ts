import { describe, expect, test } from "bun:test";
import { matchFifoFragments } from "../../src/lib/trade-ledger-service";

const LOTS = [
  { id: "lot-old", qty: 100, price: 100, dateKey: "2024-01-15" },
  { id: "lot-new", qty: 100, price: 120, dateKey: "2026-06-01" },
];

describe("matchFifoFragments — FIFO across lots with fees and tax labels", () => {
  test("hand-computed: sell 150 @ 150 (fees ₹300) over the two lots", () => {
    const r = matchFifoFragments(LOTS, { qty: 150, price: 150, feeRupees: 300, saleDateKey: "2026-10-31" });
    expect(r.unmetQty).toBe(0);
    expect(r.fragments).toHaveLength(2);

    expect(r.fragments[0].lotId).toBe("lot-old");
    expect(r.fragments[0].qty).toBe(100);
    expect(r.fragments[0].realizedPnlRupees).toBe(4800);
    expect(r.fragments[0].taxLabel).toBe("LTCG");
    expect(r.fragments[0].feeShareRupees).toBe(200);

    expect(r.fragments[1].lotId).toBe("lot-new");
    expect(r.fragments[1].qty).toBe(50);
    expect(r.fragments[1].realizedPnlRupees).toBe(1400);
    expect(r.fragments[1].taxLabel).toBe("STCG");

    expect(r.realizedPnlRupees).toBe(6200);
    expect(r.byTax.LTCG).toBe(4800);
    expect(r.byTax.STCG).toBe(1400);
    expect(r.proceedsRupees).toBe(22500);
    expect(r.remainingQty).toBe(50);
  });

  test("the 12-month boundary follows the ONE convention (30.44-day months — 365 days is just under)", () => {

    const justUnder = matchFifoFragments(
      [{ id: "l", qty: 10, price: 100, dateKey: "2025-10-31" }],
      { qty: 10, price: 120, feeRupees: 0, saleDateKey: "2026-10-31" },
    );
    expect(justUnder.fragments[0].taxLabel).toBe("STCG");

    const over = matchFifoFragments(
      [{ id: "l", qty: 10, price: 100, dateKey: "2025-10-31" }],
      { qty: 10, price: 120, feeRupees: 0, saleDateKey: "2026-11-01" },
    );
    expect(over.fragments[0].taxLabel).toBe("LTCG");
  });

  test("one day short of 12 months stays STCG", () => {
    const r = matchFifoFragments(
      [{ id: "l", qty: 10, price: 100, dateKey: "2025-11-01" }],
      { qty: 10, price: 120, feeRupees: 0, saleDateKey: "2026-10-31" },
    );
    expect(r.fragments[0].taxLabel).toBe("STCG");
  });

  test("an over-sell is REFUSED: unmetQty reports the shortfall, nothing fabricated", () => {
    const r = matchFifoFragments(LOTS, { qty: 250, price: 150, feeRupees: 0, saleDateKey: "2026-10-31" });
    expect(r.unmetQty).toBe(50);
    expect(r.realizedPnlRupees).toBeGreaterThan(0);
    expect(r.remainingQty).toBe(0);
  });

  test("no lots → the whole sale is unmet (the caller refuses before writing)", () => {
    const r = matchFifoFragments([], { qty: 10, price: 100, feeRupees: 0, saleDateKey: "2026-10-31" });
    expect(r.unmetQty).toBe(10);
    expect(r.fragments).toHaveLength(0);
    expect(r.realizedPnlRupees).toBe(0);
  });

  test("a loss nets negative with fees — realized P&L is NET, labelled so", () => {
    const r = matchFifoFragments(
      [{ id: "l", qty: 100, price: 200, dateKey: "2024-01-15" }],
      { qty: 100, price: 190, feeRupees: 100, saleDateKey: "2026-10-31" },
    );

    expect(r.realizedPnlRupees).toBe(-1100);
    expect(r.byTax.LTCG).toBe(-1100);
  });

  test("zero-quantity lot rows (consumed history) are skipped, order is dateKey ASC", () => {
    const r = matchFifoFragments(
      [
        { id: "spent", qty: 0, price: 50, dateKey: "2023-01-01" },
        { id: "b", qty: 10, price: 110, dateKey: "2026-05-01" },
        { id: "a", qty: 10, price: 100, dateKey: "2026-01-01" },
      ],
      { qty: 15, price: 200, feeRupees: 0, saleDateKey: "2026-10-31" },
    );
    expect(r.fragments[0].lotId).toBe("a");
    expect(r.fragments[0].qty).toBe(10);
    expect(r.fragments[1].lotId).toBe("b");
    expect(r.fragments[1].qty).toBe(5);
    expect(r.remainingQty).toBe(5);
  });

  test("fee split is strictly pro-rata by fragment quantity", () => {
    const r = matchFifoFragments(LOTS, { qty: 120, price: 150, feeRupees: 240, saleDateKey: "2026-10-31" });

    expect(r.fragments[0].feeShareRupees).toBe(200);
    expect(r.fragments[1].feeShareRupees).toBe(40);
    expect(r.fragments[0].feeShareRupees + r.fragments[1].feeShareRupees).toBeCloseTo(240, 6);
  });
});
