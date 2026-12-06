"use client";


const SEEN = new Set<string>();

export function reportViewError(error: Error & { digest?: string }, view: string): void {
  try {
    const digest = error.digest ?? "";
    const key = `${view}:${digest || error.message}`;
    if (SEEN.has(key)) return;
    SEEN.add(key);
    void fetch("/api/app-logs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: error.message || "(no message)",
        digest: digest || null,
        stack: error.stack ?? null,
        view,
      }),
    }).catch(() => {
    });
  } catch {
  }
}
