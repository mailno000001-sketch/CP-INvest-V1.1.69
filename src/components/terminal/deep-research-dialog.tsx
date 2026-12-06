"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { Sparkles, ExternalLink, Quote, Loader2, ShieldQuestion } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "./ui-bits";

interface DeepResearch {
  ticker: string;
  companyName: string;
  generatedAt: string;
  degraded: string | null;
  moat: string | null;
  risks: string[] | null;
  outlook: string | null;
  growthDrivers: string[] | null;
  quotes: { text: string; who: string | null; source: string | null; url: string | null }[] | null;
  sources: { title: string; url: string }[] | null;
  confidence: "LOW" | "MEDIUM" | "HIGH" | null;

  refresh?: { mode: "full" | "delta" | "cached" | "no-change"; newSources: number; deltaApplied: boolean } | null;
}

const CONF_TONE: Record<string, string> = {
  HIGH: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  MEDIUM: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  LOW: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-12 font-semibold text-term-subtle">{title}</h3>
      {children}
    </section>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="space-y-1">
      {items.map((r, i) => (
        <li key={i} className="flex gap-2 text-13 leading-relaxed text-term-muted">
          <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-600/60 dark:bg-teal-500/60" aria-hidden />
          {r}
        </li>
      ))}
    </ul>
  );
}

export function DeepResearchButton({ ticker, name }: { ticker: string; name: string }) {
  const [open, setOpen] = React.useState(false);
  const [data, setData] = React.useState<DeepResearch | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [elapsed, setElapsed] = React.useState(0);
  const acRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (!loading) return;
    setElapsed(0);
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [loading]);

  const start = React.useCallback(() => {
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    setError(null);
    fetch(`/api/deep-research`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticker }),
      signal: ac.signal,
    })
      .then(async (r) => {
        const d = (await r.json().catch(() => null)) as (DeepResearch & { ok?: boolean; error?: string }) | null;
        if (!r.ok || !d || d.ok === false) {
          throw new Error(d?.error ?? `deep-research read failed (HTTP ${r.status})`);
        }
        return d;
      })
      .then((d: DeepResearch) => {
        if (!ac.signal.aborted) setData(d);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted || (err as Error)?.name === "AbortError") return;
        setError("AI deep-research failed — the run did not complete. Try again in a little while.");
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
  }, [ticker]);

  React.useEffect(() => {
    const ref = acRef;
    return () => ref.current?.abort();
  }, []);

  const onOpen = () => {
    setOpen(true);
    if (!data && !loading) void start();
  };

  const close = () => {
    setOpen(false);
  };

  const sources = data?.sources ?? [];
  const quotes = data?.quotes ?? [];

  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
        title="The AI searches the web from many angles — annual report, earnings calls, analyst coverage — and explains what it finds. Sources are cited."
      >
        <Sparkles className="h-4 w-4" aria-hidden />
        AI deep research
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-4xl">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 pr-14 backdrop-blur">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-15 font-semibold text-term-fg">
              <Sparkles className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              AI Deep Research — {name}
              {data?.confidence && (
                <Badge className={cn(CONF_TONE[data.confidence] ?? CONF_TONE.LOW)} title="How confident the AI is — based on how many sources it found and how well they agree">
                  {data.confidence}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 leading-relaxed text-term-subtle">
              The AI searches the web — the annual report, earnings calls and analyst coverage — and explains what it finds
              in plain words. Every claim is traceable to the sources cited below.
              {data?.generatedAt ? ` Generated ${new Date(data.generatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST.` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="px-4 pb-6 pt-3">
            {loading && (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                <Loader2 className="h-7 w-7 animate-spin text-teal-600 dark:text-teal-400" />
                <p className="text-15 font-medium text-term-fg">Searching the web and reading sources…</p>
                <p className="max-w-md text-13 leading-relaxed text-term-faint">
                  The first run takes a little while — after that it opens instantly. ({elapsed}s elapsed)
                </p>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="mt-1 inline-flex h-9 items-center justify-center rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Close
                </button>
                <p className="text-12 text-term-faint">You can close this — the search keeps running and the result will be here when you come back.</p>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-3">
                <ShieldQuestion className="mt-1 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300">{error}</p>
              </div>
            )}

            {data && !loading && (
              <div className="space-y-5">
                {data.degraded && (
                  <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-13 leading-relaxed text-amber-800 dark:text-amber-200">
                    {data.degraded}
                  </p>
                )}

                {data.moat && (
                  <Section title="Moat — competitive advantage">
                    <p className="text-13 leading-relaxed text-term-muted">{data.moat}</p>
                  </Section>
                )}

                {(data.growthDrivers ?? []).length > 0 && (
                  <Section title="Growth drivers">
                    <Bullets items={data.growthDrivers as string[]} />
                  </Section>
                )}

                {(data.risks ?? []).length > 0 && (
                  <Section title="Risks">
                    <Bullets items={data.risks as string[]} />
                  </Section>
                )}

                {data.outlook && (
                  <Section title="Outlook">
                    <p className="text-13 leading-relaxed text-term-muted">{data.outlook}</p>
                  </Section>
                )}

                {quotes.length > 0 && (
                  <Section title="Quotes — in the company's own words">
                    <ul className="space-y-2">
                      {quotes.map((q, i) => (
                        <li key={i} className="rounded-md border border-term-border bg-term-surface px-3 py-3">
                          <Quote className="mb-1 h-3 w-3 text-term-faint" aria-hidden />
                          <p className="text-13 italic leading-relaxed text-term-muted">{q.text}</p>
                          <p className="mt-2 text-12 text-term-faint">
                            — {q.who ?? "company commentary"}
                            {q.url && (
                              <a
                                href={safeExternalHref(q.url)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="ml-1 inline-flex items-center gap-1 rounded-md text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                              >
                                source <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}

                {sources.length > 0 && (
                  <Section title={`Sources (${sources.length})`}>
                    <ul className="grid gap-1 sm:grid-cols-2">
                      {sources.map((s, i) => (
                        <li key={i} className="min-w-0">
                          <a
                            href={safeExternalHref(s.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-baseline gap-1 rounded-md truncate text-12 text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                            title={s.title}
                          >
                            <span className="truncate">{s.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}

                <footer className="border-t border-term-border pt-2">
                  <p className="text-12 leading-snug text-term-faint">
                    AI summary of real web sources — quotes are only kept when the source link is verified; every claim
                    is traceable above. The AI can be wrong — verify against the official filings. This is not advice.
                  </p>
                  {data.refresh && (
                    <p className="mt-1 text-12 leading-snug text-term-faint">
                      {data.refresh.newSources > 0
                        ? `Refreshed — ${data.refresh.newSources} new source${data.refresh.newSources === 1 ? "" : "s"} added.`
                        : "Refreshed — nothing new, so no AI tokens were used."}
                    </p>
                  )}
                </footer>
              </div>
            )}

            {data == null && !loading && !error && (
              <p className="py-8 text-center text-13 text-term-faint">No deep-research output yet.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
