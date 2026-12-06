import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";

export const PORTFOLIO_TYPES = ["coffee-can", "quality", "value", "custom"] as const;
export type PortfolioType = (typeof PORTFOLIO_TYPES)[number];

export const PORTFOLIO_TYPE_LABELS: Record<PortfolioType, string> = {
  "coffee-can": "Saurabh Mukherjea portfolio",
  quality: "Quality portfolio",
  value: "Value portfolio",
  custom: "Custom portfolio",
};

const PORTFOLIO_TYPE_LABELS_WIDE: Record<string, string> = {
  ...PORTFOLIO_TYPE_LABELS,
  imported: "Imported portfolio (broker facts, not a thesis)",
};

export interface HydratedHolding {
  id: string;
  companyId: string;
  ticker: string;
  name: string;
  sector: string;
  allocationPct: number;
  purchasePrice: number;
  purchaseDate: string | null;
  quantity: number | null;
  thesis: string;
  createdAt: string;

  currentPrice: number | null;
  priceChangePct: number | null;
  valuationVerdict: string | null;
  qualityScore: number | null;
  compounderScore: number | null;
  intelligentInvestorScore: number | null;
  riskLevel: number | null;
  coffeeCanStatus: string | null;
  marginOfSafetyPct: number | null;
  classification: string | null;
  latestReview: { id: string; date: string; status: string } | null;
}

export interface HydratedPortfolio {
  id: string;
  name: string;
  type: string;
  typeLabel: string;
  note: string | null;
  createdAt: string;
  holdings: HydratedHolding[];
  totals: {
    holdingsCount: number;
    allocationSum: number;
    avgCompounder: number | null;
    avgQuality: number | null;
    highRiskCount: number;
    latestReviewStatuses: Record<string, number>;
  };
  noteOnPrice: string;
}

const PRICE_NOTE =
  "Holdings are never flagged for sale on price moves. Price change since purchase is displayed as INFORMATION; the annual thesis review judges fundamentals only — 'the business', not 'the quote'.";

async function hydrate(raw: {
  id: string;
  name: string;
  type: string;
  note: string | null;
  createdAt: Date;
  holdings: {
    id: string;
    companyId: string;
    allocationPct: number;
    purchasePrice: number;
    purchaseDate: string | null;
    quantity: number | null;
    thesis: string;
    createdAt: Date;
    reviews: { id: string; date: string; status: string }[];
  }[];
}): Promise<HydratedPortfolio> {
  const details = await Promise.all(
    raw.holdings.map(async (h) => ({ h, detail: await getStockDetail(h.companyId) })),
  );
  const holdings: HydratedHolding[] = details.map(({ h, detail }) => {
    const p = detail?.profile;
    const price = p?.price ?? null;
    const priceChangePct =
      price !== null && h.purchasePrice > 0 ? ((price - h.purchasePrice) / h.purchasePrice) * 100 : null;
    const sortedReviews = [...(h.reviews ?? [])].sort((a, b) => (a.date < b.date ? 1 : -1));
    return {
      id: h.id,
      companyId: h.companyId,
      ticker: p?.ticker ?? h.companyId,
      name: p?.name ?? h.companyId,
      sector: p?.sector ?? "—",
      allocationPct: h.allocationPct,
      purchasePrice: h.purchasePrice,
      purchaseDate: h.purchaseDate,
      quantity: h.quantity,
      thesis: h.thesis,
      createdAt: h.createdAt.toISOString(),
      currentPrice: price,
      priceChangePct,
      valuationVerdict: detail?.finalReport?.valuationVerdict ?? null,
      qualityScore: detail?.businessQuality?.total ?? null,
      compounderScore: detail?.compounder?.total ?? null,
      intelligentInvestorScore: detail?.intelligentInvestor?.total ?? null,
      riskLevel: detail?.redFlags?.highCount ?? null,
      coffeeCanStatus: detail?.coffeeCan?.status ?? null,
      marginOfSafetyPct: detail?.marginOfSafety?.mosBasePct ?? null,
      classification: detail?.finalReport?.classification ?? null,
      latestReview: sortedReviews[0] ?? null,
    };
  });

  const avg = (xs: (number | null)[]): number | null => {
    const v = xs.filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null;
  };
  const latestReviewStatuses: Record<string, number> = {};
  for (const h of holdings) {
    if (h.latestReview) latestReviewStatuses[h.latestReview.status] = (latestReviewStatuses[h.latestReview.status] ?? 0) + 1;
  }

  const type = (PORTFOLIO_TYPES as readonly string[]).includes(raw.type) ? (raw.type as PortfolioType) : "custom";
  return {
    id: raw.id,
    name: raw.name,
    type: raw.type,
    typeLabel: PORTFOLIO_TYPE_LABELS_WIDE[raw.type] ?? PORTFOLIO_TYPE_LABELS[type],
    note: raw.note,
    createdAt: raw.createdAt.toISOString(),
    holdings,
    totals: {
      holdingsCount: holdings.length,
      allocationSum: Math.round(holdings.reduce((s, h) => s + h.allocationPct, 0) * 10) / 10,
      avgCompounder: avg(holdings.map((h) => h.compounderScore)),
      avgQuality: avg(holdings.map((h) => h.qualityScore)),
      highRiskCount: holdings.filter((h) => (h.riskLevel ?? 0) >= 2).length,
      latestReviewStatuses,
    },
    noteOnPrice: PRICE_NOTE,
  };
}

