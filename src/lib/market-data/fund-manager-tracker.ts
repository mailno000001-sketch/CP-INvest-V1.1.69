import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";

export const FUND_MANAGER_TRACKER_SOURCE = "mutual-fund-tracker-diff";

export const FUND_MANAGER_SWEEP_DEFAULT_LIMIT = 500;

export const FUND_MANAGER_SWEEP_MAX_LIMIT = 5000;

const MIN_NAME_CHARS = 3;
const MAX_NAME_CHARS = 80;

export function parseManagerNames(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw.length === 0) return [];

  const fragments = raw.split(/,|&|\band\b|\r?\n/i);
  const seen = new Set<string>();
  const names: string[] = [];
  for (const fragment of fragments) {
    const name = fragment.trim();
    if (name.length < MIN_NAME_CHARS || name.length > MAX_NAME_CHARS) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.sort();
}

export interface FundManagerSweepResult {

  fundsScanned: number;

  eventsWritten: number;

  joined: number;

  left: number;

  firstSeen: number;

  skippedNoManager: number;

  note: string;
}

const NOTE_JOINED = (name: string) => `${name} appeared in the fund page's manager column`;
const NOTE_LEFT = (name: string) => `${name} no longer in the fund page's manager column`;
const NOTE_FIRST_SEEN = (name: string) =>
  `${name} present in the fund page's manager column when manager tracking began (history seed — no earlier snapshot to diff, so no claim about when they actually joined)`;

const MAX_RESULT_NOTES = 6;

export async function sweepFundManagerEvents(options?: {
  limit?: number;
}): Promise<FundManagerSweepResult> {
  const result: FundManagerSweepResult = {
    fundsScanned: 0,
    eventsWritten: 0,
    joined: 0,
    left: 0,
    firstSeen: 0,
    skippedNoManager: 0,
    note: "",
  };

  const rawLimit = options?.limit;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), FUND_MANAGER_SWEEP_MAX_LIMIT)
      : FUND_MANAGER_SWEEP_DEFAULT_LIMIT;
  const limitNote =
    rawLimit !== undefined && !(typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit > 0)
      ? `the supplied limit (${String(rawLimit)}) was not a usable positive number — defaulted to ${FUND_MANAGER_SWEEP_DEFAULT_LIMIT}`
      : null;

  const todayKey = istDateKey(Date.now());
  const failureNotes: string[] = [];
  const wipeWarnings: string[] = [];

  let funds: Array<{ id: string; schemeName: string; fundManager: string | null }> = [];
  try {
    funds = await db.mutualFund.findMany({
      select: { id: true, schemeName: true, fundManager: true },
      orderBy: { createdAt: "asc" },
      take: limit,
    });
  } catch (err) {
    return {
      ...result,
      note: `the mutual-fund listing query failed — nothing scanned, nothing written (honest empty): ${
        err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
      }`,
    };
  }

  for (const fund of funds) {
    result.fundsScanned++;
    try {
      const current = parseManagerNames(fund.fundManager);

      const history = await db.fundManagerEvent.findMany({
        where: { fundId: fund.id },
        orderBy: [{ effectiveDateKey: "asc" }, { createdAt: "asc" }],
        select: { managerName: true, eventType: true },
      });

      if (history.length === 0) {
        if (current.length === 0) {
          result.skippedNoManager++;
          continue;
        }
        for (const name of current) {
          const written = await writeManagerEvent(fund.id, fund.schemeName, name, "FIRST_SEEN", todayKey);
          if (written) {
            result.eventsWritten++;
            result.firstSeen++;
          }
        }
        continue;
      }

      const lastEventType = new Map<string, string>();
      for (const ev of history) lastEventType.set(ev.managerName, ev.eventType);
      const known = new Map<string, string>();
      for (const [name, type] of lastEventType) {
        if (type === "FIRST_SEEN" || type === "JOINED") known.set(name.toLowerCase(), name);
      }

      const currentByKey = new Map<string, string>();
      for (const name of current) currentByKey.set(name.toLowerCase(), name);

      for (const [key, name] of currentByKey) {
        if (!known.has(key)) {
          const written = await writeManagerEvent(fund.id, fund.schemeName, name, "JOINED", todayKey);
          if (written) {
            result.eventsWritten++;
            result.joined++;
          }
        }
      }
      for (const [key, name] of known) {
        if (!currentByKey.has(key)) {
          const written = await writeManagerEvent(fund.id, fund.schemeName, name, "LEFT", todayKey);
          if (written) {
            result.eventsWritten++;
            result.left++;
          }
        }
      }

      if (known.size > 0 && currentByKey.size === 0) {
        wipeWarnings.push(
          `${fund.schemeName} went from ${known.size} tracked manager(s) to an empty manager column in one pass — LEFT events recorded from the diff, but an empty column can also mean the page stopped disclosing; verify before trusting them`,
        );
      }
    } catch (err) {
      failureNotes.push(
        `${fund.schemeName}: diff failed, fund skipped honestly (${
          err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120)
        })`,
      );
    }
  }

  const parts: string[] = [
    `${result.fundsScanned} funds scanned: ${result.firstSeen} first-seen seeds, ${result.joined} joined, ${result.left} left, ${result.eventsWritten} events written, ${result.skippedNoManager} funds had no manager column and no history to seed`,
  ];
  if (limitNote) parts.push(limitNote);
  if (wipeWarnings.length > 0) {
    parts.push(`${wipeWarnings.length} empty-column wipe warning(s): ${clipList(wipeWarnings)}`);
  }
  if (failureNotes.length > 0) {
    parts.push(`${failureNotes.length} fund-level failure(s), skipped honestly: ${clipList(failureNotes)}`);
  }
  result.note = parts.join("; ");
  return result;
}

