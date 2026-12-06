import { db } from "@/lib/db";
import { taxRegimeFor } from "@/lib/engine/indian-tax";
import { istDateKey } from "@/lib/market-data/market-indicators";

export interface FifoLot {
  id: string;
  qty: number;
  price: number;
  dateKey: string;
}

export interface FifoFragment {
  lotId: string;
  qty: number;
  costPrice: number;
  purchaseDateKey: string;
  realizedPnlRupees: number;
  feeShareRupees: number;
  taxLabel: "STCG" | "LTCG";
}

export interface FifoResult {
  fragments: FifoFragment[];
  unmetQty: number;
  remainingQty: number;
  proceedsRupees: number;
  totalFeesRupees: number;
  realizedPnlRupees: number;
  byTax: { STCG: number; LTCG: number };
}

export function matchFifoFragments(
  lots: readonly FifoLot[],
  sale: { qty: number; price: number; feeRupees: number; saleDateKey: string },
): FifoResult {
  const regime = taxRegimeFor(sale.saleDateKey);
  const fragments: FifoFragment[] = [];
  let remainingToSell = sale.qty;
  let remainingQty = lots.reduce((s, l) => s + l.qty, 0);
  let realized = 0;
  const byTax = { STCG: 0, LTCG: 0 };
  const ordered = [...lots].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.id < b.id ? -1 : 1));
  for (const lot of ordered) {
    if (remainingToSell <= 1e-9) break;
    if (lot.qty <= 1e-9) continue;
    const take = Math.min(lot.qty, remainingToSell);
    const feeShare = sale.qty > 0 ? (sale.feeRupees * take) / sale.qty : 0;
    const gross = take * (sale.price - lot.price);
    const net = gross - feeShare;
    const saleMs = new Date(`${sale.saleDateKey}T00:00:00Z`).getTime();
    const buyMs = /^\d{4}-\d{2}-\d{2}$/.test(lot.dateKey) ? new Date(`${lot.dateKey}T00:00:00Z`).getTime() : NaN;
    const months = Number.isFinite(buyMs) ? (saleMs - buyMs) / (30.44 * 24 * 3600 * 1000) : 0;
    const taxLabel: "STCG" | "LTCG" = months >= regime.ltcgHoldingMonths ? "LTCG" : "STCG";
    fragments.push({
      lotId: lot.id,
      qty: take,
      costPrice: lot.price,
      purchaseDateKey: lot.dateKey,
      realizedPnlRupees: Math.round(net * 100) / 100,
      feeShareRupees: Math.round(feeShare * 100) / 100,
      taxLabel,
    });
    byTax[taxLabel] += net;
    realized += net;
    remainingToSell -= take;
    remainingQty -= take;
  }
  return {
    fragments,
    unmetQty: Math.max(0, remainingToSell),
    remainingQty: Math.max(0, remainingQty),
    proceedsRupees: Math.round(sale.qty * sale.price * 100) / 100,
    totalFeesRupees: sale.feeRupees,
    realizedPnlRupees: Math.round(realized * 100) / 100,
    byTax: { STCG: Math.round(byTax.STCG * 100) / 100, LTCG: Math.round(byTax.LTCG * 100) / 100 },
  };
}

export interface SellResult {
  ok: true;
  holdingId: string;
  ticker: string;
  soldQty: number;
  proceedsRupees: number;
  realizedPnlRupees: number;
  byTax: { STCG: number; LTCG: number };
  fragments: Array<{ lotId: string; qty: number; taxLabel: string; realizedPnlRupees: number }>;
  remainingQty: number;
  avgCostAfter: number | null;
  archived: boolean;
  backfilledLot: boolean;
}

