"use client";

import * as React from "react";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export type LogsExportWhat = "errors" | "repair-targets" | "improvements" | "all";

function stampNow(): string {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export interface LastLogExport {
  what: string;
  filename: string;
  serverCopy: string | null;
  at: number;
}

const LAST_EXPORT_KEY = "cpInvestLastLogExport";

export function readLastLogExport(): LastLogExport | null {
  try {
    const raw = localStorage.getItem(LAST_EXPORT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LastLogExport;
    if (!parsed?.filename || !parsed.at) return null;
    return parsed;
  } catch {
    return null;
  }
}

function rememberLastLogExport(rec: LastLogExport): void {
  try {
    localStorage.setItem(LAST_EXPORT_KEY, JSON.stringify(rec));
  } catch {
  }
}

export function LogsDownloadHint({ className }: { className?: string }) {
  return (
    <p className={cn("font-mono text-11 leading-relaxed text-term-faint", className)}>
      Downloads land in your browser&apos;s Downloads folder · a copy is always kept in the app&apos;s log folder (logs/exports)
    </p>
  );
}

export function LogsDownloadButton({
  what,
  label,
  title,
  variant = "teal",
  className,
}: {
  what: LogsExportWhat;
  label: string;
  title: string;
  variant?: "teal" | "violet" | "plain";
  className?: string;
}) {
  const [busy, setBusy] = React.useState(false);

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/logs-export?what=${encodeURIComponent(what)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`export failed (HTTP ${res.status})`);
      const filename = `cp-invest-${what}-${stampNow()}.json`;
      let url: string;
      let revoke = false;
      const disposition = res.headers.get("Content-Disposition") ?? "";
      const m = disposition.match(/filename="([^"]+)"/);
      const serverName = m ? m[1] : null;
      const serverCopyHeader = res.headers.get("X-Export-Path");
      const serverCopy = serverCopyHeader ? decodeURIComponent(serverCopyHeader) : null;
      if (typeof URL.createObjectURL === "function") {
        const blob = await res.blob();
        url = URL.createObjectURL(blob);
        revoke = true;
      } else {
        url = `/api/logs-export?what=${encodeURIComponent(what)}`;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = serverName ?? filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (revoke) setTimeout(() => URL.revokeObjectURL(url), 5_000);
      const finalName = serverName ?? filename;
      rememberLastLogExport({ what, filename: finalName, serverCopy, at: Date.now() });
      toast.success(`${label} — ${finalName}`, {
        description: serverCopy
          ? `Your browser saves it in its Downloads folder. A copy is also saved at: ${serverCopy}`
          : "Your browser saves it in its Downloads folder.",
      });
    } catch (e) {
      toast.error(`Download failed: ${(e as Error)?.message ?? "unknown error"}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void onClick()}
      disabled={busy}
      aria-label={title}
      title={title}
      className={cn(
        "inline-flex items-center gap-2 rounded-md border px-3 py-1 font-mono text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
        variant === "teal" &&
          "border-teal-500/40 bg-teal-500/10 text-teal-700 hover:bg-teal-500/20 dark:text-teal-300",
        variant === "violet" &&
          "border-violet-600/50 bg-violet-500/10 text-violet-700 hover:bg-violet-500/20 dark:text-violet-300",
        variant === "plain" && "border-term-border bg-term-inset text-term-subtle hover:text-term-fg",
        className,
      )}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Download className="h-3 w-3" aria-hidden />}
      {label}
    </button>
  );
}