async function writeManagerEvent(
  fundId: string,
  schemeName: string,
  managerName: string,
  eventType: "JOINED" | "LEFT" | "FIRST_SEEN",
  effectiveDateKey: string,
): Promise<boolean> {
  const existing = await db.fundManagerEvent.findUnique({
    where: {
      fundId_managerName_effectiveDateKey_eventType: { fundId, managerName, effectiveDateKey, eventType },
    },
    select: { id: true },
  });
  if (existing) return false;
  await db.fundManagerEvent.upsert({
    where: {
      fundId_managerName_effectiveDateKey_eventType: { fundId, managerName, effectiveDateKey, eventType },
    },
    create: {
      fundId,
      schemeName,
      managerName,
      eventType,
      effectiveDateKey,
      roleNote: null,
      sourceName: FUND_MANAGER_TRACKER_SOURCE,
      sourceUrl: null,
      note:
        eventType === "JOINED"
          ? NOTE_JOINED(managerName)
          : eventType === "LEFT"
            ? NOTE_LEFT(managerName)
            : NOTE_FIRST_SEEN(managerName),
    },
    update: {},
  });
  return true;
}

function clipList(items: string[]): string {
  const shown = items.slice(0, MAX_RESULT_NOTES).join(" | ");
  return items.length > MAX_RESULT_NOTES ? `${shown} (+${items.length - MAX_RESULT_NOTES} more)` : shown;
}

const FUND_MANAGER_SLOT: SlotSchedulerSpec = {
  label: "fund-manager-sweep",
  slotMinutesIst: 21 * 60 + 5,
  windowMinutes: 120,
  tickMs: 10 * 60_000,
  bootGraceMs: 300_000,
  job: async () => {
    const res = await sweepFundManagerEvents();
    return {
      ok: true,
      summary: `${res.fundsScanned} fund(s) scanned · ${res.eventsWritten} event(s) written (joined ${res.joined} · left ${res.left} · first-seen ${res.firstSeen})${res.skippedNoManager > 0 ? ` · ${res.skippedNoManager} fund(s) carry no manager names yet` : ""}`,
    };
  },
};

export function ensureFundManagerScheduler(): void {
  armSlotScheduler(FUND_MANAGER_SLOT);
}

export function getFundManagerSchedule(): ReturnType<typeof slotSchedulerInfo> {
  return slotSchedulerInfo(FUND_MANAGER_SLOT);
}
