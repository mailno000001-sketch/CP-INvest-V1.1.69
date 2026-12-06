"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr, fmtX, fmtScore, scoreTone, pctTone, classificationTone, isClassification } from "@/lib/format";
import { Star, Loader2, RefreshCw, Megaphone, Trash2, Search, ArrowUpNarrowWide, ArrowDownNarrowWide, FileText, ExternalLink, Play, Sparkles, Square, CheckCircle2, XCircle, PieChart } from "lucide-react";
import { SkeletonRows, SignalChip, useExitSignals } from "./ui-bits";
import { ViewHeader } from "./view-header";
import { ExportButton } from "./export-buttons";
import { PredictionButton } from "./prediction-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { exportTablePdf, exportTableExcel, type TableColumn } from "@/lib/export/export-utils";

const pdfMoney = (s: string): string => s.replace("₹", "Rs ");

const FLAG_DISPLAY: Record<string, { label: string; tip: string }> = {
  "EARNINGS▲": { label: "Earnings ▲", tip: "Trailing earnings re-based vs price — the source site updated its numbers (results posted)." },
  "EARNINGS▼": { label: "Earnings ▼", tip: "Trailing earnings re-based vs price — the source site updated its numbers." },
  "LOSS→PROFIT": { label: "Loss → profit", tip: "Trailing P/E flipped positive — the company turned profitable on trailing numbers." },
  "PROFIT→LOSS": { label: "Profit → loss", tip: "Trailing P/E flipped negative — the company slipped into a trailing loss." },
  NEW: { label: "New", tip: "First time seen by the daily research engine (new listing or first run)." },
  "PRICE▲": { label: "Price ▲", tip: "Price moved materially day-over-day." },
  "PRICE▼": { label: "Price ▼", tip: "Price moved materially day-over-day." },
  "52W-LOW": { label: "52-week low", tip: "Price at a fresh 52-week low." },
  "52W-HIGH": { label: "52-week high", tip: "Price at a fresh 52-week high." },
  "MCAP▲": { label: "Size ▲", tip: "Market cap moved up materially." },
  "MCAP▼": { label: "Size ▼", tip: "Market cap moved down materially." },
};

const sentenceCase = (raw: string): string =>
  raw.length === 0 ? raw : raw.charAt(0).toUpperCase() + raw.slice(1);

export interface WatchRowLite {
  ticker: string;
  name: string;
  note: string | null;
  addedAt: string;
  price: number | null;
  changePct: number | null;
  marketCapCr: number | null;
  pe: number | null;
  depth: "deep" | "snapshot" | null;
  verdict: string | null;
  score: number | null;
  flags: string[];
  latestAnnouncement: { category: string; title: string; dateKey: string } | null;
}

const CATEGORY_TONE: Record<string, string> = {
  result: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  order: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  ipo: "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300",
  move: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "52w": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  plan: "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  regulatory: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  news: "border-term-border-strong bg-term-inset text-term-subtle",
};

const CATEGORY_LABEL: Record<string, string> = {
  result: "Result", order: "Order", ipo: "IPO", move: "Move", "52w": "52W",
  plan: "Plan", regulatory: "Regulatory", news: "News",
};

interface ReportFileInfo {
  name: string;
  bytes: number;
  mtime: string;
  ticker: string;
  dateKey: string;
}

function fmtKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface BulkDossierItem {
  ticker: string;
  name: string;
  status: "idle" | "running" | "done" | "error";
  note: string | null;
  confidence: string | null;
}

