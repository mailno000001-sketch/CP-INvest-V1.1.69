import { db } from "@/lib/db";
import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";

export interface ConstituentDiff {
  added: string[];
  removed: string[];
}

export function diffConstituentSets(a: ReadonlySet<string>, b: ReadonlySet<string>): ConstituentDiff {
  const added: string[] = [];
  for (const ticker of b) {
    if (!a.has(ticker)) added.push(ticker);
  }
  const removed: string[] = [];
  for (const ticker of a) {
    if (!b.has(ticker)) removed.push(ticker);
  }
  added.sort();
  removed.sort();
  return { added, removed };
}

export interface IndexRebalanceSweepResult {

  indexesChecked: number;

  pairsDiffed: number;

  eventsWritten: number;

  added: number;

  removed: number;

  skipped: number;

  note: string;
}

const sourceNoteFor = (priorKey: string, laterKey: string) =>
  `diff of weekly index-membership snapshots ${priorKey} → ${laterKey} (the tracker's own stored sets — no new upstream source)`;

const MAX_RESULT_NOTES = 6;

export async function sweepIndexRebalances(): Promise<IndexRebalanceSweepResult> {
  const result: IndexRebalanceSweepResult = {
    indexesChecked: 0,
    pairsDiffed: 0,
    eventsWritten: 0,
    added: 0,
    removed: 0,
    skipped: 0,
    note: "",
  };

  const notes: string[] = [];

  let indexNames: string[] = [];
  try {
    const groups = await db.indexMembershipRow.groupBy({ by: ["indexName"] });
    indexNames = groups.map((g) => g.indexName).sort();
  } catch (err) {
    return {
      ...result,
      note: `the index-membership listing query failed — nothing diffed, nothing written (honest empty): ${
        err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
      }`,
    };
  }
  result.indexesChecked = indexNames.length;

  for (const indexName of indexNames) {
    try {

      const keyGroups = await db.indexMembershipRow.groupBy({
        where: { indexName },
        by: ["asOfKey"],
      });
      const asOfKeys = keyGroups.map((g) => g.asOfKey).sort().reverse();

      if (asOfKeys.length < 2) {
        result.skipped++;
        notes.push(
          `${indexName}: only ${asOfKeys.length} snapshot date(s) stored — a diff needs two, nothing done (honest not-yet)`,
        );
        continue;
      }

      const laterKey = asOfKeys[0];
      const priorKey = asOfKeys[1];

      const alreadyDiffed = await db.indexRebalanceEvent.findFirst({
        where: { indexName, effectiveDateKey: laterKey },
        select: { id: true },
      });
      if (alreadyDiffed) {
        result.skipped++;
        notes.push(`${indexName}: ${priorKey} → ${laterKey} already diffed (idempotent skip, nothing re-written)`);
        continue;
      }

      const [priorRows, laterRows] = await Promise.all([
        db.indexMembershipRow.findMany({
          where: { indexName, asOfKey: priorKey, isMember: true },
          select: { ticker: true },
        }),
        db.indexMembershipRow.findMany({
          where: { indexName, asOfKey: laterKey, isMember: true },
          select: { ticker: true },
        }),
      ]);
      const priorSet = new Set(priorRows.map((r) => r.ticker));
      const laterSet = new Set(laterRows.map((r) => r.ticker));

      const diff = diffConstituentSets(priorSet, laterSet);
      result.pairsDiffed++;

      const sourceNote = sourceNoteFor(priorKey, laterKey);
      for (const symbol of diff.added) {
        const written = await writeRebalanceEvent(indexName, symbol, "ADDED", laterKey, priorKey, sourceNote);
        if (written) {
          result.eventsWritten++;
          result.added++;
        }
      }
      for (const symbol of diff.removed) {
        const written = await writeRebalanceEvent(indexName, symbol, "REMOVED", laterKey, priorKey, sourceNote);
        if (written) {
          result.eventsWritten++;
          result.removed++;
        }
      }

      if (diff.added.length === 0 && diff.removed.length === 0) {
        notes.push(
          `${indexName}: ${priorKey} → ${laterKey} diffed — no membership change (nothing to write; the empty diff leaves no pair marker, so a later sweep re-checks this pair cheaply)`,
        );
      }
    } catch (err) {
      result.skipped++;
      notes.push(
        `${indexName}: diff failed, index skipped honestly (${
          err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120)
        })`,
      );
    }
  }

  const parts: string[] = [
    `${result.indexesChecked} indexes checked: ${result.pairsDiffed} snapshot pair(s) diffed, ${result.added} added, ${result.removed} removed, ${result.eventsWritten} events written, ${result.skipped} skipped`,
  ];
  if (notes.length > 0) {
    parts.push(clipList(notes));
  }
  result.note = parts.join("; ");
  return result;
}

async function writeRebalanceEvent(
  indexName: string,
  symbol: string,
  eventName: "ADDED" | "REMOVED",
  effectiveDateKey: string,
  priorDateKey: string,
  sourceNote: string,
): Promise<boolean> {
  const existing = await db.indexRebalanceEvent.findUnique({
    where: {
      indexName_symbol_effectiveDateKey_eventName: { indexName, symbol, effectiveDateKey, eventName },
    },
    select: { id: true },
  });
  if (existing) return false;
  await db.indexRebalanceEvent.upsert({
    where: {
      indexName_symbol_effectiveDateKey_eventName: { indexName, symbol, effectiveDateKey, eventName },
    },
    create: {
      indexName,
      symbol,
      companyName: null,
      eventName,
      effectiveDateKey,
      priorDateKey,
      sourceNote,
    },
    update: {},
  });
  return true;
}

function clipList(items: string[]): string {
  const shown = items.slice(0, MAX_RESULT_NOTES).join(" | ");
  return items.length > MAX_RESULT_NOTES ? `${shown} (+${items.length - MAX_RESULT_NOTES} more)` : shown;
}

const INDEX_REBALANCE_SLOT: SlotSchedulerSpec = {
  label: "index-rebalance-sweep",
  slotMinutesIst: 20 * 60 + 40,
  windowMinutes: 180,
  tickMs: 15 * 60_000,
  bootGraceMs: 420_000,
  weekdays: [1],
  job: async () => {
    const res = await sweepIndexRebalances();
    return {
      ok: true,
      summary: `${res.indexesChecked} index(es) checked · ${res.eventsWritten} event(s) written (added ${res.added} · removed ${res.removed}) · ${res.skipped} skipped`,
    };
  },
};

export function ensureIndexRebalanceScheduler(): void {
  armSlotScheduler(INDEX_REBALANCE_SLOT);
}

export function getIndexRebalanceSchedule(): ReturnType<typeof slotSchedulerInfo> {
  return slotSchedulerInfo(INDEX_REBALANCE_SLOT);
}
