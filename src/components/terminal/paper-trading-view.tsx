"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtINR, fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import { Coins, Loader2, RefreshCw, ArrowUpRight, ArrowDownRight, RotateCcw, Landmark } from "lucide-react";
import { ViewHeader } from "./view-header";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

export interface PaperReadAccount {
  startingCashInr: number;
  cashInr: number;
  resetAt: string | null;
  createdAt: string | null;
}

export interface PaperReadPosition {
  ticker: string;
  qty: number;
  avgCostInr: number;
  investedInr: number;
  firstBuyDateKey: string | null;
  lastPriceInr: number | null;
  currentInr: number | null;
  unrealizedPnlInr: number | null;
  unrealizedPct: number | null;
}

export interface PaperReadClosedSale {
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

export interface PaperRead {
  ok: boolean;
  account: PaperReadAccount;
  replay: {
    startingCashInr: number;
    cashInr: number;
    investedCostInr: number;
    realizedPnlInr: number;
    realizedWins: number;
    realizedLosses: number;
    positions: Array<{ ticker: string; qty: number; avgCostInr: number; investedInr: number; firstBuyDateKey: string | null }>;
    closedSales: PaperReadClosedSale[];
    orderCount: number;
  };
  equity: {
    positionValueInr: number;
    equityInr: number;
    unrealizedPnlInr: number;
    totalPnlInr: number;
    totalReturnPct: number | null;
    pricedPositions: PaperReadPosition[];
    unpricedTickers: string[];
  };
  tickers: Array<{ ticker: string; name: string; lastPriceInr: number | null }>;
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

const pnlTone = (v: number | null): string =>
  v === null ? "text-term-subtle" : v > 0 ? "text-emerald-700 dark:text-emerald-300" : v < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-fg";

function SummaryCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border border-term-border bg-term-surface px-4 py-3">
      <p className="text-12 font-medium uppercase tracking-wider text-term-subtle">{label}</p>
      <p className={cn("mt-1 font-mono text-15 font-semibold tabular-nums", tone ?? "text-term-fg")}>{value}</p>
      {sub ? <p className="mt-0.5 text-12 text-term-faint">{sub}</p> : null}
    </div>
  );
}

export interface PaperPrefill {
  ticker: string;
  price: number | null;
  nonce: number;
}

interface LiveQuoteLite {
  ticker: string;
  name: string | null;
  price: number | null;
  updatedAt: string | null;
}

