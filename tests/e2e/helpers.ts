import type { APIRequestContext } from "@playwright/test";

interface CompanyLite {
  id: string;
  ticker: string;
  name: string;
}

export async function clearTour(request: APIRequestContext): Promise<void> {
  const res = await request.post("/api/settings", { data: { action: "tour-clear" } });
  if (!res.ok()) throw new Error(`tour-clear failed with HTTP ${res.status()}`);
}

export async function completeTour(request: APIRequestContext): Promise<void> {
  const res = await request.post("/api/settings", { data: { action: "tour-done" } });
  if (!res.ok()) throw new Error(`tour-done failed with HTTP ${res.status()}`);
}

export async function tourCompletedAt(request: APIRequestContext): Promise<string | null> {
  const res = await request.get("/api/settings");
  if (!res.ok()) throw new Error(`GET /api/settings failed with HTTP ${res.status()}`);
  const d = (await res.json()) as { tour?: { completedAt?: string | null } };
  return d.tour?.completedAt ?? null;
}

export async function relianceCompany(request: APIRequestContext): Promise<CompanyLite> {
  const res = await request.get("/api/companies");
  if (!res.ok()) throw new Error(`GET /api/companies failed with HTTP ${res.status()}`);
  const d = (await res.json()) as { companies?: CompanyLite[] };
  const rel = (d.companies ?? []).find((c) => c.ticker === "RELIANCE");
  if (!rel) {
    throw new Error(
      "RELIANCE missing from /api/companies — seed the demo tape (bun scripts/e2e-seed.ts) and, if the server was already running with a warm empty analytics cache, restart it (the cache TTL is 30 minutes)",
    );
  }
  return rel;
}
