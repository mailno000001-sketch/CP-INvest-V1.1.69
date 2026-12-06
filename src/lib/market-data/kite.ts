import { splitCsvLine as splitCsvLineShared } from "./csv-line";
import { httpFetch, readBodyBounded, logFetchFailure } from "./http";

const KITE_URL = "https://api.kite.trade/instruments";
const KITE_TTL = 24 * 3600_000;
const TIMEOUT = 60_000;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export interface KiteScrip {
  ticker: string;
  name: string;
  bseCode: string;
}

interface Store {
  at: number;
  named: KiteScrip[];
  inFlight: Promise<KiteScrip[]> | null;
}

const g = globalThis as unknown as { __kiteStore?: Store };

function store(): Store {
  if (!g.__kiteStore) g.__kiteStore = { at: 0, named: [], inFlight: null };
  return g.__kiteStore;
}

function isDebtCode(s: string): boolean {
  return s.includes("-") || /^[0-9]{2,}[A-Z]{1,6}[0-9]{2,}$/.test(s);
}

function isFundName(name: string): boolean {
  const n = name.toUpperCase();
  return (
    n.includes("MUTUAL FUND") ||
    /^[0-9]/.test(n) && /SDL|GOI|LOAN|BOND|TREASURY/i.test(n) ||
    /^(GOI|SDL|TREASURY)/.test(n)
  );
}

function splitCsvLine(line: string): string[] {
  return splitCsvLineShared(line);
}

function parseKiteCsv(text: string): KiteScrip[] {
  const lines = text.split("\n");
  const out: KiteScrip[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (!line.endsWith(",EQ,BSE,BSE")) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 12) continue;
    const sym = (cols[2] ?? "").trim().toUpperCase();
    const name = (cols[3] ?? "").trim();
    const bseCode = (cols[1] ?? "").trim();
    if (!sym || !bseCode) continue;
    if (isDebtCode(sym)) continue;
    if (sym.includes("INAV")) continue;
    if (!name || isFundName(name)) continue;
    if (seen.has(sym)) continue;
    seen.add(sym);
    out.push({ ticker: sym, name, bseCode });
  }
  return out;
}

export async function fetchKiteNamedScrips(force = false): Promise<KiteScrip[]> {
  const s = store();
  if (!force && s.named.length && Date.now() - s.at < KITE_TTL) return s.named;
  if (s.inFlight) return s.inFlight;

  const run = (async () => {
    let scrips: KiteScrip[] = [];
    try {

      const res = await httpFetch(KITE_URL, {
        timeoutMs: TIMEOUT,
        headers: { "User-Agent": UA, Accept: "text/csv" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`kite HTTP ${res.status}`);
      const text = await readBodyBounded(res, TIMEOUT);
      scrips = parseKiteCsv(text);
      s.named = scrips;
      s.at = Date.now();
      console.log(`[kite] ${scrips.length} clean named BSE scrips loaded`);
    } catch (err) {
      logFetchFailure("[kite] instruments fetch failed", (err as Error).message);
      if (s.named.length) scrips = s.named;
    }
    return scrips;
  })();

  s.inFlight = run;
  try {
    return await run;
  } finally {
    s.inFlight = null;
  }
}

export async function kiteDormantStocks(covered: Set<string>): Promise<KiteScrip[]> {
  const scrips = await fetchKiteNamedScrips();
  return scrips.filter((sc) => !covered.has(sc.ticker));
}
