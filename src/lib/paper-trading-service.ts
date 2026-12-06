import { db } from "@/lib/db";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { getChartQuote } from "@/lib/market-data/yahoo";
import {
  PAPER_DEFAULT_STARTING_CASH_INR,
  PAPER_MAX_STARTING_CASH_INR,
  replayPaperOrders,
  paperEquityOf,
  paperValidateOrder,
  type PaperOrderLike,
  type PaperOrderInput,
  type PaperEquityResult,
  type PaperReplayResult,
} from "@/lib/engine/paper-trading";


export interface PaperTickerMeta {
  ticker: string;
  name: string;
  lastPriceInr: number | null;
}

export interface PaperTradingRead {
  account: {
    startingCashInr: number;
    cashInr: number;
    resetAt: string | null;
    createdAt: string | null;
  };
  replay: PaperReplayResult;
  equity: PaperEquityResult;
  tickers: PaperTickerMeta[];
  recentOrders: Array<{
    id: string;
    ticker: string;
    side: string;
    qty: number;
    priceInr: number;
    feeInr: number;
    dateKey: string;
    note: string | null;
    createdAt: string;
  }>;
  note: string;
}

async function latestPriceByTicker(tickers: string[]): Promise<Record<string, number | null>> {
  const out: Record<string, number | null> = {};
  const uniq = [...new Set(tickers.map((t) => t.toUpperCase()))];
  for (const t of uniq) {
    out[t] = null;
    try {
      const live = await db.liveStock.findUnique({ where: { ticker: t }, select: { price: true } });
      if (live?.price != null && Number.isFinite(live.price) && live.price > 0) {
        out[t] = live.price;
        continue;
      }
    } catch {
    }
    try {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker: t },
        orderBy: { dateKey: "desc" },
        select: { close: true },
        take: 1,
      });
      if (pts.length > 0 && Number.isFinite(pts[0]!.close)) out[t] = pts[0]!.close;
    } catch {
    }
  }
  return out;
}

class OrderRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrderRejectedError";
  }
}

async function getOrCreateAccount(
  tx: Pick<typeof db, "paperAccount"> = db,
): Promise<{ id: string; startingCashInr: number; resetAt: Date; createdAt: Date }> {
  const existing = await tx.paperAccount.findFirst({ orderBy: { createdAt: "asc" } });
  if (existing) return existing;
  return tx.paperAccount.create({ data: { startingCashInr: PAPER_DEFAULT_STARTING_CASH_INR } });
}

export async function readPaperTrading(now: Date = new Date()): Promise<PaperTradingRead> {
  const account = await getOrCreateAccount();
  const orders = await db.paperOrder.findMany({ orderBy: [{ dateKey: "asc" }, { createdAt: "asc" }] });
  const like: PaperOrderLike[] = orders.map((o) => ({
    id: o.id,
    ticker: o.ticker,
    side: o.side,
    qty: o.qty,
    priceInr: o.priceInr,
    feeInr: o.feeInr,
    dateKey: o.dateKey,
    createdAt: o.createdAt,
    note: o.note,
  }));
  const replay = replayPaperOrders(like, account.startingCashInr);
  const priceTickers = [
    ...replay.positions.map((p) => p.ticker),
    ...new Set(like.map((o) => o.ticker.toUpperCase())),
  ];
  const prices = await latestPriceByTicker(priceTickers);
  const equity = paperEquityOf(replay, prices);

  const tickerSet = new Map<string, PaperTickerMeta>();
  for (const o of like) {
    const t = o.ticker.toUpperCase();
    if (!tickerSet.has(t)) tickerSet.set(t, { ticker: t, name: o.ticker, lastPriceInr: prices[t] ?? null });
  }
  try {
    const metas = await db.liveStock.findMany({
      where: { ticker: { in: [...tickerSet.keys()] } },
      select: { ticker: true, name: true, price: true },
    });
    for (const m of metas) {
      const cur = tickerSet.get(m.ticker.toUpperCase());
      if (cur) {
        cur.name = m.name;
        cur.lastPriceInr = m.price ?? cur.lastPriceInr;
      }
    }
  } catch {
  }

  const recentOrders = [...orders]
    .reverse()
    .slice(0, 40)
    .map((o) => ({
      id: o.id,
      ticker: o.ticker,
      side: o.side,
      qty: o.qty,
      priceInr: o.priceInr,
      feeInr: o.feeInr,
      dateKey: o.dateKey,
      note: o.note,
      createdAt: o.createdAt.toISOString(),
    }));

  return {
    account: {
      startingCashInr: account.startingCashInr,
      cashInr: replay.cashInr,
      resetAt: account.resetAt.toISOString(),
      createdAt: account.createdAt.toISOString(),
    },
    replay,
    equity,
    tickers: [...tickerSet.values()].sort((a, b) => (a.ticker < b.ticker ? -1 : 1)),
    recentOrders,
    note: `Virtual-money order book linked to the live market: MARKET orders fill at the live price fetched the moment you submit (the server fetches it — no typing needed); LIMIT orders fill at your stated price. No slippage or partial fills are simulated. Realized P&L is FIFO like the real ledger; equity marks open positions at the last stored price. Test every strategy here BEFORE real money — the whole point of paper trading. Starting cash ₹${account.startingCashInr.toLocaleString("en-IN")} (reset any time). Date basis ${istDateKey(now)}.`,
  };
}