export async function listPortfolios(): Promise<HydratedPortfolio[]> {
  const raws = await db.portfolio.findMany({
    include: { holdings: { where: { archivedAt: null }, include: { reviews: true } } },
    orderBy: { createdAt: "desc" },
  });
  const out: HydratedPortfolio[] = [];
  for (const r of raws) out.push(await hydrate(r));
  return out;
}

export async function getPortfolio(id: string): Promise<HydratedPortfolio | null> {
  const raw = await db.portfolio.findUnique({
    where: { id },
    include: { holdings: { where: { archivedAt: null }, include: { reviews: true } } },
  });
  if (!raw) return null;
  return hydrate(raw);
}

export async function createPortfolio(input: { name: string; type: string; note?: string }) {
  const type = (PORTFOLIO_TYPES as readonly string[]).includes(input.type) ? input.type : "custom";
  const note =
    input.note?.trim() ||
    (type === "coffee-can"
      ? "Strict Saurabh Mukherjea discipline: only companies passing the 10-year growth + returns test, bought with a margin of safety, held through noise."
      : type === "quality"
        ? "Quality at a fair price: exceptional businesses first, valuation second — never the reverse."
        : type === "value"
          ? "Value discipline: margin of safety demanded on every purchase; the red-flag panel must be clean before cheapness is trusted."
          : "Custom mandate — write your discipline here and hold yourself to it.");
  return db.portfolio.create({ data: { name: input.name, type, note } });
}

