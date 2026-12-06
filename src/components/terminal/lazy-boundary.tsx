"use client";

import * as React from "react";
import { Loader2, AlertTriangle, RotateCcw } from "lucide-react";

function ViewChunkLoading() {
  return (
    <div className="space-y-4" role="status" aria-label="Opening view">
      <div className="flex items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface px-4 py-3">
        <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" aria-hidden />
        <p className="text-xs text-term-subtle">Opening view…</p>
      </div>
      <div className="h-24 animate-pulse rounded-lg border border-term-border bg-term-inset/40" aria-hidden />
      <div className="grid gap-4 lg:grid-cols-2" aria-hidden>
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="h-36 animate-pulse rounded-lg border border-term-border bg-term-inset/40" />
        ))}
      </div>
    </div>
  );
}

interface ViewErrorBoundaryState {
  error: Error | null;

  attempt: number;
}

class ViewErrorBoundary extends React.Component<{ children: React.ReactNode }, ViewErrorBoundaryState> {
  state: ViewErrorBoundaryState = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<ViewErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error) {

    console.error("[view-boundary] view failed to load:", error?.message?.slice(0, 160));
  }

  render() {
    if (this.state.error != null) {
      const msg = this.state.error.message ?? "";
      const isChunkFailure = /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch/i.test(msg);
      return (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
            <div className="space-y-2">
              <p className="text-13 font-medium text-term-fg">
                {isChunkFailure ? "This view failed to stream from the server." : "This view hit an error."}
              </p>
              <p className="text-xs leading-relaxed text-term-subtle">
                {isChunkFailure
                  ? "The connection dropped while opening the view (the server may have restarted). The rest of the terminal is unaffected — retry below."
                  : `${msg.slice(0, 180)}`}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    if (isChunkFailure) {
                      window.location.reload();
                      return;
                    }
                    this.setState({ error: null, attempt: this.state.attempt + 1 });
                  }}
                  className="inline-flex items-center gap-2 rounded-md border border-term-border px-2 py-1 text-12 text-term-fg transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden /> {isChunkFailure ? "Try again (reloads)" : "Try again"}
                </button>
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-2 rounded-md border border-term-border px-2 py-1 text-12 text-term-subtle transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Reload terminal
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }
    return <React.Fragment key={this.state.attempt}>{this.props.children}</React.Fragment>;
  }
}

export function LazyBoundary({ children }: { children: React.ReactNode }) {
  return (
    <ViewErrorBoundary>
      <React.Suspense fallback={<ViewChunkLoading />}>{children}</React.Suspense>
    </ViewErrorBoundary>
  );
}
