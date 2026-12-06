export type MacroEventKind = "CPI" | "IIP" | "GDP" | "MPC";

export interface MacroEventNext {
  kind: MacroEventKind;

  dateKey: string;

  daysAway: number;

  label: string;
}

export interface MacroEventCalendarRead {
  next: MacroEventNext | null;

  upcoming: MacroEventNext[];
  note: string;
}

export const MACRO_MPC_DATED_ENTRIES: ReadonlyArray<{ dateKey: string; label: string }> = [];

export const CPI_TYPICAL_DAY = 12;

export const IIP_TYPICAL_DAY = 12;

export const GDP_TYPICAL_END_MONTHS = [2, 5, 8, 11] as const;

const pad2 = (n: number): string => String(n).padStart(2, "0");

const lastDayOfMonth = (year: number, month: number): number => {

  return new Date(Date.UTC(year, month, 0)).getUTCDate();
};

const daysBetween = (a: string, b: string): number | null => {
  const aMs = Date.parse(`${a}T00:00:00Z`);
  const bMs = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
  return Math.round((bMs - aMs) / 86_400_000);
};

interface Candidate {
  kind: MacroEventKind;
  dateKey: string;
  label: string;
}

function recurringCandidates(asOfKey: string): Candidate[] {
  const aMs = Date.parse(`${asOfKey}T00:00:00Z`);
  if (!Number.isFinite(aMs)) return [];
  const asOf = new Date(aMs);
  const y = asOf.getUTCFullYear();
  const m = asOf.getUTCMonth() + 1;
  const out: Candidate[] = [];

  for (const [kind, day, basis] of [
    ["CPI", CPI_TYPICAL_DAY, "MoSPI's consumer-price print typically lands on the 12th"] as const,
    ["IIP", IIP_TYPICAL_DAY, "MoSPI's industrial-production print typically lands on the 12th (a ~1-month publication lag)"] as const,
  ]) {
    for (const monthOffset of [0, 1]) {
      const mm = m + monthOffset;
      const year = y + Math.floor((mm - 1) / 12);
      const month = ((mm - 1) % 12) + 1;
      const dateKey = `${year}-${pad2(month)}-${pad2(day)}`;

      out.push({ kind, dateKey, label: `${kind} — ${basis}` });
    }
  }

  let scanned = 0;
  for (let monthOffset = 0; monthOffset <= 5 && scanned < 1; monthOffset++) {
    const mm = m + monthOffset;
    const year = y + Math.floor((mm - 1) / 12);
    const month = ((mm - 1) % 12) + 1;
    if ((GDP_TYPICAL_END_MONTHS as readonly number[]).includes(month)) {
      const dateKey = `${year}-${pad2(month)}-${pad2(lastDayOfMonth(year, month))}`;
      out.push({
        kind: "GDP",
        dateKey,
        label: "GDP — MoSPI's quarterly estimate typically lands at this month's end (the quarter that just ended)",
      });
      scanned++;
    }
  }
  return out;
}

export function macroEventCalendar(asOfKey: string): MacroEventCalendarRead {
  const aMs = Date.parse(`${asOfKey}T00:00:00Z`);
  if (!Number.isFinite(aMs)) {
    return {
      next: null,
      upcoming: [],
      note: "the macro calendar read abstains — the as-of date is malformed (never a guessed event)",
    };
  }
  const seen = new Set<string>();
  const upcoming: MacroEventNext[] = [];
  const pushCandidate = (c: Candidate): void => {
    const key = `${c.kind}|${c.dateKey}`;
    if (seen.has(key)) return;
    seen.add(key);
    const days = daysBetween(asOfKey, c.dateKey);
    if (days == null || days < 0) return;
    upcoming.push({ kind: c.kind, dateKey: c.dateKey, daysAway: days, label: c.label });
  };
  for (const c of recurringCandidates(asOfKey)) pushCandidate(c);
  for (const e of MACRO_MPC_DATED_ENTRIES) {
    if (typeof e?.dateKey !== "string" || typeof e?.label !== "string" || e.label.length === 0) continue;
    pushCandidate({ kind: "MPC", dateKey: e.dateKey, label: `MPC — ${e.label} (owner-typed)` });
  }
  upcoming.sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.kind < b.kind ? -1 : 1));
  const capped = upcoming.slice(0, 6);
  const mpcCount = capped.filter((e) => e.kind === "MPC").length;
  const base =
    "Static calendar: CPI/IIP typically the 12th · GDP at the Feb/May/Aug/Nov month-ends — statistical-release conventions, never confirmed dates (the note carries the basis on every event).";
  const mpcNote =
    MACRO_MPC_DATED_ENTRIES.length === 0
      ? " The MPC list is EMPTY by design — the owner types RBI's published meeting dates into MACRO_MPC_DATED_ENTRIES (macro-event-calendar.ts); a guessed MPC date is never stored."
      : ` ${mpcCount} owner-typed MPC date(s) in the surfaced window.`;
  return {
    next: capped[0] ?? null,
    upcoming: capped,
    note: base + mpcNote,
  };
}