export async function sellHolding(
  holdingId: string,
  input: { qty: number; price: number; dateKey?: string; feesInr?: number },
  now: Date = new Date(),
): Promise<SellResult> {
  const qty = input.qty;
  const price = input.price;
  const fee = Number.isFinite(input.feesInr) ? Math.max(0, input.feesInr as number) : 0;
  const saleDateKey = /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey ?? "") ? (input.dateKey as string) : istDateKey(now);
  if (!(qty > 0)) throw new Error("Quantity must be positive");
  if (!(price > 0)) throw new Error("Sale price must be positive");

  return db.$transaction(async (tx) => {
    const holding = await tx.holding.findUnique({
      where: { id: holdingId },
      include: { company: { select: { ticker: true } }, lots: true },
    });
    if (!holding) throw new Error("Holding not found");

    let backfilledLot = false;
    let lots = holding.lots;
    if (lots.length === 0) {
      if (holding.quantity == null || !(holding.quantity > 0)) {
        throw new Error("This holding has no quantity recorded — set the quantity before selling");
      }
      const lot = await tx.tradeLot.create({
        data: {
          holdingId: holding.id,
          qty: holding.quantity,
          price: holding.purchasePrice,
          feesInr: 0,
          dateKey: holding.purchaseDate ?? holding.createdAt.toISOString().slice(0, 10),
        },
      });
      lots = [lot];
      backfilledLot = true;
    }

    const openQty = lots.reduce((s, l) => s + l.qty, 0);
    if (holding.quantity != null && Math.abs(openQty - holding.quantity) > 1e-6 && !backfilledLot) {
      throw new Error("Lot ledger and holding quantity disagree — refusing to sell rather than write a wrong history");
    }
    if (qty > openQty + 1e-9) {
      throw new Error(`Cannot sell ${qty} — only ${Math.round(openQty * 1e6) / 1e6} open in the lot ledger`);
    }

    const result = matchFifoFragments(
      lots.map((l) => ({ id: l.id, qty: l.qty, price: l.price, dateKey: l.dateKey })),
      { qty, price, feeRupees: fee, saleDateKey },
    );
    if (result.unmetQty > 1e-9) throw new Error("FIFO could not cover the sale from open lots");

    let avgCostAfter: number | null = null;
    {
      let value = 0;
      let q = 0;
      for (const l of lots) {
        const sold = result.fragments.filter((f) => f.lotId === l.id).reduce((s, f) => s + f.qty, 0);
        const open = Math.max(0, l.qty - sold);
        value += open * l.price;
        q += open;
      }
      avgCostAfter = q > 0 ? Math.round((value / q) * 100) / 100 : null;
    }

    for (const f of result.fragments) {
      await tx.saleRecord.create({
        data: {
          holdingId: holding.id,
          lotId: f.lotId,
          qty: f.qty,
          price,
          feesInr: f.feeShareRupees,
          realizedPnlInr: f.realizedPnlRupees,
          taxLabel: f.taxLabel,
          dateKey: saleDateKey,
        },
      });
      const lot = lots.find((l) => l.id === f.lotId);
      const newQty = Math.max(0, (lot?.qty ?? 0) - f.qty);
      await tx.tradeLot.update({ where: { id: f.lotId }, data: { qty: newQty } });
    }

    const remainingQty = result.remainingQty;
    await tx.holding.update({
      where: { id: holding.id },
      data: {
        quantity: Math.round(remainingQty * 1e6) / 1e6,
        ...(avgCostAfter != null ? { purchasePrice: avgCostAfter } : {}),
        ...(remainingQty <= 1e-9 ? { archivedAt: now } : {}),
      },
    });

    return {
      ok: true,
      holdingId: holding.id,
      ticker: holding.company?.ticker ?? "?",
      soldQty: qty,
      proceedsRupees: result.proceedsRupees,
      realizedPnlRupees: result.realizedPnlRupees,
      byTax: result.byTax,
      fragments: result.fragments.map((f) => ({ lotId: f.lotId, qty: f.qty, taxLabel: f.taxLabel, realizedPnlRupees: f.realizedPnlRupees })),
      remainingQty: result.remainingQty,
      avgCostAfter,
      archived: result.remainingQty <= 1e-9,
      backfilledLot,
    };
  });
}

export interface RealizedSummary {
  fyLabel: string;
  realizedStcgRupees: number;
  realizedLtcgRupees: number;
  realizedTotalRupees: number;
  salesCount: number;

  note: string;
}

export async function realizedThisFY(now: Date = new Date()): Promise<RealizedSummary> {
  const todayKey = istDateKey(now);
  const y = Number.parseInt(todayKey.slice(0, 4), 10);
  const m = Number.parseInt(todayKey.slice(5, 7), 10);
  const startYear = m >= 4 ? y : y - 1;
  const fyStartKey = `${startYear}-04-01`;
  const fyEndKey = `${startYear + 1}-03-31`;
  const rows = await db.saleRecord.findMany({
    where: { dateKey: { gte: fyStartKey, lte: fyEndKey } },
    select: { realizedPnlInr: true, taxLabel: true },
  });
  let stcg = 0;
  let ltcg = 0;
  for (const r of rows) {
    if (r.taxLabel === "LTCG") ltcg += r.realizedPnlInr;
    else stcg += r.realizedPnlInr;
  }
  return {
    fyLabel: `FY${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`,
    realizedStcgRupees: Math.round(stcg * 100) / 100,
    realizedLtcgRupees: Math.round(ltcg * 100) / 100,
    realizedTotalRupees: Math.round((stcg + ltcg) * 100) / 100,
    salesCount: rows.length,
    note: "Realized from the SaleRecord ledger (FIFO, net of fees, labelled STCG/LTCG by the ONE tax table). Loss set-off is NOT modeled — stated conservative, never guessed.",
  };
}
