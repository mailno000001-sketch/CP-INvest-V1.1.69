import { db } from "@/lib/db";
import { splitCsvLine } from "./csv-line";

import { httpFetch, readBodyBounded } from "./http";
import { dedupeAndCreateMany, dedupeWhere } from "./persist-dedupe";
import type { CorporateActionKind } from "@/lib/engine/corporate-actions";

const COLUMN_ALIASES: Record<string, string[]> = {
  symbol: ["symbol"],
  series: ["series"],
  faceValue: ["face value", "facevalue", "face_value", "face val"],
  security: ["security", "security name", "company", "name of company"],
  purpose: ["purpose", "purpose of action", "subject"],
  exDate: ["ex date", "exdate", "ex_date", "ex-date"],
  recordDate: ["record date", "recorddate", "record_date", "record-date"],
};

export interface NseCorpActionRow {
  symbol: string;
  series: string;
  faceValue: string;
  security: string;
  purpose: string;
  exDateKey: string | null;
  recordDateKey: string | null;
}

export interface NseCorpActionsParseResult {
  rows: NseCorpActionRow[];

  lines: number;

  skipped: number;

  unclassified: number;
  note: string;
}

export interface NseCorpActionsDirectResult {
  ok: boolean;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

export function parseNseDateKey(raw: string): string | null {
  const v = (raw ?? "").trim();
  if (v === "") return null;
  const months: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  };
  let m = /^(\d{1,2})[- /]([A-Za-z]{3,4})[- /](\d{4})$/.exec(v);
  if (m) {
    const mon = months[m[2]!.toLowerCase()];
    if (mon == null) return null;
    return isoDateKeyOf(Number(m[3]), mon, Number(m[1]));
  }
  m = /^(\d{1,2})[- /](\d{1,2})[- /](\d{4})$/.exec(v);
  if (m) return isoDateKeyOf(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{4})[- /](\d{1,2})[- /](\d{1,2})$/.exec(v);
  if (m) return isoDateKeyOf(Number(m[1]), Number(m[2]), Number(m[3]));
  return null;
}

export function isoDateKeyOf(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  if (y < 1990 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));

  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function classifyNsePurpose(purpose: string): CorporateActionKind | null {
  const v = (purpose ?? "").toLowerCase();
  if (v === "") return null;
  if (/buy[- ]?back|buyback/.test(v)) return "BUYBACK";
  if (/bonus/.test(v)) return "BONUS";
  if (/stock split|sub[- ]?divi|face value split|consolidation|reverse split/.test(v)) return "SPLIT";
  if (/rights|renunciation/.test(v)) return "RIGHTS";
  if (/dividend/.test(v)) return "DIVIDEND";
  if (/demerger|amalgamation|merger|acquisition|takeover/.test(v)) return "ACQUISITION";
  if (/divest|sale of (business|division|unit|subsidiary)/.test(v)) return "DIVESTMENT";
  if (/delist|exit offer/.test(v)) return "DELISTING";
  if (/name change|change of name|renamed/.test(v)) return "NAME-CHANGE";
  if (/\b(agm|egm|general meeting|postal ballot|board meeting)\b/.test(v)) return "AGM";
  return null;
}

export function extractNseDividendAmounts(purpose: string): number[] {
  const out: number[] = [];
  const re = /rs\.?\s*([\d]+(?:[.,]\d+)*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(purpose ?? "")) !== null) {
    const captured = m[1]!;
    const raw = captured.includes(".")
      ? captured.replace(/,/g, "")
      : captured.replace(/,(\d{2})$/, ".$1").replace(/,/g, "");
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0 && n < 10_000) out.push(Math.round(n * 1000) / 1000);
  }
  return [...new Set(out)];
}

function canon(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_]+/g, " ").replace(/[^a-z0-9 ]/g, "").trim();
}

