"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtDataBytes } from "@/lib/format";
import { ScrollText, RefreshCw, Loader2, Terminal as TerminalIcon, Trash2, Download } from "lucide-react";
import { toast } from "sonner";
import { LogsDownloadButton, readLastLogExport, type LastLogExport } from "./logs-download-button";


interface AppLogsPayload {
  ok: boolean;
  boot: {
    startedAtIso: string;
    uptimeSec: number;
    nodeEnv: string;
    platform: string;
    nodeVersion: string;
    pid: number;
    cwd: string;
    dbPath: string | null;
    dbExists: boolean | null;
    dbBytes: number | null;
    logsDir: string | null;
    terminalLogBytes: number | null;
    appLogBytes: number | null;
    recentAppErrors: Array<{ at: string; kind: string; message: string }>;
  };
  appLog: string[];
  terminalLog: string[];
  note?: string;
  error?: string;
}

const pathSep = typeof navigator !== "undefined" && navigator.platform?.toLowerCase().includes("win") ? "\\" : "/";

function LogBox({
  title,
  icon,
  lines,
  emptyNote,
  bytes,
}: {
  title: string;
  icon: React.ReactNode;
  lines: string[];
  emptyNote: string;
  bytes: number | null;
}) {
  return (
    <div className="min-w-0 rounded-md border border-term-border bg-term-inset/40">
      <div className="flex items-center justify-between gap-2 border-b border-term-border px-3 py-2">
        <p className="flex items-center gap-2 font-mono text-12 font-semibold text-term-subtle">
          {icon} {title}
          {bytes != null && <span className="font-normal text-term-faint">· {fmtDataBytes(bytes)}</span>}
        </p>
        <p className="font-mono text-11 text-term-faint">{lines.length ? `${lines.length} line(s)` : "—"}</p>
      </div>
      {lines.length === 0 ? (
        <p className="px-3 py-2 font-mono text-12 leading-relaxed text-term-faint">{emptyNote}</p>
      ) : (
        <pre
          className="max-h-56 overflow-y-auto px-3 py-2 font-mono text-11 leading-relaxed text-term-muted"
          aria-label={`${title} tail (newest at the bottom)`}
        >
          {lines.join("\n")}
        </pre>
      )}
    </div>
  );
}

