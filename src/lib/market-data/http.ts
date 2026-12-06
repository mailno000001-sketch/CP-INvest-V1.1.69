const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_HOST_CONCURRENCY = Number.parseInt(process.env.MARKET_DATA_HTTP_HOST_CONCURRENCY ?? "6", 10) || 6;
const CIRCUIT_THRESHOLD = Number.parseInt(process.env.MARKET_DATA_HTTP_CIRCUIT_THRESHOLD ?? "6", 10) || 6;
const CIRCUIT_COOLDOWN_MS = Number.parseInt((process.env.MARKET_DATA_HTTP_CIRCUIT_COOLDOWN_MS ?? "60000").replace(/_/g, ""), 10) || 60_000;

export const HTTP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

interface HttpFetchOptions extends RequestInit {

  timeoutMs?: number;

  noCircuit?: boolean;

  bare?: boolean;
}

class HttpCircuitOpenError extends Error {
  constructor(host: string, cooldownLeftMs: number) {
    super(
      cooldownLeftMs > 0
        ? `[http] circuit OPEN for ${host} (${Math.ceil(cooldownLeftMs / 1000)}s left) — skipped instantly`
        : `[http] circuit OPEN for ${host} (half-open probe already in flight) — skipped instantly`,
    );
    this.name = "HttpCircuitOpenError";
  }
}

interface CircuitEntry { fails: number; openedAt: number; halfOpen: boolean; loggedOpen: boolean }
interface SemaphoreEntry { active: number; queue: Array<() => void> }
interface HttpGlobal {
  __ccHttpCircuit?: Map<string, CircuitEntry>;
  __ccHttpSem?: Map<string, SemaphoreEntry>;
  __ccHttpLastLog?: number;
}
const hg = globalThis as unknown as HttpGlobal;

function circuitMap(): Map<string, CircuitEntry> {
  if (!hg.__ccHttpCircuit) hg.__ccHttpCircuit = new Map();
  return hg.__ccHttpCircuit;
}
function semaphoreMap(): Map<string, SemaphoreEntry> {
  if (!hg.__ccHttpSem) hg.__ccHttpSem = new Map();
  return hg.__ccHttpSem;
}

export function httpCircuitSnapshot(): Array<{ host: string; consecutiveFails: number; openForMsLeft: number | null }> {
  const now = Date.now();
  return [...circuitMap().entries()].map(([host, c]) => ({
    host,
    consecutiveFails: c.fails,
    openForMsLeft: c.openedAt && now - c.openedAt < CIRCUIT_COOLDOWN_MS ? CIRCUIT_COOLDOWN_MS - (now - c.openedAt) : null,
  }));
}

const COOLDOWN_MESSAGE_RE = /circuit OPEN|cooling down|rate.?limit|HTTP 429|cooldown|backoff|too many requests/i;

export function isCooldownState(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : String(err ?? "");
  return COOLDOWN_MESSAGE_RE.test(msg);
}

export function logFetchFailure(prefix: string, err: unknown): void {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : String(err ?? "");
  if (isCooldownState(msg)) {
    console.warn(`${prefix} — cooldown (normal rate-limit state, failover continues down the priority chain): ${msg.slice(0, 160)}`);
  } else {
    console.error(`${prefix}: ${msg.slice(0, 160)}`);
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return "(unknown-host)";
  }
}

function logCircuit(host: string, open: boolean): void {
  const now = Date.now();
  if (hg.__ccHttpLastLog && now - hg.__ccHttpLastLog < 30_000) return;
  hg.__ccHttpLastLog = now;
  if (open) console.warn(`[http] circuit OPEN ${host} — ${CIRCUIT_THRESHOLD} consecutive hard failures; skipping for ${Math.round(CIRCUIT_COOLDOWN_MS / 1000)}s`);
  else console.log(`[http] circuit closed ${host} — serving again`);
}

async function withHostSlot<T>(host: string, fn: () => Promise<T>): Promise<T> {
  const map = semaphoreMap();
  let entry = map.get(host);
  if (!entry) {
    entry = { active: 0, queue: [] };
    map.set(host, entry);
  }
  if (entry.active >= DEFAULT_HOST_CONCURRENCY) {
    await new Promise<void>((resolve) => entry!.queue.push(resolve));
  } else {
    entry.active++;
  }
  try {
    return await fn();
  } finally {
    entry.active--;
    const next = entry.queue.shift();
    if (next) {
      entry.active++;
      next();
    }
  }
}

