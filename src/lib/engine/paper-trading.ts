export const PAPER_DEFAULT_STARTING_CASH_INR = 1_000_000;

export const PAPER_MAX_STARTING_CASH_INR = 100_000_000;

const PAPER_QTY_EPSILON = 1e-6;

export interface PaperOrderLike {
  id: string;
  ticker: string;
  side: string;
  qty: number;
  priceInr: number;
  feeInr: number;
  dateKey: string;
  createdAt?: Date | string | null;
  note?: string | null;
}

export interface PaperOpenLot {
  orderId: string;
  qty: number;
  priceInr: number;
  dateKey: string;
}

export interface PaperPositionRow {
  ticker: string;
  qty: number;
  avgCostInr: number;
  investedInr: number;
  firstBuyDateKey: string | null;
}

export interface PaperClosedSaleRow {
  orderId: string;
  ticker: string;
  soldQty: number;
  entryAvgInr: number;
  exitPriceInr: number;
  proceedsInr: number;
  costInr: number;
  feesInr: number;
  realizedPnlInr: number;
  returnPct: number | null;
  dateKey: string;
}

export interface PaperReplayResult {
  startingCashInr: number;
  cashInr: number;
  investedCostInr: number;
  realizedPnlInr: number;
  realizedWins: number;
  realizedLosses: number;
  openQtyByTicker: Record<string, number>;
  positions: PaperPositionRow[];
  closedSales: PaperClosedSaleRow[];
  orderCount: number;
}

function r2(x: number): number {
  return Math.round(x * 100) / 100;
}

function orderPaperKey(o: PaperOrderLike): string {
  const created =
    o.createdAt != null
      ? o.createdAt instanceof Date
        ? o.createdAt.getTime()
        : new Date(o.createdAt).getTime()
      : 0;
  const createdKey = Number.isFinite(created) ? created : 0;
  return `${o.dateKey}|${String(createdKey).padStart(14, "0")}|${o.id}`;
}

export function replayPaperOrders(
  orders: ReadonlyArray<PaperOrderLike>,
  startingCashInr: number,
): PaperReplayResult {
  const sorted = [...orders].sort((a, b) => (orderPaperKey(a) < orderPaperKey(b) ? -1 : 1));
  const lotsByTicker = new Map<string, PaperOpenLot[]>();
  const cash = { value: startingCashInr };
  const closedSales: PaperClosedSaleRow[] = [];
  let realizedPnl = 0;
  let wins = 0;
  let losses = 0;

  for (const o of sorted) {
    const qty = o.qty;
    const price = o.priceInr;
    const fee = Number.isFinite(o.feeInr) ? Math.max(0, o.feeInr) : 0;
    if (!(qty > 0) || !(price > 0)) continue;
    const ticker = o.ticker.toUpperCase();
    if (o.side === "BUY") {
      cash.value -= qty * price + fee;
      const lots = lotsByTicker.get(ticker) ?? [];
      lots.push({ orderId: o.id, qty, priceInr: price, dateKey: o.dateKey });
      lotsByTicker.set(ticker, lots);
    } else if (o.side === "SELL") {
      const lots = lotsByTicker.get(ticker) ?? [];
      let remaining = qty;
      let costAcc = 0;
      let taken = 0;
      while (remaining > PAPER_QTY_EPSILON && lots.length > 0) {
        const lot = lots[0]!;
        const take = Math.min(lot.qty, remaining);
        costAcc += take * lot.priceInr;
        const feeShare = qty > 0 ? (fee * take) / qty : 0;
        realizedPnl += take * (price - lot.priceInr) - feeShare;
        lot.qty -= take;
        taken += take;
        remaining -= take;
        if (lot.qty <= PAPER_QTY_EPSILON) lots.shift();
      }
      cash.value += taken * price - (taken >= qty - PAPER_QTY_EPSILON ? fee : fee * (taken / Math.max(qty, 1e-9)));
      const entryAvg = taken > 0 ? costAcc / taken : 0;
      const realizedSale = taken * price - costAcc - (taken >= qty - PAPER_QTY_EPSILON ? fee : fee * (taken / Math.max(qty, 1e-9)));
      if (taken > PAPER_QTY_EPSILON) {
        if (realizedSale > 0) wins++;
        else if (realizedSale < 0) losses++;
      }
      closedSales.push({
        orderId: o.id,
        ticker,
        soldQty: r2(taken),
        entryAvgInr: r2(entryAvg),
        exitPriceInr: r2(price),
        proceedsInr: r2(taken * price),
        costInr: r2(costAcc),
        feesInr: r2(fee * (taken / Math.max(qty, 1e-9))),
        realizedPnlInr: r2(realizedSale),
        returnPct: costAcc > 0 ? r2(((taken * price - costAcc - fee * (taken / Math.max(qty, 1e-9))) / costAcc) * 100) : null,
        dateKey: o.dateKey,
      });
      if (lots.length === 0) lotsByTicker.delete(ticker);
      else lotsByTicker.set(ticker, lots);
    }
  }

  const openQtyByTicker: Record<string, number> = {};
  const positions: PaperPositionRow[] = [];
  for (const [ticker, lots] of lotsByTicker) {
    let q = 0;
    let value = 0;
    let first: string | null = null;
    for (const lot of lots) {
      q += lot.qty;
      value += lot.qty * lot.priceInr;
      if (lot.qty > PAPER_QTY_EPSILON && (first === null || lot.dateKey < first)) first = lot.dateKey;
    }
    if (q <= PAPER_QTY_EPSILON) continue;
    openQtyByTicker[ticker] = r2(q);
    positions.push({
      ticker,
      qty: r2(q),
      avgCostInr: r2(value / q),
      investedInr: r2(value),
      firstBuyDateKey: first,
    });
  }
  positions.sort((a, b) => (a.ticker < b.ticker ? -1 : 1));
  closedSales.sort((a, b) => (a.dateKey === b.dateKey ? (a.orderId < b.orderId ? -1 : 1) : a.dateKey < b.dateKey ? -1 : 1));

  return {
    startingCashInr: r2(startingCashInr),
    cashInr: r2(cash.value),
    investedCostInr: r2(positions.reduce((s, p) => s + p.investedInr, 0)),
    realizedPnlInr: r2(realizedPnl),
    realizedWins: wins,
    realizedLosses: losses,
    openQtyByTicker,
    positions,
    closedSales,
    orderCount: sorted.length,
  };
}