function BulkDossierDialog({ rows, open, onOpenChange }: { rows: WatchRowLite[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [items, setItems] = React.useState<BulkDossierItem[]>([]);
  const [running, setRunning] = React.useState(false);
  const [doneCount, setDoneCount] = React.useState(0);
  const stopRef = React.useRef(false);

  React.useEffect(() => {
    if (open) {
      setItems(rows.map((r) => ({ ticker: r.ticker, name: r.name, status: "idle", note: null, confidence: null })));
      setDoneCount(0);
      stopRef.current = false;
    }
  }, [open, rows]);

  const runAll = async () => {
    if (running) return;
    setRunning(true);
    stopRef.current = false;
    let done = 0;
    for (let i = 0; i < items.length; i++) {
      if (stopRef.current) break;
      const it = items[i];
      setItems((prev) => prev.map((p) => (p.ticker === it.ticker ? { ...p, status: "running", note: null } : p)));
      try {
        const res = await fetch(`/api/deep-research`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticker: it.ticker }),
        });
        const d = (await res.json()) as {
          ticker?: string;
          degraded?: string | null;
          confidence?: string | null;
          refresh?: { mode: string } | null;
          sources?: { title: string; url: string }[] | null;
          error?: string;
        };
        if (d.error) {
          setItems((prev) => prev.map((p) => (p.ticker === it.ticker ? { ...p, status: "error", note: d.error ?? "failed" } : p)));
        } else {

          const srcNote = d.sources ? ` · ${d.sources.length} sources` : "";
          setItems((prev) =>
            prev.map((p) =>
              p.ticker === it.ticker
                ? {
                    ...p,
                    status: "done",
                    confidence: d.confidence ?? null,
                    note: d.degraded ? `degraded — ${d.degraded}` : `saved · opens instantly next time${srcNote}`,
                  }
                : p,
            ),
          );
        }
      } catch (e: unknown) {
        setItems((prev) => prev.map((p) => (p.ticker === it.ticker ? { ...p, status: "error", note: (e as Error).message } : p)));
      }
      done++;
      setDoneCount(done);
    }
    setRunning(false);
  };

  const stop = () => {
    stopRef.current = true;
  };

  React.useEffect(() => {
    return () => {
      stopRef.current = true;
    };
  }, []);

  const okCount = items.filter((i) => i.status === "done" && !i.note?.startsWith("degraded")).length;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) stopRef.current = true;
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-4xl">
        <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 backdrop-blur">
          <DialogTitle className="flex items-center gap-2 text-15 font-semibold text-term-fg">
            <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> AI dossiers — every watched company
          </DialogTitle>
          <DialogDescription className="mt-1 text-13 text-term-subtle">
            One click generates the full AI deep-research dossier (annual-report + earnings-call analysis) for every company on
            your watchlist, one at a time. Each takes ~10–20 s the first time; a fresh dossier opens instantly.
            Needs an AI key in Settings — without one the honest degraded note is shown per company.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-4 pb-6 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            {!running ? (
              <button
                type="button"
                onClick={() => void runAll()}
                disabled={!items.length}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
              >
                <Play className="h-4 w-4" aria-hidden /> Run all dossiers
              </button>
            ) : (
              <button
                type="button"
                onClick={stop}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-13 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300"
              >
                <Square className="h-4 w-4" aria-hidden /> Stop after this one
              </button>
            )}
            <span className="text-13 text-term-subtle">
              {running ? `Running… ${doneCount} of ${items.length}` : `${okCount}/${items.length} dossiers ready`}
            </span>
          </div>
          <div className="max-h-96 overflow-y-auto rounded-lg border border-term-border bg-term-surface">
            <ul className="divide-y divide-term-border/60">
              {items.map((it) => (
                <li key={it.ticker} className="flex items-center gap-3 px-3 py-2">
                  <span className="w-5 shrink-0" aria-hidden>
                    {it.status === "running" ? (
                      <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" />
                    ) : it.status === "done" ? (
                      <CheckCircle2 className={cn("h-4 w-4", it.note?.startsWith("degraded") ? "text-amber-500" : "text-emerald-500")} />
                    ) : it.status === "error" ? (
                      <XCircle className="h-4 w-4 text-rose-500" />
                    ) : null}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-13 font-medium text-term-fg">
                      {it.ticker} <span className="font-normal text-term-subtle">· {it.name}</span>
                    </p>
                    {it.note && <p className="truncate text-12 text-term-faint">{it.note}</p>}
                  </div>
                  {it.confidence && (
                    <span className="shrink-0 rounded-md border border-term-border bg-term-inset px-2 py-1 text-12 font-semibold text-term-subtle">
                      {it.confidence}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <p className="text-13 leading-relaxed text-term-faint">
            Each dossier is saved in the app's own database and survives restarts. Open any company's dossier from its
            detail page (the AI deep research button) or from the daily research view.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type WatchSortKey = "added" | "name" | "price" | "changePct" | "score" | "mcap" | "pe" | "verdict";
type WatchSortDir = "asc" | "desc";

const WATCH_SORTS: { key: WatchSortKey; label: string; defDir: WatchSortDir; hint: string }[] = [
  { key: "added", label: "Added", defDir: "asc", hint: "Order of tracking — oldest ★ first (default)" },
  { key: "name", label: "Name", defDir: "asc", hint: "Company name A→Z" },
  { key: "price", label: "Price", defDir: "desc", hint: "Live price — undisclosed prices always sort last, never zero" },
  { key: "changePct", label: "Day %", defDir: "desc", hint: "Day change % — undisclosed always sorts last, never zero" },
  { key: "mcap", label: "Size", defDir: "desc", hint: "Market cap ₹ cr — undisclosed always sorts last" },
  { key: "pe", label: "P/E", defDir: "asc", hint: "Price/earnings — cheapest first, undisclosed always last" },
  { key: "score", label: "Score", defDir: "desc", hint: "Long-Term Investment Score (LTIS) — undisclosed scores always sort last, never zero" },
  { key: "verdict", label: "Verdict", defDir: "asc", hint: "Engine verdict A→Z (BUY / HOLD / AVOID …)" },
];

function sortWatchRows(rows: WatchRowLite[], key: WatchSortKey, dir: WatchSortDir): WatchRowLite[] {
  if (key === "added" && dir === "asc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  const cmpNumNullsLast = (a: number | null, b: number | null): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "name") d = a.name.localeCompare(b.name, "en") * sign;
    else if (key === "price") d = cmpNumNullsLast(a.price, b.price);
    else if (key === "changePct") d = cmpNumNullsLast(a.changePct, b.changePct);
    else if (key === "mcap") d = cmpNumNullsLast(a.marketCapCr, b.marketCapCr);
    else if (key === "pe") d = cmpNumNullsLast(a.pe, b.pe);
    else if (key === "score") d = cmpNumNullsLast(a.score, b.score);
    else if (key === "verdict") {
      const va = (a.verdict ?? "").trim();
      const vb = (b.verdict ?? "").trim();
      if (!va && !vb) d = 0;
      else if (!va) d = 1;
      else if (!vb) d = -1;
      else d = va.localeCompare(vb, "en") * sign;
    } else {
      const ta = new Date(a.addedAt).getTime();
      const tb = new Date(b.addedAt).getTime();
      d = ((Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb)) * sign;
    }
    if (d !== 0) return d;
    return a.ticker.localeCompare(b.ticker, "en");
  });
}

type WatchFundSortKey = "added" | "name" | "nav" | "return1y" | "return3y" | "return5y" | "aum" | "score";
type WatchFundSortDir = "asc" | "desc";

const WATCH_FUND_SORTS: { key: WatchFundSortKey; label: string; defDir: WatchFundSortDir; hint: string }[] = [
  { key: "added", label: "Added", defDir: "asc", hint: "Order of tracking — oldest ★ first (default)" },
  { key: "name", label: "Name", defDir: "asc", hint: "Scheme name A→Z" },
  { key: "nav", label: "NAV", defDir: "desc", hint: "Latest NAV — net asset value, one unit's price. Undisclosed always last" },
  { key: "return1y", label: "1Y %", defDir: "desc", hint: "1-year return — undisclosed always last" },
  { key: "return3y", label: "3Y %", defDir: "desc", hint: "3-year CAGR — undisclosed always last" },
  { key: "return5y", label: "5Y %", defDir: "desc", hint: "5-year CAGR — undisclosed always last" },
  { key: "aum", label: "AUM", defDir: "desc", hint: "Assets under management (₹ cr) — the total money in the fund. Undisclosed always last" },
  { key: "score", label: "Score", defDir: "desc", hint: "Engine fund score — undisclosed always last" },
];

function sortWatchFundRows(rows: WatchFundRowLite[], key: WatchFundSortKey, dir: WatchFundSortDir): WatchFundRowLite[] {
  if (key === "added" && dir === "asc") return rows;
  const sign = dir === "asc" ? 1 : -1;
  const cmpNumNullsLast = (a: number | null, b: number | null): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "name") d = a.schemeName.localeCompare(b.schemeName, "en") * sign;
    else if (key === "nav") d = cmpNumNullsLast(a.nav, b.nav);
    else if (key === "return1y") d = cmpNumNullsLast(a.return1yPct, b.return1yPct);
    else if (key === "return3y") d = cmpNumNullsLast(a.return3yCagrPct, b.return3yCagrPct);
    else if (key === "return5y") d = cmpNumNullsLast(a.return5yCagrPct, b.return5yCagrPct);
    else if (key === "aum") d = cmpNumNullsLast(a.aumCr, b.aumCr);
    else if (key === "score") d = cmpNumNullsLast(a.fundScore, b.fundScore);
    else {
      const ta = new Date(a.addedAt).getTime();
      const tb = new Date(b.addedAt).getTime();
      d = ((Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb)) * sign;
    }
    if (d !== 0) return d;
    return a.schemeName.localeCompare(b.schemeName, "en");
  });
}

interface WatchFundRowLite {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  tier: "deep" | "listed";
  nav: number | null;
  navDate: string | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  aumCr: number | null;
  fundScore: number | null;
  note: string | null;
  addedAt: string;
}

export function WatchlistView({ onOpen, onOpenFund, onChanged }: { onOpen: (ticker: string) => void; onOpenFund?: (fundId: string) => void; onChanged?: () => void }) {
  const [rows, setRows] = React.useState<WatchRowLite[] | null>(null);
  const [fundRows, setFundRows] = React.useState<WatchFundRowLite[] | null>(null);

  const [fundSortKey, setFundSortKey] = React.useState<WatchFundSortKey>("added");
  const [fundSortDir, setFundSortDir] = React.useState<WatchFundSortDir>("asc");

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [query, setQuery] = React.useState("");
  const [watchSortKey, setWatchSortKey] = React.useState<WatchSortKey>("added");
  const [watchSortDir, setWatchSortDir] = React.useState<WatchSortDir>("asc");

  const signals = useExitSignals((it) => (it.kind === "WATCHLIST" ? it.ticker : null));

  const [repOpen, setRepOpen] = React.useState(false);
  const [repLoading, setRepLoading] = React.useState(false);
  const [repError, setRepError] = React.useState<string | null>(null);
  const [reports, setReports] = React.useState<ReportFileInfo[] | null>(null);
  const [repLastGen, setRepLastGen] = React.useState<string | null>(null);
  const [genNote, setGenNote] = React.useState<string | null>(null);

  const repRefreshTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadReqRef = React.useRef(0);
  React.useEffect(() => {
    return () => {
      if (repRefreshTimerRef.current) clearTimeout(repRefreshTimerRef.current);
    };
  }, []);

  const [bulkOpen, setBulkOpen] = React.useState(false);

  const loadReports = React.useCallback(() => {
    setRepLoading(true);
    setRepError(null);
    fetch("/api/reports")
      .then((r) => r.json())
      .then((d: { reports?: ReportFileInfo[]; lastGeneratedAt?: string | null; error?: string }) => {
        if (d.error) {
          setRepError(d.error);
          setReports(null);
        } else {
          setReports(d.reports ?? []);
          setRepLastGen(d.lastGeneratedAt ?? null);
        }
      })
      .catch(() => setRepError("Could not reach the report shelf."))
      .finally(() => setRepLoading(false));
  }, []);

  React.useEffect(() => {
    if (repOpen && reports == null && !repLoading) loadReports();
  }, [repOpen, reports, repLoading, loadReports]);

  const openReport = (name: string) => {
    window.open(`/api/reports?file=${encodeURIComponent(name)}`, "_blank", "noopener");
  };

  const generateNow = () => {
    setGenNote("Generation started — one PDF per watched company, in the background…");
    fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      .then((r) => r.json())
      .then((d: { started?: boolean; rateLimited?: boolean; lastGeneratedAt?: string | null }) => {
        if (d.rateLimited) {
          setGenNote("Rate-limited — reports were already generated within the last hour. The shelf below is current.");
        } else if (d.started) {

          if (repRefreshTimerRef.current) clearTimeout(repRefreshTimerRef.current);
          repRefreshTimerRef.current = setTimeout(() => loadReports(), 4000);
        } else {
          setGenNote("Could not start generation — try again in a moment.");
        }
      })
      .catch(() => setGenNote("Could not start generation — try again in a moment."));
  };

  const load = React.useCallback(() => {
    const my = ++loadReqRef.current;
    fetch("/api/watchlist")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: { rows?: WatchRowLite[]; fundRows?: WatchFundRowLite[] }) => {
        if (loadReqRef.current !== my) return;
        setRows(d.rows ?? []);
        setFundRows(d.fundRows ?? []);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (loadReqRef.current !== my) return;
        setLoadError(err instanceof Error ? err.message : "network error");
        setRows((prev) => prev ?? []);
        setFundRows((prev) => prev ?? []);
      });
  }, []);
  React.useEffect(() => load(), [load]);

  const remove = (key: string) => {
    if (busy != null) return;
    setBusy(key);
    fetch(`/api/watchlist?ticker=${encodeURIComponent(key)}`, { method: "DELETE" })
      .then(() => {
        load();
        onChanged?.();
      })
      .catch(() => {})
      .finally(() => setBusy(null));
  };

  const filtered = React.useMemo(() => {
    if (!rows) return [];
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q) || r.ticker.toLowerCase().includes(q));
  }, [rows, query]);

  const pickWatchSort = (k: WatchSortKey) => {
    if (k === watchSortKey) {
      setWatchSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setWatchSortKey(k);
    setWatchSortDir(WATCH_SORTS.find((s) => s.key === k)?.defDir ?? "asc");
  };

  const visible = React.useMemo(
    () => sortWatchRows(filtered, watchSortKey, watchSortDir),
    [filtered, watchSortKey, watchSortDir],
  );

  const visibleFundRows = React.useMemo(
    () => sortWatchFundRows(fundRows ?? [], fundSortKey, fundSortDir),
    [fundRows, fundSortKey, fundSortDir],
  );

  const watchPdfColumns: TableColumn<WatchRowLite>[] = [
    { header: "Ticker", value: (r) => r.ticker },
    { header: "Company", value: (r) => r.name },
    {
      header: "Depth",
      value: (r) => (r.depth === "deep" ? "Full study" : r.depth === "snapshot" ? "Basic" : "—"),
    },
    { header: "Price", value: (r) => (r.price != null ? pdfMoney(`₹${r.price.toFixed(1)}`) : "—") },
    {
      header: "Day %",
      value: (r) => (r.changePct != null ? `${r.changePct > 0 ? "+" : ""}${r.changePct.toFixed(2)}%` : "—"),
    },
    { header: "Size", value: (r) => pdfMoney(fmtCr(r.marketCapCr, { compact: true })) },
    { header: "P/E", value: (r) => fmtX(r.pe, 0) },
    { header: "LTIS", value: (r) => fmtScore(r.score) },
    { header: "Verdict", value: (r) => r.verdict ?? "—" },
    {
      header: "Latest announcement",
      value: (r) =>
        r.latestAnnouncement
          ? `${r.latestAnnouncement.dateKey} · [${r.latestAnnouncement.category}] ${r.latestAnnouncement.title}`
          : "—",
    },
    { header: "Flags", value: (r) => (r.flags.length > 0 ? r.flags.join(", ") : "—") },
  ];

  const exportWatchlistPdf = () =>
    exportTablePdf<WatchRowLite>({
      title: "Watchlist",
      subtitle: `${visible.length} tracked companies · kept till-date by the daily research pass`,
      filename: "watchlist",
      columns: watchPdfColumns,
      rows: visible,
      orientation: "portrait",
    });

  const exportWatchlistExcel = () =>
    exportTableExcel({
      filename: "watchlist",
      sheetName: "Watchlist",
      headers: [
        "Ticker",
        "Company",
        "Depth",
        "Price (₹)",
        "Day change %",
        "Market cap (₹ cr)",
        "P/E",
        "LTIS",
        "Verdict",
        "Latest announcement",
        "Flags",
      ],
      rows: visible.map((r) => [
        r.ticker,
        r.name,
        r.depth === "deep" ? "Full study" : r.depth === "snapshot" ? "Basic" : "",
        r.price ?? "",
        r.changePct ?? "",
        r.marketCapCr ?? "",
        r.pe ?? "",
        r.score ?? "",
        r.verdict ?? "",
        r.latestAnnouncement
          ? `${r.latestAnnouncement.dateKey} · [${r.latestAnnouncement.category}] ${r.latestAnnouncement.title}`
          : "",
        r.flags.length > 0 ? r.flags.join(", ") : "",
      ]),
    });

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Star className="h-5 w-5 text-amber-500" />}
        plain="Everything you starred — companies and funds, with price, score and alerts. Click a row to open its research."
        title="Watchlist"
        subtitle="Companies AND mutual funds you track (★) — live price/NAV, verdict, score and the latest announcement, refreshed every daily pass (18:45 IST)."
        help="Companies you star (★) land here and the daily research pass refreshes them every evening — live price, verdict, score, latest announcement. Alerts also run on the watchlist (52-week lows/highs, score drops, mega orders) — they show in the 🔔 bell in the top bar. PDF and Excel export are available."
        actions={
          <>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search watchlist…"
                aria-label="Search watchlist"
                className="h-9 w-40 rounded-md border border-input bg-term-bg pl-8 pr-2 text-13 text-term-fg placeholder:text-term-faint transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-44"
              />
            </div>
            <button
              type="button"
              onClick={load}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Reload the watchlist from the research base"
            >
              <RefreshCw className="h-4 w-4" /> Refresh
            </button>
            <button
              type="button"
              onClick={() => setRepOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              title="PDF report shelf — one dated research report per watched company per day (written by the evening research pass). List, open and regenerate them here."
            >
              <FileText className="h-4 w-4" aria-hidden /> Reports
            </button>
            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              disabled={!rows?.length}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              title="Generate the AI deep-research dossier for EVERY watched company in one click (one at a time, ~10–20 s each; fresh ones open instantly). Needs an AI key in Settings."
            >
              <Sparkles className="h-4 w-4" aria-hidden /> AI dossiers
            </button>
            <ExportButton
              kind="pdf"
              label="PDF"
              title="Export the current watchlist (with the latest announcement and flags) as a PDF"
              run={() => exportWatchlistPdf()}
              message={(res) => `PDF exported — ${res.rows} watched companies (${res.filename})`}
            />
            <ExportButton
              kind="excel"
              label="Excel"
              title="Export the current watchlist (with the latest announcement and flags) as an Excel workbook"
              run={() => exportWatchlistExcel()}
              message={(res) => `Excel exported — ${res.rows} watched companies (${res.filename})`}
            />
          </>
        }
      />

      {rows == null ? (
        <SkeletonRows rows={4} ariaLabel="Loading watchlist" />
      ) : loadError != null ? (
        <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
          <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not read the watchlist right now.</p>
          <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
            Your saved rows are untouched — this is a reading problem, not a data problem.
          </p>
          <button
            type="button"
            onClick={() => load()}
            className="mt-3 inline-flex h-9 items-center rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
          >
            Retry
          </button>
          <details className="mx-auto mt-3 max-w-md">
            <summary className="cursor-pointer rounded-sm text-12 text-term-faint focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Technical detail</summary>
            <p className="mt-1 text-left text-12 leading-relaxed text-term-faint">The request failed with: {loadError}.</p>
          </details>
        </div>
      ) : rows.length === 0 && (fundRows ?? []).length === 0 ? (
        <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
          <Star className="mx-auto h-8 w-8 text-amber-500/70" />
          <p className="mt-3 text-sm font-medium text-term-muted">Nothing watched yet</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-term-faint">
            Click the ★ on any screener row or research row to track a company, or the ★ on any mutual fund row to
            track a fund. Watched companies get a daily news sweep (order wins, plans, results, regulatory); watched
            funds refresh with the fund sweeps.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <div
            className="flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
            role="group"
            aria-label="Sort watchlist"
          >
            <span className="ml-1 text-12 font-semibold text-term-faint" aria-hidden>
              Sort
            </span>
            {WATCH_SORTS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => pickWatchSort(s.key)}
                aria-pressed={watchSortKey === s.key}
                title={s.hint}
                className={cn(
                  "rounded-md px-2 py-1 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  watchSortKey === s.key
                    ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "text-term-subtle hover:text-term-fg",
                )}
              >
                {s.label}
                {watchSortKey === s.key && (watchSortDir === "asc" ? " ↑" : " ↓")}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setWatchSortDir((d) => (d === "asc" ? "desc" : "asc"))}
              aria-label={watchSortDir === "asc" ? "Sort direction ascending — switch to descending" : "Sort direction descending — switch to ascending"}
              title={watchSortDir === "asc" ? "Ascending — click for descending" : "Descending — click for ascending"}
              className="rounded-md px-2 py-1 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {watchSortDir === "asc" ? (
                <ArrowUpNarrowWide className="h-4 w-4" aria-hidden />
              ) : (
                <ArrowDownNarrowWide className="h-4 w-4" aria-hidden />
              )}
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
            <table className="w-full min-w-270 text-13">
              <thead className="bg-term-surface">
                <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                  <th className="px-3 py-3 font-medium">Company</th>
                  <th className="px-3 py-3 text-right font-medium" title="Last traded price">Price</th>
                  <th className="px-3 py-3 text-right font-medium" title="Change since yesterday">Day</th>
                  <th className="px-3 py-3 text-right font-medium" title="Market cap (₹ cr)">Size</th>
                  <th className="px-3 py-3 text-right font-medium" title="Price-to-earnings ratio">P/E</th>
                  <th className="px-3 py-3 text-right font-medium" title="Long-Term Investment Score (LTIS) 0–100">Score</th>
                  <th className="px-3 py-3 font-medium">Verdict</th>
                  <th className="px-3 py-3 text-right font-medium" title="Exit / hold signal — hover a chip for its reasons">Signal</th>
                  <th className="px-3 py-3 font-medium">Latest announcement</th>
                  <th className="px-3 py-3 font-medium">Flags</th>
                  <th className="px-3 py-3 font-medium" aria-label="Remove" title="Remove from watchlist">–</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr
                    key={r.ticker}
                    onClick={() => onOpen(r.ticker)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpen(r.ticker);
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open ${r.name} dossier`}
                    className="cursor-pointer border-t border-term-border/60 hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                  >
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <Star className="h-4 w-4 shrink-0 fill-amber-400 text-amber-500" aria-hidden />
                        <div className="min-w-42.5">
                          <div className="font-semibold text-term-fg">{r.name}</div>
                          <div className="font-mono text-13 text-term-faint">
                            {r.ticker}
                            <span
                              className={cn(
                                "ml-2 rounded-md border px-1.5 py-0.5 text-12 font-semibold",
                                r.depth === "deep"
                                  ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                                  : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                              )}
                              title={r.depth === "deep" ? "Full study — statements imported, engine verdicts computed" : "Basic — live metrics only; the full study is still queued/rolling out"}
                            >
                              {r.depth === "deep" ? "Full study" : "Basic"}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">{r.price != null ? `₹${r.price.toFixed(1)}` : "—"}</td>
                    <td className={cn("px-3 py-3 text-right font-mono tabular-nums", (r.changePct ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : (r.changePct ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-muted")}>
                      {r.changePct != null ? `${r.changePct > 0 ? "+" : ""}${r.changePct.toFixed(2)}%` : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtCr(r.marketCapCr, { compact: true })}</td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtX(r.pe, 0)}</td>
                    <td className={cn("px-3 py-3 text-right font-mono tabular-nums font-semibold", scoreTone(r.score))}>{fmtScore(r.score)}</td>
                    <td className="max-w-55 px-3 py-3 text-12" title={r.verdict ?? undefined}>
                      {r.verdict == null ? (
                        <span className="text-term-faint">—</span>
                      ) : isClassification(r.verdict) ? (
                        <span className={cn("inline-block rounded-md border px-2 py-1 font-mono text-12 font-semibold", classificationTone(r.verdict))}>
                          {r.verdict}
                        </span>
                      ) : (
                        <span className="line-clamp-2 text-term-muted">{r.verdict}</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} title="Exit & hold signal — click nothing, just hover: the reasons are in the tooltip">
                      <SignalChip
                        item={signals instanceof Map ? signals.get(r.ticker) ?? null : null}
                        loading={signals == null}
                      />
                    </td>
                    <td className="max-w-75 px-3 py-3">
                      {r.latestAnnouncement ? (
                        <div className="flex items-start gap-2">
                          <span className={cn("mt-px shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-12 font-semibold", CATEGORY_TONE[r.latestAnnouncement.category] ?? CATEGORY_TONE.news)} title={r.latestAnnouncement.category}>
                            {CATEGORY_LABEL[r.latestAnnouncement.category] ?? sentenceCase(r.latestAnnouncement.category)}
                          </span>
                          <span className="line-clamp-2 text-12 leading-snug text-term-muted" title={`${r.latestAnnouncement.dateKey}: ${r.latestAnnouncement.title}`}>
                            {r.latestAnnouncement.title}
                          </span>
                        </div>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-12 text-term-faint">
                          <Megaphone className="h-3 w-3" /> none yet
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {r.flags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {r.flags.slice(0, 3).map((f) => {
                            const d = FLAG_DISPLAY[f];
                            return (
                              <span
                                key={f}
                                className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-12 font-semibold text-amber-700 dark:text-amber-300"
                                title={`Today's research flag: ${d ? d.tip : "day-over-day change noted by the research pass"} (code ${f})`}
                              >
                                {d ? d.label : f}
                              </span>
                            );
                          })}
                          {r.flags.length > 3 && <span className="font-mono text-12 text-term-faint">+{r.flags.length - 3}</span>}
                        </div>
                      ) : (
                        <span className="font-mono text-12 text-term-faint">—</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                          <PredictionButton ticker={r.ticker} name={r.name} compact />
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            remove(r.ticker);
                          }}
                          aria-label={`Remove ${r.name} from watchlist`}
                          title={`Remove ${r.name} from the watchlist`}
                          disabled={busy === r.ticker}
                          className="rounded-md border border-term-border p-1 text-term-faint transition-colors hover:border-rose-500/50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-400"
                        >
                          {busy === r.ticker ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-4 py-10 text-center text-term-faint">No watchlist match for “{query}”.</td>
                  </tr>
                )}
              </tbody>
            </table>
            <div className="border-t border-term-border bg-term-inset/30 px-3 py-2">
              <span className="text-13 text-term-faint">
                {filtered.length} watched · the research base refreshes daily · the news sweep covers every watched company
              </span>
              <p className="mt-1 text-13 text-term-faint">
                Signals combine your buying reason, prediction, technicals, valuation and alerts — they suggest review
                points, never auto-sell.
              </p>
            </div>
          </div>

          {(fundRows ?? []).length > 0 && (
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <div className="flex flex-wrap items-center gap-2 border-b border-term-border bg-term-inset/30 px-3 py-2">
                <PieChart className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
                <span className="text-13 font-semibold text-term-subtle">Mutual funds on the watchlist</span>
                <span className="text-12 text-term-faint">
                  {fundRows?.length ?? 0} fund{(fundRows?.length ?? 0) === 1 ? "" : "s"} · NAV and returns refresh with the fund sweeps · click a row to open its drawer
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-1" role="group" aria-label="Sort watched funds">
                  {WATCH_FUND_SORTS.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => {
                        if (fundSortKey === s.key) setFundSortDir((d) => (d === "asc" ? "desc" : "asc"));
                        else {
                          setFundSortKey(s.key);
                          setFundSortDir(s.defDir);
                        }
                      }}
                      title={s.hint}
                      aria-pressed={fundSortKey === s.key}
                      className={cn(
                        "rounded-md border px-2 py-1 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                        fundSortKey === s.key
                          ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                          : "border-term-border bg-term-surface text-term-faint hover:text-term-fg",
                      )}
                    >
                      {s.label}
                      {fundSortKey === s.key && (fundSortDir === "asc" ? " ↑" : " ↓")}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-205 text-13">
                  <thead>
                    <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <th scope="col" className="px-3 py-3 font-medium">Scheme</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="NAV — net asset value, one unit's price">NAV</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="1-year return">1Y</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="3-year CAGR">3Y</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="5-year CAGR">5Y</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="AUM — assets under management (₹ cr)">AUM</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium" title="Engine fund score 0–100">Score</th>
                      <th scope="col" className="px-3 py-3 text-right font-medium">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-term-border/60">
                    {visibleFundRows.map((f) => (
                      <tr
                        key={f.id}
                        onClick={() => onOpenFund?.(f.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenFund?.(f.id);
                          }
                        }}
                        tabIndex={0}
                        role="button"
                        aria-label={`Open ${f.schemeName} — fund drawer`}
                        className="cursor-pointer transition-colors hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                        title="Open the fund drawer"
                      >
                        <td className="max-w-80 px-3 py-3">
                          <p className="truncate text-13 font-semibold text-term-fg">{f.schemeName}</p>
                          <p className="mt-1 truncate text-12 text-term-faint">
                            {f.fundHouse ?? "—"}
                            {f.category ? ` · ${f.category}` : ""}
                            <span
                              title={f.tier === "deep" ? "Full study — holdings, engine score and outlook analysed" : "Listed — NAV imported only, not deep-studied yet"}
                              className={cn(
                                "ml-2 rounded-md border px-1.5 py-0.5 text-12 font-semibold",
                                f.tier === "deep"
                                  ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                                  : "border-term-border-strong bg-term-inset text-term-faint",
                              )}
                            >
                              {f.tier === "deep" ? "Full study" : "Listed"}
                            </span>
                          </p>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-13 tabular-nums text-term-subtle">
                          {f.nav != null ? `₹${f.nav.toFixed(2)}` : "—"}
                          {f.navDate ? <span className="ml-1 text-12 text-term-faint">{f.navDate}</span> : null}
                        </td>
                        <td className={cn("px-3 py-3 text-right font-mono text-13 tabular-nums", pctTone(f.return1yPct))}>
                          {f.return1yPct != null ? `${f.return1yPct > 0 ? "+" : ""}${f.return1yPct.toFixed(1)}%` : "—"}
                        </td>
                        <td className={cn("px-3 py-3 text-right font-mono text-13 tabular-nums", pctTone(f.return3yCagrPct))}>
                          {f.return3yCagrPct != null ? `${f.return3yCagrPct > 0 ? "+" : ""}${f.return3yCagrPct.toFixed(1)}%` : "—"}
                        </td>
                        <td className={cn("px-3 py-3 text-right font-mono text-13 tabular-nums", pctTone(f.return5yCagrPct))}>
                          {f.return5yCagrPct != null ? `${f.return5yCagrPct > 0 ? "+" : ""}${f.return5yCagrPct.toFixed(1)}%` : "—"}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-13 tabular-nums text-term-subtle">
                          {f.aumCr != null ? fmtCr(f.aumCr, { compact: true }) : "—"}
                        </td>
                        <td className={cn("px-3 py-3 text-right font-mono text-13 font-semibold tabular-nums", scoreTone(f.fundScore))}>
                          {f.fundScore != null ? f.fundScore.toFixed(0) : "—"}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              remove(f.id);
                            }}
                            aria-label={`Remove ${f.schemeName} from watchlist`}
                            title={`Remove ${f.schemeName} from the watchlist`}
                            disabled={busy === f.id}
                            className="rounded-md border border-term-border p-1 text-term-faint transition-colors hover:border-rose-500/50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-400"
                          >
                            {busy === f.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      <Dialog open={repOpen} onOpenChange={(o) => !o && setRepOpen(false)}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-4xl">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 backdrop-blur">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-15 font-semibold text-term-fg">
              <FileText className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              PDF reports
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 text-term-subtle">
              One dated research report per watched company per day, written by the evening research pass
              {repLastGen ? ` · last generated ${new Date(repLastGen).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="px-4 pb-6 pt-3">
            {repLoading && (
              <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
                <Loader2 className="h-7 w-7 animate-spin text-teal-600 dark:text-teal-400" />
                <p className="text-sm font-medium text-term-fg">Reading the report shelf…</p>
              </div>
            )}

            {!repLoading && repError && (
              <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300" role="alert">
                {repError}
              </div>
            )}

            {!repLoading && !repError && reports != null && reports.length === 0 && (
              <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-12 text-center">
                <FileText className="mx-auto h-8 w-8 text-teal-500/70" />
                <p className="mt-3 text-sm font-medium text-term-muted">No reports on the shelf yet</p>
                <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
                  Reports are written once a day for watchlist companies (the evening research pass). Star companies to
                  populate the shelf, or press “Generate now” to write this round immediately.
                </p>
              </div>
            )}

            {!repLoading && !repError && reports != null && reports.length > 0 && (
              <div className="max-h-96 overflow-auto scrollbar rounded-lg border border-term-border bg-term-surface">
                <table className="w-full min-w-130 text-13">
                  <thead className="sticky top-0 bg-term-surface backdrop-blur">
                    <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <th className="px-3 py-3 font-medium">Report</th>
                      <th className="px-3 py-3 text-right font-medium">Size</th>
                      <th className="px-3 py-3 font-medium">Written</th>
                      <th className="px-3 py-3 text-right font-medium" aria-label="Open">PDF</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.map((rep) => (
                      <tr key={rep.name} className="border-t border-term-border">
                        <td className="px-3 py-3">
                          <div className="font-mono font-semibold text-term-fg">{rep.ticker || rep.name}</div>
                          <div className="font-mono text-12 text-term-faint">{rep.dateKey || rep.name}</div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtKb(rep.bytes)}</td>
                        <td className="px-3 py-3 text-13 text-term-muted" title={rep.mtime}>
                          {new Date(rep.mtime).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                        </td>
                        <td className="px-3 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openReport(rep.name)}
                            aria-label={`Open the ${rep.ticker} report PDF`}
                            title={`Open ${rep.name} in a new tab`}
                            className="rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                          >
                            <ExternalLink className="h-4 w-4" aria-hidden />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={generateNow}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-emerald-600/50 bg-emerald-500/10 px-3 text-13 font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-emerald-300"
                title="Write this round of watchlist PDF reports now (rate-limited to once per hour — the evening research pass also writes them automatically)"
              >
                <Play className="h-4 w-4" aria-hidden /> Generate now
              </button>
              <button
                type="button"
                onClick={() => loadReports()}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                title="Refresh the shelf listing"
              >
                <RefreshCw className="h-4 w-4" /> Refresh
              </button>
              {genNote && <span className="text-13 text-term-muted">{genNote}</span>}
            </div>
            <p className="mt-2 text-13 leading-relaxed text-term-faint">
              Reports live in the cp-invest-reports folder of your user home (a legacy saurabh-mukherjea-reports folder from
              earlier versions is still read) — they stay on disk between app restarts. Generation is rate-limited to
              once per hour; the evening research pass writes them automatically.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <BulkDossierDialog rows={rows ?? []} open={bulkOpen} onOpenChange={(o) => !o && setBulkOpen(false)} />
    </div>
  );
}
