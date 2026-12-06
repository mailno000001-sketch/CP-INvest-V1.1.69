"use client";

import * as React from "react";
import { fmtSweep } from "./ui-bits";
import { cn } from "@/lib/utils";
import { Bell, BellRing, CheckCheck, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

interface AlertItem {
  id: string;
  key: string;
  ticker: string | null;
  severity: "INFO" | "WATCH" | "URGENT" | string;
  title: string;
  detail: string;
  dateKey: string;
  createdAt: string;
  readAt: string | null;
}

interface AlertsResponse {
  alerts?: AlertItem[];
  unread?: number;
  counts?: { INFO?: number; WATCH?: number; URGENT?: number };
  watchedCount?: number;
  evaluatedAt?: string | null;
  evalStale?: boolean;
}

const SEV_TONE: Record<string, string> = {
  URGENT: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  INFO: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
};

const SEV_DOT: Record<string, string> = {
  URGENT: "bg-rose-500",
  WATCH: "bg-amber-500",
  INFO: "bg-teal-500",
};

const SEV_LABEL: Record<string, string> = {
  URGENT: "Urgent",
  WATCH: "Watch",
  INFO: "Info",
};

export function AlertsBell({
  onOpenTicker,
  dataVersion,
}: {
  onOpenTicker: (ticker: string) => void;

  dataVersion: number;
}) {
  const [data, setData] = React.useState<AlertsResponse | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [permissionAsked, setPermissionAsked] = React.useState(false);

  const knownIds = React.useRef<Set<string> | null>(null);

  const notifiedIds = React.useRef<Set<string>>(new Set());

  const pollReqRef = React.useRef(0);

  const poll = React.useCallback(() => {
    const reqId = ++pollReqRef.current;
    fetch("/api/alerts")
      .then((r) => r.json())
      .then((d: AlertsResponse) => {
        if (reqId !== pollReqRef.current) return;
        setData(d);
        setLoadFailed(false);
        const alerts = d.alerts ?? [];

        if (knownIds.current === null) {
          knownIds.current = new Set(alerts.map((a) => a.id));
          return;
        }

        if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          for (const a of alerts) {
            if (a.severity === "URGENT" && !knownIds.current.has(a.id) && !notifiedIds.current.has(a.id)) {
              notifiedIds.current.add(a.id);
              try {
                new Notification(a.title, { body: a.detail.slice(0, 160), tag: a.key });
              } catch {
              }
            }
          }
        }
        for (const a of alerts) knownIds.current.add(a.id);
      })
      .catch(() => {
        setLoadFailed(true);
      });
  }, []);

  React.useEffect(() => {
    void poll();
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") void poll();
    }, 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [poll, dataVersion]);

  const unread = data?.unread ?? 0;
  const counts = data?.counts ?? {};

  const onBellClick = () => {

    if (!permissionAsked && typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      setPermissionAsked(true);
      try {
        void Notification.requestPermission();
      } catch {
      }
    }
    void poll();
  };

  const markAllRead = () => {
    fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    })
      .then(() => poll())
      .catch(() => {});
  };

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) onBellClick(); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Alerts — ${unread} unread`}
          className={cn(
            "relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300",
            unread > 0 && "border-rose-500/50 text-rose-700 dark:text-rose-300",
          )}
          title="Alerts — the bell watches your watchlist stocks and tells you when something notable happens (notices, never advice)"
        >
          {unread > 0 ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
          {unread > 0 && (
            <span
              className="absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-term-bg bg-destructive px-1 font-mono text-11 font-bold leading-none text-destructive-foreground"
              aria-hidden
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} className="w-88 max-w-[calc(100vw-2rem)] border-term-border bg-term-surface p-0 text-term-fg sm:w-96">
        <div className="flex items-center gap-2 border-b border-term-border px-4 py-3">
          <Bell className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
          <span className="text-13 font-semibold text-term-fg">Alerts</span>
          <span className="font-mono text-12 text-term-faint">{data?.watchedCount ?? 0} watched</span>
          <button
            type="button"
            onClick={markAllRead}
            disabled={unread === 0}
            className="ml-auto inline-flex h-8 items-center gap-1 rounded-md border border-term-border-strong px-2 text-12 font-semibold text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:text-teal-300"
            title="Mark every alert as read"
          >
            <CheckCheck className="h-3 w-3" /> Mark all read
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close alerts"
            title="Close"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-term-border bg-term-surface text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {(counts.URGENT ?? 0) + (counts.WATCH ?? 0) + (counts.INFO ?? 0) > 0 && (
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            {(["URGENT", "WATCH", "INFO"] as const).map((sev) => (
              <span
                key={sev}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12 font-semibold",
                  SEV_TONE[sev],
                )}
              >
                <span className={cn("h-2 w-2 rounded-full", SEV_DOT[sev])} aria-hidden />
                {SEV_LABEL[sev]} {counts[sev] ?? 0}
              </span>
            ))}
          </div>
        )}
        {data == null && loadFailed ? (
          <div className="px-4 py-6 text-center text-13 text-rose-600 dark:text-rose-400">Could not read alerts — tap the bell to retry.</div>
        ) : data == null ? (
          <div className="px-3 pb-3 pt-1 text-13 text-term-faint">Reading alerts…</div>
        ) : (data.alerts ?? []).length === 0 ? (
          <div className="px-3 pb-4 pt-2">
            <p className="text-13 leading-relaxed text-term-fg">No alerts right now — everything looks quiet.</p>
            <button
              type="button"
              onClick={() => void poll()}
              className="mt-2 inline-flex h-9 items-center rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
            >
              Check again
            </button>
            <details className="mt-2">
              <summary className="cursor-pointer rounded-md text-12 font-medium text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">What does this bell watch?</summary>
              <p className="mt-2 text-12 leading-relaxed text-term-faint">
                It keeps an eye on your watchlist stocks: a very big order win (urgent), the price near its 52-week
                low, a big drop in the quality score, a steep 30-day fall, or the price at a 52-week high (just
                information). The watchlist is checked every day at 18:45 IST — and again when you open this bell if
                the last check is more than 5 minutes old. Alerts are notices to look at, never buy or sell advice.
              </p>
            </details>
          </div>
        ) : (
          <ul className="max-h-96 divide-y divide-term-border/60 overflow-y-auto scrollbar">
            {(data.alerts ?? []).map((a) => (
              <li key={a.id} className={cn("px-3 py-2 transition-colors hover:bg-term-inset/40", a.readAt && "opacity-60")}>
                <div className="flex items-center gap-2">
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", SEV_DOT[a.severity] ?? "bg-term-border-strong")} aria-hidden />
                  <span className="text-12 font-semibold text-term-faint">{SEV_LABEL[a.severity] ?? a.severity}</span>
                  {a.ticker ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenTicker(a.ticker as string);
                      }}
                      className="rounded-md font-mono text-12 font-semibold text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                      title={`Open ${a.ticker} dossier`}
                    >
                      {a.ticker}
                    </button>
                  ) : null}
                  <span className="ml-auto font-mono text-12 text-term-faint">{a.dateKey}</span>
                </div>
                <p className="mt-1 text-xs font-medium text-term-fg">{a.title}</p>
                <p className="mt-1 line-clamp-2 text-12 leading-relaxed text-term-faint">{a.detail}</p>
              </li>
            ))}
          </ul>
        )}
        <div className="border-t border-term-border px-3 py-2">
          <p className="text-12 leading-snug text-term-faint">
            Alerts are notices to look at — never buy or sell advice. Desktop notifications switch on after your
            first click on the bell (the app will ask for permission).
          </p>
          {data?.evaluatedAt && (
            <p className="mt-1 text-12 leading-snug text-term-faint" title="When the watchlist was last checked">
              Watchlist last checked {fmtSweep(data.evaluatedAt, "")}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
