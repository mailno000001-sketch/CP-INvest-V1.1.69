export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const g = globalThis as unknown as { __liveMarketWarmed?: boolean };
  if (g.__liveMarketWarmed) return;
  g.__liveMarketWarmed = true;

  try {
    const { installConsoleErrorTap } = await import("./lib/app-log");
    const { installLogPolicy } = await import("./lib/log-policy");
    installLogPolicy();
    installConsoleErrorTap();
  } catch {
  }

  try {
    const { installProcessTaps } = await import("./instrumentation-node");
    installProcessTaps();
  } catch {
  }

  try {
    const { db } = await import("./lib/db");
    const { RETIRED_SOURCE_IDS } = await import("./lib/market-data/source-registry");
    const removed = await db.dataSourceFlag.deleteMany({ where: { sourceId: { in: [...RETIRED_SOURCE_IDS] } } });
    if (removed.count > 0) {
      console.log(
        `[instrumentation] retired-source cleanup: ${removed.count} stale dataSourceFlag row(s) deleted (${RETIRED_SOURCE_IDS.join(", ")})`,
      );
    }
  } catch (err) {
    console.error("[instrumentation] retired-source cleanup failed:", (err as Error).message);
  }

  try {
    const { db } = await import("./lib/db");
    const placeholderRows = await db.$executeRaw`UPDATE "Company" SET "moatScore" = NULL WHERE "moatScore" IS NOT NULL AND "moatNotes" = 'No qualitative moat dossier yet — judge structure from the live statements below.'`;
    if (placeholderRows > 0) {
      console.log(
        `[instrumentation] moat-placeholder cleanup: ${placeholderRows} placeholder moatScore row(s) nulled (the honest abstention — Mukherjea's moat rows abstain until an AI dossier writes a real score)`,
      );
    }
  } catch (err) {
    console.error("[instrumentation] moat-placeholder cleanup failed:", (err as Error).message);
  }

  setTimeout(() => {
    void triggerBootArms().catch(() => {});
  }, 8000);
}

async function triggerBootArms(): Promise<void> {
  if (process.env.CP_INVEST_BOOT_ARMS === "0") {
    console.log(
      "[instrumentation] scheduler arm chain skipped (CP_INVEST_BOOT_ARMS=0 — low-memory dev sessions only; schedulers arm via the normal boot path when unset)",
    );
    return;
  }
  const port = process.env.PORT ?? "3000";
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/boot-arms`, {
      signal: AbortSignal.timeout(300_000),
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; armed?: number } | null;
    console.log(
      `[instrumentation] scheduler arm chain kicked off via /api/boot-arms (HTTP ${res.status}, ${body?.armed ?? "?"} arm slot(s))`,
    );
  } catch (err) {
    console.error("[instrumentation] failed to kick off the scheduler arm chain:", (err as Error).message);
  }
}
