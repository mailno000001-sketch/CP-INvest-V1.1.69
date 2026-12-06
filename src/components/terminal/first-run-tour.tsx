"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ArrowLeft, ArrowRight, X } from "lucide-react";
import type { View } from "./app-shell";
import { BrandLogo } from "./brand-logo";

const TOUR_MIRROR_KEY = "cc-tour-completed";
const TOUR_REPLAY_EVENT = "cc-tour-replay";
const RETRY_DELAY_MS = 250;
const RETRY_LIMIT = 10;
const SPOT_PAD = 6;

interface SpotRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TourStepSpec {
  title: string;
  body: string;
  view: View | null;
  target: () => HTMLElement | null;
}

function findWatchlistNavButton(): HTMLElement | null {
  const buttons = Array.from(document.querySelectorAll<HTMLElement>("aside nav button"));
  const byText = buttons.find((b) => (b.textContent ?? "").includes("Watchlist"));
  if (byText) return byText;
  const current = buttons.find((b) => b.getAttribute("aria-current") === "page");
  if (current) return current;
  return document.querySelector<HTMLElement>("aside");
}

function findSettingsButton(): HTMLElement | null {
  return document.querySelector<HTMLElement>('button[aria-label="Open settings"]');
}

function findMainRegion(): HTMLElement | null {
  return document.getElementById("cc-main");
}

function findReportsButton(): HTMLElement | null {
  const scope = document.getElementById("cc-main") ?? document.body;
  const buttons = Array.from(scope.querySelectorAll<HTMLElement>("button"));
  return buttons.find((b) => (b.textContent ?? "").trim().includes("Reports")) ?? scope;
}

const STEPS: TourStepSpec[] = [
  {
    title: "Welcome to CP INvest",
    body:
      "This is an Indian equity research terminal — every number comes from public sources and stays on this computer. The tour takes 5 steps; press Escape any time to leave it.",
    view: null,
    target: () => null,
  },
  {
    title: "Watchlist",
    body:
      "Saved companies live here — star any company and the evening research pass refreshes it. PDF reports are generated from this list.",
    view: "watch",
    target: findWatchlistNavButton,
  },
  {
    title: "Fetch all data",
    body:
      "All data is local-first: nothing is fetched until you ask. Settings → FETCH ALL DATA fills the terminal from public sources; until then every view shows an honest empty state.",
    view: null,
    target: findSettingsButton,
  },
  {
    title: "Stock card + rules",
    body: "Once data is fetched, every company row opens a dossier with the Stock card and the Investor rules panels.",
    view: "screener",
    target: findMainRegion,
  },
  {
    title: "Reports + export",
    body: "PDF reports and CSV/Excel export live here — one dated research report per watched company, plus table exports.",
    view: "watch",
    target: findReportsButton,
  },
];

