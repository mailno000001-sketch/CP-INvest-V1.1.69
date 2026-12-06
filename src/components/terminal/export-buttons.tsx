"use client";

import * as React from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { ExportResult } from "@/lib/export/export-utils";

export function ExportButton({
  kind,
  label,
  title,
  run,
  message,
}: {
  kind: "pdf" | "excel";

  label: string;

  title: string;

  run: () => Promise<ExportResult | null>;

  message: (r: ExportResult) => string;
}) {
  const [busy, setBusy] = React.useState(false);

  const onClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await run();
      if (!result) {
        toast.info("Nothing to export — no rows match the current filters.");
      } else {
        toast.success(message(result));
      }
    } catch (e) {
      toast.error(`Export failed: ${(e as Error)?.message ?? "unknown error"}`);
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
        "inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-1 font-mono text-12 text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300",
      )}
    >
      {busy ? (
        <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
      ) : kind === "pdf" ? (
        <FileText className="h-3 w-3" aria-hidden />
      ) : (
        <FileSpreadsheet className="h-3 w-3" aria-hidden />
      )}
      {label}
    </button>
  );
}