export interface HoldingInput {
  companyId: string;
  allocationPct: number;
  purchasePrice: number;
  purchaseDate?: string | null;
  quantity?: number | null;
  thesis: string;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function validatePurchaseDate(v: string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;

  if (!ISO_DATE_RE.test(v) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) {
    throw new Error("Purchase date must be an ISO calendar date (yyyy-mm-dd).");
  }
  return v;
}

export async function addHolding(portfolioId: string, input: HoldingInput) {
  const company = await db.company.findUnique({ where: { id: input.companyId } });
  if (!company) throw new Error("Company not found");
  if (!input.thesis || input.thesis.trim().length < 20)
    throw new Error("A written thesis (≥20 characters) is required — no thesis, no holding.");

  if (input.quantity !== undefined && input.quantity !== null && (!Number.isFinite(input.quantity) || input.quantity < 0))
    throw new Error("Quantity must be a non-negative number of shares.");

  if (typeof input.purchasePrice !== "number" || !Number.isFinite(input.purchasePrice))
    throw new Error("Purchase price must be a number.");

  if (!Number.isFinite(input.allocationPct) || input.allocationPct < 0 || input.allocationPct > 100)
    throw new Error("Allocation must be between 0 and 100 percent.");

  const portfolio = await db.portfolio.findUnique({ where: { id: portfolioId } });
  if (!portfolio) throw new Error("Portfolio not found");
  return db.holding.create({
    data: {
      portfolioId,
      companyId: input.companyId,
      allocationPct: Math.max(0, Math.min(100, input.allocationPct)),
      purchasePrice: Math.max(0, input.purchasePrice),
      purchaseDate: validatePurchaseDate(input.purchaseDate),
      quantity: input.quantity ?? null,
      thesis: input.thesis.trim(),
    },
  });
}

export async function updateHolding(id: string, patch: Partial<HoldingInput>) {
  const data: Record<string, unknown> = {};

  if (patch.allocationPct !== undefined) {
    if (!Number.isFinite(patch.allocationPct) || patch.allocationPct < 0 || patch.allocationPct > 100)
      throw new Error("Allocation must be between 0 and 100 percent.");
    data.allocationPct = Math.max(0, Math.min(100, patch.allocationPct));
  }
  if (patch.purchasePrice !== undefined) {
    if (typeof patch.purchasePrice !== "number" || !Number.isFinite(patch.purchasePrice))
      throw new Error("Purchase price must be a number.");
    data.purchasePrice = Math.max(0, patch.purchasePrice);
  }
  if (patch.purchaseDate !== undefined) data.purchaseDate = validatePurchaseDate(patch.purchaseDate);

  if (patch.quantity !== undefined) {
    if (patch.quantity !== null && (!Number.isFinite(patch.quantity) || patch.quantity < 0))
      throw new Error("Quantity must be a non-negative number of shares.");
    data.quantity = patch.quantity;
  }
  if (patch.thesis !== undefined) {
    if (!patch.thesis || patch.thesis.trim().length < 20) throw new Error("Thesis must stay substantive (≥20 characters).");
    data.thesis = patch.thesis.trim();
  }
  return db.holding.update({ where: { id }, data });
}

export type ImportBroker = "zerodha" | "dhan" | "groww";

export type ImportBrokerOrAuto = ImportBroker | "auto";

const IMPORT_BROKERS: readonly ImportBroker[] = ["zerodha", "dhan", "groww"];

export const IMPORT_BROKER_OR_AUTO_VALUES: readonly ImportBrokerOrAuto[] = ["zerodha", "dhan", "groww", "auto"];

const BROKER_LABELS: Record<ImportBroker, string> = {
  zerodha: "Zerodha",
  dhan: "Dhan",
  groww: "Groww",
};
const BROKER_PORTFOLIO_NAMES: Record<ImportBroker, string> = {
  zerodha: "Imported (Zerodha)",
  dhan: "Imported (Dhan)",
  groww: "Imported (Groww)",
};

export const ZERODHA_IMPORT_PORTFOLIO_NAME = BROKER_PORTFOLIO_NAMES.zerodha;
export const DHAN_IMPORT_PORTFOLIO_NAME = BROKER_PORTFOLIO_NAMES.dhan;
export const GROWW_IMPORT_PORTFOLIO_NAME = BROKER_PORTFOLIO_NAMES.groww;
export const ZERODHA_IMPORT_PORTFOLIO_NOTE =
  "broker import — quantity/price from contract notes, not a research thesis";

const importedHoldingThesis = (broker: ImportBroker) =>
  `Imported from a ${BROKER_LABELS[broker]} holdings file — quantity and average cost come from contract notes. ` +
  "This is a broker statement, not a research thesis; write your real thesis after reading the annual report.";

export class ZerodhaCsvParseError extends Error {}

export interface SkippedImportRow {
  symbol: string;
  reason: string;
}

export type ZerodhaSkippedRow = SkippedImportRow;

export interface HoldingsImportResult {
  portfolioId: string | null;
  added: number;
  updated: number;

  removed: number;
  skipped: number;

  skippedRows: SkippedImportRow[];

  tickers: string[];

  detectedBroker: ImportBroker;

  rowsRead: number;
}

export type ZerodhaImportResult = HoldingsImportResult;

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      continue;
    }
    if (ch === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.length > 1 || row[0] !== "") rows.push(row);
  return rows;
}

const normKey = (s: string) => s.replace(/\uFEFF/g, "").toLowerCase().replace(/[.\s]+/g, "").trim();

function stripSegmentSuffix(symbol: string): string {
  let s = symbol.toUpperCase().trim();
  const re = /-(EQ|BE|T1|BL|RL|IL|GC)$/;
  while (re.test(s)) s = s.replace(re, "");
  return s;
}

function parseCsvNumber(raw: string | undefined): number {
  if (raw == null) return NaN;
  const s = raw.replace(/[₹,\s]/g, "");
  if (s === "" || s === "-" || s === "—" || s === "–") return NaN;
  return Number(s);
}

