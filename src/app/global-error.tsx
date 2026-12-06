"use client";

import { useEffect } from "react";
import { reportViewError } from "@/lib/report-view-error";

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {

  useEffect(() => {
    console.error("[global-error] root render failed:", error);
    reportViewError(error, "root-error-boundary");
  }, [error]);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('theme');var d=t==='dark'||(!t&&matchMedia('(prefers-color-scheme: dark)').matches);if(d){document.documentElement.classList.add('dark');document.documentElement.style.colorScheme='dark'}}catch(e){}",
          }}
        />
      </head>
      <body
        role="alert"
        className="flex min-h-screen items-center justify-center bg-term-bg px-6 py-10"
      >
        <main className="w-full max-w-lg rounded-lg border border-term-border bg-term-surface p-6">
          <header className="mb-4 flex items-center gap-2">
            <span
              aria-hidden
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-destructive/60 bg-destructive"
            />
            <h1 className="font-mono text-13 font-semibold tracking-wide text-term-fg">
              TERMINAL ERROR — CP INvest
            </h1>
          </header>
          <p className="text-14 leading-relaxed text-term-subtle">
            Something broke in this view. No data was touched. The engines keep running.
          </p>
          {error.digest ? (
            <p className="mt-3 font-mono text-12 leading-relaxed text-term-faint">
              Error digest: <span className="tabular-nums text-term-subtle">{error.digest}</span>
            </p>
          ) : null}
          {error.message ? (
            <p className="mt-2 font-mono text-12 leading-relaxed text-term-faint">
              {error.message.slice(0, 300)}
            </p>
          ) : null}
          <p className="mt-3 font-mono text-12 leading-relaxed text-term-faint">
            This error was written to the launch log (Settings → Health → Launch &amp; error log —
            it also records every launch failure, with the folder path).
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => location.reload()}
              className="inline-flex h-10 min-w-44 items-center justify-center rounded-md border border-term-border bg-term-inset px-4 font-mono text-13 font-medium text-term-fg transition-colors hover:border-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Reload view
            </button>
            <span className="text-12 leading-relaxed text-term-faint">
              A full page reload recovers the terminal — your data on this machine was never touched.
            </span>
          </div>
        </main>
      </body>
    </html>
  );
}