export function AppLogPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<AppLogsPayload | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [clearing, setClearing] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [confirmText, setConfirmText] = React.useState("");
  const [lastExport, setLastExport] = React.useState<LastLogExport | null>(null);

  React.useEffect(() => {
    setLastExport(readLastLogExport());
  }, []);

  const load = React.useCallback(() => {
    setLoading(true);
    setFailed(false);
    fetch("/api/app-logs?lines=120")
      .then((r) => r.json())
      .then((d: AppLogsPayload) => {
        if (d && d.ok) {
          setData(d);
          setFailed(false);
        } else {
          setFailed(true);
        }
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  const doClear = React.useCallback(async () => {
    if (clearing) return;
    setClearing(true);
    try {
      const res = await fetch("/api/logs-clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: confirmText.trim().toUpperCase() }),
      });
      const d = (await res.json()) as {
        ok: boolean;
        error?: string;
        cleared?: { problemRows: number; healActionRows: number; appLogFile: boolean; rotatedAppLog: boolean; terminalLogFile: boolean };
      };
      if (!res.ok || !d.ok) {
        toast.error(d.error ?? "The clear was refused — nothing was deleted.");
        return;
      }
      const c = d.cleared;
      const wiped: string[] = [];
      if (c) {
        if (c.problemRows >= 0) wiped.push(`${c.problemRows} problem row(s)`);
        if (c.healActionRows >= 0) wiped.push(`${c.healActionRows} heal action(s)`);
        if (c.appLogFile) wiped.push("app.log");
        if (c.rotatedAppLog) wiped.push("rotated copy");
        if (c.terminalLogFile) wiped.push("terminal.log");
      }
      toast.success(
        `Logs cleared — ${wiped.length ? wiped.join(" · ") : "stores"} wiped. New errors now land on a clean slate.`,
      );
      setConfirming(false);
      setConfirmText("");
      load();
    } catch (e) {
      toast.error(`Clear failed: ${(e as Error)?.message ?? "unknown error"}`);
    } finally {
      setClearing(false);
    }
  }, [clearing, confirmText, load]);

  const b = data?.boot;
  return (
    <section className={cn("rounded-md border border-term-border bg-term-wash/30 p-3", className)} aria-label="Launch and error log">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-13 font-semibold text-term-fg">
          <ScrollText className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> Launch &amp; error log
        </p>
        <span className="flex flex-wrap items-center gap-2">
          <LogsDownloadButton
            what="errors"
            label="Download logs"
            title="Download the full error-log export (problem ledger + app.log + terminal.log tails) as a JSON file — attach it to a bug report"
          />
          {!confirming ? (
            <button
              type="button"
              onClick={() => {
                setConfirming(true);
                setConfirmText("");
              }}
              disabled={clearing}
              className="inline-flex h-7 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 font-mono text-12 font-medium text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
              aria-label="Clear every stored log so new errors stand out"
              title="Clear ALL logs (problem ledger, heal history, app.log, terminal.log) so new errors land on a clean slate and are easy to recognize"
            >
              {clearing ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Trash2 className="h-3 w-3" aria-hidden />}
              Clear all logs
            </button>
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="type CLEAR LOGS"
                autoComplete="off"
                aria-label="Type CLEAR LOGS to confirm the full log wipe"
                className="h-7 w-36 rounded-md border border-input bg-term-surface px-2 font-mono text-12 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void doClear();
                  if (e.key === "Escape") {
                    setConfirming(false);
                    setConfirmText("");
                  }
                }}
              />
              <button
                type="button"
                onClick={() => void doClear()}
                disabled={clearing || confirmText.trim().toUpperCase() !== "CLEAR LOGS"}
                className="inline-flex h-7 items-center rounded-md border border-rose-600/50 bg-rose-500/15 px-2 font-mono text-12 font-semibold text-rose-700 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
              >
                {clearing ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Trash2 className="h-3 w-3" aria-hidden />}
                Wipe now
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirming(false);
                  setConfirmText("");
                }}
                disabled={clearing}
                className="inline-flex h-7 items-center rounded-md border border-term-border bg-term-surface px-2 font-mono text-12 text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                Cancel
              </button>
            </span>
          )}
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex h-7 items-center gap-2 rounded-md border border-term-border bg-term-surface px-2 font-mono text-12 font-medium text-term-subtle transition-colors hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            aria-label="Refresh the launch log"
          >
            {loading ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RefreshCw className="h-3 w-3" aria-hidden />} Refresh
          </button>
        </span>
      </div>
      <p className="mb-2 text-13 leading-relaxed text-term-muted">
        Every launch step, fatal start error and view error is written to disk, so a broken launch always leaves a
        reason you can read (and attach to a bug report). The files live in the app data folder — they survive
        reinstalls and updates. DOWNLOAD LOGS saves the full error export as a JSON file; CLEAR ALL LOGS wipes every
        stored log (problem ledger, heal history, app.log, terminal.log) after a type-to-confirm, so new errors land
        on a clean slate and are easy to recognize.
      </p>

      <div className="mb-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-2" aria-label="Where log downloads are saved">
        <p className="font-mono text-12 leading-relaxed text-teal-800 dark:text-teal-200">
          <Download className="mr-1 inline h-3 w-3" aria-hidden />
          Where downloads go: your browser saves each export in its <strong>Downloads folder</strong> (file name like
          cp-invest-errors-….json). A copy is also saved on this machine at:
          <span className="ml-1 break-all text-term-subtle">{b?.logsDir ? `${b.logsDir}${b.logsDir.endsWith(pathSep) ? "" : pathSep}exports` : "(log folder unknown — start the app once)"}</span>
        </p>
        {lastExport && (
          <p className="mt-1 font-mono text-11 leading-relaxed text-term-faint">
            Last export: {lastExport.filename} · {new Date(lastExport.at).toLocaleString("en-IN")}
            {lastExport.serverCopy ? ` · machine copy: ${lastExport.serverCopy}` : ""}
          </p>
        )}
      </div>

      {failed && (
        <p className="mb-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-12 leading-relaxed text-rose-700 dark:text-rose-300">
          The launch log could not be read right now — nothing is fabricated; retry with Refresh.
        </p>
      )}

      {b && (
        <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Started", new Date(b.startedAtIso).toLocaleString("en-IN")],
            ["Uptime", `${b.uptimeSec.toLocaleString("en-IN")} s`],
            ["Platform", b.platform],
            ["Mode", b.nodeEnv],
            ["Database", b.dbPath ? `${b.dbExists ? "present" : "MISSING"}${b.dbBytes != null ? ` · ${fmtDataBytes(b.dbBytes)}` : ""}` : "n/a"],
            ["Node", b.nodeVersion],
            ["terminal.log", b.terminalLogBytes != null ? fmtDataBytes(b.terminalLogBytes) : "not written yet"],
            ["app.log", b.appLogBytes != null ? fmtDataBytes(b.appLogBytes) : "not written yet"],
          ].map(([label, value]) => (
            <div key={label as string} className="rounded-md border border-term-border bg-term-surface px-2 py-1">
              <p className="font-mono text-10 uppercase tracking-wider text-term-faint">{label as string}</p>
              <p className="truncate font-mono text-12 text-term-subtle" title={value as string}>
                {value as string}
              </p>
            </div>
          ))}
        </div>
      )}

      {b?.logsDir && (
        <p className="mb-2 font-mono text-11 leading-relaxed text-term-faint">
          log folder: <span className="text-term-subtle">{b.logsDir}</span>
          {b.dbPath ? ` · database: ${b.dbPath}` : ""}
        </p>
      )}

      {b && b.recentAppErrors.length > 0 && (
        <details className="mb-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2">
          <summary className="cursor-pointer rounded-md font-mono text-12 font-semibold text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 dark:text-rose-300">
            {b.recentAppErrors.length} recent error event(s) — expand to read
          </summary>
          <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
            {b.recentAppErrors.map((e, i) => (
              <li key={i} className="font-mono text-11 leading-snug text-term-muted">
                <span className="text-rose-700 dark:text-rose-300">{e.kind}</span> · {new Date(e.at).toLocaleTimeString("en-IN")} · {e.message.slice(0, 220)}
              </li>
            ))}
          </ul>
        </details>
      )}

      <div className="grid gap-2 lg:grid-cols-2">
        <LogBox
          title="terminal.log — Rust shell boot trace"
          icon={<TerminalIcon className="h-3 w-3 text-amber-600 dark:text-amber-400" aria-hidden />}
          lines={data?.terminalLog ?? []}
          bytes={b?.terminalLogBytes ?? null}
          emptyNote={
            b?.nodeEnv === "production"
              ? "Not written yet — this is the desktop shell's log; in a browser/dev session only app.log exists."
              : "Not written yet — the desktop shell (installed .exe) writes this; in dev it appears after the Tauri shell runs."
          }
        />
        <LogBox
          title="app.log — server events"
          icon={<ScrollText className="h-3 w-3 text-teal-600 dark:text-teal-400" aria-hidden />}
          lines={data?.appLog ?? []}
          bytes={b?.appLogBytes ?? null}
          emptyNote="No events yet — boot events, route failures and view errors land here as they happen."
        />
      </div>
    </section>
  );
}
