"use client";

import * as React from "react";
import type { ScreenFilters, ScreenerRow, StockDetail } from "@/lib/engine/types";
import { AppShell, viewLabel, type View } from "@/components/terminal/app-shell";
import { ViewHeader } from "@/components/terminal/view-header";
import { LazyBoundary } from "@/components/terminal/lazy-boundary";
import { Loader2, LineChart } from "lucide-react";

const ScreenerView = React.lazy(() => import("@/components/terminal/screener-view").then((m) => ({ default: m.ScreenerView })));
const StockDetailView = React.lazy(() => import("@/components/terminal/stock-detail-view").then((m) => ({ default: m.StockDetailView })));
const MethodologyPanel = React.lazy(() => import("@/components/terminal/methodology-panel").then((m) => ({ default: m.MethodologyPanel })));
const CompareView = React.lazy(() => import("@/components/terminal/compare-view").then((m) => ({ default: m.CompareView })));
const CompounderLabView = React.lazy(() => import("@/components/terminal/compounder-lab-view").then((m) => ({ default: m.CompounderLabView })));
const BestStocksView = React.lazy(() => import("@/components/terminal/best-stocks-view").then((m) => ({ default: m.BestStocksView })));
const PortfolioView = React.lazy(() => import("@/components/terminal/portfolio-view").then((m) => ({ default: m.PortfolioView })));
const LiveMarketView = React.lazy(() => import("@/components/terminal/live-market-view").then((m) => ({ default: m.LiveMarketView })));
const LiveStockView = React.lazy(() => import("@/components/terminal/live-stock-view").then((m) => ({ default: m.LiveStockView })));
const DailyResearchView = React.lazy(() => import("@/components/terminal/daily-research-view").then((m) => ({ default: m.DailyResearchView })));
const WatchlistView = React.lazy(() => import("@/components/terminal/watchlist-view").then((m) => ({ default: m.WatchlistView })));
const EventsView = React.lazy(() => import("@/components/terminal/events-view").then((m) => ({ default: m.EventsView })));
const OrderTrackingView = React.lazy(() => import("@/components/terminal/order-tracking-view").then((m) => ({ default: m.OrderTrackingView })));
const InsiderTradesView = React.lazy(() => import("@/components/terminal/insider-trades-view").then((m) => ({ default: m.InsiderTradesView })));
const CorporateIntelView = React.lazy(() => import("@/components/terminal/corporate-intel-view").then((m) => ({ default: m.CorporateIntelView })));
const BacktestLabView = React.lazy(() => import("@/components/terminal/backtest-lab-view").then((m) => ({ default: m.BacktestLabView })));
const IpoView = React.lazy(() => import("@/components/terminal/ipo-view").then((m) => ({ default: m.IpoView })));
const MutualFundView = React.lazy(() => import("@/components/terminal/mutual-fund-view").then((m) => ({ default: m.MutualFundView })));
const PlannerView = React.lazy(() => import("@/components/terminal/planner-view").then((m) => ({ default: m.PlannerView })));
const SankalpView = React.lazy(() => import("@/components/terminal/sankalp-view").then((m) => ({ default: m.SankalpView })));
const OverviewView = React.lazy(() => import("@/components/terminal/overview-view").then((m) => ({ default: m.OverviewView })));
const SignalsView = React.lazy(() => import("@/components/terminal/signals-view").then((m) => ({ default: m.SignalsView })));
const PredictionsView = React.lazy(() => import("@/components/terminal/predictions-view").then((m) => ({ default: m.PredictionsView })));
const SystemHealthView = React.lazy(() => import("@/components/terminal/system-health-view").then((m) => ({ default: m.SystemHealthView })));
const PaperTradingView = React.lazy(() => import("@/components/terminal/paper-trading-view").then((m) => ({ default: m.PaperTradingView })));
const FirstRunTour = React.lazy(() => import("@/components/terminal/first-run-tour").then((m) => ({ default: m.FirstRunTour })));

import type { ResearchEngineStatus, ResearchDaySummary } from "@/lib/research/daily-engine";

const MemoAppShell = React.memo(AppShell);

interface CompanyLite {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  eps: number | null;
  pe: number | null;
  divYield: number | null;
}