export function parseNseCorpActionsCsv(csvText: string): NseCorpActionsParseResult {
  const out: NseCorpActionRow[] = [];
  const text = typeof csvText === "string" ? csvText : "";
  if (text.trim() === "") {
    return { rows: [], lines: 0, skipped: 0, unclassified: 0, note: "empty CSV text — nothing to parse (honest)" };
  }
  const lines = text.split(/\r?\n/);

  let headerIdx = -1;
  let colIdx: Record<string, number> = {};
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const cells = splitCsvLine(lines[i]!, true).map(canon);
    const idx: Record<string, number> = {};
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      const at = cells.findIndex((c) => aliases.includes(c));
      if (at >= 0) idx[field] = at;
    }
    if (idx.symbol != null && idx.purpose != null) {
      headerIdx = i;
      colIdx = idx;
      break;
    }
  }
  if (headerIdx === -1) {
    return { rows: [], lines: 0, skipped: 0, unclassified: 0, note: "no recognizable header (SYMBOL + PURPOSE columns not found) — honest empties, never guessed" };
  }
  let lines_ = 0;
  let skipped = 0;
  let unclassified = 0;
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === "") continue;
    lines_++;
    const cells = splitCsvLine(raw, true);
    const at = (field: string): string => (colIdx[field] != null ? (cells[colIdx[field]] ?? "").trim() : "");
    const symbol = at("symbol");
    const security = at("security");
    const purpose = at("purpose");
    if (symbol === "" || security === "" || purpose === "") {
      skipped++;
      continue;
    }
    if (classifyNsePurpose(purpose) === null) {
      unclassified++;
      continue;
    }
    out.push({
      symbol: symbol.toUpperCase(),
      series: at("series").toUpperCase(),
      faceValue: at("faceValue"),
      security,
      purpose,
      exDateKey: parseNseDateKey(at("exDate")),
      recordDateKey: parseNseDateKey(at("recordDate")),
    });
  }
  return {
    rows: out,
    lines: lines_,
    skipped,
    unclassified,
    note: `${lines_} data line(s): ${out.length} parsed action row(s), ${skipped} skipped (missing symbol/security/purpose), ${unclassified} unclassified PURPOSE vocabulary (skipped, counted — never guessed)`,
  };
}

