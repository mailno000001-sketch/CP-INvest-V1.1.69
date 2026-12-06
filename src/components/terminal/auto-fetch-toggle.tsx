"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Zap, Loader2 } from "lucide-react";


const FETCH_EVENT = "cc-settings-changed";

interface AutoFetchSettingsPayload {
  autoFetch?: { enabled?: boolean } | null;
}

function broadcastChange(autoFetch?: boolean) {
  window.dispatchEvent(new CustomEvent(FETCH_EVENT, { detail: { autoFetch } }));
}

export function AutoFetchToggle() {
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [retrying, setRetrying] = React.useState(false);

  const readState = React.useCallback(() => {
    setRetrying(true);
    return fetch("/api/settings")
      .then((r) => r.json())
      .then((d: AutoFetchSettingsPayload) => {
        setEnabled(typeof d.autoFetch?.enabled === "boolean" ? d.autoFetch.enabled : null);
      })
      .catch(() => {
        setEnabled(null);
      })
      .finally(() => setRetrying(false));
  }, []);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d: AutoFetchSettingsPayload) => {
        if (alive) setEnabled(typeof d.autoFetch?.enabled === "boolean" ? d.autoFetch.enabled : null);
      })
      .catch(() => {
        if (alive) setEnabled(null);
      });
    const sync = (e: Event) => {
      const detail = (e as CustomEvent<{ autoFetch?: boolean }>).detail;
      if (typeof detail?.autoFetch === "boolean") setEnabled(detail.autoFetch);
    };
    window.addEventListener(FETCH_EVENT, sync);
    return () => {
      alive = false;
      window.removeEventListener(FETCH_EVENT, sync);
    };
  }, []);

  const flip = (next: boolean) => {
    if (busy || enabled === null) return;
    const prev = enabled;
    setEnabled(next);
    setBusy(true);
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoFetch: next }),
    })
      .then((r) => r.json())
      .then((d: AutoFetchSettingsPayload) => {
        if (typeof d.autoFetch?.enabled === "boolean") setEnabled(d.autoFetch.enabled);
        broadcastChange(d.autoFetch?.enabled);
      })
      .catch(() => setEnabled(prev))
      .finally(() => setBusy(false));
  };

  const on = enabled === true;
  const unknown = enabled === null;

  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={busy || retrying}
      onClick={() => (unknown ? void readState() : flip(!on))}
      aria-label={
        unknown
          ? "Auto-fetch status unknown — click to retry reading it"
          : on
            ? "Auto-fetch engines ON — click to pause all automatic fetching"
            : "Auto-fetch engines OFF — click to resume automatic fetching"
      }
      title={
        unknown
          ? "AUTO-FETCH status could not be read (the settings API did not answer). Click to RETRY — the switch never stays dead."
          : on
            ? "AUTO-FETCH ON — every scheduled engine runs (daily research 18:45, orders 09:30/19:30, IPO 20:00, funds 20:30, auto-import pilot). Click to pause ALL of them and fetch manually instead (token savings)."
            : "AUTO-FETCH OFF — no scheduled engine fetches anything. Manual buttons still work. Click to resume."
      }
      className={cn(
        "inline-flex h-10 shrink-0 items-center gap-2 rounded-md border px-2 font-mono text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        on
          ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
          : "border-amber-600/50 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300",
      )}
    >
      <Zap className={cn("h-4 w-4", on && "fill-current")} aria-hidden />
      {busy || retrying ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <span className="hidden sm:inline">{unknown ? "AUTO …" : on ? "AUTO ON" : "AUTO OFF"}</span>}
    </button>
  );
}
