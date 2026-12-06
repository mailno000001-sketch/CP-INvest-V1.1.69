"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { MotionConfig, motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { MotionView } from "./motion-bits";
import { BrandLogo } from "./brand-logo";
import { ExternalLinkHandler } from "./external-link-handler";
import {
  LineChart,
  GitCompare,
  FlaskConical,
  Sparkles,
  Briefcase,
  Sun,
  Moon,
  Monitor,
  Check,
  Trophy,
  Radio,
  CalendarClock,
  Calculator,
  Star,
  Megaphone,
  PackageCheck,
  LayoutDashboard,
  Zap,
  BrainCircuit,
  HeartPulse,
  Users,
  Beaker,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Search,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  X,
  ArrowUpRight,
  Rocket,
  PieChart,
  Flag,
  Building2,
  Coins,
  ArrowLeft,
} from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AlertsBell } from "./alerts-bell";
import { AutoFetchToggle } from "./auto-fetch-toggle";
import { SettingsButton } from "./settings-button";

export type View =
  | "overview"
  | "live"
  | "liveStock"
  | "research"
  | "events"
  | "orders"
  | "insider"
  | "ipo"
  | "corpIntel"
  | "funds"
  | "backtest"
  | "predictions"
  | "watch"
  | "screener"
  | "signals"
  | "detail"
  | "best"
  | "compare"
  | "lab"
  | "planner"
  | "sankalp"
  | "portfolio"
  | "paper"
  | "health";

export interface ShellCompanyLite {
  id: string;
  ticker: string;
  name: string;
  sector: string;
}

export interface ShellLiveSync {
  running: boolean;
  phase: string;
  done: number;
  total: number;
  current: string | null;
  retryAt: string | null;
  autoRun?: boolean;
  auto?: { enabled: boolean; mode: string; verifiedCount: number; universeTarget: number; remainingCandidates: number; nextCycleAt: string | null } | null;
}

export interface ShellResearchStatus {
  running: boolean;
  phase: string;
  universeCount: number;
  deepCount: number;
  changedToday: number;
  announcementsToday: number;
}

const MOBILE_VIEWS = new Set<View>([
  "overview",
  "signals",
  "health",
  "portfolio",
  "planner",
  "sankalp",
  "watch",
  "funds",
  "paper",
]);