export function PaperTradingView({
  onOpenTicker,
  onMethodology,
  companies,
  prefill,
  refreshKey,
}: {
  onOpenTicker: (ticker: string) => void;
  onMethodology?: () => void;
  companies: Array<{ ticker: string; name: string; price: number | null }>;
  prefill?: PaperPrefill | null;
  refreshKey?: number;
}) {
  const [read, setRead] = React.useState<PaperRead | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [placing, setPlacing] = React.useState(false);
  const [orderError, setOrderError] = React.useState<string | null>(null);
  const [orderOk, setOrderOk] = React.useState<string | null>(null);
  const [ticker, setTicker] = React.useState("");
  const [side, setSide] = React.useState<"BUY" | "SELL">("BUY");
  const [orderType, setOrderType] = React.useState<"market" | "limit">("market");
  const [qty, setQty] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [fee, setFee] = React.useState("");
  const [note, setNote] = React.useState("");
  const [resetOpen, setResetOpen] = React.useState(false);
  const [resetCash, setResetCash] = React.useState("1000000");
  const [liveQuote, setLiveQuote] = React.useState<LiveQuoteLite | null>(null);

  React.useEffect(() => {
    if (!prefill || !prefill.ticker) return;
    const t = prefill.ticker.trim().toUpperCase();
    setTicker(t);
    setOrderError(null);
    setOrderOk(null);
    if (prefill.price != null && prefill.price > 0) {
      setPrice(String(Math.round(prefill.price * 100) / 100));
    } else {
      setPrice("");
    }
    setQty("");
  }, [prefill?.nonce, prefill?.ticker, prefill?.price, prefill]);

  const liveQuoteReqRef = React.useRef<string | null>(null);

  const fetchLiveQuote = React.useCallback((t: string) => {
    const key = t.trim().toUpperCase();
    if (!key) {
      liveQuoteReqRef.current = null;
      setLiveQuote(null);
      return;
    }
    liveQuoteReqRef.current = key;
    fetch(`/api/live/quote?ticker=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("quote read failed");
        return r.json() as Promise<{ ok: boolean; quotes: LiveQuoteLite[] }>;
      })
      .then((d) => {
        if (liveQuoteReqRef.current !== key) return;
        setLiveQuote(d.quotes?.[0] ?? null);
      })
      .catch(() => {
        if (liveQuoteReqRef.current !== key) return;
        setLiveQuote(null);
      });
  }, []);

  React.useEffect(() => {
    if (!ticker) {
      setLiveQuote(null);
      return;
    }
    fetchLiveQuote(ticker);
    const pollMs = orderType === "market" ? 10_000 : 30_000;
    const id = window.setInterval(() => fetchLiveQuote(ticker), pollMs);
    return () => window.clearInterval(id);
  }, [ticker, orderType, fetchLiveQuote]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/paper-trading", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || body.ok !== true) throw new Error(body.error ?? "read failed");
      setRead(body as PaperRead);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load the paper account");
    } finally {
      setLoading(false);
    }
  }, []);

  const lastRefreshKey = React.useRef<number>(refreshKey ?? 0);
  React.useEffect(() => {
    if ((refreshKey ?? 0) === lastRefreshKey.current) return;
    lastRefreshKey.current = refreshKey ?? 0;
    void load();
  }, [refreshKey, load]);
  React.useEffect(() => {
    void load();
  }, [load]);

  const companiesByTicker = React.useMemo(() => {
    const m = new Map<string, { ticker: string; name: string; price: number | null }>();
    for (const c of companies) m.set(c.ticker.toUpperCase(), c);
    for (const t of read?.tickers ?? []) {
      if (!m.has(t.ticker)) m.set(t.ticker, { ticker: t.ticker, name: t.name, price: t.lastPriceInr });
    }
    return m;
  }, [companies, read]);

  const pickTicker = (raw: string) => {
    const t = raw.trim().toUpperCase();
    setTicker(t);
    setOrderError(null);
    const meta = companiesByTicker.get(t);
    if (meta?.price != null && meta.price > 0) setPrice(String(Math.round(meta.price * 100) / 100));
    else if (meta == null && read) {
      const fromOrders = read.tickers.find((x) => x.ticker === t);
      if (fromOrders?.lastPriceInr != null) setPrice(String(fromOrders.lastPriceInr));
    }
  };

  const submitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError(null);
    setOrderOk(null);
    const isMarket = orderType === "market";
    const q = Number.parseFloat(qty);
    const p = Number.parseFloat(price);
    const f = fee.trim() === "" ? 0 : Number.parseFloat(fee);
    if (!ticker.trim()) return setOrderError("Pick a ticker first");
    if (!Number.isFinite(q) || q <= 0) return setOrderError("Quantity must be a positive number");
    if (!isMarket && (!Number.isFinite(p) || p <= 0)) return setOrderError("Price must be a positive number");
    if (!Number.isFinite(f) || f < 0) return setOrderError("Fees must be zero or a positive number");
    setPlacing(true);
    try {
      const res = await fetch("/api/paper-trading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "order",
          ...(isMarket ? { fill: "live" } : { priceInr: p }),
          ticker: ticker.trim().toUpperCase(),
          side,
          qty: q,
          feeInr: f,
          note: note.trim() === "" ? null : note.trim(),
        }),
      });
      const body = await res.json();
      if (!res.ok || body.ok !== true) throw new Error(body.error ?? "order rejected");
      setRead(body as PaperRead);
      const filledAt = typeof body.placed?.priceInr === "number" ? body.placed.priceInr : p;
      setOrderOk(
        `${side === "BUY" ? "Bought" : "Sold"} ${q} ${ticker.trim().toUpperCase()} at ₹${fmtNum(filledAt, 2)}${isMarket ? " (filled at the live market price)" : ""} — the virtual ledger is updated`,
      );
      setQty("");
      setNote("");
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Order failed");
    } finally {
      setPlacing(false);
    }
  };

  const doReset = async () => {
    const cash = Number.parseFloat(resetCash);
    setPlacing(true);
    try {
      const res = await fetch("/api/paper-trading", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset", startingCashInr: Number.isFinite(cash) ? cash : null }),
      });
      const body = await res.json();
      if (!res.ok || body.ok !== true) throw new Error(body.error ?? "reset rejected");
      setRead(body as PaperRead);
      setResetOpen(false);
      setOrderOk("The paper account was reset — a clean slate with fresh virtual cash");
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Reset failed");
    } finally {
      setPlacing(false);
    }
  };

  const eq = read?.equity;
  const positions = eq?.pricedPositions ?? [];
  const closed = read?.replay.closedSales ?? [];
  const recent = read?.recentOrders ?? [];
  const winRate =
    closed.length > 0 ? (closed.filter((c) => c.realizedPnlInr > 0).length / closed.length) * 100 : null;

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Coins className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        title="Paper Trading"
        plain="Practice with virtual money before risking real — buy and sell at live-market prices straight from the Live Market view, watch the FIFO ledger, learn the discipline."
        subtitle={'A virtual-money order book linked to the live market — paper-trade exactly like live trading. MARKET orders fill at the live price fetched at submit (the server fetches it, no typing); LIMIT orders fill at your price. Starts at ₹10,00,000 virtual cash; the "Paper trade" buttons in the Live Market and live-stock views hand over the ticker at its live price; the ticket keeps reading the live quote; realized P&L is FIFO like the real ledger; open positions are marked at the last stored price.'}
        help="Every strategy this terminal offers — the masters' checklists, the swing board, the screener — can be rehearsed here first: place a BUY when you would act, note which signal drove it, and let the ledger keep you honest. No slippage or partial fills are simulated; the point is discipline and measurement, not market-making."
        onMethodology={onMethodology}
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-md border border-term-border px-2.5 py-1.5 text-13 text-term-subtle hover:bg-term-inset hover:text-term-fg"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
          </button>
        }
      />

      {error ? (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-13 text-rose-700 dark:text-rose-300">{error}</div>
      ) : null}

      {loading && !read ? (
        <div className="flex items-center gap-2 px-2 py-10 text-13 text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the paper account…
        </div>
      ) : read && eq ? (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <SummaryCard label="Virtual cash" value={fmtINR(read.account.cashInr)} sub={`started ${fmtINR(read.account.startingCashInr)}`} />
            <SummaryCard label="Open positions" value={fmtINR(eq.positionValueInr)} sub={`${positions.length} name${positions.length === 1 ? "" : "s"} at last price`} />
            <SummaryCard label="Equity" value={fmtINR(eq.equityInr)} sub="cash + positions" />
            <SummaryCard
              label="Total P&L"
              value={fmtINR(eq.totalPnlInr)}
              sub={eq.totalReturnPct != null ? `${fmtPct(eq.totalReturnPct, 2, true)} on starting cash` : undefined}
              tone={pnlTone(eq.totalPnlInr)}
            />
            <SummaryCard
              label="Realized"
              value={fmtINR(read.replay.realizedPnlInr)}
              sub={`${read.replay.realizedWins}W / ${read.replay.realizedLosses}L${winRate != null ? ` · ${fmtPct(winRate, 0)} win rate` : ""}`}
              tone={pnlTone(read.replay.realizedPnlInr)}
            />
            <SummaryCard label="Unrealized" value={fmtINR(eq.unrealizedPnlInr)} sub="marked at last price" tone={pnlTone(eq.unrealizedPnlInr)} />
          </div>

          <section className="rounded-lg border border-term-border bg-term-surface p-4">
            <div className="flex items-center gap-2">
              <Landmark className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              <h2 className="text-sm font-semibold text-term-fg">Place a virtual order</h2>
              <span className="text-12 text-term-faint">
                MARKET orders fill at the live price fetched the moment you submit (like a real market order) · LIMIT orders fill at your price
              </span>
            </div>
            {ticker && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-term-border bg-term-inset/40 px-2.5 py-1.5">
                {liveQuote?.price != null ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-12 font-semibold text-emerald-700 dark:text-emerald-300" title={liveQuote.updatedAt ? `Live-market sync stamp: ${new Date(liveQuote.updatedAt).toLocaleString("en-IN")}` : "live-market price"}>
                      <span className="relative flex h-2 w-2" aria-hidden>
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                      </span>
                      LIVE ₹{fmtNum(liveQuote.price, 2)}
                    </span>
                    <span className="text-11 text-term-faint">the live-market price for {ticker}, auto-refreshed every 30 s</span>
                    <button
                      type="button"
                      onClick={() => setPrice(String(Math.round((liveQuote.price ?? 0) * 100) / 100))}
                      className="ml-auto rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-0.5 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                      title="Fill the price field with the live-market price"
                    >
                      Use live price
                    </button>
                  </>
                ) : (
                  <span className="text-11 text-term-faint">no live-market row for {ticker} yet — open it once in the Live Market view (or press Sync there) and the live price appears here</span>
                )}
              </div>
            )}
            <form onSubmit={submitOrder} className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Order type</span>
                <div className="grid grid-cols-2 overflow-hidden rounded-md border border-term-border">
                  <button
                    type="button"
                    onClick={() => setOrderType("market")}
                    className={cn(
                      "py-1.5 text-13 font-semibold",
                      orderType === "market" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-term-bg text-term-subtle hover:bg-term-inset",
                    )}
                    title="Fills at the live market price fetched when you submit — exactly like a real market order"
                  >
                    MARKET
                  </button>
                  <button
                    type="button"
                    onClick={() => setOrderType("limit")}
                    className={cn(
                      "py-1.5 text-13 font-semibold",
                      orderType === "limit" ? "bg-primary text-primary-foreground hover:bg-primary/90" : "bg-term-bg text-term-subtle hover:bg-term-inset",
                    )}
                    title="Fills at the price you type — your limit"
                  >
                    LIMIT
                  </button>
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Ticker</span>
                <input
                  list="paper-tickers"
                  value={ticker}
                  onChange={(e) => pickTicker(e.target.value)}
                  placeholder="RELIANCE"
                  className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 font-mono text-13 uppercase text-term-fg placeholder:text-term-faint focus:border-teal-500/60 focus:outline-none"
                />
                <datalist id="paper-tickers">
                  {[...companiesByTicker.values()].slice(0, 4000).map((c) => (
                    <option key={c.ticker} value={c.ticker}>
                      {c.name}
                    </option>
                  ))}
                </datalist>
              </label>
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Side</span>
                <div className="grid grid-cols-2 overflow-hidden rounded-md border border-term-border">
                  <button
                    type="button"
                    onClick={() => setSide("BUY")}
                    className={cn(
                      "py-1.5 text-13 font-semibold",
                      side === "BUY" ? "bg-primary text-primary-foreground" : "bg-term-bg text-term-subtle hover:bg-term-inset",
                    )}
                  >
                    BUY
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide("SELL")}
                    className={cn(
                      "py-1.5 text-13 font-semibold",
                      side === "SELL" ? "bg-destructive text-destructive-foreground hover:bg-destructive/90" : "bg-term-bg text-term-subtle hover:bg-term-inset",
                    )}
                  >
                    SELL
                  </button>
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Quantity</span>
                <input
                  inputMode="decimal"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  placeholder="10"
                  className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 font-mono text-13 text-term-fg placeholder:text-term-faint focus:border-teal-500/60 focus:outline-none"
                />
              </label>
              {orderType === "market" ? (
                <label className="space-y-1">
                  <span className="text-12 font-medium text-term-subtle">Fill price (live)</span>
                  <div
                    className="flex w-full items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 font-mono text-13 text-emerald-700 dark:text-emerald-300"
                    title="The server fetches the live market price the moment you submit and fills at it — like a real market order. If no live price is available the order is rejected honestly, never guessed."
                  >
                    {liveQuote?.price != null ? (
                      <>
                        <span className="relative flex h-2 w-2" aria-hidden>
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500/60" />
                          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                        </span>
                        ₹{fmtNum(liveQuote.price, 2)}
                      </>
                    ) : (
                      <span className="text-term-subtle">live price at submit</span>
                    )}
                  </div>
                </label>
              ) : (
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Price ₹ (your limit)</span>
                <input
                  inputMode="decimal"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  placeholder="last stored price"
                  className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 font-mono text-13 text-term-fg placeholder:text-term-faint focus:border-teal-500/60 focus:outline-none"
                />
              </label>
              )}
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Fees ₹ (optional)</span>
                <input
                  inputMode="decimal"
                  value={fee}
                  onChange={(e) => setFee(e.target.value)}
                  placeholder="0"
                  className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 font-mono text-13 text-term-fg placeholder:text-term-faint focus:border-teal-500/60 focus:outline-none"
                />
              </label>
              <label className="space-y-1">
                <span className="text-12 font-medium text-term-subtle">Note (the why)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. swing setup A — swing-board signal"
                  className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 text-13 text-term-fg placeholder:text-term-faint focus:border-teal-500/60 focus:outline-none"
                />
              </label>
              <div className="col-span-2 flex items-end gap-2 md:col-span-3 xl:col-span-6">
                <button
                  type="submit"
                  disabled={placing}
                  className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-1.5 text-13 font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                >
                  {placing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Place {side}
                </button>
                <button
                  type="button"
                  onClick={() => setResetOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-term-border px-3 py-1.5 text-13 text-term-subtle hover:bg-term-inset hover:text-term-fg"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Reset account
                </button>
                {orderOk ? <span className="text-13 text-emerald-700 dark:text-emerald-300">{orderOk}</span> : null}
                {orderError ? <span className="text-13 text-rose-700 dark:text-rose-300">{orderError}</span> : null}
              </div>
            </form>
            <p className="mt-3 text-12 leading-relaxed text-term-faint">{read.note}</p>
          </section>

          <section className="rounded-lg border border-term-border bg-term-surface">
            <div className="flex items-center justify-between border-b border-term-border px-4 py-2.5">
              <h2 className="text-sm font-semibold text-term-fg">Open positions ({positions.length})</h2>
              <span className="text-12 text-term-faint">cost basis ₹{fmtNum(read.replay.investedCostInr, 0)}</span>
            </div>
            {positions.length === 0 ? (
              <p className="px-4 py-6 text-13 text-term-subtle">
                No open positions — the first BUY opens the book. Cash sits idle until then.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-13">
                  <thead>
                    <tr className="border-b border-term-border text-left text-11 uppercase tracking-wider text-term-subtle">
                      <th className="px-4 py-2 font-medium">Ticker</th>
                      <th className="px-3 py-2 text-right font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">Avg cost</th>
                      <th className="px-3 py-2 text-right font-medium">Last price</th>
                      <th className="px-3 py-2 text-right font-medium">Invested</th>
                      <th className="px-3 py-2 text-right font-medium">Now worth</th>
                      <th className="px-3 py-2 text-right font-medium">Unrealized</th>
                      <th className="px-4 py-2 text-right font-medium">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr
                        key={p.ticker}
                        className="cursor-pointer border-b border-term-border/60 hover:bg-term-inset"
                        onClick={() => onOpenTicker(p.ticker)}
                        title={`Open ${p.ticker}'s dossier`}
                      >
                        <td className="px-4 py-2 font-mono font-semibold text-term-fg">{p.ticker}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtNum(p.qty, p.qty % 1 === 0 ? 0 : 2)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtPrice(p.avgCostInr)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {p.lastPriceInr != null ? fmtPrice(p.lastPriceInr) : "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtINR(p.investedInr)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {p.currentInr != null ? fmtINR(p.currentInr) : "—"}
                        </td>
                        <td className={cn("px-3 py-2 text-right font-mono tabular-nums", pnlTone(p.unrealizedPnlInr))}>
                          {p.unrealizedPnlInr != null ? fmtINR(p.unrealizedPnlInr) : "—"}
                        </td>
                        <td className={cn("px-4 py-2 text-right font-mono tabular-nums", pnlTone(p.unrealizedPnlInr))}>
                          {p.unrealizedPct != null ? fmtPct(p.unrealizedPct, 1, true) : "no price stored"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {eq.unpricedTickers.length > 0 ? (
              <p className="border-t border-term-border px-4 py-2 text-12 text-term-faint">
                No stored price for {eq.unpricedTickers.join(", ")} — those positions show cost only, never a guessed mark.
              </p>
            ) : null}
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-term-border bg-term-surface">
              <div className="border-b border-term-border px-4 py-2.5">
                <h2 className="text-sm font-semibold text-term-fg">Closed trades ({closed.length})</h2>
                <p className="text-12 text-term-faint">FIFO realized P&L, net of fees</p>
              </div>
              <div className="max-h-96 overflow-y-auto">
                {closed.length === 0 ? (
                  <p className="px-4 py-6 text-13 text-term-subtle">No closed trades yet — a SELL against an open position closes it FIFO.</p>
                ) : (
                  <table className="w-full text-13">
                    <thead className="sticky top-0 bg-term-surface">
                      <tr className="border-b border-term-border text-left text-11 uppercase tracking-wider text-term-subtle">
                        <th className="px-4 py-2 font-medium">Ticker</th>
                        <th className="px-2 py-2 text-right font-medium">Qty</th>
                        <th className="px-2 py-2 text-right font-medium">Entry → Exit</th>
                        <th className="px-2 py-2 text-right font-medium">Realized</th>
                        <th className="px-4 py-2 text-right font-medium">Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...closed].reverse().map((c) => (
                        <tr key={c.orderId} className="border-b border-term-border/60">
                          <td className="px-4 py-2 font-mono font-semibold text-term-fg">{c.ticker}</td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums">{fmtNum(c.soldQty, c.soldQty % 1 === 0 ? 0 : 2)}</td>
                          <td className="px-2 py-2 text-right font-mono tabular-nums text-term-subtle">
                            {fmtPrice(c.entryAvgInr)} → {fmtPrice(c.exitPriceInr)}
                          </td>
                          <td className={cn("px-2 py-2 text-right font-mono tabular-nums", pnlTone(c.realizedPnlInr))}>
                            <span className="inline-flex items-center gap-1">
                              {c.realizedPnlInr > 0 ? <ArrowUpRight className="h-3 w-3" /> : c.realizedPnlInr < 0 ? <ArrowDownRight className="h-3 w-3" /> : null}
                              {fmtINR(c.realizedPnlInr)}
                            </span>
                            {c.returnPct != null ? (
                              <span className="ml-1 text-11 text-term-faint">({fmtPct(c.returnPct, 1, true)})</span>
                            ) : null}
                          </td>
                          <td className="px-4 py-2 text-right font-mono text-12 text-term-faint">{c.dateKey}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-term-border bg-term-surface">
              <div className="border-b border-term-border px-4 py-2.5">
                <h2 className="text-sm font-semibold text-term-fg">Order log ({read.replay.orderCount})</h2>
                <p className="text-12 text-term-faint">the last 40 virtual orders, newest first</p>
              </div>
              <div className="max-h-96 overflow-y-auto">
                {recent.length === 0 ? (
                  <p className="px-4 py-6 text-13 text-term-subtle">The log is empty — the first order starts it.</p>
                ) : (
                  <ul className="divide-y divide-term-border/60">
                    {recent.map((o) => (
                      <li key={o.id} className="flex items-center gap-3 px-4 py-2 text-13">
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5 font-mono text-11 font-semibold",
                            o.side === "BUY"
                              ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                              : "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
                          )}
                        >
                          {o.side}
                        </span>
                        <span className="font-mono font-semibold text-term-fg">{o.ticker}</span>
                        <span className="font-mono tabular-nums text-term-subtle">
                          ×{fmtNum(o.qty, o.qty % 1 === 0 ? 0 : 2)} @ {fmtPrice(o.priceInr)}
                        </span>
                        <span className="ml-auto font-mono text-12 text-term-faint">{o.dateKey}</span>
                        {o.note ? <span className="basis-full truncate text-12 text-term-faint" title={o.note}>— {o.note}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>
        </>
      ) : null}

      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-md sm:rounded-lg">
          <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-term-border bg-term-bg px-4 py-3 pr-14">
            <div className="space-y-1">
              <DialogTitle className="flex items-center gap-2 text-15 font-semibold text-term-fg">
                <RotateCcw className="h-4 w-4 text-rose-600 dark:text-rose-400" /> Reset the paper account?
              </DialogTitle>
              <DialogDescription className="text-13 text-term-subtle">
                Every virtual order and closed trade is deleted permanently, and the account restarts with fresh virtual cash. The
                real portfolio and the real ledger are never touched.
              </DialogDescription>
            </div>
          </div>
          <div className="px-4 pb-6 pt-3">
            <label className="space-y-1">
              <span className="text-12 font-medium text-term-subtle">Starting cash ₹</span>
              <input
                inputMode="decimal"
                value={resetCash}
                onChange={(e) => setResetCash(e.target.value)}
                className="w-full rounded-md border border-term-border bg-term-bg px-2.5 py-1.5 font-mono text-13 text-term-fg focus:border-teal-500/60 focus:outline-none"
              />
            </label>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                className="rounded-md border border-term-border px-3 py-1.5 text-13 text-term-subtle hover:bg-term-inset hover:text-term-fg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void doReset()}
                disabled={placing}
                className="inline-flex items-center gap-1.5 rounded-md bg-destructive px-3 py-1.5 text-13 font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {placing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Reset
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
