import { db } from "@/lib/db";
import { cacheGet, cacheSet, cacheDelete } from "./cache";

const SUFFIXES = [
  "ltd", "ltd.", "limited", "pvt", "pvt.", "private", "industries", "india",
  "co", "co.", "corp", "corp.", "corporation", "plc", "inc", "llp",
];

export function normalizeCompanyName(name: string): string {
  const tokens = name
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((t) => !SUFFIXES.includes(t));
  return tokens.join(" ");
}

export function nameMatchScore(a: string, b: string): number {
  const ta = normalizeCompanyName(a).split(" ").filter(Boolean);
  const tb = normalizeCompanyName(b).split(" ").filter(Boolean);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setB = new Set(tb);
  let hit = 0;
  for (const t of ta) if (setB.has(t)) hit++;
  const coverage = hit / ta.length;
  const lengthPenalty = Math.abs(ta.length - tb.length) / Math.max(ta.length, tb.length);
  return Math.max(0, coverage - 0.5 * lengthPenalty);
}

const RESOLVE_ALIASES: Record<string, string> = {
  "l t": "LT",
  "larsen toubro": "LT",
  ntpc: "NTPC",
  bhel: "BHEL",
  hal: "HAL",
  bel: "BEL",
  rvnl: "RVNL",
  ircon: "IRCON",
  rites: "RITES",
  sail: "SAIL",
  nmdc: "NMDC",
  ongc: "ONGC",
  ioc: "IOC",
  bpcl: "BPCL",
  hpcl: "HPCL",
  gail: "GAIL",
  pfc: "PFC",
  rec: "REC",
};

const COMMON_NOUNS = new Set([
  "company", "construction", "civil", "engineering", "infrastructure",
  "industries", "power", "transmission", "distribution", "steel", "cement",
  "auto", "automotive", "bank", "banking", "railways", "rail", "railway",
  "technology", "telecom", "textiles", "chemicals", "pharma",
  "pharmaceuticals", "energy", "oil", "gas", "mining", "realty", "estate",
  "logistics", "defence", "defense", "capital", "finance", "financial",
  "services", "solutions", "systems",
]);

export function isGenericDescriptor(name: string): boolean {
  if (!name) return false;
  const tokens = normalizeCompanyName(name).split(" ").filter(Boolean);
  if (tokens.length < 2) return false;
  return tokens.every((t) => COMMON_NOUNS.has(t));
}

export interface ResolvedCompany {
  ticker: string;
  sector: string | null;
  marketCapCr: number | null;
  score: number;
}

interface NameIndexEntry {
  ticker: string;
  name: string;
  sector: string | null;
  marketCapCr: number | null;
}

const RESOLVE_CACHE_KEY = "orderwin:name-index:v1";
const RESOLVE_TTL_MS = 10 * 60_000;

let nameIndex: NameIndexEntry[] | null = null;
let indexBuiltAt: number | null = null;

export function resetResolverCacheForTests(): void {
  nameIndex = null;
  indexBuiltAt = null;
  cacheDelete(RESOLVE_CACHE_KEY);
}

async function ensureNameIndex(): Promise<NameIndexEntry[]> {
  if (nameIndex && Date.now() - (indexBuiltAt ?? 0) < RESOLVE_TTL_MS) return nameIndex;
  const hit = cacheGet<NameIndexEntry[]>(RESOLVE_CACHE_KEY);
  if (hit && !hit.stale) {
    nameIndex = hit.value;
    indexBuiltAt = hit.fetchedAt;
    return nameIndex;
  }
  const [live, deep] = await Promise.all([
    db.liveStock.findMany({
      where: { type: "stock" },
      select: { ticker: true, name: true, sector: true, marketCapCr: true },
    }),
    db.company.findMany({
      select: { ticker: true, name: true, sector: true, marketCapCr: true },
    }),
  ]);
  const byTicker = new Map<string, NameIndexEntry>();
  for (const r of [...live, ...deep]) {
    const existing = byTicker.get(r.ticker);

    if (!existing || r.marketCapCr != null || existing.marketCapCr == null) {
      byTicker.set(r.ticker, { ticker: r.ticker, name: r.name, sector: r.sector, marketCapCr: r.marketCapCr });
    }
  }
  nameIndex = [...byTicker.values()];
  indexBuiltAt = Date.now();
  cacheSet(RESOLVE_CACHE_KEY, nameIndex, RESOLVE_TTL_MS);
  return nameIndex;
}

export async function resolveCompanies(names: string[]): Promise<Map<string, ResolvedCompany | null>> {
  const out = new Map<string, ResolvedCompany | null>();
  const unique = [...new Set(names.filter((n) => n && n.length >= 3))];
  if (unique.length === 0) return out;
  const index = await ensureNameIndex();

  const exact = new Map<string, NameIndexEntry>();
  const byTicker = new Map<string, NameIndexEntry>();
  for (const e of index) {
    byTicker.set(e.ticker, e);
    const key = normalizeCompanyName(e.name);
    if (!key) continue;
    if (!exact.has(key)) exact.set(key, e);
  }

  for (const raw of unique) {

    if (isGenericDescriptor(raw)) {
      out.set(raw, null);
      continue;
    }
    const norm = normalizeCompanyName(raw);
    if (!norm) {

      out.set(raw, null);
      continue;
    }

    const aliasTicker = norm ? RESOLVE_ALIASES[norm] : undefined;
    const aliasHit = aliasTicker ? byTicker.get(aliasTicker) : undefined;
    if (aliasHit) {
      out.set(raw, { ticker: aliasHit.ticker, sector: aliasHit.sector, marketCapCr: aliasHit.marketCapCr, score: 1 });
      continue;
    }

    if (!norm.includes(" ")) {
      const tickerHit = byTicker.get(norm.toUpperCase());
      if (tickerHit) {
        out.set(raw, { ticker: tickerHit.ticker, sector: tickerHit.sector, marketCapCr: tickerHit.marketCapCr, score: 1 });
        continue;
      }
    }
    const exactHit = norm ? exact.get(norm) : undefined;
    if (exactHit) {
      out.set(raw, { ticker: exactHit.ticker, sector: exactHit.sector, marketCapCr: exactHit.marketCapCr, score: 1 });
      continue;
    }

    let best: { entry: NameIndexEntry; score: number } | null = null;
    for (const e of index) {
      const en = normalizeCompanyName(e.name);
      if (!en) continue;
      if (en.startsWith(norm) || norm.startsWith(en)) {
        const score = nameMatchScore(raw, e.name);
        if (score > 0 && (!best || score > best.score)) best = { entry: e, score };
      }
    }
    if (!best || best.score < 0.5) {

      for (const e of index) {
        const score = nameMatchScore(raw, e.name);
        if (score >= 0.55 && (!best || score > best.score)) best = { entry: e, score };
      }
    }
    out.set(raw, best ? { ticker: best.entry.ticker, sector: best.entry.sector, marketCapCr: best.entry.marketCapCr, score: best.score } : null);
  }
  return out;
}
