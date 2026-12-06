"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, fmtPrice, fmtScore, scoreTone, pctTone } from "@/lib/format";
import {
  PieChart,
  RefreshCw,
  Download,
  TrendingUp,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  GitCompare,
  Star,
} from "lucide-react";
import { SkeletonRows, Stat, Badge, ScoreBar, MetricCell, fmtSweep } from "./ui-bits";
import { ViewHeader } from "./view-header";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { FundListResponse, Tier, FundSweepResultLite } from "./mutual-fund-view-types";
import {
  PAGE_SIZE,
  RISK_LEVELS,
  MIN_SCORE_COVERAGE,
  SORT_KEYS,
  msSweepNote,
  scoreBarTone,
  riskChipClass,
} from "./mutual-fund-view-helpers";
import {
  AmfiCodeChip,
  FundSourceChips,
  UniverseWatchSection,
  SourceMapSection,
  PageJump,
  MyFundPositionsSection,
  FundDetailDrawer,
  FundPurchaseDialog,
  CompareFundsTable,
  CompareOverlapMatrix,
} from "./mutual-fund-view-sections";
import { BestFundsPanel } from "./best-funds-panel";

export function MutualFundView({
  onOpen,
  onMethodology,
  watchFundIds,
  onToggleWatchFund,
  openFundId,
}: {
  onOpen: (ticker: string) => void;
  onMethodology?: () => void;

  watchFundIds?: Set<string> | null;

  onToggleWatchFund?: (fundId: string, schemeName: string) => void;

  openFundId?: string | null;
}) {
  const [data, setData] = React.useState<FundListResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [category, setCategory] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [tier, setTier] = React.useState<Tier>("all");
  const [sort, setSort] = React.useState("score");
  const [dir, setDir] = React.useState<"asc" | "desc">("desc");

  const [aumMin, setAumMin] = React.useState("");
  const [aumMax, setAumMax] = React.useState("");
  const [expMax, setExpMax] = React.useState("");
  const [r3yMin, setR3yMin] = React.useState("");
  const [risk, setRisk] = React.useState("");
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  const [compareMode, setCompareMode] = React.useState(false);
  const [compareIds, setCompareIds] = React.useState<string[]>([]);
  const [compareOpen, setCompareOpen] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [importing, setImporting] = React.useState(false);
  const [sweeping, setSweeping] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);
  const [detailId, setDetailId] = React.useState<string | null>(null);

  const [buyTarget, setBuyTarget] = React.useState<{ amfiCode: string; schemeName: string; nav: number | null } | null>(null);
  const [positionsKey, setPositionsKey] = React.useState(0);

  const loadReqRef = React.useRef(0);
  const loadRef = React.useRef<() => void>(() => {});

  const reloadTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    };
  }, []);
  const scheduleReload = () => {
    if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
    reloadTimerRef.current = setTimeout(() => loadRef.current(), 1500);
  };

  const [loadError, setLoadError] = React.useState<string | null>(null);

  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = React.useCallback(() => {
    const my = ++loadReqRef.current;
    setLoading(true);
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      page: String(page),
      sort,
      dir,
    });
    if (category) params.set("category", category);
    if (search.trim()) params.set("search", search.trim());
    if (tier !== "all") params.set("tier", tier);
    if (aumMin.trim() && Number.isFinite(Number(aumMin))) params.set("aumMin", aumMin.trim());
    if (aumMax.trim() && Number.isFinite(Number(aumMax))) params.set("aumMax", aumMax.trim());
    if (expMax.trim() && Number.isFinite(Number(expMax))) params.set("expMax", expMax.trim());
    if (r3yMin.trim() && Number.isFinite(Number(r3yMin))) params.set("r3yMin", r3yMin.trim());
    if (risk) params.set("risk", risk);
    fetch(`/api/mutual-funds?${params.toString()}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: FundListResponse) => {
        if (loadReqRef.current === my) {
          setData(d);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (loadReqRef.current === my) {
          setData({ rows: [], stats: undefined, total: 0, categories: [] });
          setLoadError(err instanceof Error ? err.message : "network error");
        }
      })
      .finally(() => {
        if (loadReqRef.current === my) setLoading(false);
      });
  }, [page, sort, dir, category, search, tier, aumMin, aumMax, expMax, r3yMin, risk]);

  React.useEffect(() => {
    loadRef.current = load;
  }, [load]);

  React.useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  React.useEffect(() => {
    if (data != null && !loading && page > pageCount) setPage(1);
  }, [data, loading, page, pageCount]);

  const changeFilter = (setter: () => void) => {
    setter();
    setPage(1);
    setCompareIds([]);
  };

  const goToPage = (p: number) => {
    setPage(p);
    setCompareIds([]);
  };

  const pickFundSort = (key: string) => {
    changeFilter(() => {
      if (sort === key) {
        setDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setSort(key);
        setDir(key === "name" || key === "risk" ? "asc" : "desc");
      }
    });
  };

  const runImport = () => {
    if (importing || sweeping) return;
    setImporting(true);
    setNote("Importing the AMFI master list (~14,000 schemes with their NAVs) — this can take a few seconds…");
    fetch("/api/mutual-funds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "amfi", force: true }),
    })
      .then((r) => r.json())
      .then((d: { amfi?: { fetched?: boolean; created?: number; updated?: number; navPointsRecorded?: number; error?: string }; error?: string }) => {
        const a = d.amfi;
        if (d.error) setNote(`Import failed — ${d.error}`);
        else if (!a?.fetched) setNote(`AMFI import failed — ${a?.error ?? "network blocked"}. No data is fabricated (honest degradation).`);
        else
          setNote(
            `Import done: ${a.created ?? 0} schemes added · ${a.updated ?? 0} NAVs updated · ${a.navPointsRecorded ?? 0} NAV points recorded.`,
          );
        scheduleReload();
      })
      .catch(() => setNote("AMFI import failed — network error"))
      .finally(() => setImporting(false));
  };

  const runDeepSweep = () => {
    if (importing || sweeping) return;
    setSweeping(true);
    setNote("Deep sweep running — studying the equity funds (websites first, AI only where a field is still missing). This takes 1–2 minutes…");
    fetch("/api/mutual-funds", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "deep", force: true }),
    })
      .then((r) => r.json())
      .then((d: { deep?: FundSweepResultLite; error?: string }) => {
        const s = d.deep;
        if (d.error) setNote(`Deep sweep failed — ${d.error}`);
        else if ((s?.deepened ?? 0) === 0) setNote(`No funds deepened — ${s?.error ?? "no equity candidates (run the AMFI import first)"}.`);
        else
          setNote(
            `Deep sweep done: ${s?.deepened ?? 0} funds analysed · ${s?.holdingsPersisted ?? 0} holdings linked · ${msSweepNote(s)}.`,
          );
        scheduleReload();
      })
      .catch(() => setNote("Deep sweep failed — network error"))
      .finally(() => setSweeping(false));
  };

  const stats = data?.stats;
  const categories = data?.categories ?? [];
  const rows = data?.rows ?? [];
  const busy = importing || sweeping;

  const tierCounts = data?.tierCounts;
  const tierLabels = React.useMemo((): Record<Tier, string> => {
    const n = (v: number | undefined) => (v != null ? v.toLocaleString("en-IN") : "…");
    return {
      all: `All ${n(tierCounts?.all)}`,
      deep: `Full study ${n(tierCounts?.deep)}`,
      listed: `Listed ${n(tierCounts?.listed)}`,
    };
  }, [tierCounts?.all, tierCounts?.deep, tierCounts?.listed]);

  const categoryCounts = data?.categoryCounts ?? [];
  const categoryOptions = React.useMemo(() => {
    if (categoryCounts.length > 0) return categoryCounts.map((c) => ({ value: c.category, label: `${c.category} (${c.count.toLocaleString("en-IN")})` }));
    return categories.map((c) => ({ value: c, label: c }));
  }, [categoryCounts, categories]);

  const openDetail = (id: string) => setDetailId(id);
  const openDetailKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openDetail((e.currentTarget as HTMLElement).dataset.fundId ?? "");
    }
  };

  React.useEffect(() => {
    if (openFundId) setDetailId(openFundId);
  }, [openFundId]);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<PieChart className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain={total > 0 ? `Every mutual fund in one list — ${total.toLocaleString("en-IN")} schemes with price and returns. Click a row for details.` : "Every mutual fund in one list. Press “Import AMFI list” to load the ~14,000 schemes first."}
        title="Mutual Funds"
        subtitle="The AMFI master list (Direct / Regular / IDCW rows are separate) plus deep-studied equity funds, ranked by the engine. A NAV import runs daily at 20:30 IST."
        help="All AMFI schemes are imported (NAVs included — Direct/Regular/IDCW as separate rows, the AMFI code is always distinct). Click any row to open the fund: the History tab shows what actually happened (returns + NAV tracking), the Outlook tab the model estimate (based on the fund's shares — not a NAV forecast, not advice), Facts the basic information. Data a fund does not disclose shows as “—” — never guessed."
        onMethodology={onMethodology}
        actions={
          <>
            <span
              className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-2 py-1 text-12 text-term-subtle"
              title="Fresh NAVs import automatically at 20:30 IST (when auto-updates are on); the last deep sweep stamp is shown"
            >
              <TrendingUp className="h-3 w-3 text-teal-700 dark:text-teal-500" />
              Auto 20:30 IST · last sweep {fmtSweep(data?.lastSweepAt ?? null)}
            </span>
            <button
              type="button"
              onClick={runImport}
              disabled={busy}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Import the full AMFI master list — every scheme with its latest NAV"
            >
              {importing ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {importing ? "Importing…" : "Import AMFI list"}
            </button>
            <button
              type="button"
              onClick={runDeepSweep}
              disabled={busy}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-emerald-600/50 bg-emerald-500/10 px-3 text-13 font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-emerald-300"
              title="Deep-study the next batch of equity funds (holdings, returns and the engine's score + outlook)"
            >
              {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <PieChart className="h-4 w-4" />}
              {sweeping ? "Sweeping…" : "Deep sweep"}
            </button>
          </>
        }
      />

      {note && (
        <p className="rounded-md border border-term-border bg-term-inset/60 px-3 py-2 text-13 text-term-subtle" role="status">
          {note}
        </p>
      )}

      {stats && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label="Schemes (AMFI)" value={stats.total.toLocaleString("en-IN")} sub="every AMFI scheme row — Direct/Regular/IDCW separate" />
          <Stat label="Deep-analysed" value={stats.deepCount.toLocaleString("en-IN")} sub="holdings + engine score" />
          <Stat label="Categories" value={(categories.length || stats.byCategory.length).toLocaleString("en-IN")} sub="keyword-classified" />
          <Stat
            label="Median 3Y (deep)"
            value={data?.median3yDeep != null ? fmtPct(data.median3yDeep, 1) : "—"}
            sub="median 3-year CAGR of the deep-analysed funds"
            tone={data?.median3yDeep != null ? pctTone(data.median3yDeep) : undefined}
          />
        </div>
      )}

      <BestFundsPanel />

      <MyFundPositionsSection refreshKey={positionsKey} onOpenBuy={setBuyTarget} />

      {data != null && <UniverseWatchSection changes={data.universeChanges ?? null} />}
      {data != null && <SourceMapSection sourceMap={data.sourceMap ?? null} />}

      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-37.5 flex-col gap-1">
          <span className="text-13 font-medium text-term-faint">Category</span>
          <select
            value={category}
            onChange={(e) => changeFilter(() => setCategory(e.target.value))}
            aria-label="Category filter"
            className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">All categories</option>
            {categoryOptions.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex min-w-42.5 flex-1 flex-col gap-1 sm:max-w-65">
          <span className="text-13 font-medium text-term-faint">Search</span>
          <input
            type="search"
            value={search}
            onChange={(e) => changeFilter(() => setSearch(e.target.value))}
            placeholder="scheme / fund house / AMFI code"
            aria-label="Search schemes"
            className="h-9 w-full rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>

        <div className="inline-flex items-center gap-1 rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Tier filter">
          {(["all", "deep", "listed"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => changeFilter(() => setTier(v))}
              aria-pressed={tier === v}
              title={
                v === "all"
                  ? "Every AMFI scheme row imported"
                  : v === "deep"
                    ? "Full study — holdings, engine score and outlook analysed"
                    : "NAV imported, not deep-studied yet"
              }
              className={cn(
                "min-h-9 rounded-md px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                tier === v
                  ? v === "deep"
                    ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                    : "bg-term-inset text-term-fg"
                  : "text-term-subtle hover:text-term-fg",
              )}
            >
              {tierLabels[v]}
            </button>
          ))}
        </div>

        <label className="flex min-w-35 flex-col gap-1">
          <span className="text-13 font-medium text-term-faint">Sort</span>
          <select
            value={sort}
            onChange={(e) => changeFilter(() => setSort(e.target.value))}
            aria-label="Sort key"
            title="How to order the list — AUM = the total money in the fund · NAV = the price of one unit · CAGR = yearly growth rate"
            className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {SORT_KEYS.map((k) => (
              <option key={k.v} value={k.v}>
                {k.l}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => changeFilter(() => setDir((d) => (d === "asc" ? "desc" : "asc")))}
          className="inline-flex h-9 items-center gap-1 rounded-md border border-term-border bg-term-surface px-3 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          title={dir === "asc" ? "Ascending — empty values always sort last" : "Descending — empty values always sort last"}
          aria-label={`Sort direction: ${dir === "asc" ? "ascending" : "descending"}`}
        >
          {dir === "asc" ? "Up ↑" : "Down ↓"}
        </button>

        <button
          type="button"
          onClick={() => setAdvancedOpen((o) => !o)}
          aria-expanded={advancedOpen}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            advancedOpen || aumMin || aumMax || expMax || r3yMin || risk
              ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
              : "border-term-border bg-term-surface text-term-subtle hover:text-term-fg",
          )}
          title="Numeric screeners — AUM, expense ratio, 3-year return, risk grade"
        >
          <SlidersHorizontal className="h-4 w-4" aria-hidden />
          Filters
          {(aumMin || aumMax || expMax || r3yMin || risk) && <span className="rounded-full bg-teal-500/25 px-2 text-11 font-bold text-teal-800 dark:text-teal-200">on</span>}
        </button>

        <button
          type="button"
          onClick={() => {
            setCompareMode((m) => !m);
            setCompareIds([]);
          }}
          aria-pressed={compareMode}
          className={cn(
            "inline-flex h-9 items-center gap-2 rounded-md border px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            compareMode
              ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
              : "border-term-border bg-term-surface text-term-subtle hover:text-term-fg",
          )}
          title="Pick up to 4 funds on this page and compare them side by side"
        >
          <GitCompare className="h-4 w-4" aria-hidden />
          {compareMode ? "Pick funds" : "Compare"}
        </button>
      </div>

      {advancedOpen && (
        <div className="flex flex-wrap items-end gap-2 rounded-md border border-term-border bg-term-inset/30 px-3 py-3">
          <label className="flex w-30 flex-col gap-1">
            <span className="text-11 font-medium uppercase tracking-wider text-term-faint">AUM min (₹ cr)</span>
            <input
              type="number" inputMode="decimal" min={0}
              value={aumMin}
              onChange={(e) => changeFilter(() => setAumMin(e.target.value))}
              placeholder="any"
              aria-label="Minimum AUM in crore"
              className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <label className="flex w-30 flex-col gap-1">
            <span className="text-11 font-medium uppercase tracking-wider text-term-faint">AUM max (₹ cr)</span>
            <input
              type="number" inputMode="decimal" min={0}
              value={aumMax}
              onChange={(e) => changeFilter(() => setAumMax(e.target.value))}
              placeholder="any"
              aria-label="Maximum AUM in crore"
              className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <label className="flex w-32.5 flex-col gap-1">
            <span className="text-11 font-medium uppercase tracking-wider text-term-faint">Expense ≤ (%)</span>
            <input
              type="number" inputMode="decimal" min={0} step={0.1}
              value={expMax}
              onChange={(e) => changeFilter(() => setExpMax(e.target.value))}
              placeholder="any"
              aria-label="Maximum expense ratio percent"
              className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <label className="flex w-32.5 flex-col gap-1">
            <span className="text-11 font-medium uppercase tracking-wider text-term-faint">3Y CAGR ≥ (%)</span>
            <input
              type="number" inputMode="decimal" step={0.1}
              value={r3yMin}
              onChange={(e) => changeFilter(() => setR3yMin(e.target.value))}
              placeholder="any"
              aria-label="Minimum 3-year CAGR percent"
              className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          <label className="flex min-w-37.5 flex-col gap-1">
            <span className="text-11 font-medium uppercase tracking-wider text-term-faint">Risk grade</span>
            <select
              value={risk}
              onChange={(e) => changeFilter(() => setRisk(e.target.value))}
              aria-label="Risk grade filter"
              className="h-9 rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <option value="">Any risk</option>
              {RISK_LEVELS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          {(aumMin || aumMax || expMax || r3yMin || risk) && (
            <button
              type="button"
              onClick={() => changeFilter(() => {
                setAumMin(""); setAumMax(""); setExpMax(""); setR3yMin(""); setRisk("");
              })}
              className="h-9 rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Clear filters
            </button>
          )}
          <p className="w-full text-12 leading-snug text-term-faint">
            A fund missing the number never passes that filter — missing data is counted, never guessed.
          </p>
        </div>
      )}

      <div className="min-w-0">
        {loading || data == null ? (
          <SkeletonRows rows={8} ariaLabel="Reading the mutual fund list" />
        ) : loadError != null ? (
          <div role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">Could not load the fund list right now.</p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              The saved schemes are untouched — this is a reading problem, not a data problem.
            </p>
            <button
              type="button"
              onClick={() => load()}
              className="mt-3 inline-flex h-9 items-center rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
            >
              Retry
            </button>
            <details className="mx-auto mt-3 max-w-md">
              <summary className="cursor-pointer text-12 text-term-faint">Technical detail</summary>
              <p className="mt-1 text-left text-12 leading-relaxed text-term-faint">The request failed with: {loadError}. No import is needed — once the app can read again, the list reappears.</p>
            </details>
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-6 py-14 text-center">
            <PieChart className="mx-auto h-8 w-8 text-term-faint" />
            <p className="mt-3 text-sm font-medium text-term-muted">
              {total === 0 ? "No schemes imported yet" : "No schemes match these filters"}
            </p>
            <p className="mx-auto mt-1 max-w-md text-13 leading-relaxed text-term-faint">
              {total === 0
                ? "Press “Import AMFI list” — all ~14,000 schemes import with their NAVs. Then “Deep sweep” studies the large equity funds (holdings + rankings)."
                : "Try changing the filters or resetting the page — data that cannot be shown stays “—”."}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <div className="max-h-168 overflow-auto scrollbar">
                <table className="w-full min-w-160 text-left">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-term-border bg-term-inset text-12 text-term-faint">
                      {compareMode && <th className="w-9 px-2 py-3 font-medium" title="Pick this fund for the side-by-side comparison">⊖</th>}
                      <th className="cursor-pointer select-none px-3 py-3 font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("name")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("name"); } }} tabIndex={0} aria-sort={sort === "name" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by scheme name — click again to flip the direction">Scheme{sort === "name" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("nav")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("nav"); } }} tabIndex={0} aria-sort={sort === "nav" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="NAV — net asset value, the price of one unit. Click to sort; click again to flip">NAV{sort === "nav" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("return1y")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("return1y"); } }} tabIndex={0} aria-sort={sort === "return1y" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by 1-year return — click again to flip">1Y{sort === "return1y" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("return3y")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("return3y"); } }} tabIndex={0} aria-sort={sort === "return3y" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by 3-year CAGR — click again to flip">3Y{sort === "return3y" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("return5y")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("return5y"); } }} tabIndex={0} aria-sort={sort === "return5y" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by 5-year CAGR — click again to flip">5Y{sort === "return5y" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("aum")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("aum"); } }} tabIndex={0} aria-sort={sort === "aum" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="AUM — assets under management (₹ cr). Click to sort; click again to flip">AUM{sort === "aum" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("expense")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("expense"); } }} tabIndex={0} aria-sort={sort === "expense" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Expense ratio — the fund's yearly fee. Click to sort; click again to flip">Fee %{sort === "expense" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("risk")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("risk"); } }} tabIndex={0} aria-sort={sort === "risk" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by risk grade (SEBI riskometer) — click again to flip">Risk{sort === "risk" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                      <th className="cursor-pointer select-none px-3 py-3 text-right font-medium hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50" onClick={() => pickFundSort("score")} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFundSort("score"); } }} tabIndex={0} aria-sort={sort === "score" ? (dir === "asc" ? "ascending" : "descending") : undefined} title="Sort by engine score (0–100) — click again to flip">Score{sort === "score" && (dir === "asc" ? <ArrowUp className="ml-1 inline h-3 w-3 text-teal-500" /> : <ArrowDown className="ml-1 inline h-3 w-3 text-teal-500" />)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-term-border/60">
                    {rows.map((f) => (
                      <tr
                        key={f.id}
                        data-fund-id={f.id}
                        onClick={() => openDetail(f.id)}
                        onKeyDown={openDetailKey}
                        tabIndex={0}
                        aria-label={`Open ${f.schemeName} — History and Outlook tabs`}
                        className="cursor-pointer transition-colors hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                        title="Open the fund drawer — History (the past) and Outlook (the estimate) in separate tabs"
                      >
                        {compareMode && (
                          <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={compareIds.includes(f.id)}
                              onChange={() =>
                                setCompareIds((prev) =>
                                  prev.includes(f.id)
                                    ? prev.filter((x) => x !== f.id)
                                    : prev.length >= 4
                                      ? prev
                                      : [...prev, f.id],
                                )
                              }
                              disabled={!compareIds.includes(f.id) && compareIds.length >= 4}
                              aria-label={`Compare ${f.schemeName}`}
                              title={compareIds.includes(f.id) ? "Remove from comparison" : compareIds.length >= 4 ? "Four funds already picked" : "Add to comparison (max 4)"}
                              className="h-4 w-4 cursor-pointer accent-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                            />
                          </td>
                        )}
                        <td className="max-w-85 px-3 py-3">
                          {onToggleWatchFund && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleWatchFund(f.id, f.schemeName);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") e.stopPropagation();
                              }}
                              aria-label={watchFundIds?.has(f.id) ? `Remove ${f.schemeName} from watchlist` : `Add ${f.schemeName} to watchlist`}
                              aria-pressed={watchFundIds?.has(f.id) ?? false}
                              title={watchFundIds?.has(f.id) ? "On the watchlist — click to remove" : "Add this fund to the watchlist"}
                              className="mr-2 inline-flex h-7 w-7 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                            >
                              <Star
                                className={cn(
                                  "h-4 w-4",
                                  watchFundIds?.has(f.id) ? "fill-amber-400 text-amber-500" : "text-term-faint hover:text-amber-500",
                                )}
                                aria-hidden
                              />
                            </button>
                          )}
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="truncate text-13 font-semibold text-term-fg" title={`${f.schemeName}${f.fundHouse ? ` · ${f.fundHouse}` : ""}`}>{f.schemeName}</span>
                            <span
                              title={f.tier === "deep" ? "Full study — holdings, engine score and outlook analysed" : "Listed — NAV imported only, not deep-studied yet"}
                              className={cn(
                                "shrink-0 rounded-md border px-1 py-1 text-12 font-semibold",
                                f.tier === "deep"
                                  ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                                  : "border-term-border-strong bg-term-inset text-term-faint",
                              )}
                            >
                              {f.tier === "deep" ? "Full study" : "Listed"}
                            </span>
                            <AmfiCodeChip code={f.amfiCode} />
                          </div>
                          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 text-12 text-term-faint">
                            {f.fundHouse && <span className="truncate">{f.fundHouse}</span>}
                            {f.category && <span className="rounded-md border border-term-border bg-term-inset/60 px-1 text-term-faint">{f.category}</span>}
                          </div>
                          <FundSourceChips sources={f.sources} />
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          <MetricCell v={f.nav}>{fmtPrice(f.nav)}</MetricCell>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums">
                          <MetricCell v={f.return1yPct}>
                            <span className={pctTone(f.return1yPct)}>{fmtPct(f.return1yPct, 1, true)}</span>
                          </MetricCell>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums">
                          <MetricCell v={f.return3yCagrPct}>
                            <span className={pctTone(f.return3yCagrPct)}>{fmtPct(f.return3yCagrPct, 1, true)}</span>
                          </MetricCell>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums">
                          <MetricCell v={f.return5yCagrPct}>
                            <span className={pctTone(f.return5yCagrPct)}>{fmtPct(f.return5yCagrPct, 1, true)}</span>
                          </MetricCell>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          <MetricCell v={f.aumCr}>{fmtCr(f.aumCr, { compact: true })}</MetricCell>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          <MetricCell v={f.expenseRatioPct}>{f.expenseRatioPct?.toFixed(2)}</MetricCell>
                        </td>
                        <td className="px-3 py-3">
                          {f.riskLevel ? (
                            <Badge className={riskChipClass(f.riskLevel)} title={`Risk label as disclosed: ${f.riskLevel}`}>
                              {f.riskLevel}
                            </Badge>
                          ) : (
                            <span className="font-mono text-12 text-term-faint">—</span>
                          )}
                        </td>
                        <td className="w-22.5 px-3 py-3 text-right">
                          <MetricCell v={f.fundScore}>
                            <div className="flex items-center gap-2">
                              <span className={cn("font-mono text-xs font-bold tabular-nums", scoreTone(f.fundScore))}>{fmtScore(f.fundScore)}</span>
                              <ScoreBar score={f.fundScore ?? 0} max={100} toneClass={scoreBarTone(f.fundScore)} />
                            </div>
                          </MetricCell>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-term-border bg-term-inset/30 px-3 py-2">
                <span className="text-13 text-term-faint">
                  {total.toLocaleString("en-IN")} schemes · page {page}/{pageCount.toLocaleString("en-IN")}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => goToPage(Math.max(1, page - 1))}
                    disabled={page <= 1}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-term-border px-2 text-13 text-term-subtle transition-colors hover:text-term-fg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" /> Prev
                  </button>
                  <PageJump page={page} pageCount={pageCount} onPage={goToPage} />
                  <button
                    type="button"
                    onClick={() => goToPage(Math.min(pageCount, page + 1))}
                    disabled={page >= pageCount}
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-term-border px-2 text-13 text-term-subtle transition-colors hover:text-term-fg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    aria-label="Next page"
                  >
                    Next <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>

          </>
        )}
      </div>

      <div className="px-1 text-13 leading-relaxed text-term-faint">
        The fund drawer keeps what happened (History) separate from the engine's estimate (Outlook) — a score is shown
        only when the data supports it.
        <details className="mt-1">
          <summary className="cursor-pointer select-none">The full honest version</summary>
          <p className="mt-1 leading-relaxed">
            History = disclosed returns plus our own NAV tracking. Outlook = a model estimate based on the fund's shares;
            not a NAV forecast and not buy/sell advice. The score is an honest rescale over the pillars that have data —
            it stays empty when evidence falls below {MIN_SCORE_COVERAGE}/100.
          </p>
        </details>
      </div>

      <FundDetailDrawer
        fundId={detailId}
        onClose={() => setDetailId(null)}
        onOpen={onOpen}
        onSwept={() => load()}
        onRecordPurchase={(t) => setBuyTarget(t)}
      />

      <FundPurchaseDialog target={buyTarget} onClose={() => setBuyTarget(null)} onRecorded={() => setPositionsKey((k) => k + 1)} />

      {compareMode && compareIds.length > 0 && (
        <div className="sticky bottom-3 z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg border border-teal-500/50 bg-term-surface/95 px-3 py-2 shadow-lg backdrop-blur">
          <GitCompare className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
          <span className="max-w-full truncate text-13 text-term-muted">
            {compareIds.length} picked — {rows.filter((r) => compareIds.includes(r.id)).map((r) => r.schemeName.split(" ").slice(0, 3).join(" ")).join(" · ")}
          </span>
          <button
            type="button"
            onClick={() => setCompareOpen(true)}
            className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
          >
            Compare {compareIds.length} side by side
          </button>
          <button
            type="button"
            onClick={() => setCompareIds([])}
            className="inline-flex h-8 items-center rounded-md border border-term-border px-2 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Clear
          </button>
        </div>
      )}

      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="max-h-[85vh] w-[min(1100px,95vw)] overflow-y-auto scrollbar border-term-border bg-term-bg p-0 text-term-fg">
          <DialogHeader className="border-b border-term-border px-4 py-3">
            <DialogTitle className="text-15 font-semibold">Fund comparison — side by side</DialogTitle>
            <p className="mt-1 text-13 leading-relaxed text-term-faint">
              Same metrics, same conventions. Teal = the best value in the row (lower fee is better; higher return is
              better). Funds from different categories serve different jobs — a direct &quot;better&quot; only means what
              the row says.
            </p>
          </DialogHeader>
          <CompareFundsTable funds={rows.filter((r) => compareIds.includes(r.id))} />
          {compareIds.length >= 2 && <CompareOverlapMatrix fundIds={compareIds} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