const LOOKS_LIKE_SYMBOL = /^[A-Za-z0-9][A-Za-z0-9&\-.]{0,19}$/;

const LOOKS_LIKE_COMPANY_NAME = /^[A-Za-z][A-Za-z0-9&.'\- ]{1,59}$/;

interface BrokerSpec {
  id: ImportBroker;

  symbolKeys: string[];

  presenceOnlyKeys: string[];
  quantityKeys: string[];
  avgCostKeys: string[];

  signatureKeys: string[];

  nameLookup: boolean;

  pickSymbolColumn: (headerKeys: Map<string, number>) => number | null;

  noHeaderMessage: string;
}

function firstPresent(header: Map<string, number>, keys: string[]): number | null {
  for (const k of keys) {
    const idx = header.get(k);
    if (idx !== undefined) return idx;
  }
  return null;
}

function leftmostPresent(header: Map<string, number>, keys: string[]): number | null {
  let best: number | null = null;
  for (const k of keys) {
    const idx = header.get(k);
    if (idx !== undefined && (best === null || idx < best)) best = idx;
  }
  return best;
}

const BROKER_SPECS: Record<ImportBroker, BrokerSpec> = {
  zerodha: {

    id: "zerodha",
    symbolKeys: ["symbol", "equitysymbol"],
    presenceOnlyKeys: ["isin"],
    quantityKeys: ["quantity", "quantityavailable", "qty"],
    avgCostKeys: ["avgcost", "averagecost", "averageprice", "buyavg"],
    signatureKeys: [],
    nameLookup: false,
    pickSymbolColumn: (h) => firstPresent(h, ["symbol", "equitysymbol"]),
    noHeaderMessage: "no rows with a Symbol column found",
  },
  dhan: {

    id: "dhan",
    symbolKeys: ["tradingsymbol", "stock", "scripname", "securityname", "symbol", "instrument"],
    presenceOnlyKeys: ["isin"],
    quantityKeys: ["qty", "quantity", "totalqty", "netqty"],
    avgCostKeys: ["avgcost", "averagecost", "buyavg", "averageprice", "buyprice", "avgbuyprice"],
    signatureKeys: [],
    nameLookup: true,

    pickSymbolColumn: (h) =>
      firstPresent(h, ["tradingsymbol"]) ??
      leftmostPresent(h, ["stock", "scripname", "securityname", "symbol", "instrument"]),
    noHeaderMessage: "no rows with Dhan holdings columns found (expected Stock or Trading Symbol, Qty, Avg. Cost)",
  },
  groww: {

    id: "groww",
    symbolKeys: ["symbol", "stock", "company", "investedcompany", "name"],
    presenceOnlyKeys: ["isin"],
    quantityKeys: ["quantity", "qty", "netqty"],
    avgCostKeys: ["averageprice", "avgprice", "buyaverage", "avgcost"],
    signatureKeys: ["investedamount"],
    nameLookup: true,
    pickSymbolColumn: (h) => firstPresent(h, ["symbol", "stock", "company", "investedcompany", "name"]),
    noHeaderMessage: "no rows with Groww holdings columns found (expected Stock/Company, Quantity, Average Price)",
  },
};

interface ColumnMapping {
  symbol: number;
  quantity: number;
  avgCost: number;
}

function resolveColumns(spec: BrokerSpec, header: string[]): { mapping: ColumnMapping; score: number } | null {
  const headerKeys = new Map<string, number>();
  header.forEach((cell, i) => {
    const k = normKey(cell);
    if (k && !headerKeys.has(k)) headerKeys.set(k, i);
  });
  const symbol = spec.pickSymbolColumn(headerKeys);
  if (symbol === null) return null;
  const quantity = leftmostPresent(headerKeys, spec.quantityKeys);
  if (quantity === null) return null;
  const avgCost = leftmostPresent(headerKeys, spec.avgCostKeys);
  if (avgCost === null) return null;

  const vocabulary = new Set([
    ...spec.symbolKeys,
    ...spec.presenceOnlyKeys,
    ...spec.quantityKeys,
    ...spec.avgCostKeys,
    ...spec.signatureKeys,
  ]);
  let score = 0;
  for (const k of headerKeys.keys()) if (vocabulary.has(k)) score++;
  return { mapping: { symbol, quantity, avgCost }, score };
}

interface HeaderMatch {
  headerIdx: number;
  spec: BrokerSpec;
  mapping: ColumnMapping;
  score: number;
}

function findHeader(rows: string[][], broker: ImportBrokerOrAuto): HeaderMatch | null {
  for (let i = 0; i < rows.length; i++) {
    if (broker !== "auto") {
      const hit = resolveColumns(BROKER_SPECS[broker], rows[i]);
      if (hit) return { headerIdx: i, spec: BROKER_SPECS[broker], ...hit };
      continue;
    }
    let best: HeaderMatch | null = null;
    for (const b of IMPORT_BROKERS) {
      const spec = BROKER_SPECS[b];
      const hit = resolveColumns(spec, rows[i]);

      if (!hit || hit.score < 2) continue;
      if (!best || hit.score > best.score) best = { headerIdx: i, spec, ...hit };
    }
    if (best) return best;
  }
  return null;
}

export function detectBrokerFromCsv(csvText: string): ImportBroker | null {
  const rows = parseCsvRows(csvText ?? "");
  return findHeader(rows, "auto")?.spec.id ?? null;
}

const NAME_SUFFIX_TOKENS = new Set([
  "ltd", "ltd.", "limited", "inc", "inc.", "plc", "plc.", "corp", "corp.",
  "corporation", "co", "co.", "pvt", "pvt.", "llp", "p",
]);

function normalizeNameKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[()&,]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !NAME_SUFFIX_TOKENS.has(t))
    .join(" ")
    .trim();
}

