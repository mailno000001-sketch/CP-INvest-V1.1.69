export interface RatingActionObs {

  dateKey: string;

  agency: string;

  action: string;
  grade?: string | null;

  outlook?: string | null;
}

export interface RatingMomentum {

  tilt: number | null;

  streak: number;
  verdict: string;
  sampleCount: number;
  notes: string[];
}

type ActionClass =
  | "UP"
  | "DOWN"
  | "UP_OUTLOOK"
  | "DOWN_OUTLOOK"
  | "AFFIRM"
  | "OTHER"
  | "IGNORED";

const WINDOW_DAYS = 365;

const DECAY_DAYS = 120;

const TILT_SATURATION = 2.5;
const DAY_MS = 86_400_000;
const DISCLAIMER = "rating actions lag fundamentals — they confirm, they do not lead";

function parseDateKey(key: string): number | null {
  if (typeof key !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (m === null) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  const dt = new Date(ms);
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function formatKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function classify(
  action: string | null | undefined,
  outlook: string | null | undefined,
): ActionClass {
  const a = (typeof action === "string" ? action : "").toLowerCase();
  if (a.includes("downgrad")) return "DOWN";
  if (a.includes("upgrad")) return "UP";
  if (a.includes("withdraw")) return "IGNORED";
  if (a.includes("reaffirm") || a.includes("retain")) return "AFFIRM";

  const o = `${typeof outlook === "string" ? outlook : ""} ${a}`.toLowerCase();
  if (o.includes("positive")) return "UP_OUTLOOK";
  if (o.includes("negative")) return "DOWN_OUTLOOK";
  if (o.includes("stable")) return "AFFIRM";
  return "OTHER";
}

function directionOf(c: ActionClass): -1 | 0 | 1 {
  if (c === "UP" || c === "UP_OUTLOOK") return 1;
  if (c === "DOWN" || c === "DOWN_OUTLOOK") return -1;
  return 0;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function uniq(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    if (!seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

const agencyLabel = (a: string): string => (a.length > 0 ? a : "unnamed agency");

export function ratingMomentum(
  obs: ReadonlyArray<RatingActionObs>,
  asOfKey: string,
): RatingMomentum {
  const notes: string[] = [DISCLAIMER];

  const asOfMs = parseDateKey(asOfKey);
  if (asOfMs === null) {
    notes.push(
      `abstain: asOf key "${asOfKey}" is not a valid YYYY-MM-DD date — the window cannot be formed, so no tilt is computed`,
    );
    return {
      tilt: null,
      streak: 0,
      sampleCount: 0,
      verdict: `Rating momentum not computable — asOf key "${asOfKey}" is not a valid YYYY-MM-DD date; the ${WINDOW_DAYS}-day window cannot be formed. Abstaining rather than guessing.`,
      notes,
    };
  }

  const cutoffMs = asOfMs - WINDOW_DAYS * DAY_MS;
  const cutoffKey = formatKey(cutoffMs);
  notes.push(
    `method: window = the ${WINDOW_DAYS} days before ${asOfKey} inclusive (cutoff ${cutoffKey}); each in-window action weighted w = exp(−ageDays/${DECAY_DAYS}) (half-life ≈ ${(DECAY_DAYS * Math.LN2).toFixed(0)} days); UP +w, DOWN −w, outlook revision ±0.5w, reaffirm/withdrawn/unknown 0; tilt = clamp(Σ / ${TILT_SATURATION}, −1, +1)`,
  );

  const skippedKeys: string[] = [];
  let outOfWindow = 0;
  let withdrawnCount = 0;
  const inWindow: Array<{ key: string; ageDays: number; agency: string; cls: ActionClass }> = [];

  for (const row of obs) {
    const key = typeof row.dateKey === "string" ? row.dateKey.trim() : "";
    const ms = parseDateKey(key);
    if (ms === null) {
      skippedKeys.push(key);
      continue;
    }
    if (ms > asOfMs || ms < cutoffMs) {
      outOfWindow += 1;
      continue;
    }
    const ageDays = (asOfMs - ms) / DAY_MS;
    if (!Number.isFinite(ageDays)) {

      skippedKeys.push(key);
      continue;
    }
    const cls = classify(row.action, row.outlook);
    if (cls === "IGNORED") withdrawnCount += 1;
    inWindow.push({
      key,
      ageDays,
      agency: typeof row.agency === "string" ? row.agency.trim() : "",
      cls,
    });
  }

  inWindow.sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));

  const sampleCount = inWindow.filter((a) => a.cls !== "IGNORED").length;
  const directionalCount = inWindow.filter((a) => directionOf(a.cls) !== 0).length;
  const upAgencies = uniq(
    inWindow.filter((a) => directionOf(a.cls) === 1).map((a) => a.agency),
  );
  const downAgencies = uniq(
    inWindow.filter((a) => directionOf(a.cls) === -1).map((a) => a.agency),
  );
  const conflict = upAgencies.length > 0 && downAgencies.length > 0;

  let rawSum = 0;
  for (const a of inWindow) {
    const w = Math.exp(-a.ageDays / DECAY_DAYS);
    if (a.cls === "UP") rawSum += w;
    else if (a.cls === "DOWN") rawSum -= w;
    else if (a.cls === "UP_OUTLOOK") rawSum += 0.5 * w;
    else if (a.cls === "DOWN_OUTLOOK") rawSum -= 0.5 * w;

  }

  let tilt: number | null = null;
  if (inWindow.length > 0 && directionalCount > 0 && Number.isFinite(rawSum)) {
    const clamped = clamp(rawSum / TILT_SATURATION, -1, 1);
    if (conflict) {
      tilt = clamped / 2;
      notes.push(
        `agency conflict within the window — up-direction actions (${upAgencies.map(agencyLabel).join(", ")}) vs down-direction actions (${downAgencies.map(agencyLabel).join(", ")}); tilt magnitude halved from ${clamped.toFixed(3)} to ${(clamped / 2).toFixed(3)}`,
      );
    } else {
      tilt = clamped;
    }
  } else if (directionalCount > 0 && !Number.isFinite(rawSum)) {
    notes.push(
      "abstain: the weighted directional sum failed a finiteness guard (NaN/Infinity) — no tilt is fabricated",
    );
  }

  let streak = 0;
  const first = inWindow[0];
  if (first !== undefined) {
    const lead = directionOf(first.cls);
    if (lead !== 0) {
      for (const a of inWindow) {
        if (directionOf(a.cls) !== lead) break;
        streak += lead;
      }
    }
  }

  if (outOfWindow > 0) {
    notes.push(
      `${outOfWindow} row(s) outside the ${WINDOW_DAYS}-day window (before ${cutoffKey} or after ${asOfKey}) were excluded`,
    );
  }
  if (skippedKeys.length > 0) {
    notes.push(
      `${skippedKeys.length} row(s) with an unparseable dateKey were skipped — never guessed into the window (e.g. "${skippedKeys[0]}")`,
    );
  }
  if (withdrawnCount > 0) {
    notes.push(
      `${withdrawnCount} rating withdrawal(s) ignored — a withdrawn rating carries no directional signal (the agency stopped coverage; an administrative act, not a credit view) and is excluded from sampleCount`,
    );
  }

  if (tilt === null) {
    const reason =
      inWindow.length === 0
        ? `no rating actions fall inside the ${WINDOW_DAYS}-day window before ${asOfKey}`
        : directionalCount === 0
          ? `all ${inWindow.length} in-window action(s) are non-directional (reaffirmations, stable outlooks, withdrawals, unknown wording) — nothing upgraded or downgraded the credit`
          : `the weighted directional sum failed a finiteness guard (NaN/Infinity) — refusing to fabricate a tilt`;
    notes.push(`abstain: ${reason}`);
    return {
      tilt: null,
      streak,
      sampleCount,
      verdict: `Rating momentum not computable — ${reason}. Abstaining rather than guessing.`,
      notes,
    };
  }

  const mag = Math.abs(tilt);
  const headline =
    tilt === 0
      ? "NEUTRAL rating momentum — up-direction and down-direction evidence cancels out (tilt 0.00)"
      : `${mag >= 0.5 ? "STRONG" : mag >= 0.25 ? "MODERATE" : "SLIGHT"} ${tilt > 0 ? "POSITIVE" : "NEGATIVE"} rating momentum — tilt ${tilt.toFixed(2)}`;

  return {
    tilt,
    streak,
    sampleCount,
    verdict: `${headline} from ${sampleCount} in-window rating action(s) (${WINDOW_DAYS}-day window before ${asOfKey}, weight e^(−age/${DECAY_DAYS})); signed streak ${streak} from the most recent action${conflict ? "; agency conflict — tilt magnitude halved" : ""}. ${DISCLAIMER}.`,
    notes,
  };
}