function circuitCheck(host: string): void {
  const c = circuitMap().get(host);
  if (!c || !c.openedAt) return;
  const since = Date.now() - c.openedAt;
  if (since < CIRCUIT_COOLDOWN_MS) throw new HttpCircuitOpenError(host, CIRCUIT_COOLDOWN_MS - since);

  if (c.halfOpen) throw new HttpCircuitOpenError(host, 0);
  c.halfOpen = true;
}

function circuitRecordSuccess(host: string): void {
  const c = circuitMap().get(host);
  if (c && (c.fails !== 0 || c.openedAt !== 0 || c.halfOpen || c.loggedOpen)) {
    if (c.loggedOpen) logCircuit(host, false);
    circuitMap().set(host, { fails: 0, openedAt: 0, halfOpen: false, loggedOpen: false });
  }
}

function circuitRecordFailure(host: string): void {
  const c = circuitMap().get(host) ?? { fails: 0, openedAt: 0, halfOpen: false, loggedOpen: false };
  c.fails++;
  if (c.halfOpen || (c.fails >= CIRCUIT_THRESHOLD && c.openedAt === 0)) {
    c.openedAt = Date.now();
    c.halfOpen = false;
    c.loggedOpen = true;
    logCircuit(host, true);
  }
  circuitMap().set(host, c);
}

function circuitSettleProbe(host: string): void {
  const c = circuitMap().get(host);
  if (c && c.halfOpen && c.openedAt !== 0) c.halfOpen = false;
}

function isHardFailure(status: number): boolean {
  return status === 429;
}

function mergeHeaders(caller: HeadersInit | undefined, bare = false): Record<string, string> {
  const out: Record<string, string> = bare
    ? {}
    : {
        "user-agent": HTTP_UA,
        accept: "application/json, text/plain, text/html, */*",
        "accept-language": "en-IN,en;q=0.9",
      };
  if (caller) {
    if (typeof (caller as unknown as Iterable<[string, string]>)[Symbol.iterator] === "function") {
      for (const [k, v] of caller as unknown as Iterable<[string, string]>) out[k.toLowerCase()] = v;
    } else {
      for (const [k, v] of Object.entries(caller as Record<string, string>)) out[k.toLowerCase()] = String(v);
    }
  }
  return out;
}

function isAbortError(err: unknown): boolean {
  return (err as { name?: string } | null)?.name === "AbortError";
}

export async function httpFetch(url: string, opts: HttpFetchOptions = {}): Promise<Response> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, noCircuit = false, bare = false, signal, ...rest } = opts;
  const host = hostOf(url);
  if (!noCircuit) circuitCheck(host);

  return withHostSlot(host, async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);

    const onExternalAbort = () => ctrl.abort();
    if (signal) {
      if (signal.aborted) ctrl.abort();
      else signal.addEventListener("abort", onExternalAbort);
    }
    try {
      const res = await fetch(url, {
        ...rest,
        signal: ctrl.signal,
        headers: mergeHeaders(rest.headers, bare),
        ...(rest.cache ? {} : { cache: "no-store" }),
      });
      if (!noCircuit) {
        if (res.ok) circuitRecordSuccess(host);
        else if (isHardFailure(res.status)) circuitRecordFailure(host);
      }
      return res;
    } catch (err) {
      if (!noCircuit) {
        if (isAbortError(err)) {
          if (!signal?.aborted) circuitRecordFailure(host);
        } else if (err instanceof TypeError && process.env.NODE_ENV !== "test") {
          circuitRecordFailure(host);
        }
      }
      throw err;
    } finally {
      clearTimeout(t);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
      if (!noCircuit) circuitSettleProbe(host);
    }
  });
}

export function resetHttpStateForTests(): void {
  hg.__ccHttpCircuit?.clear();
  hg.__ccHttpSem?.clear();
  hg.__ccHttpLastLog = 0;
}

export async function readBodyBounded(res: Response, budgetMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      res.text(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const e = new Error(`body read exceeded ${budgetMs}ms (bounded-body law, v1.1.7)`);
          e.name = "AbortError";
          reject(e);
        }, budgetMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (timedOut) await res.body?.cancel().catch(() => {});
  }
}

export async function readBodyBoundedAsBytes(res: Response, budgetMs = DEFAULT_TIMEOUT_MS): Promise<ArrayBuffer> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      res.arrayBuffer(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const e = new Error(`body read exceeded ${budgetMs}ms (bounded-body law, v1.1.7)`);
          e.name = "AbortError";
          reject(e);
        }, budgetMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (timedOut) await res.body?.cancel().catch(() => {});
  }
}
