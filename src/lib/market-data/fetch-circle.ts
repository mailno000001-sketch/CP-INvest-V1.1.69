
export interface CircleSourceState {
  failCount: number;
  coolingUntil: number;
  lastNote: string;
  lastSuccessAt: number;
}

interface CircleStore {
  sources: Map<string, CircleSourceState>;
}

const g = globalThis as unknown as { __ccFetchCircle?: CircleStore };

function store(): CircleStore {
  if (!g.__ccFetchCircle) g.__ccFetchCircle = { sources: new Map() };
  return g.__ccFetchCircle;
}

function sourceState(sourceId: string): CircleSourceState {
  const s = store();
  let st = s.sources.get(sourceId);
  if (!st) {
    st = { failCount: 0, coolingUntil: 0, lastNote: "", lastSuccessAt: 0 };
    s.sources.set(sourceId, st);
  }
  return st;
}

export function markSourceCooling(sourceId: string, ms: number, note = ""): void {
  const st = sourceState(sourceId);
  st.failCount += 1;
  const now = Date.now();
  st.coolingUntil = Math.max(st.coolingUntil, now + Math.max(0, ms));
  st.lastNote = note || st.lastNote;
}

export function noteSourceSuccess(sourceId: string): void {
  const st = sourceState(sourceId);
  st.failCount = 0;
  st.coolingUntil = 0;
  st.lastNote = "";
  st.lastSuccessAt = Date.now();
}

function coolingLeftMs(sourceId: string): number {
  const st = store().sources.get(sourceId);
  if (!st) return 0;
  return Math.max(0, st.coolingUntil - Date.now());
}

export function isSourceCooling(sourceId: string): boolean {
  return coolingLeftMs(sourceId) > 0;
}

export function circleSnapshot(): Array<{
  sourceId: string;
  failCount: number;
  coolingLeftMs: number;
  lastNote: string;
  lastSuccessAt: number | null;
}> {
  const out: Array<{ sourceId: string; failCount: number; coolingLeftMs: number; lastNote: string; lastSuccessAt: number | null }> = [];
  for (const [id, st] of store().sources) {
    out.push({
      sourceId: id,
      failCount: st.failCount,
      coolingLeftMs: Math.max(0, st.coolingUntil - Date.now()),
      lastNote: st.lastNote,
      lastSuccessAt: st.lastSuccessAt || null,
    });
  }
  return out;
}

function defaultFailCooldownMs(failCount: number): number {
  if (failCount <= 1) return 60_000;
  const grown = 60_000 * Math.pow(2, Math.min(failCount - 1, 5));
  return Math.min(grown, 15 * 60_000);
}

export interface CircleLeg<T> {
  sourceId: string;
  label: string;
  fetch: () => Promise<T>;
  validate?: (result: T) => boolean;
  failCooldownMs?: (failCount: number) => number;
}

export interface CircleAttempt {
  sourceId: string;
  label: string;
  ok: boolean;
  note: string;
  ms: number;
  skippedCooling: boolean;
}

export interface CircleOutcome<T> {
  result: T;
  sourceId: string;
  label: string;
  attempts: CircleAttempt[];
}

export class FetchCircleError extends Error {
  attempts: CircleAttempt[];
  constructor(domain: string, attempts: CircleAttempt[]) {
    const lines = attempts.map((a) => `${a.label}: ${a.note}`);
    super(`all ${attempts.length} sources in the ${domain} circle are unavailable — ${lines.join(" | ")}`);
    this.name = "FetchCircleError";
    this.attempts = attempts;
  }
}

export async function runFetchCircle<T>(
  domain: string,
  legs: CircleLeg<T>[],
  opts?: { onAttempt?: (attempt: CircleAttempt) => void },
): Promise<CircleOutcome<T>> {
  if (!legs.length) throw new FetchCircleError(domain, []);
  const attempts: CircleAttempt[] = [];

  for (const leg of legs) {
    const coolLeft = coolingLeftMs(leg.sourceId);
    if (coolLeft > 0) {
      const attempt: CircleAttempt = {
        sourceId: leg.sourceId,
        label: leg.label,
        ok: false,
        note: `cooling down (~${Math.ceil(coolLeft / 60_000)} min left) — skipped instantly`,
        ms: 0,
        skippedCooling: true,
      };
      attempts.push(attempt);
      opts?.onAttempt?.(attempt);
      continue;
    }

    const started = Date.now();
    try {
      const result = await leg.fetch();
      const valid = leg.validate ? leg.validate(result) : result != null;
      if (!valid) {
        throw new Error("served no usable data");
      }
      noteSourceSuccess(leg.sourceId);
      const attempt: CircleAttempt = {
        sourceId: leg.sourceId,
        label: leg.label,
        ok: true,
        note: "served",
        ms: Date.now() - started,
        skippedCooling: false,
      };
      attempts.push(attempt);
      opts?.onAttempt?.(attempt);
      return { result, sourceId: leg.sourceId, label: leg.label, attempts };
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      const st = store().sources.get(leg.sourceId);
      const failCount = (st?.failCount ?? 0) + 1;
      const cooldown = leg.failCooldownMs ? leg.failCooldownMs(failCount) : defaultFailCooldownMs(failCount);
      markSourceCooling(leg.sourceId, cooldown, msg.slice(0, 160));
      const attempt: CircleAttempt = {
        sourceId: leg.sourceId,
        label: leg.label,
        ok: false,
        note: `${msg.slice(0, 160)} (cooldown ${Math.round(cooldown / 60_000)} min)`,
        ms: Date.now() - started,
        skippedCooling: false,
      };
      attempts.push(attempt);
      opts?.onAttempt?.(attempt);
    }
  }

  throw new FetchCircleError(domain, attempts);
}