function rectOf(el: HTMLElement): SpotRect {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

export function FirstRunTour({ onGo }: { onGo: (v: View) => void }) {
  const [phase, setPhase] = React.useState<"checking" | "active" | "done">("checking");
  const [step, setStep] = React.useState(0);
  const [spot, setSpot] = React.useState<{ el: HTMLElement; rect: SpotRect } | null>(null);
  const cardRef = React.useRef<HTMLDivElement | null>(null);
  const onGoRef = React.useRef(onGo);

  React.useEffect(() => {
    onGoRef.current = onGo;
  }, [onGo]);

  React.useEffect(() => {
    let alive = true;
    let mirrorDone = false;
    try {
      mirrorDone = window.localStorage.getItem(TOUR_MIRROR_KEY) === "1";
    } catch {
      mirrorDone = false;
    }
    if (mirrorDone) {
      setPhase("done");
      return () => {
        alive = false;
      };
    }
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { tour?: { completedAt: string | null } }) => {
        if (!alive) return;
        setPhase(d.tour?.completedAt != null ? "done" : "active");
      })
      .catch(() => {
        if (alive) setPhase("active");
      });
    return () => {
      alive = false;
    };
  }, []);

  React.useEffect(() => {
    const onReplay = () => {
      try {
        window.localStorage.removeItem(TOUR_MIRROR_KEY);
      } catch {
      }
      setStep(0);
      setSpot(null);
      setPhase("active");
    };
    window.addEventListener(TOUR_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(TOUR_REPLAY_EVENT, onReplay);
  }, []);

  React.useEffect(() => {
    if (phase !== "active") return;
    const spec = STEPS[step];
    if (spec.view != null) onGoRef.current(spec.view);
    let attempts = 0;
    let alive = true;
    let timer: number | null = null;
    const attempt = () => {
      if (!alive) return;
      const el = spec.target();
      const r = el == null ? null : el.getBoundingClientRect();
      if (el != null && el.isConnected && r != null && (r.width > 0 || r.height > 0)) {
        setSpot({ el, rect: { top: r.top, left: r.left, width: r.width, height: r.height } });
        return;
      }
      if (attempts >= RETRY_LIMIT) {
        setSpot(null);
        return;
      }
      attempts += 1;
      timer = window.setTimeout(attempt, RETRY_DELAY_MS);
    };
    setSpot(null);
    attempt();
    return () => {
      alive = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, [phase, step]);

  React.useEffect(() => {
    if (phase !== "active") return;
    const recompute = () => {
      setSpot((cur) => {
        if (cur == null) return cur;
        if (!cur.el.isConnected) return null;
        return { ...cur, rect: rectOf(cur.el) };
      });
    };
    window.addEventListener("resize", recompute);
    window.addEventListener("scroll", recompute, true);
    return () => {
      window.removeEventListener("resize", recompute);
      window.removeEventListener("scroll", recompute, true);
    };
  }, [phase]);

  const finish = React.useCallback(() => {
    try {
      window.localStorage.setItem(TOUR_MIRROR_KEY, "1");
    } catch {
    }
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "tour-done" }),
    }).catch(() => {});
    setSpot(null);
    setPhase("done");
  }, []);

  React.useEffect(() => {
    if (phase !== "active") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, finish]);

  React.useEffect(() => {
    if (phase !== "active") return;
    cardRef.current?.focus();
  }, [phase, step]);

  const onCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab") return;
    const card = cardRef.current;
    if (card == null) return;
    const focusables = Array.from(
      card.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])",
      ),
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || active === card || !card.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || active === card || !card.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  if (phase !== "active") return null;

  const spec = STEPS[step];
  const rect = spot?.rect ?? null;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const geo = (() => {
    if (rect == null) return null;
    const t = Math.max(0, rect.top - SPOT_PAD);
    const l = Math.max(0, rect.left - SPOT_PAD);
    const r = Math.min(vw, rect.left + rect.width + SPOT_PAD);
    const b = Math.min(vh, rect.top + rect.height + SPOT_PAD);
    return { t, l, r, b };
  })();

  return (
    <div className="fixed inset-0 z-[60]">
      {geo == null ? (
        <div className="absolute inset-0 bg-black/50" aria-hidden />
      ) : (
        <>
          <div className="absolute bg-black/50" style={{ top: 0, left: 0, right: 0, height: geo.t }} aria-hidden />
          <div className="absolute bg-black/50" style={{ top: geo.b, left: 0, right: 0, bottom: 0 }} aria-hidden />
          <div className="absolute bg-black/50" style={{ top: geo.t, left: 0, width: geo.l, height: geo.b - geo.t }} aria-hidden />
          <div className="absolute bg-black/50" style={{ top: geo.t, left: geo.r, right: 0, height: geo.b - geo.t }} aria-hidden />
          <div
            className="pointer-events-none absolute rounded-lg border-2 border-teal-600 shadow-[0_0_0_4px_rgba(13,148,136,0.15),0_0_28px_rgba(13,148,136,0.35)] transition-[top,left,width,height] duration-200 ease-out dark:border-teal-400 dark:shadow-[0_0_0_4px_rgba(45,212,191,0.15),0_0_28px_rgba(45,212,191,0.35)]"
            style={{ top: geo.t, left: geo.l, width: geo.r - geo.l, height: geo.b - geo.t }}
            aria-hidden
          />
        </>
      )}
      <motion.div
        key={step}
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label="First-run tour"
        tabIndex={-1}
        onKeyDown={onCardKeyDown}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
        className={
          geo == null
            ? "fixed left-1/2 top-1/2 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-term-border bg-term-bg p-5 text-left shadow-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-112"
            : "fixed bottom-6 left-1/2 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 rounded-lg border border-term-border bg-term-bg p-5 text-left shadow-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-112"
        }
      >
        <div aria-live="polite">
          <p className="font-mono text-11 font-semibold uppercase tracking-wider text-term-faint">Step {step + 1} of 5</p>
          <div className="mt-2 flex items-center gap-3">
            <BrandLogo className="h-9 w-9 rounded-lg border border-teal-500/40 bg-teal-500/10" imgClassName="h-7 w-7" />
            <h2 className="text-base font-bold leading-tight tracking-tight text-term-fg">{spec.title}</h2>
          </div>
          <p className="mt-2 text-13 leading-relaxed text-term-muted">{spec.body}</p>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-term-border bg-term-surface px-4 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Back
            </button>
          ) : (
            <button
              type="button"
              onClick={finish}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-term-border bg-term-surface px-4 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="h-4 w-4" aria-hidden /> Skip tour
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-4 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-teal-400/50 dark:text-teal-300"
            >
              Next <ArrowRight className="h-4 w-4" aria-hidden />
            </button>
          ) : (
            <button
              type="button"
              onClick={finish}
              className="inline-flex h-11 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-4 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:border-teal-400/50 dark:text-teal-300"
            >
              Finish tour
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
