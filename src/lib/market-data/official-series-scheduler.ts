import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";

export async function runOfficialSeriesSlotJob(): Promise<{ ok: boolean; summary: string }> {
  const results: Array<{ leg: string; ok: boolean; note: string }> = [];
  const run = async (leg: string, fn: () => Promise<{ ok: boolean; note: string }>) => {
    try {
      const r = await fn();
      results.push({ leg, ok: r.ok, note: r.note });
    } catch (err) {
      results.push({ leg, ok: false, note: (err as Error)?.message?.slice(0, 160) ?? "unknown error" });
    }
  };
  const npci = await import("./npci-upi");
  await run("npci-upi", npci.syncNpciUpi);
  const trai = await import("./trai-subs");
  await run("trai-subs", trai.syncTraiSubs);
  const siam = await import("./siam-sales");
  await run("siam-sales", siam.syncSiamSales);
  const cea = await import("./cea-power");
  await run("cea-power", cea.syncCeaPower);
  const imd = await import("./imd-monsoon");
  await run("imd-monsoon", imd.syncImdMonsoon);
  const amfi = await import("./amfi-flows");
  await run("amfi-flows", amfi.syncAmfiFlows);
  const shortSell = await import("./nse-short-selling");
  await run("nse-short-selling", () => shortSell.syncNseShortSelling(1));
  const okLegs = results.filter((r) => r.ok).length;
  const summary =
    `${okLegs}/${results.length} official-series leg(s) ok — ` +
    results.map((r) => `${r.leg}:${r.ok ? "ok" : "failed"}`).join(" ");

  return { ok: okLegs > 0, summary };
}

const OFFICIAL_SERIES_SLOT_SPEC: SlotSchedulerSpec = {
  label: "official-series-weekly",
  slotMinutesIst: 21 * 60 + 35,
  weekdays: [3],
  windowMinutes: 150,
  job: runOfficialSeriesSlotJob,
};

export function ensureOfficialSeriesScheduler(): void {
  armSlotScheduler(OFFICIAL_SERIES_SLOT_SPEC);
}

export function getOfficialSeriesSchedule(): ReturnType<typeof slotSchedulerInfo> {
  return slotSchedulerInfo(OFFICIAL_SERIES_SLOT_SPEC);
}