export interface LiveFillPrice {
  priceInr: number;
  source: "yahoo-chart-live" | "live-stock-row" | "stored-close";
  fetchedAt: string;
}

export async function resolveLiveFillPrice(tickerRaw: string): Promise<LiveFillPrice | null> {
  const ticker = tickerRaw.trim().toUpperCase();
  if (!ticker) return null;

  for (const suffix of [".NS", ".BO"]) {
    try {
      const q = await getChartQuote(`${ticker}${suffix}`);
      if (q?.price != null && Number.isFinite(q.price) && q.price > 0) {
        return { priceInr: q.price, source: "yahoo-chart-live", fetchedAt: new Date().toISOString() };
      }
    } catch {
    }
  }

  try {
    const live = await db.liveStock.findUnique({ where: { ticker }, select: { price: true, updatedAt: true } });
    if (live?.price != null && Number.isFinite(live.price) && live.price > 0) {
      return { priceInr: live.price, source: "live-stock-row", fetchedAt: (live.updatedAt ?? new Date()).toISOString() };
    }
  } catch {
  }

  try {
    const pts = await db.stockPricePoint.findMany({
      where: { ticker },
      orderBy: { dateKey: "desc" },
      select: { close: true, dateKey: true },
      take: 1,
    });
    if (pts.length > 0 && Number.isFinite(pts[0]!.close) && pts[0]!.close > 0) {
      return { priceInr: pts[0]!.close, source: "stored-close", fetchedAt: new Date().toISOString() };
    }
  } catch {
  }
  return null;
}

export interface PaperPlaceOrderResult {
  ok: boolean;
  error?: string;
  read?: PaperTradingRead;
  placed?: {
    id: string;
    ticker: string;
    side: string;
    qty: number;
    priceInr: number;
    feeInr: number;
    dateKey: string;
  };
}

export async function placePaperOrder(
  input: PaperOrderInput & { dateKey?: string | null; note?: string | null },
  now: Date = new Date(),
): Promise<PaperPlaceOrderResult> {
  const created = await db.$transaction(async (tx) => {
    const account = await getOrCreateAccount(tx);
    const orders = await tx.paperOrder.findMany({ orderBy: [{ dateKey: "asc" }, { createdAt: "asc" }] });
    const like: PaperOrderLike[] = orders.map((o) => ({
      id: o.id,
      ticker: o.ticker,
      side: o.side,
      qty: o.qty,
      priceInr: o.priceInr,
      feeInr: o.feeInr,
      dateKey: o.dateKey,
      createdAt: o.createdAt,
      note: o.note,
    }));
    const replay = replayPaperOrders(like, account.startingCashInr);
    const check = paperValidateOrder(replay, {
      ticker: input.ticker,
      side: input.side,
      qty: input.qty,
      priceInr: input.priceInr,
      feeInr: input.feeInr ?? 0,
    });
    if (!check.ok) throw new OrderRejectedError(check.error);

    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey ?? "") ? (input.dateKey as string) : istDateKey(now);
    return tx.paperOrder.create({
      data: {
        ticker: input.ticker.trim().toUpperCase(),
        side: input.side,
        qty: input.qty,
        priceInr: input.priceInr,
        feeInr: Number.isFinite(input.feeInr ?? NaN) ? Math.max(0, input.feeInr as number) : 0,
        dateKey,
        note: input.note != null && String(input.note).trim().length > 0 ? String(input.note).trim().slice(0, 500) : null,
      },
    });
  });
  const read = await readPaperTrading(now);
  return {
    ok: true,
    placed: {
      id: created.id,
      ticker: created.ticker,
      side: created.side,
      qty: created.qty,
      priceInr: created.priceInr,
      feeInr: created.feeInr,
      dateKey: created.dateKey,
    },
    read,
  };
}

export async function resetPaperAccount(
  startingCashInr?: number | null,
): Promise<{ ok: boolean; error?: string; read?: PaperTradingRead }> {
  const cash =
    typeof startingCashInr === "number" && Number.isFinite(startingCashInr)
      ? startingCashInr
      : PAPER_DEFAULT_STARTING_CASH_INR;
  if (cash < 1000 || cash > PAPER_MAX_STARTING_CASH_INR) {
    return { ok: false, error: `Starting cash must be between ₹1,000 and ₹${PAPER_MAX_STARTING_CASH_INR.toLocaleString("en-IN")}` };
  }
  await db.$transaction(async (tx) => {
    await tx.paperOrder.deleteMany({});
    const account = await getOrCreateAccount(tx);
    await tx.paperAccount.update({
      where: { id: account.id },
      data: { startingCashInr: cash, resetAt: new Date() },
    });
  });
  const read = await readPaperTrading();
  return { ok: true, read };
}