const NAV_GROUPS: { label: string; items: { v: View; label: string; icon: React.ReactNode; hint: string }[] }[] = [
  {

    label: "Overview",
    items: [
      { v: "overview", label: "Overview", icon: <LayoutDashboard className="h-4 w-4" />, hint: "The whole program on one screen — the money, the performance, the market, what needs attention" },
    ],
  },
  {

    label: "My Terminal",
    items: [
      { v: "sankalp", label: "Sankalp", icon: <Flag className="h-4 w-4" />, hint: "Your goal, and this month's exact moves — which funds, which stocks, what to sell" },
      { v: "watch", label: "Watchlist", icon: <Star className="h-4 w-4" />, hint: "Your starred stocks and funds" },
      { v: "portfolio", label: "Portfolio", icon: <Briefcase className="h-4 w-4" />, hint: "Your holdings and buy reasons" },
      { v: "paper", label: "Paper Trading", icon: <Coins className="h-4 w-4" />, hint: "Practice with virtual money before real — the same FIFO ledger, tested strategies, zero risk" },
      { v: "research", label: "Daily Research", icon: <CalendarClock className="h-4 w-4" />, hint: "The daily 18:45 IST research pass" },
    ],
  },
  {
    label: "Market",
    items: [
      { v: "live", label: "Live Market", icon: <Radio className="h-4 w-4" />, hint: "All listed stocks with live prices" },
      { v: "events", label: "Events", icon: <Megaphone className="h-4 w-4" />, hint: "Announcements feed + corporate actions — one home for dated company events" },
    ],
  },
  {

    label: "Stocks",
    items: [
      { v: "screener", label: "Screener", icon: <LineChart className="h-4 w-4" />, hint: "Filter the whole market by numbers — with Ask-in-English and the Advanced rule builder as tabs" },
      { v: "signals", label: "Signals", icon: <Zap className="h-4 w-4" />, hint: "Every strategy's current reads in one place — swing levels, long-term scores with their why, and what needs review" },
      { v: "best", label: "Best Stocks", icon: <Trophy className="h-4 w-4" />, hint: "The engine's top picks per sector" },
      { v: "compare", label: "Compare", icon: <GitCompare className="h-4 w-4" />, hint: "Companies side by side" },
      { v: "lab", label: "Compounder Lab", icon: <FlaskConical className="h-4 w-4" />, hint: "What a stock could become in 10 years" },
      { v: "backtest", label: "Backtest Lab", icon: <Beaker className="h-4 w-4" />, hint: "Test strategies on past years" },
      { v: "predictions", label: "Predictions", icon: <BrainCircuit className="h-4 w-4" />, hint: "Every prediction measured against what actually happened — the ledger, the scoreboard, the honesty audits" },
    ],
  },
  {
    label: "Funds & Planning",
    items: [
      { v: "funds", label: "Mutual Funds", icon: <PieChart className="h-4 w-4" />, hint: "All funds, ranked, with predictions" },
      { v: "planner", label: "Planner", icon: <Calculator className="h-4 w-4" />, hint: "SIP, goal and growth calculators" },
    ],
  },
  {

    label: "Trackers",
    items: [
      { v: "orders", label: "Order Tracker", icon: <PackageCheck className="h-4 w-4" />, hint: "Big orders won by companies (2024–2026 history + live flow)" },
      { v: "insider", label: "Insider Trades", icon: <Users className="h-4 w-4" />, hint: "Promoter and insider buying/selling" },
      { v: "corpIntel", label: "Corporate Intel", icon: <Building2 className="h-4 w-4" />, hint: "Segment results, capex, subsidiaries, deal registers, rating actions + the market-wide F&O positioning reads" },
      { v: "ipo", label: "IPO Tracker", icon: <Rocket className="h-4 w-4" />, hint: "New IPOs from announcement to listing" },
    ],
  },
  {

    label: "System",
    items: [
      { v: "health", label: "System Health", icon: <HeartPulse className="h-4 w-4" />, hint: "Every source's runtime health, what was verified, what failed, what the self-heal engine did" },
    ],
  },
];

const VIEW_LABEL: Partial<Record<View, string>> = Object.fromEntries(
  NAV_GROUPS.flatMap((g) => g.items.map((it) => [it.v, it.label] as const)),
);

export function viewLabel(v: View): string {
  if (v === "detail") return "Company Dossier";
  if (v === "liveStock") return "Live Stock";
  return VIEW_LABEL[v] ?? v;
}

