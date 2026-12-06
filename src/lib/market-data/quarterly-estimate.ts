import { db } from "@/lib/db";
import { PREDICTION_WEIGHTS_SETTING_KEY, PREDICTION_BIAS_OFFSETS_SETTING_KEY } from "@/lib/engine/self-learning-weights";

export interface QuarterlyFreezeResult {
  ok: boolean;
  quarterKey: string | null;
  note: string;
}

export function quarterKeyOf(dateKey: string): string {
  const y = Number.parseInt(dateKey.slice(0, 4), 10);
  const m = Number.parseInt(dateKey.slice(5, 7), 10);
  const q = Math.floor(((m - 1 + 9) % 12) / 3) + 1;
  const fyStart = m >= 4 ? y : y - 1;
  return `FY${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")}-Q${q}`;
}

export function isQuarterStartDay(dateKey: string): boolean {
  const m = dateKey.slice(5, 7);
  const d = dateKey.slice(8, 10);
  return d === "01" && ["01", "04", "07", "10"].includes(m);
}

export async function freezeQuarterlyEstimate(now: Date = new Date()): Promise<QuarterlyFreezeResult> {
  try {
    const dateKey = new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const quarterKey = quarterKeyOf(dateKey);
    const existing = await db.quarterlyEstimateRow.findUnique({ where: { quarterKey } });
    if (existing) {
      return { ok: true, quarterKey, note: `${quarterKey} already frozen (first-observation-wins)` };
    }
    const [weights, bias] = await Promise.all([
      db.appSetting.findUnique({ where: { key: PREDICTION_WEIGHTS_SETTING_KEY } }),
      db.appSetting.findUnique({ where: { key: PREDICTION_BIAS_OFFSETS_SETTING_KEY } }),
    ]);
    const learnLogs = await db.weightLearnLog.count({});
    await db.quarterlyEstimateRow.create({
      data: {
        quarterKey,
        capturedAtKey: dateKey,
        weightsJson: weights?.value ?? '{"note":"no learned weights stored this quarter — the defaults ran"}',
        biasJson: bias?.value ?? '{"note":"no bias-offset store this quarter"}',
        note: `frozen on ${dateKey}: the live prediction weights + bias store as this quarter's version (${learnLogs} all-time learn attempts logged)`,
      },
    });
    return { ok: true, quarterKey, note: `${quarterKey} frozen — the quarter's model version is now a record` };
  } catch (e) {
    return { ok: false, quarterKey: null, note: `the quarterly freeze failed: ${(e as Error)?.message ?? "unknown error"}` };
  }
}