const CORP_ACTIONS_CSV_URL = "https://archives.nseindia.com/products/content/corp_actions.csv";
const FETCH_TIMEOUT_MS = 20_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export async function fetchNseCorpActionsDirect(): Promise<NseCorpActionsDirectResult> {
  try {
    const res = await httpFetch(CORP_ACTIONS_CSV_URL, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/csv,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
      cache: "no-store",
    });
    if (!res.ok) {
      return {
        ok: false,
        rowsSeen: 0,
        rowsWritten: 0,
        note: `NSE corp-actions CSV unreachable: HTTP ${res.status} (Akamai blocks datacenter IPs; the desktop build fetches it directly — the AI search fallback carries this sweep)`,
      };
    }
    const csv = await readBodyBounded(res, FETCH_TIMEOUT_MS);
    const parsed = parseNseCorpActionsCsv(csv);
    if (parsed.rows.length === 0) {
      return { ok: true, rowsSeen: 0, rowsWritten: 0, note: `NSE corp-actions CSV: ${parsed.note}` };
    }

    const symbols = [...new Set(parsed.rows.map((r) => r.symbol))];
    const companyBySymbol = new Map<string, { ticker: string; name: string; sector: string | null; marketCapCr: number | null }>();
    try {
      const companies = await db.company.findMany({
        where: { ticker: { in: symbols } },
        select: { ticker: true, name: true, sector: true, marketCapCr: true },
      });
      for (const c of companies) companyBySymbol.set(c.ticker.toUpperCase(), c);
      const missing = symbols.filter((s) => !companyBySymbol.has(s));
      if (missing.length > 0) {
        const live = await db.liveStock.findMany({
          where: { ticker: { in: missing } },
          select: { ticker: true, name: true, sector: true, marketCapCr: true },
        });
        for (const l of live) {
          if (!companyBySymbol.has(l.ticker.toUpperCase())) {
            companyBySymbol.set(l.ticker.toUpperCase(), l);
          }
        }
      }
    } catch {
    }

    const byKey = new Map<string, PrismaCorpActionRowInput>();
    let unresolved = 0;
    for (const r of parsed.rows) {
      const anchor = r.exDateKey ?? r.recordDateKey;
      if (anchor == null) continue;
      const company = companyBySymbol.get(r.symbol) ?? null;
      if (company == null) unresolved++;
      const kind = classifyNsePurpose(r.purpose)!;
      const title = `${r.security} — ${r.purpose} (NSE calendar: ex ${r.exDateKey ?? "—"} · record ${r.recordDateKey ?? "—"})`.slice(0, 240);
      const companyName = company?.name ?? r.security;
      const dateKey = anchor;
      const key = `${companyName}|${dateKey}|${title}`;
      if (byKey.has(key)) continue;
      byKey.set(key, {
        ticker: company?.ticker ?? null,
        companyName,
        kind,
        dateKey,
        occurredAt: new Date(`${dateKey}T00:00:00Z`),
        valueCr: null,
        ratio: null,
        recordDateKey: r.recordDateKey,
        exDateKey: r.exDateKey,
        title,
        snippet: `series ${r.series || "—"}${r.faceValue ? ` · face value ₹${r.faceValue}` : ""} · symbol ${r.symbol}`.slice(0, 400),
        sourceUrl: CORP_ACTIONS_CSV_URL,
        source: "NSE corporate-actions calendar (deterministic CSV)",
        sector: company?.sector ?? null,
        marketCapCr: company?.marketCapCr ?? null,
      });
    }
    const rows = [...byKey.values()];
    let written = 0;
    try {
      written = await dedupeAndCreateMany(rows, {
        findExisting: async () =>
          db.corporateActionRow.findMany({
            ...dedupeWhere(rows),
          }),
        createMany: async (fresh) => (await db.corporateActionRow.createMany({ data: fresh })).count,
      });
    } catch (e) {
      return {
        ok: false,
        rowsSeen: parsed.rows.length,
        rowsWritten: 0,
        note: `NSE corp-actions CSV parsed ${parsed.rows.length} row(s) but the persist failed: ${(e as Error).message?.slice(0, 120)}`,
      };
    }

    let dividendEventsWritten = 0;
    for (const r of parsed.rows) {
      const ticker = companyBySymbol.get(r.symbol)?.ticker ?? null;
      if (!ticker || r.exDateKey == null) continue;
      if (classifyNsePurpose(r.purpose) !== "DIVIDEND") continue;
      for (const amount of extractNseDividendAmounts(r.purpose)) {
        try {
          await db.dividendEvent.upsert({
            where: { ticker_exDateKey_amount: { ticker, exDateKey: r.exDateKey, amount } },
            create: { ticker, exDateKey: r.exDateKey, amount, source: "nse-corp-actions" },
            update: {},
          });
          dividendEventsWritten++;
        } catch {
        }
      }
    }
    return {
      ok: true,
      rowsSeen: parsed.rows.length,
      rowsWritten: written,
      note: `NSE corp-actions CSV (deterministic, zero-AI): ${parsed.rows.length} parsed row(s) → ${rows.length} calendar row(s) → ${written} new row(s) persisted${dividendEventsWritten > 0 ? ` · ${dividendEventsWritten} exact DividendEvent row(s) written from the purpose amounts (extends the dividend record beyond Yahoo's 5y window)` : ""}${unresolved > 0 ? ` · ${unresolved} symbol(s) not in the stored universe (ticker null, honest)` : ""} · ${parsed.note}`,
    };
  } catch (e) {
    return {
      ok: false,
      rowsSeen: 0,
      rowsWritten: 0,
      note: `NSE corp-actions CSV fetch failed: ${(e as Error).message?.slice(0, 120)} (the AI search fallback carries this sweep)`,
    };
  }
}

type PrismaCorpActionRowInput = {
  ticker: string | null;
  companyName: string;
  kind: CorporateActionKind;
  dateKey: string;
  occurredAt: Date;
  valueCr: number | null;
  ratio: string | null;
  recordDateKey: string | null;
  exDateKey: string | null;
  title: string;
  snippet: string | null;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
};