function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);

  const current = mounted ? (theme ?? "system") : "system";
  const dark = !mounted || resolvedTheme !== "light";
  const options: Array<{
    value: "system" | "light" | "dark";
    label: string;
    hint: string;
    icon: React.ReactNode;
  }> = [
    { value: "system", label: "System", hint: "Match my computer's setting", icon: <Monitor className="h-4 w-4" /> },
    { value: "light", label: "Light", hint: "Always light", icon: <Sun className="h-4 w-4" /> },
    { value: "dark", label: "Dark", hint: "Always dark", icon: <Moon className="h-4 w-4" /> },
  ];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Theme: ${current === "system" ? `System (${dark ? "dark" : "light"} right now)` : current}. Change theme`}
          title={`Theme: ${current === "system" ? "System — follows your computer" : current}. Click to change`}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {mounted && current === "system" ? (
            <Monitor className="h-4 w-4" />
          ) : mounted && !dark ? (

            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-64 border-term-border bg-term-surface p-2 text-term-fg">
        <p className="px-2 pb-2 pt-1 text-13 font-semibold">Appearance</p>
        {options.map((o) => (
          <DropdownMenuItem
            key={o.value}
            onSelect={() => setTheme(o.value)}
            className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-2 focus:bg-term-inset/70"
          >
            <span className="mt-1 shrink-0 text-term-subtle">{o.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-13 font-medium leading-tight">{o.label}</span>
              <span className="block text-12 leading-tight text-term-faint">{o.hint}</span>
            </span>
            {mounted && current === o.value && <Check className="mt-1 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-label="Selected" />}
          </DropdownMenuItem>
        ))}
        <p className="px-2 pb-1 pt-2 text-12 leading-snug text-term-faint">
          System follows your computer&apos;s light/dark setting and changes with it automatically.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SyncDot({
  liveSync,
  research,
  meta,
  matched,
  total,
  onForceImport,
}: {
  liveSync: ShellLiveSync;
  research: ShellResearchStatus;
  meta: { latestFy: string | null; liveImported: boolean; liveCompanies: number; asOf: string | null } | null;
  matched: number;
  total: number;
  onForceImport: () => void;
}) {
  const running = liveSync.running;
  const rateLimited = running && liveSync.phase === "ratelimited";
  const auto = liveSync.auto;
  const autoActive = Boolean(auto?.enabled && (auto.remainingCandidates > 0 || auto.mode !== "idle"));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="Data refresh status"
          title="Data refresh — what is fresh, what runs automatically"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface transition-colors hover:border-term-border-strong focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="relative flex h-2 w-2">
            <span
              className={cn(
                "absolute inline-flex h-full w-full rounded-full opacity-60",
                rateLimited ? "bg-amber-500" : running ? "animate-ping bg-emerald-500" : "bg-emerald-500 opacity-0",
              )}
              aria-hidden
            />
            <span
              className={cn(
                "relative inline-flex h-2 w-2 rounded-full",
                rateLimited ? "bg-amber-500" : "bg-emerald-500",
                running && "animate-pulse",
              )}
            />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-80 border-term-border bg-term-surface p-0 text-term-fg sm:w-88">
        <div className="flex items-center gap-2 border-b border-term-border px-4 py-3">
          <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
          <span className="text-13 font-semibold">Data refresh</span>
          <span className="ml-auto rounded-md border border-term-border px-2 py-1 text-12 font-semibold text-term-subtle">
            {running ? (rateLimited ? "Cooling down" : "Refreshing…") : liveSync.phase === "halted" ? "Stopped" : autoActive ? "Auto pilot" : "Up to date"}
          </span>
        </div>
        <div className="space-y-2 px-4 py-4">
          <div className="flex items-baseline justify-between gap-3 break-words">
            <span className="shrink-0 text-12 font-medium uppercase tracking-wider text-term-faint">Live prices</span>
            <span className="break-words text-right text-13 font-medium leading-snug text-term-fg">
              {running
                ? rateLimited
                  ? `waiting ${liveSync.retryAt ? `until ${new Date(liveSync.retryAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : "a moment"} · ${liveSync.done}/${liveSync.total} done`
                  : `${liveSync.autoRun ? "auto-importing" : "importing"} ${liveSync.done}/${liveSync.total}${liveSync.current ? ` · ${liveSync.current}` : ""}`
                : liveSync.phase === "halted"
                  ? `stopped at ${liveSync.done}/${liveSync.total} — the auto-fetch switch was turned off (manual refresh still works)`
                  : meta?.liveImported
                    ? `imported through FY ${meta.latestFy ?? "?"} · ${meta.liveCompanies.toLocaleString("en-IN")} companies`
                    : "from Yahoo, on demand"}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-3 break-words">
            <span className="shrink-0 text-12 font-medium uppercase tracking-wider text-term-faint">Daily research pass</span>
            <span className="break-words text-right text-13 font-medium leading-snug text-term-fg">
              {research.running
                ? `running — ${research.phase}…`
                : research.universeCount > 0
                  ? `${research.deepCount.toLocaleString("en-IN")} of ${research.universeCount.toLocaleString("en-IN")} fully researched · runs 18:45 IST daily`
                  : "arming…"}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-3 break-words">
            <span className="shrink-0 text-12 font-medium uppercase tracking-wider text-term-faint">Companies tracked</span>
            <span className="break-words text-right text-13 font-medium leading-snug text-term-fg">
              {total.toLocaleString("en-IN")} in the research base · {matched.toLocaleString("en-IN")} match your filters
            </span>
          </div>
          <p className="border-t border-term-border pt-3 text-12 leading-relaxed text-term-faint">
            Auto-fetch keeps everything current by default — one continuous sweep reads the whole market, then deep research,
            trackers and alerts follow automatically. Switch it off any time from the ⚡ chip (manual buttons always work).
          </p>
          {!running && (
            <button
              type="button"
              onClick={onForceImport}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              title="Refresh every company's live financials from the source sites right now. The daily engine already keeps everything current — this is a manual override."
            >
              <RefreshCw className="h-4 w-4" /> Refresh all financials now
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function GlobalSearch({
  companies,
  onOpenCompany,
  onAsk,
}: {
  companies: ShellCompanyLite[];
  onOpenCompany: (id: string) => void;
  onAsk: () => void;
}) {
  const [q, setQ] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);

  const results = React.useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t.length < 2) return [];
    const starts: ShellCompanyLite[] = [];
    const contains: ShellCompanyLite[] = [];
    for (const c of companies) {
      const tick = c.ticker.toLowerCase();
      const name = c.name.toLowerCase();
      if (tick.startsWith(t) || name.startsWith(t)) starts.push(c);
      else if (tick.includes(t) || name.includes(t)) contains.push(c);
      if (starts.length >= 8) break;
    }
    return [...starts, ...contains].slice(0, 8);
  }, [q, companies]);

  React.useEffect(() => setActive(0), [q]);

  const pick = (c: ShellCompanyLite) => {
    setOpen(false);
    setQ("");
    onOpenCompany(c.id);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();

      const it = results[active];
      if (it) pick(it);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div
      ref={boxRef}
      className="relative min-w-0 flex-1 sm:max-w-xs lg:max-w-sm"
      onBlur={(e) => {
        if (!boxRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-term-faint" />
        <input
          id="cc-global-search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => q.trim().length >= 2 && setOpen(true)}
          onKeyDown={onKey}
          placeholder="Search any company…"
          aria-label="Global company search"
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? "global-search-results" : undefined}
          className="h-10 w-full rounded-md border border-input bg-term-surface pl-9 pr-9 text-13 text-term-fg placeholder:text-term-faint transition-colors focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQ("");
              setOpen(false);
            }}
            className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-term-faint hover:text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      {open && results.length > 0 && (
        <div
          id="global-search-results"
          role="listbox"
          className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-md border border-term-border bg-term-surface shadow-lg"
        >
          <ul className="max-h-80 overflow-y-auto scrollbar">
            {results.map((c, i) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(c)}
                  className={cn(
                    "flex w-full items-baseline gap-2 rounded-md px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                    i === active ? "bg-term-inset" : "hover:bg-term-inset/60",
                  )}
                >
                  <span className="font-mono text-13 font-semibold text-teal-700 dark:text-teal-300">{c.ticker}</span>
                  <span className="min-w-0 flex-1 truncate text-13 text-term-fg">{c.name}</span>
                  <span className="hidden shrink-0 text-12 text-term-faint sm:inline">{c.sector}</span>
                  <ArrowUpRight className="h-3 w-3 shrink-0 text-term-faint" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onAsk();
            }}
            className="flex w-full items-center gap-2 rounded-md border-t border-teal-500/30 bg-teal-500/5 px-3 py-3 text-left text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/15 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 dark:text-teal-300"
            title="Natural-language screener — ask in English"
          >
            <Sparkles className="h-4 w-4 shrink-0" /> Ask in English — describe what you want
            <span className="ml-auto rounded-md border border-teal-500/40 px-2 py-1 text-11 font-semibold tracking-wider text-teal-700 dark:text-teal-300">Action</span>
          </button>
        </div>
      )}
    </div>
  );
}

