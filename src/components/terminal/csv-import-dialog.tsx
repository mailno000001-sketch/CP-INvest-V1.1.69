"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Upload, FileText, Loader2, CheckCircle2, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

type BrokerChoice = "auto" | "zerodha" | "dhan" | "groww";

const BROKER_RESULT_LABELS: Record<string, string> = {
  zerodha: "Zerodha",
  dhan: "Dhan",
  groww: "Groww",
};

interface ImportResult {
  portfolioId: string;
  added: number;
  updated: number;

  removed: number;
  skipped: number;
  skippedRows: { symbol: string; reason: string }[];
  tickers: string[];

  detectedBroker: string;

  rowsRead: number;
}

export function ImportZerodhaButton({ onImported }: { onImported: () => void }) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<ImportResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [broker, setBroker] = React.useState<BrokerChoice>("auto");

  const reset = () => {
    setText("");
    setFileName(null);
    setResult(null);
    setError(null);
    setBroker("auto");
  };

  const close = () => {
    setOpen(false);
    reset();
  };

  const onFile = async (f: File | null) => {
    if (!f) return;
    setFileName(f.name);
    try {
      setText(await f.text());
    } catch {
      setError("Could not read the file — please try again.");
    }
  };

  const doImport = () => {
    if (busy) return;
    const t = text.trim();
    if (!t) {
      setError("Choose a file or paste its contents first — download the CSV from your broker (Zerodha Console, Dhan or Groww → Holdings).");
      return;
    }
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("broker", broker);
    form.append("csv", t);
    fetch("/api/portfolios/import", {
      method: "POST",
      body: form,
    })
      .then(async (r) => {
        const d = (await r.json()) as ImportResult & { error?: string };
        if (!r.ok || d.error) throw new Error(d.error ?? `import failed (${r.status})`);
        setResult(d);
      })
      .catch((e: unknown) => setError((e as Error)?.message ?? "import failed"))
      .finally(() => setBusy(false));
  };

  const detectedLabel = result ? (BROKER_RESULT_LABELS[result.detectedBroker] ?? result.detectedBroker) : "";

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
        title="Bring your Zerodha, Dhan or Groww holdings file into the app — stock, quantity and average price only"
      >
        <Upload className="h-4 w-4" /> Import Holdings CSV
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-2xl sm:rounded-lg">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 pr-14 backdrop-blur">
            <DialogTitle className="flex items-center gap-2 text-15 font-semibold text-term-fg">
              <Upload className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              Import your holdings
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 leading-relaxed text-term-subtle">
              Bring your Zerodha, Dhan or Groww holdings file into the app — importing the same file again only
              updates your holdings, nothing is duplicated.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 px-4 pb-6 pt-3">
            {result ? (
              <div className="space-y-3">
                <div className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-3">
                  <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  <div>
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Detected: {detectedLabel} CSV — {result.added + result.updated} imported, {result.skipped} skipped
                      {result.removed > 0 ? `, ${result.removed} removed (absent from this file — sold at the broker)` : ""}
                    </p>
                    <p className="mt-1 text-12 text-term-faint">
                      Saved in the “Imported ({detectedLabel})” portfolio · {result.tickers.length} holdings now
                    </p>
                  </div>
                </div>
                {result.skippedRows.length > 0 && (
                  <div>
                    <p className="mb-1 text-12 font-semibold text-term-faint">Skipped rows — with the reason for each</p>
                    <ul className="max-h-40 space-y-1 overflow-y-auto scrollbar rounded-md border border-term-border bg-term-surface px-3 py-2">
                      {result.skippedRows.map((r, i) => (
                        <li key={i} className="text-12 text-term-muted">
                          <span className="font-mono font-semibold text-term-fg">{r.symbol}</span> — {r.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-12 leading-relaxed text-term-faint">
                  This is just your broker&apos;s statement, not a research opinion. Purchase dates are not in the
                  file — you can add your own notes to each holding later.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onImported();
                    close();
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                >
                  <CheckCircle2 className="h-4 w-4" /> View portfolio
                </button>
              </div>
            ) : (
              <>
                <div>
                  <p className="mb-2 text-12 font-semibold text-term-faint">Broker</p>
                  <Tabs value={broker} onValueChange={(v) => setBroker(v as BrokerChoice)}>
                    <TabsList className="h-9 w-full">
                      <TabsTrigger value="auto" className="flex-1 px-1 text-12">Auto</TabsTrigger>
                      <TabsTrigger value="zerodha" className="flex-1 px-1 text-12">Zerodha</TabsTrigger>
                      <TabsTrigger value="dhan" className="flex-1 px-1 text-12">Dhan</TabsTrigger>
                      <TabsTrigger value="groww" className="flex-1 px-1 text-12">Groww</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <p className="mt-1 text-12 text-term-faint">
                    Auto figures out the broker from the file itself — pick one only if it ever guesses wrong.
                  </p>
                </div>
                <details className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                  <summary className="cursor-pointer rounded-md text-12 font-medium text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">How does this work?</summary>
                  <p className="mt-2 text-12 leading-relaxed text-term-faint">
                    Download the holdings file (CSV) from your broker — Zerodha Console, Dhan or Groww (Stocks →
                    Holdings → download). Then choose the file here, or paste its contents. Only the stock name,
                    quantity and average price are read; everything else in the file is ignored. Importing the same
                    file again simply updates your holdings — nothing is duplicated.
                  </p>
                </details>
                <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-input bg-term-surface px-3 py-3 text-13 text-term-subtle transition-colors hover:border-teal-500/50 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 hover:text-teal-600 dark:hover:text-teal-300">
                  <FileText className="h-4 w-4" aria-hidden />
                  {fileName ? (
                    <span className="text-13">
                      {fileName} <span className="text-term-faint">({text.length.toLocaleString("en-IN")} characters read)</span>
                    </span>
                  ) : (
                    "Choose a CSV file (click to browse)"
                  )}
                  <input
                    type="file"
                    accept=".csv,text/csv,text/plain"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0] ?? null;
                      e.target.value = "";
                      void onFile(f);
                    }}
                  />
                </label>
                <div className="flex items-center gap-2 text-12 text-term-faint">
                  <span className="h-px flex-1 bg-term-border" aria-hidden /> or paste it <span className="h-px flex-1 bg-term-border" aria-hidden />
                </div>
                <textarea
                  value={text}
                  onChange={(e) => {
                    setText(e.target.value);
                    setFileName(null);
                  }}
                  placeholder={`Stock,Quantity,Average Price\nReliance Industries,10,1298.60\nTCS,5,3900.10`}
                  aria-label="Paste broker holdings CSV"
                  rows={6}
                  className="w-full rounded-md border border-input bg-term-bg px-3 py-2 font-mono text-12 leading-relaxed text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
                {error && (
                  <p className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
                    <AlertTriangle className="mt-1 h-4 w-4 shrink-0" aria-hidden />
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={doImport}
                    disabled={busy || !text.trim()}
                    className={cn(
                      "inline-flex h-10 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300",
                      (busy || !text.trim()) && "cursor-not-allowed opacity-60",
                    )}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {busy ? "Importing…" : "Import"}
                  </button>
                  <button
                    type="button"
                    onClick={close}
                    className="inline-flex h-10 items-center rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    Cancel
                  </button>
                  <p className="text-12 text-term-faint" title="A holdings file is normally a few dozen KB — bigger files are refused">
                    Files up to 1 MB · any row that can&apos;t be imported is listed with the reason
                  </p>
                </div>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