type NameIndexEntry = { id: string; ticker: string; name: string; marketCapCr: number | null };

async function resolveCompanyByName(rawName: string, nameIndex: NameIndexEntry[]): Promise<NameIndexEntry | null> {
  const key = normalizeNameKey(rawName);
  if (!key) return null;
  const exact = nameIndex.find((c) => normalizeNameKey(c.name) === key);
  if (exact) return exact;
  const firstWord = key.split(" ")[0] ?? "";
  if (firstWord.length < 3) return null;
  const prefixHits = nameIndex
    .filter((c) => {
      const nk = normalizeNameKey(c.name);
      return nk === firstWord || nk.startsWith(firstWord + " ");
    })
    .sort((a, b) => (b.marketCapCr ?? Number.NEGATIVE_INFINITY) - (a.marketCapCr ?? Number.NEGATIVE_INFINITY));
  return prefixHits[0] ?? null;
}

export async function importHoldingsCsv(
  csvText: string,
  broker: ImportBrokerOrAuto = "auto",
): Promise<HoldingsImportResult> {
  const requested: ImportBrokerOrAuto = broker ?? "auto";
  if (requested !== "auto" && !IMPORT_BROKERS.includes(requested)) {
    throw new ZerodhaCsvParseError(`unknown broker "${requested}" — expected zerodha, dhan, groww or auto`);
  }
  const rows = parseCsvRows(csvText ?? "");

  const header = findHeader(rows, requested);
  if (!header) {
    if (requested === "auto") {
      throw new ZerodhaCsvParseError(
        "unrecognized holdings CSV — could not find a Zerodha, Dhan or Groww header row " +
          "(expected a Symbol/Stock column, a Quantity/Qty column and an average-cost column)",
      );
    }
    throw new ZerodhaCsvParseError(BROKER_SPECS[requested].noHeaderMessage);
  }
  const spec = header.spec;
  const cols = header.mapping;

  const result: HoldingsImportResult = {
    portfolioId: null,
    added: 0,
    updated: 0,
    removed: 0,
    skipped: 0,
    skippedRows: [],
    tickers: [],
    detectedBroker: spec.id,
    rowsRead: 0,
  };

  let portfolio: { id: string } | null = null;
  const touched = new Set<string>();
  let nameIndex: NameIndexEntry[] | null = null;

  const byCompany = new Map<string, { ticker: string; qty: number; totalCost: number }>();

  for (let i = header.headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const cell = (row[cols.symbol] ?? "").trim();
    if (!cell) continue;
    const symbol = stripSegmentSuffix(cell);

    const symbolLike = LOOKS_LIKE_SYMBOL.test(symbol);
    const nameLike = !symbolLike && spec.nameLookup && LOOKS_LIKE_COMPANY_NAME.test(cell);
    if (!symbolLike && !nameLike) continue;
    result.rowsRead++;
    const display = symbolLike ? symbol : cell;

    const quantity = parseCsvNumber(row[cols.quantity]);
    if (!Number.isFinite(quantity)) {
      result.skipped++;
      result.skippedRows.push({ symbol: display, reason: "invalid or missing quantity" });
      continue;
    }
    if (quantity <= 0) {
      result.skipped++;
      result.skippedRows.push({ symbol: display, reason: "zero or negative quantity — a holdings file has no short positions" });
      continue;
    }
    const avgCost = parseCsvNumber(row[cols.avgCost]);
    if (!Number.isFinite(avgCost) || avgCost < 0) {
      result.skipped++;
      result.skippedRows.push({ symbol: display, reason: "missing or invalid average cost" });
      continue;
    }

    let company: { id: string; ticker: string } | null = null;
    if (symbolLike) {
      company = await db.company.findUnique({ where: { ticker: symbol } });
      if (!company) {
        result.skipped++;
        result.skippedRows.push({ symbol, reason: `symbol ${symbol} not in the research universe` });
        continue;
      }
    } else {

      if (!nameIndex) {
        nameIndex = await db.company.findMany({ select: { id: true, ticker: true, name: true, marketCapCr: true } });
      }
      company = await resolveCompanyByName(cell, nameIndex);
      if (!company) {
        result.skipped++;
        result.skippedRows.push({ symbol: cell, reason: `company "${cell}" not found in the research universe` });
        continue;
      }
    }

    const prev = byCompany.get(company.id);
    if (prev) {
      prev.qty += quantity;
      prev.totalCost += quantity * avgCost;
    } else {
      byCompany.set(company.id, { ticker: company.ticker, qty: quantity, totalCost: quantity * avgCost });
    }
    if (!touched.has(company.ticker)) {
      touched.add(company.ticker);
      result.tickers.push(company.ticker);
    }
  }


  await db.$transaction(
    async (tx) => {
      if (!portfolio && byCompany.size > 0) {
        const existing = await tx.portfolio.findFirst({ where: { name: BROKER_PORTFOLIO_NAMES[spec.id] } });
        portfolio = existing
          ? { id: existing.id }
          : await tx.portfolio.create({
              data: {
                name: BROKER_PORTFOLIO_NAMES[spec.id],
                type: "imported",
                note: ZERODHA_IMPORT_PORTFOLIO_NOTE,
              },
            });
        result.portfolioId = portfolio.id;
      }
      for (const [companyId, m] of byCompany) {
        const avg = m.qty > 0 ? m.totalCost / m.qty : 0;
        const existing = await tx.holding.findFirst({
          where: { portfolioId: portfolio!.id, companyId },
          select: { id: true },
        });
        if (existing) {
          await tx.holding.update({
            where: { id: existing.id },

            data: { quantity: m.qty, purchasePrice: avg, archivedAt: null },
          });
          result.updated++;
        } else {
          await tx.holding.create({
            data: {
              portfolioId: portfolio!.id,
              companyId,
              allocationPct: 0,
              purchasePrice: avg,
              purchaseDate: null,
              quantity: m.qty,
              thesis: importedHoldingThesis(spec.id),
            },
          });
          result.added++;
        }
      }

      if (portfolio && touched.size > 0) {
        const removedRows = await tx.holding.deleteMany({
          where: { portfolioId: portfolio.id, company: { ticker: { notIn: [...touched] } } },
        });
        result.removed = removedRows.count;
      }

      if (portfolio) {
        const holdings = await tx.holding.findMany({
          where: { portfolioId: portfolio.id, archivedAt: null },
          select: { id: true, quantity: true, purchasePrice: true },
        });
        const total = holdings.reduce((s, h) => s + (h.quantity ?? 0) * h.purchasePrice, 0);
        for (const h of holdings) {
          const value = (h.quantity ?? 0) * h.purchasePrice;
          const pct = total > 0 ? Math.round((value / total) * 1000) / 10 : 0;
          await tx.holding.update({ where: { id: h.id }, data: { allocationPct: pct } });
        }
      }
    },
    { timeout: 30_000, maxWait: 5_000 },
  );

  return result;
}

export async function importZerodhaCsv(csvText: string): Promise<ZerodhaImportResult> {
  return importHoldingsCsv(csvText, "zerodha");
}