function NavList({
  view,
  onNavigate,
  collapsed,
  counts,
  idPrefix = "nav",
}: {
  view: View;
  onNavigate: (v: View) => void;
  collapsed: boolean;
  counts: { watch: number; announcements: number };

  idPrefix?: string;
}) {
  return (
    <nav aria-label="Terminal views" className="min-h-0 flex-1 overflow-y-auto scrollbar px-2 py-2">
      {NAV_GROUPS.map((g, gi) => (
        <div
          key={g.label}

          className={gi > 0 ? "mt-3 border-t border-term-border/60 pt-3" : undefined}
        >
          {collapsed ? (
            <div className="mx-auto my-2 h-px w-6 bg-term-border" aria-hidden />
          ) : (
            <p
              className={cn(

                "px-3 pt-2 pb-2 text-11 leading-none font-semibold uppercase tracking-wider text-term-faint",
              )}
            >
              {g.label}
            </p>
          )}
          <ul className="space-y-1">
            {g.items.map((it) => {
              const active = view === it.v || (view === "detail" && it.v === "screener") || (view === "liveStock" && it.v === "live");
              const badge =
                it.v === "watch"
                  ? counts.watch > 0
                    ? counts.watch
                    : 0
                  : it.v === "events"
                    ? counts.announcements > 0
                      ? counts.announcements
                      : 0
                    : 0;
              return (
                <li key={it.v}>
                  <button
                    type="button"
                    onClick={() => onNavigate(it.v)}
                    aria-current={active ? "page" : undefined}
                    title={collapsed || !active ? `${it.label} — ${it.hint}` : it.hint}
                    className={cn(

                      "relative flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9",
                      active
                        ? "bg-teal-500/15 font-semibold text-teal-700 shadow-xs dark:text-teal-300"
                        : "font-medium text-term-subtle hover:bg-term-inset/60 hover:text-term-fg",
                      collapsed && "justify-center px-0",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId={`${idPrefix}-active-bar`}
                        transition={{ duration: 0.15, ease: [0.25, 0.46, 0.45, 0.94] }}
                        className="absolute left-0 top-2 bottom-2 w-0.5 rounded-full bg-teal-600 dark:bg-teal-400"
                        aria-hidden
                      />
                    )}
                    <span className={cn("shrink-0", active ? "text-teal-700 dark:text-teal-300" : "text-term-faint")}>{it.icon}</span>
                    {!collapsed && <span className="min-w-0 flex-1 truncate text-13">{it.label}</span>}
                    {!collapsed && badge > 0 && (
                      <span
                        className={cn(
                          "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-11 font-bold leading-none",
                          it.v === "watch"
                            ? "bg-amber-500/20 text-amber-700 dark:bg-amber-500/25 dark:text-amber-300"
                            : "bg-teal-500/20 text-teal-700 dark:bg-teal-500/25 dark:text-teal-300",
                        )}
                        title={`${badge} ${it.v === "watch" ? "watched companies" : "announcements from today's pass"}`}
                      >
                        {badge > 99 ? "99+" : badge}
                      </span>
                    )}
                    {collapsed && badge > 0 && (
                      <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function AppShell({
  view,
  onNavigate,
  companies,
  onOpenCompany,
  onOpenTicker,
  liveSync,
  research,
  meta,
  matched,
  total,
  onForceImport,
  watchCount,
  announcementsToday,
  dataVersion,
  currentDetailName,
  canGoBack,
  onGoBack,
  backLabel,
  onAskInEnglish,
  onRefresh,
  remountKey,
  children,
}: {
  view: View;
  onNavigate: (v: View) => void;
  companies: ShellCompanyLite[];
  onOpenCompany: (id: string) => void;
  onOpenTicker: (ticker: string) => void;
  liveSync: ShellLiveSync;
  research: ShellResearchStatus;
  meta: { latestFy: string | null; liveImported: boolean; liveCompanies: number; asOf: string | null } | null;
  matched: number;
  total: number;
  onForceImport: () => void;
  watchCount: number;
  announcementsToday: number;
  dataVersion: number;

  currentDetailName: string | null;

  canGoBack: boolean;
  onGoBack: () => void;
  backLabel: string | null;

  onAskInEnglish?: () => void;
  onRefresh?: () => void;
  remountKey?: string;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [refreshSpin, setRefreshSpin] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [footerOpen, setFooterOpen] = React.useState(false);
  const headerRef = React.useRef<HTMLElement>(null);

  const mobileOk = MOBILE_VIEWS.has(view);

  React.useEffect(() => {
    try {
      const v = window.localStorage.getItem("cc-sidebar-collapsed");
      if (v === "1") setCollapsed(true);
    } catch {
    }
  }, []);
  const toggleCollapsed = () => {

    const next = !collapsed;
    try {
      window.localStorage.setItem("cc-sidebar-collapsed", next ? "1" : "0");
    } catch {
    }
    setCollapsed(next);
  };

  React.useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const apply = () =>
      document.documentElement.style.setProperty("--hdr-h", `${Math.round(el.getBoundingClientRect().height) + 1}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        const inp = document.getElementById("cc-global-search");
        if (inp instanceof HTMLInputElement) {
          inp.focus();
          inp.select();
        }
      }
      if (e.altKey && e.key === "ArrowLeft" && canGoBack) {
        e.preventDefault();
        onGoBack();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canGoBack, onGoBack]);

  const navigate = (v: View) => {
    setMobileOpen(false);
    onNavigate(v);
  };

  return (
    <>
    <ExternalLinkHandler />
    <div
      className={cn(
        "flex min-h-screen flex-col items-center justify-center bg-term-bg px-6 text-center text-term-fg md:hidden",
        mobileOk && "hidden",
      )}
    >
      <BrandLogo
        className="h-14 w-14 rounded-xl border border-teal-500/40 bg-teal-500/10"
        imgClassName="h-10 w-10"
        alt="CP INvest — this screen needs a bigger window"
      />
      <h1 className="mt-4 text-lg font-bold tracking-tight">This screen needs a bigger window</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-term-muted">
        The dense research tables, dossiers and charts need a screen width of <span className="font-semibold text-term-fg">768px or more</span> —
        but the money views work right here on your phone:
      </p>
      <div className="mt-4 grid w-full max-w-sm grid-cols-2 gap-3">
        {NAV_GROUPS.flatMap((g) => g.items)
          .filter((it) => MOBILE_VIEWS.has(it.v))
          .map((it) => (
            <button
              key={it.v}
              type="button"
              onClick={() => onNavigate(it.v)}
              className="flex min-h-11 items-center gap-3 rounded-lg border border-term-border bg-term-surface px-3 py-3 text-left text-13 font-medium text-term-fg transition-colors hover:border-teal-500/50 hover:bg-teal-500/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="shrink-0 text-term-faint">{it.icon}</span>
              <span className="truncate">{it.label}</span>
            </button>
          ))}
      </div>
              <p className="mt-4 text-xs text-term-faint">Open this page on your computer or tablet for the full terminal.</p>
    </div>

    <MotionConfig reducedMotion="user">
    <div className={cn("min-h-screen flex-col bg-term-bg text-term-fg md:flex", mobileOk ? "flex" : "hidden")}>
      <button
        type="button"
        onClick={() => {
          const m = document.getElementById("cc-main");
          if (m) {
            m.focus();
            m.scrollIntoView({ block: "start" });
          }
        }}
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[60] focus:rounded-md focus:border focus:border-teal-600 focus:bg-term-surface focus:px-3 focus:py-2 focus:text-13 focus:font-semibold focus:text-teal-700 focus:ring-3 focus:ring-ring/50 dark:focus:text-teal-300"
      >
        Skip to content
      </button>
      <div className="flex min-h-0 flex-1 items-stretch">
        <aside
          className={cn(

            "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-term-border bg-term-surface/60 transition-[width] duration-150 lg:flex",
            collapsed ? "w-16" : "w-56",
          )}
        >
          <div className={cn("flex items-center gap-3 border-b border-term-border px-3 py-3", collapsed && "justify-center px-0")}>
            <button
              type="button"
              onClick={() => navigate("live")}
              className={cn("flex items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", collapsed && "w-8 justify-center")}
              aria-label="CP INvest — home"
              title="CP INvest"
            >
              <BrandLogo className="h-8 w-8 rounded-lg" imgClassName="h-7 w-7" />
              {!collapsed && (
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold leading-tight tracking-tight text-term-fg">CP INvest</span>
                  <span className="block text-11 leading-none text-term-faint">NSE · BSE research</span>
                </span>
              )}
            </button>
          </div>
          <NavList view={view} onNavigate={navigate} collapsed={collapsed} counts={{ watch: watchCount, announcements: announcementsToday }} idPrefix="nav-desk" />
          <div className="border-t border-term-border px-2 py-2">
            <button
              type="button"
              onClick={toggleCollapsed}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-term-border bg-term-surface text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand (show labels)" : "Collapse (icons only)"}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              {!collapsed && <span>Collapse</span>}
            </button>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header
            ref={headerRef}
            className="sticky top-0 z-40 border-b border-term-border bg-term-bg/90 backdrop-blur-md"
          >
            <div className="flex items-center gap-2 px-4 py-3 sm:gap-3">
              <button
                type="button"
                onClick={() => onGoBack()}
                disabled={!canGoBack}
                aria-label={backLabel ? `Back to ${backLabel}` : "Back"}
                title={backLabel ? `Back to ${backLabel} (Alt+←)` : "Back — nothing earlier in this session yet (Alt+←)"}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRefreshSpin(true);
                  window.setTimeout(() => setRefreshSpin(false), 700);
                  if (onRefresh) onRefresh();
                }}
                aria-label="Refresh this page"
                title="Refresh — reloads this page's data now (every page has one)"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
              >
                <RefreshCw className={cn("h-4 w-4", refreshSpin ? "animate-spin" : undefined)} />
              </button>
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden"
                aria-label="Open navigation menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => navigate("live")}
                className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:hidden"
                aria-label="CP INvest — home"
              >
                <BrandLogo className="h-8 w-8 rounded-lg" imgClassName="h-7 w-7" priority />
                <span className="hidden text-sm font-bold tracking-tight text-term-fg sm:inline">CP INvest</span>
              </button>
              {currentDetailName && (
                <span className="hidden max-w-40 items-center gap-2 truncate rounded-md border border-term-border-strong bg-term-surface px-2 py-1 text-12 text-term-muted lg:inline-flex">
                  <TrendingUp className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
                  {currentDetailName}
                </span>
              )}
              <GlobalSearch companies={companies} onOpenCompany={onOpenCompany} onAsk={() => (onAskInEnglish ? onAskInEnglish() : navigate("screener"))} />
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <AutoFetchToggle />
                <SyncDot liveSync={liveSync} research={research} meta={meta} matched={matched} total={total} onForceImport={onForceImport} />
                <AlertsBell onOpenTicker={onOpenTicker} dataVersion={dataVersion} />
                <ThemeToggle />
                <SettingsButton />
              </div>
            </div>
          </header>

          <main id="cc-main" tabIndex={-1} className="mx-auto w-full max-w-[var(--content-max)] flex-1 px-4 py-6 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-6">
            <MotionView viewKey={remountKey ?? view}>{children}</MotionView>
          </main>

          <footer className="mt-auto border-t border-term-border bg-term-bg pb-[env(safe-area-inset-bottom)]">
            <div className="mx-auto max-w-[var(--content-max)] px-4 py-4 sm:px-6">
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-12 leading-relaxed text-term-faint">
                <span className="font-semibold text-term-subtle">Research tool, not advice — no buy/sell signals, no F&O.</span>
                <span>Every number comes from real sources and is stored locally on this computer; missing data is never fabricated.</span>
                <button
                  type="button"
                  onClick={() => setFooterOpen((v) => !v)}
                  aria-expanded={footerOpen}
                  className="font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                >
                  {footerOpen ? "Hide details" : "How this terminal works →"}
                </button>
              </p>
              {footerOpen && (
                <div className="mt-3 space-y-2">
                  <p className="text-13 leading-relaxed text-term-faint">
                    This terminal exists to help you think in the Defensive Strength tradition and in Saurabh
                    Mukherjea's Coffee Can Investing style (from his book) — it never
                    flashes buy or sell signals. <span className="text-term-subtle">Data:</span> the DAILY RESEARCH
                    ENGINE reads every listed NSE + BSE company (~6,500) from the source sites once a day
                    (18:45 IST), detects what changed and stores ONLY research results. EVERY listed company
                    is deep-researched — statements imported, engine dossier computed and SAVED locally
                    (scores, gates, verdicts), refreshed only when fundamentals actually move (delta-driven —
                    a ~100× traffic cut vs full re-imports); new IPOs are deep-researched the day they list.
                    Live prices from tickertape/Yahoo; provenance per company in every dossier. Intrinsic
                    values, DCF outputs and lab scenarios are documented estimates — stress-test them and
                    verify against exchange filings before acting. Portfolios are never auto-sold; thesis
                    reviews judge fundamentals, not quotes. Missing data is never fabricated.
                  </p>
                  <p className="font-mono text-12 text-term-faint">
                    CP INvest · DAILY RESEARCH ENGINE: whole-universe daily read → change detection →
                    research results only (screener.in + Yahoo sources) · DEEP RESEARCH FOR EVERY LISTED COMPANY:
                    batched rollout + IPO auto-research + saved deep snapshots (deepJson) refreshed on deltas ·
                    engine: pure TypeScript, formulas auditable in the methodology panel · 226 engines (app-wide formula audit with 1,732 known-answer checks + 1–12 month forward prediction + risk & technical analytics + technical analysis + planner + data verification (crosscheck before implement) + all-holdings fund projection 5–50Y + self-heal (problems auto-repaired, changes logged) + data rebuild) · insider /
                    corporate-action / alerts / score-history / delta-sync / IPO / mutual-fund trackers + backtest +
                    Groww + AI deep-research + Zerodha import · settings: your own AI key · auto-fetch master switch
                  </p>
                </div>
              )}
            </div>
          </footer>
        </div>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" aria-describedby={undefined} className="w-56 border-term-border bg-term-bg p-0 text-term-fg">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex items-center gap-3 border-b border-term-border px-3 py-3">
            <BrandLogo className="h-8 w-8 rounded-lg" imgClassName="h-7 w-7" />
            <span>
              <span className="block text-sm font-bold tracking-tight text-term-fg">CP INvest</span>
              <span className="block text-11 text-term-faint">NSE · BSE long-term research</span>
            </span>
          </div>
          <NavList view={view} onNavigate={navigate} collapsed={false} counts={{ watch: watchCount, announcements: announcementsToday }} idPrefix="nav-sheet" />
          <p className="border-t border-term-border px-4 py-3 text-12 leading-snug text-term-faint">
            Research tool, not advice · data never fabricated
          </p>
        </SheetContent>
      </Sheet>
    </div>
    </MotionConfig>
    </>
  );
}