export interface PaperEquityResult {
  positionValueInr: number;
  equityInr: number;
  unrealizedPnlInr: number;
  totalPnlInr: number;
  totalReturnPct: number | null;
  pricedPositions: Array<{ ticker: string; qty: number; avgCostInr: number; investedInr: number; lastPriceInr: number | null; currentInr: number | null; unrealizedPnlInr: number | null; unrealizedPct: number | null }>;
  unpricedTickers: string[];
}

export function paperEquityOf(
  replay: PaperReplayResult,
  lastPriceByTicker: Record<string, number | null>,
): PaperEquityResult {
  const priced: PaperEquityResult["pricedPositions"] = [];
  const unpriced: string[] = [];
  let positionValue = 0;
  let unrealized = 0;
  for (const p of replay.positions) {
    const last = lastPriceByTicker[p.ticker] ?? null;
    if (last === null || !Number.isFinite(last)) {
      unpriced.push(p.ticker);
      priced.push({ ...p, lastPriceInr: null, currentInr: null, unrealizedPnlInr: null, unrealizedPct: null });
      continue;
    }
    const current = p.qty * last;
    const pnl = current - p.investedInr;
    positionValue += current;
    unrealized += pnl;
    priced.push({
      ...p,
      lastPriceInr: r2(last),
      currentInr: r2(current),
      unrealizedPnlInr: r2(pnl),
      unrealizedPct: p.investedInr > 0 ? r2((pnl / p.investedInr) * 100) : null,
    });
  }
  const equity = replay.cashInr + positionValue;
  const totalPnl = equity - replay.startingCashInr;
  return {
    positionValueInr: r2(positionValue),
    equityInr: r2(equity),
    unrealizedPnlInr: r2(unrealized),
    totalPnlInr: r2(totalPnl),
    totalReturnPct: replay.startingCashInr > 0 ? r2((totalPnl / replay.startingCashInr) * 100) : null,
    pricedPositions: priced,
    unpricedTickers: unpriced,
  };
}

export interface PaperOrderInput {
  ticker: string;
  side: "BUY" | "SELL";
  qty: number;
  priceInr: number;
  feeInr?: number | null;
}

export function paperValidateOrder(
  replay: PaperReplayResult,
  input: PaperOrderInput,
): { ok: true } | { ok: false; error: string } {
  const ticker = input.ticker.trim().toUpperCase();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(ticker)) return { ok: false, error: `Invalid ticker "${ticker}"` };
  if (input.side !== "BUY" && input.side !== "SELL") return { ok: false, error: "Side must be BUY or SELL" };
  if (!Number.isFinite(input.qty) || input.qty <= 0) return { ok: false, error: "Quantity must be a positive number" };
  if (!Number.isFinite(input.priceInr) || input.priceInr <= 0) return { ok: false, error: "Price must be a positive number" };
  const fee = Number.isFinite(input.feeInr ?? NaN) ? Math.max(0, input.feeInr as number) : 0;
  if (fee < 0 || fee > 0.05 * input.qty * input.priceInr) return { ok: false, error: "Fees above 5% of the order value are rejected (a typo guard, not a market rule)" };
  if (input.side === "BUY") {
    const cost = input.qty * input.priceInr + fee;
    if (cost > replay.cashInr + 1e-6)
      return { ok: false, error: `Insufficient virtual cash: order costs ₹${r2(cost).toLocaleString("en-IN")} but the account holds ₹${r2(replay.cashInr).toLocaleString("en-IN")}` };
  } else {
    const open = replay.openQtyByTicker[ticker] ?? 0;
    if (input.qty > open + PAPER_QTY_EPSILON)
      return { ok: false, error: `Cannot sell ${input.qty} ${ticker} — the paper account holds only ${open}` };
  }
  return { ok: true };
}