const STATEFUL_VIEWS = new Set<View>(["compare", "lab", "planner", "sankalp", "paper"]);

const HASH_VIEWS = new Set<View>([
  "overview", "live", "research", "events", "orders", "insider", "ipo", "corpIntel",
  "funds", "backtest", "predictions", "watch", "screener", "signals", "best",
  "compare", "lab", "planner", "sankalp", "portfolio", "paper", "health",
]);

interface HashRoute {
  hash: string;
  view: View;
  id?: string;
  ticker?: string;
}

function parseHash(h: string): HashRoute | null {
  const seg = h.replace(/^#\/?/, "").split("?")[0].split("/").filter(Boolean);
  if (seg.length === 0) return null;

  const dec = (s: string): string => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  if (seg[0] === "stock" && seg[1]) return { hash: `#/stock/${seg[1]}`, view: "liveStock", ticker: dec(seg[1]).toUpperCase() };
  if (seg[0] === "company" && seg[1]) return { hash: `#/company/${seg[1]}`, view: "detail", id: dec(seg[1]) };
  if (HASH_VIEWS.has(seg[0] as View)) return { hash: `#/${seg[0]}`, view: seg[0] as View };
  return null;
}

interface NavLoc {
  view: View;
  selectedId: string | null;
  liveTicker: string | null;
  pendingFundId: string | null;
}

const NAV_HISTORY_CAP = 100;

const sameNavLoc = (a: NavLoc, b: NavLoc): boolean =>
  a.view === b.view && a.selectedId === b.selectedId && a.liveTicker === b.liveTicker && a.pendingFundId === b.pendingFundId;

const hashForNavLoc = (l: NavLoc): string =>
  l.view === "detail" && l.selectedId
    ? `#/company/${encodeURIComponent(l.selectedId)}`
    : l.view === "liveStock" && l.liveTicker
      ? `#/stock/${encodeURIComponent(l.liveTicker)}`
      : `#/${l.view}`;

export default function Home() {

  const [view, setView] = React.useState<View>("overview");
  const [refreshSeq, setRefreshSeq] = React.useState(0);

  const [askSeed, setAskSeed] = React.useState(0);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [liveTicker, setLiveTicker] = React.useState<string | null>(null);
  const [pendingFundId, setPendingFundId] = React.useState<string | null>(null);
  const [navHistory, setNavHistory] = React.useState<NavLoc[]>([]);
  const [filters, setFiltersRaw] = React.useState<ScreenFilters>({});
  const [rows, setRows] = React.useState<ScreenerRow[]>([]);
  const [matched, setMatched] = React.useState(0);
  const [total, setTotal] = React.useState(0);
  const [appliedSummary, setAppliedSummary] = React.useState<string[]>([]);
  const [loadingScreen, setLoadingScreen] = React.useState(true);
  const [sectors, setSectors] = React.useState<string[]>([]);
  const [companies, setCompanies] = React.useState<CompanyLite[]>([]);
  const [detail, setDetail] = React.useState<StockDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tourEligible, setTourEligible] = React.useState(false);

  React.useEffect(() => {
    let eligible = true;
    try {
      eligible = window.localStorage.getItem("cc-tour-completed") !== "1";
    } catch {
      eligible = true;
    }
    if (eligible) setTourEligible(true);
    const replay = () => {
      try {
        window.localStorage.removeItem("cc-tour-completed");
      } catch {
      }
      setTourEligible(true);
    };
    window.addEventListener("cc-tour-replay", replay);
    return () => window.removeEventListener("cc-tour-replay", replay);
  }, []);

  interface AutoImportInfo {
    enabled: boolean;
    mode: "idle" | "expanding" | "refreshing";
    cycles: number;
    companyCount: number;
    verifiedCount: number;
    staleCount: number;
    remainingCandidates: number;
    universeTarget: number;
    nextCycleAt: string | null;
  }
  interface LiveSyncState {
    running: boolean;
    phase: string;
    done: number;
    total: number;
    current: string | null;
    retryAt: string | null;
    imported: number;
    failed: number;
    finishedAt?: string | null;

    autoRun?: boolean;

    auto?: AutoImportInfo;
  }
  const [liveSync, setLiveSync] = React.useState<LiveSyncState>({ running: false, phase: "idle", done: 0, total: 0, current: null, retryAt: null, imported: 0, failed: 0 });
  const [liveMeta, setLiveMeta] = React.useState<{ latestFy: string | null; liveImported: boolean; liveCompanies: number; asOf: string | null } | null>(null);
  const [dataVersion, setDataVersion] = React.useState(0);

  const [researchStatus, setResearchStatus] = React.useState<ResearchEngineStatus | null>(null);
  const [researchToday, setResearchToday] = React.useState<ResearchDaySummary | null>(null);
  const [researchDays, setResearchDays] = React.useState<ResearchDaySummary[]>([]);
  const researchRunning = researchStatus?.running ?? false;

  const researchReqRef = React.useRef(0);

  const metaReqRef = React.useRef(0);
  const refreshResearch = React.useCallback(() => {
    const reqId = ++researchReqRef.current;
    fetch("/api/research")
      .then((r) => r.json())
      .then((d: { status?: ResearchEngineStatus; today?: ResearchDaySummary | null; days?: ResearchDaySummary[] }) => {
        if (reqId !== researchReqRef.current) return;

        const st = d.status;
        if (st) setResearchStatus((prev) => (prev && JSON.stringify(prev) === JSON.stringify(st) ? prev : st));
        const td = d.today ?? null;
        setResearchToday((prev) => (prev && td && JSON.stringify(prev) === JSON.stringify(td) ? prev : td));
        const dy = d.days ?? [];
        setResearchDays((prev) => (prev.length === dy.length && JSON.stringify(prev) === JSON.stringify(dy) ? prev : dy));
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    void refreshResearch();
    const id = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") void refreshResearch();
    }, researchRunning ? 5000 : 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") void refreshResearch();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [researchRunning, refreshResearch]);

  React.useEffect(() => {

    const reqId = ++metaReqRef.current;
    fetch("/api/meta")
      .then((r) => r.json())
      .then((m: { sectors?: string[]; latestFy?: string | null; liveImported?: boolean; liveCompanies?: number; asOf?: string }) => {
        if (reqId !== metaReqRef.current) return;
        setSectors(m.sectors ?? []);
        setLiveMeta({
          latestFy: m.latestFy ?? null,
          liveImported: Boolean(m.liveImported),
          liveCompanies: m.liveCompanies ?? 0,
          asOf: m.asOf ?? null,
        });
      })
      .catch(() => {
        if (reqId !== metaReqRef.current) return;
        setSectors([]);
      });
    fetch("/api/companies")
      .then((r) => r.json())
      .then((d: { companies?: CompanyLite[] }) => {
        if (reqId !== metaReqRef.current) return;
        setCompanies(d.companies ?? []);
      })
      .catch(() => {
        if (reqId !== metaReqRef.current) return;
        setCompanies([]);
      });
  }, [dataVersion]);

  const lastFinishedRef = React.useRef<string | null>(null);

  const inFlightRef = React.useRef(false);
  React.useEffect(() => {
    let stop = false;
    const tick = async () => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        const r = await fetch("/api/live/sync");
        const s = (await r.json()) as LiveSyncState;
        if (stop) return;

        setLiveSync((prev) =>
          prev.running === s.running && prev.phase === s.phase && prev.done === s.done && prev.total === s.total &&
          prev.current === s.current && prev.retryAt === s.retryAt && prev.imported === s.imported && prev.failed === s.failed &&
          prev.finishedAt === s.finishedAt && prev.autoRun === s.autoRun &&
          prev.auto?.enabled === s.auto?.enabled && prev.auto?.mode === s.auto?.mode &&
          prev.auto?.verifiedCount === s.auto?.verifiedCount && prev.auto?.universeTarget === s.auto?.universeTarget &&
          prev.auto?.remainingCandidates === s.auto?.remainingCandidates && prev.auto?.nextCycleAt === s.auto?.nextCycleAt
            ? prev
            : s,
        );
        if (s.finishedAt && s.finishedAt !== lastFinishedRef.current) {
          const first = lastFinishedRef.current === null;
          lastFinishedRef.current = s.finishedAt;

          if (!first && (s.phase === "done" || s.phase === "halted") && s.imported > 0) setDataVersion((v) => v + 1);
        }
      } catch {
      } finally {
        inFlightRef.current = false;
      }
    };
    void tick();
    const id = setInterval(() => {

      if (typeof document === "undefined" || document.visibilityState === "visible") void tick();
    }, liveSync.running ? 3000 : 20000);
    const onVis = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [liveSync.running]);

  const startLiveImport = React.useCallback((force?: boolean) => {
    fetch(`/api/live/sync${force ? "?force=1" : ""}`, { method: "POST" })
      .then((r) => r.json())
      .then((s: LiveSyncState) => setLiveSync(s))
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    const ac = new AbortController();
    const t = setTimeout(() => {
      setLoadingScreen(true);
      fetch("/api/screen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(filters),
        signal: ac.signal,
      })
        .then((r) => r.json())
        .then((d: { rows?: ScreenerRow[]; matched?: number; totalUniverse?: number; appliedFilterSummary?: string[]; error?: string }) => {
          if (ac.signal.aborted) return;
          if (d.error) {
            setError(d.error);
          } else {
            setRows(d.rows ?? []);
            setMatched(d.matched ?? 0);
            setTotal(d.totalUniverse ?? 0);
            setAppliedSummary(d.appliedFilterSummary ?? []);
            setError(null);
          }
        })
        .catch((err: unknown) => {
          if (ac.signal.aborted || (err as Error)?.name === "AbortError") return;
          setError("Could not reach the screening API.");
        })
        .finally(() => {
          if (!ac.signal.aborted) setLoadingScreen(false);
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [filters, dataVersion]);

  const pushHash = React.useCallback((hash: string) => {
    if (typeof window === "undefined") return;
    if (window.location.hash === hash) {
      window.history.replaceState(null, "", hash);
      return;
    }
    window.history.pushState(null, "", hash);
  }, []);

  const replaceHash = React.useCallback((hash: string) => {
    if (typeof window === "undefined") return;
    window.history.replaceState(null, "", hash);
  }, []);

  const pushNavHistory = React.useCallback((cur: NavLoc) => {
    setNavHistory((h) => {
      if (h.length > 0 && sameNavLoc(h[h.length - 1], cur)) return h;
      const base = h.length >= NAV_HISTORY_CAP ? h.slice(h.length - (NAV_HISTORY_CAP - 1)) : h;
      return [...base, cur];
    });
  }, []);

  const locRef = React.useRef<NavLoc>({ view: "overview", selectedId: null, liveTicker: null, pendingFundId: null });
  React.useEffect(() => {
    locRef.current = { view, selectedId, liveTicker, pendingFundId };
  }, [view, selectedId, liveTicker, pendingFundId]);
  const pushCurrent = React.useCallback(() => {
    pushNavHistory(locRef.current);
  }, [pushNavHistory]);

  const goBack = React.useCallback(() => {
    if (navHistory.length === 0) return;
    const prev = navHistory[navHistory.length - 1];
    setNavHistory(navHistory.slice(0, -1));
    setView(prev.view);
    setSelectedId(prev.selectedId);
    setLiveTicker(prev.liveTicker);
    setPendingFundId(prev.pendingFundId);
    replaceHash(hashForNavLoc(prev));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [navHistory, replaceHash]);

  React.useEffect(() => {
    setNavHistory((h) => {
      if (h.length === 0) return h;
      return sameNavLoc(h[h.length - 1], { view, selectedId, liveTicker, pendingFundId }) ? h.slice(0, -1) : h;
    });
  }, [view, selectedId, liveTicker, pendingFundId]);

  React.useEffect(() => {
    if (!selectedId) return;
    const ac = new AbortController();
    setLoadingDetail(true);
    setDetail(null);
    fetch(`/api/companies/${encodeURIComponent(selectedId)}`, { signal: ac.signal })
      .then((r) => {
        if (!r.ok) throw new Error("not found");
        return r.json();
      })
      .then((d: StockDetail) => {
        if (!ac.signal.aborted) setDetail(d);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted || (err as Error)?.name === "AbortError") return;
        setError(`Could not load ${selectedId}.`);
        setView("screener");

        setSelectedId(null);
        pushHash("#/screener");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingDetail(false);
      });
    return () => ac.abort();
  }, [selectedId, pushHash]);

  React.useEffect(() => {
    const onPop = () => {
      const r = parseHash(window.location.hash);
      if (!r) {
        setView("overview");
        setSelectedId(null);
        setLiveTicker(null);
        setPendingFundId(null);
        return;
      }
      if (r.view === "detail" && r.id) {
        setSelectedId(r.id);
        setLiveTicker(null);
        setPendingFundId(null);
        setView("detail");
        return;
      }
      if (r.view === "liveStock" && r.ticker) {
        setLiveTicker(r.ticker);
        setSelectedId(null);
        setPendingFundId(null);
        setView("liveStock");
        return;
      }
      setView(r.view);
      setSelectedId(null);
      setLiveTicker(null);
      if (r.view !== "funds") setPendingFundId(null);
    };
    onPop();
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
  }, []);

  const openCompany = React.useCallback((id: string) => {
    pushCurrent();
    setSelectedId(id);
    setView("detail");
    pushHash(`#/company/${encodeURIComponent(id)}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [pushHash, pushCurrent]);

  const openResearchTicker = React.useCallback(
    (ticker: string) => {
      const c = companies.find((x) => x.ticker === ticker);
      if (c) {
        openCompany(c.id);
      } else {
        pushCurrent();
        setLiveTicker(ticker);
        setView("liveStock");
        pushHash(`#/stock/${encodeURIComponent(ticker)}`);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [companies, openCompany, pushHash, pushCurrent],
  );

  const openScreenerRow = React.useCallback(
    (id: string) => {
      if (id.startsWith("snap:")) {
        openResearchTicker(id.slice(5));
        return;
      }
      openCompany(id);
    },
    [openResearchTicker, openCompany],
  );

  const openLiveStock = React.useCallback((t: string) => {
    pushCurrent();
    setLiveTicker(t);
    setView("liveStock");
    pushHash(`#/stock/${encodeURIComponent(t)}`);
  }, [pushHash, pushCurrent]);

  const backFromLiveStock = React.useCallback(() => {
    setView("live");
    pushHash("#/live");
  }, [pushHash]);

  const [paperPrefill, setPaperPrefill] = React.useState<{ ticker: string; price: number | null; nonce: number } | null>(null);
  const goPaperTrade = React.useCallback(
    (t: string, price: number | null) => {
      pushCurrent();
      setPaperPrefill((prev) => ({ ticker: t.toUpperCase(), price, nonce: (prev?.nonce ?? 0) + 1 }));
      setView("paper");
      pushHash("#/paper");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [pushHash, pushCurrent],
  );

  const forceImport = React.useCallback(() => startLiveImport(true), [startLiveImport]);

  const [watchTickers, setWatchTickers] = React.useState<Set<string>>(new Set());
  const [watchFundIds, setWatchFundIds] = React.useState<Set<string>>(new Set());

  const refreshWatchlists = React.useCallback(() => {
    fetch("/api/watchlist")
      .then((r) => r.json())
      .then((d: { rows?: { ticker: string }[]; fundRows?: { id: string }[] }) => {
        setWatchTickers(new Set((d.rows ?? []).map((r) => r.ticker)));
        setWatchFundIds(new Set((d.fundRows ?? []).map((f) => f.id)));
      })
      .catch(() => {});
  }, []);
  React.useEffect(() => {
    refreshWatchlists();
  }, [refreshWatchlists, dataVersion]);
  const toggleWatch = React.useCallback(
    (ticker: string, name?: string) => {
      const watched = watchTickers.has(ticker);
      setWatchTickers((prev) => {
        const next = new Set(prev);
        if (watched) next.delete(ticker);
        else next.add(ticker);
        return next;
      });
      fetch(watched ? `/api/watchlist?ticker=${encodeURIComponent(ticker)}` : "/api/watchlist", {
        method: watched ? "DELETE" : "POST",
        ...(watched ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticker, name }) }),
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("watchlist toggle failed"))))
        .catch(() => {

          setWatchTickers((prev) => {
            const next = new Set(prev);
            if (watched) next.add(ticker);
            else next.delete(ticker);
            return next;
          });
        });
    },
    [watchTickers],
  );

  const toggleWatchFund = React.useCallback(
    (fundId: string, schemeName: string) => {
      const watched = watchFundIds.has(fundId);
      setWatchFundIds((prev) => {
        const next = new Set(prev);
        if (watched) next.delete(fundId);
        else next.add(fundId);
        return next;
      });
      fetch(watched ? `/api/watchlist?ticker=${encodeURIComponent(fundId)}` : "/api/watchlist", {
        method: watched ? "DELETE" : "POST",
        ...(watched
          ? {}
          : { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "FUND", id: fundId, name: schemeName }) }),
      })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("watchlist toggle failed"))))
        .catch(() => {
          setWatchFundIds((prev) => {
            const next = new Set(prev);
            if (watched) next.add(fundId);
            else next.delete(fundId);
            return next;
          });
        });
    },
    [watchFundIds],
  );

  const openFundFromWatchlist = React.useCallback((fundId: string) => {
    pushCurrent();
    setPendingFundId(fundId);
    setView("funds");
    pushHash("#/funds");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [pushHash, pushCurrent]);

  const go = React.useCallback((v: View) => {
    pushCurrent();
    setView(v);
    if (v !== "funds") setPendingFundId(null);
    if (HASH_VIEWS.has(v)) pushHash(`#/${v}`);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [pushHash, pushCurrent]);

  const backFromDetail = React.useCallback(() => {
    setView("screener");
    setSelectedId(null);
    setDetail(null);
    pushHash("#/screener");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [pushHash]);

  const askInEnglish = React.useCallback(() => {
    setAskSeed((n) => n + 1);
    go("screener");
  }, [go]);

  const [registryRequest, setRegistryRequest] = React.useState(0);
  const goEngineRegistry = React.useCallback(() => {
    pushCurrent();
    setView("screener");
    pushHash("#/screener");
    setRegistryRequest((v) => v + 1);
    setTimeout(() => {
      document.getElementById("methodology")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 250);
  }, [pushCurrent, pushHash]);

  const goPredictions = React.useCallback(() => go("predictions"), [go]);

  const researchSummary = React.useMemo(
    () => ({
      running: researchRunning,
      phase: researchStatus?.phase ?? "idle",
      universeCount: researchStatus?.universeCount ?? 0,
      deepCount: researchStatus?.deepCount ?? 0,
      changedToday: researchStatus?.changedToday ?? 0,
      announcementsToday: researchStatus?.announcementsToday ?? 0,
    }),
    [researchRunning, researchStatus],
  );

  const currentDetailName =
    view === "detail" ? (detail?.profile.name ?? "Dossier") : view === "liveStock" ? (liveTicker ?? null) : null;

  const backLabel = React.useMemo(() => {
    if (navHistory.length === 0) return null;
    const t = navHistory[navHistory.length - 1];
    if (t.view === "detail" && t.selectedId) {
      const nm = companies.find((c) => c.id === t.selectedId)?.name ?? t.selectedId;
      return `${viewLabel(t.view)} — ${nm}`;
    }
    if (t.view === "liveStock" && t.liveTicker) return `${viewLabel(t.view)} — ${t.liveTicker}`;
    return viewLabel(t.view);
  }, [navHistory, companies]);

  const viewNode = React.useMemo(
    () => (
    <>
      {error && (
        <div className="mb-4 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </div>
      )}

      {view === "overview" && (
        <LazyBoundary>
          <OverviewView onGo={go} onOpenTicker={openResearchTicker} />
        </LazyBoundary>
      )}

      {view === "live" && (
        <LazyBoundary>
          <LiveMarketView onOpenStock={openLiveStock} onPaperTrade={goPaperTrade} />
        </LazyBoundary>
      )}

      {view === "research" && (
        <LazyBoundary>
        <DailyResearchView
          status={
            researchStatus ?? {
              enabled: false,
              running: false,
              phase: "idle",
              progress: null,
              lastRunAt: null,
              lastRunDateKey: null,
              nextRunAt: null,
              nextRunLocalTime: "18:45 IST daily",
              universeCount: 0,
              deepCount: 0,
              snapshotCount: 0,
              deepPending: 0,
              deepCoveragePct: 0,
              changedToday: 0,
              newToday: 0,
              earningsToday: 0,
              deepQueued: 0,
              newTodayDeep: 0,
              newTodayQueued: 0,
              announcementsToday: 0,
              watchlistCount: 0,
              lastError: null,
            }
          }
          today={researchToday}
          days={researchDays}
          onRefreshStatus={refreshResearch}
          onOpen={openResearchTicker}
          onGoEngines={goEngineRegistry}
        />
        </LazyBoundary>
      )}

      {view === "liveStock" && liveTicker && (
        <LazyBoundary>
        <LiveStockView
          key={liveTicker}
          ticker={liveTicker}
          onBack={backFromLiveStock}
          onPaperTrade={goPaperTrade}
        />
        </LazyBoundary>
      )}

      {view === "events" && (
        <LazyBoundary>
          <EventsView onOpenTicker={openResearchTicker} dataVersion={dataVersion} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "orders" && (
        <LazyBoundary>
          <OrderTrackingView onOpen={openResearchTicker} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "insider" && (
        <LazyBoundary>
          <InsiderTradesView onOpenTicker={openResearchTicker} dataVersion={dataVersion} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "corpIntel" && (
        <LazyBoundary>
          <CorporateIntelView onOpenTicker={openResearchTicker} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "ipo" && (
        <LazyBoundary>
          <IpoView onOpen={openResearchTicker} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "funds" && (
        <LazyBoundary>
        <MutualFundView
          onOpen={openResearchTicker}
          onMethodology={goEngineRegistry}
          watchFundIds={watchFundIds}
          onToggleWatchFund={toggleWatchFund}
          openFundId={pendingFundId}
        />
        </LazyBoundary>
      )}

      {view === "backtest" && (
        <LazyBoundary>
          <BacktestLabView onOpenTicker={openResearchTicker} onMethodology={goEngineRegistry} />
        </LazyBoundary>
      )}

      {view === "predictions" && (
        <LazyBoundary>
          <PredictionsView onGo={go} onOpenTicker={openResearchTicker} />
        </LazyBoundary>
      )}

      {view === "watch" && (
        <LazyBoundary>
          <WatchlistView onOpen={openResearchTicker} onOpenFund={openFundFromWatchlist} onChanged={refreshWatchlists} />
        </LazyBoundary>
      )}

      {view === "paper" && (
        <LazyBoundary>
          <PaperTradingView onOpenTicker={openResearchTicker} onMethodology={goEngineRegistry} companies={companies} prefill={paperPrefill} refreshKey={refreshSeq} />
        </LazyBoundary>
      )}

      {view === "screener" && (
        <div className="space-y-4">
          <ViewHeader
            icon={<LineChart className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
            title="Stock Screener"
            plain="Every listed company in one table — filter on the left, sort any column, click a row for its full report."
            subtitle={`Every listed NSE + BSE company (~${total.toLocaleString("en-IN")}) — filter on growth, returns, cash conversion, balance sheet, shareholding, valuation and verdicts. "Full study" rows carry the complete engine verdicts; "Basic" rows carry the daily research base's live metrics (★ = watchlist).`}
            help="The whole market in one place — screen companies on growth, ROCE/ROE, cash conversion (CFO/PAT), debt, promoter holding, valuation and engine verdicts. Clicking a Full-study row opens the full dossier (11 years of financials + scores); a Basic row shows the live dossier. ★ = in your watchlist. Missing data is never estimated."
            onMethodology={goEngineRegistry}
          />
          <LazyBoundary>
          <ScreenerView
            rows={rows}
            loading={loadingScreen}
            filters={filters}
            setFilters={setFiltersRaw}
            sectors={sectors}
            matched={matched}
            totalUniverse={total}
            appliedSummary={appliedSummary}
            onSelect={openScreenerRow}
            onOpenCompany={openCompany}
            watchTickers={watchTickers}
            onToggleWatch={toggleWatch}
            askSeed={askSeed}
          />
          </LazyBoundary>
          <div id="methodology">
            <LazyBoundary>
              <MethodologyPanel requestOpen={registryRequest} />
            </LazyBoundary>
          </div>
        </div>
      )}

      {view === "signals" && (
        <LazyBoundary>
          <SignalsView
            rows={rows}
            loading={loadingScreen}
            onSelect={openScreenerRow}
            onOpenTicker={openResearchTicker}
            onGo={go}
          />
        </LazyBoundary>
      )}

      {view === "detail" &&
        (loadingDetail || !detail ? (

          <div className="space-y-4" role="status" aria-label="Assembling the engine dossier">
            <div className="flex items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface px-4 py-3">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" aria-hidden />
              <p className="text-13 text-term-subtle">
                Crunching 11 years of financials, the Saurabh Mukherjea test, scores, DCF scenarios and flags…
              </p>
            </div>
            <div className="h-24 animate-pulse rounded-lg border border-term-border bg-term-inset/40" aria-hidden />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-hidden>
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-13 animate-pulse rounded-md border border-term-border bg-term-inset/40" />
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2" aria-hidden>
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="h-36 animate-pulse rounded-lg border border-term-border bg-term-inset/40" />
              ))}
            </div>
          </div>
        ) : (
          <LazyBoundary>
            <StockDetailView key={selectedId ?? undefined} detail={detail} onBack={backFromDetail} />
          </LazyBoundary>
        ))}

      {view === "best" && (
        <LazyBoundary>
          <BestStocksView sectors={sectors} onSelect={openCompany} onGoPredictions={goPredictions} />
        </LazyBoundary>
      )}

      {view === "compare" && (
        <LazyBoundary>
          <CompareView companies={companies} onSelect={openCompany} refreshKey={refreshSeq} />
        </LazyBoundary>
      )}

      {view === "lab" && (
        <LazyBoundary>
          <CompounderLabView companies={companies} />
        </LazyBoundary>
      )}

      {view === "planner" && (
        <LazyBoundary>
          <PlannerView />
        </LazyBoundary>
      )}

      {view === "sankalp" && (
        <LazyBoundary>
          <SankalpView refreshKey={refreshSeq} />
        </LazyBoundary>
      )}

      {view === "portfolio" && (
        <LazyBoundary>
          <PortfolioView companies={companies} onSelect={openCompany} />
        </LazyBoundary>
      )}

      {view === "health" && (
        <LazyBoundary>
          <SystemHealthView onGo={go} />
        </LazyBoundary>
      )}
    </>
    ),
    [

      view, error, rows, loadingScreen, filters, sectors, matched, total, appliedSummary,
      dataVersion, selectedId, detail, loadingDetail, liveTicker, companies,
      researchStatus, researchToday, researchDays,
      watchTickers, watchFundIds, pendingFundId, askSeed, registryRequest, paperPrefill,

      openCompany, openResearchTicker, openScreenerRow, toggleWatch, toggleWatchFund, goPaperTrade,
      openFundFromWatchlist, goEngineRegistry, backFromDetail, openLiveStock,
      backFromLiveStock, refreshResearch, go, goPredictions,
    ],
  );

  return (
    <>
      <MemoAppShell
      view={view}
      onNavigate={go}
      onRefresh={() => {
        setRefreshSeq((n) => n + 1);
        setDataVersion((v) => v + 1);
      }}
      remountKey={STATEFUL_VIEWS.has(view) ? view : `${view}#${refreshSeq}`}
      companies={companies}
      onOpenCompany={openCompany}
      onOpenTicker={openResearchTicker}
      liveSync={liveSync}
      research={researchSummary}
      meta={liveMeta}
      matched={matched}
      total={total}
      onForceImport={forceImport}
      watchCount={watchTickers.size}
      announcementsToday={researchStatus?.announcementsToday ?? 0}
      dataVersion={dataVersion}
      currentDetailName={currentDetailName}
      canGoBack={navHistory.length > 0}
      onGoBack={goBack}
      backLabel={backLabel}
      onAskInEnglish={askInEnglish}
      >
        {viewNode}
      </MemoAppShell>
      {tourEligible && (
        <LazyBoundary>
          <FirstRunTour onGo={go} />
        </LazyBoundary>
      )}
    </>
  );
}
