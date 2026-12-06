import { aiClient, isAiNotConfigured } from "@/lib/ai/universal";
import { logFetchFailure } from "./http";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";
import { valueAppearsInText } from "@/lib/engine/data-verification";
import { logVerificationBatch, pruneVerificationLogs, type VerificationEntry } from "./verification-service";
import { chunkByPayloadBudget } from "./payload-chunk";
import { parseTransactionValueCr } from "./order-tracker";

export type CapexProjectStatus = "ANNOUNCED" | "UNDER BUILD" | "COMMISSIONED" | "SHELVED";

export const CAPEX_PROJECT_STATUSES: readonly CapexProjectStatus[] = [
  "ANNOUNCED", "UNDER BUILD", "COMMISSIONED", "SHELVED",
];

const CAPEX_PHRASE_RE =
  /\b(capex|capital expenditure|capacity expansion|expansion of (?:its |the )?(?:manufacturing |production )?capacity|brownfield|brown field|greenfield|green field|new (?:manufacturing |production )?(?:plant|facility|unit|line)|additional capacity|capacity augmentation|debottleneck\w*)\b/i;

const CAPEX_MARKER_RE =
  /(?:₹|\brs\.?\s*[\d,]|\brs\b|\binr\b|\b[\d,]+\s*(?:crore|crores|cr)\b|\binvest\w*|\btpa\b|\bmtpa\b|\bmw\b|\bgwh\b|\bkld\b)/i;

export function looksLikeCapexAnnouncement(text: string): boolean {
  if (!text) return false;
  return CAPEX_PHRASE_RE.test(text) && CAPEX_MARKER_RE.test(text);
}

const CAPACITY_SCALE: Record<string, number> = {
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  crore: 1e7,
  crores: 1e7,
  million: 1e6,
  mn: 1e6,
};

export function parseCapexCapacity(text: string): { capacity: number; capacityUnit: string } | null {
  if (!text) return null;
  const re =
    /(\d[\d,]*(?:\.\d+)?)\s*(thousand|lakhs?|lacs?|crores?|million|mn|k)?\s*-?\s*(tpa|mtpa|mw|gwh|kld|units\s*\/?\s*(?:per\s+)?(?:annum|year|yr))\b/i;
  const m = text.match(re);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n >= 1e10) return null;
  const scaleWord = (m[2] ?? "").toLowerCase();
  const scale = scaleWord ? CAPACITY_SCALE[scaleWord] : undefined;
  const capacity = scale != null ? n * scale : n;
  if (!Number.isFinite(capacity) || capacity <= 0 || capacity >= 1e10) return null;
  const unitRaw = m[3].toLowerCase();
  const capacityUnit = /^units/.test(unitRaw) ? "units/yr" : unitRaw.toUpperCase();
  return { capacity, capacityUnit };
}

const STATUS_KEYWORDS: Array<{ status: CapexProjectStatus; re: RegExp }> = [
  {
    status: "SHELVED",
    re: /\b(shelved|shelve|called off|dropped|abandon\w*|put on hold|on hold indefinitely|deferred indefinitely)\b/i,
  },
  {
    status: "COMMISSIONED",
    re: /\b(commissioned|commissioning of|commercial (?:production|operations?) (?:commenced|started|begun)|commenced (?:commercial )?(?:production|operations)|completed (?:the|its) (?:expansion|project|plant|facility))\b/i,
  },
  {
    status: "UNDER BUILD",
    re: /\b(under (?:construction|implementation|installation|execution)|being (?:built|constructed|installed)|construction (?:has )?(?:commenced|started|begun|began)|work on the (?:project|expansion|plant) has (?:commenced|started|begun))\b/i,
  },
];

export function parseCapexStatusFromText(text: string): CapexProjectStatus {
  if (!text) return "ANNOUNCED";
  for (const k of STATUS_KEYWORDS) {
    if (k.re.test(text)) return k.status;
  }
  return "ANNOUNCED";
}

const MONTH_NUM: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8,
  sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
for (const base of ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"]) {
  MONTH_NUM[base] = MONTH_NUM[base.slice(0, 3)];
}

export function parseCommissioningMonthYearKey(text: string, nowMs: number): string | null {
  if (!text) return null;
  const months = "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)";
  const maxYear = new Date(nowMs).getUTCFullYear() + 15;

  const m = text.match(
    new RegExp(`\\b(?:by|before|targeting|targeted for)\\s+${months}\\s*,?\\s+(\\d{4})\\b`, "i"),
  );
  if (m) {
    const month = MONTH_NUM[m[1].toLowerCase()];
    const year = Number(m[2]);
    if (month && year >= 1990 && year <= maxYear) {
      return `${year}-${String(month).padStart(2, "0")}-01`;
    }
  }

  const fy = text.match(/\bby\s+FY\s?(\d{4})\b/i);
  if (fy) {
    const year = Number(fy[1]);
    if (year >= 1990 && year <= maxYear) {
      return `${year}-03-01`;
    }
  }
  return null;
}

const NAME_NOISE_PREFIX =
  /^(?:stock\s+(?:radar|highlights?|in\s+focus|watch)|market\s+watch|result\s+update|corporate\s+action|buzzing\s+stocks?|top\s+(?:gainers|losers|buzzers)|stock\s+to\s+(?:watch|focus|buy))\s*[:\-–—]\s*/i;

export function deriveCapexProjectName(title: string): string | null {
  if (!title) return null;
  let t = title.replace(NAME_NOISE_PREFIX, "").replace(/\s+/g, " ").trim();
  if (t.length < 8) t = title.replace(/\s+/g, " ").trim();
  if (t.length < 8 || t.length > 160) return null;
  if (!/[a-z]/i.test(t)) return null;
  return t.slice(0, 120);
}

export interface CapexCandidate {
  ticker: string;
  name: string;
  capacity: number | null;
  capacityUnit: string | null;
  capexCr: number | null;
  status: CapexProjectStatus;
  announcedDateKey: string | null;
  commissioningDateKey: string | null;
  sourceUrl: string | null;
}

export interface CapexVerifiedRow extends CapexCandidate {
  companyName: string;
  origin: "ai" | "rule-based";
}

export const CAPEX_MAX_CRORE = 500_000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateCapexCandidate(
  c: CapexCandidate,
  nowMs: number,
): { row: CapexVerifiedRow | null; rejectReasons: string[]; companyName?: string } {
  const rejectReasons: string[] = [];
  if (!c.ticker || c.ticker.trim().length < 1) {
    return { row: null, rejectReasons: ["missing ticker"] };
  }
  if (!c.name || c.name.trim().length < 3 || c.name.trim().length > 160) {
    return { row: null, rejectReasons: ["project name missing/invalid"] };
  }
  if (!CAPEX_PROJECT_STATUSES.includes(c.status)) {
    return { row: null, rejectReasons: [`invalid status "${c.status}"`] };
  }
  const row: CapexVerifiedRow = {
    ticker: c.ticker,
    name: c.name.trim().slice(0, 160),
    capacity: c.capacity,
    capacityUnit: c.capacityUnit,
    capexCr: c.capexCr,
    status: c.status,
    announcedDateKey: c.announcedDateKey,
    commissioningDateKey: c.commissioningDateKey,
    sourceUrl: c.sourceUrl,
    companyName: "",
    origin: "rule-based",
  };

  if (c.capexCr != null && !(c.capexCr > 0 && c.capexCr < CAPEX_MAX_CRORE)) {
    rejectReasons.push(`capexCr ${c.capexCr} outside sanity band (0, ${CAPEX_MAX_CRORE})`);
    row.capexCr = null;
  }

  if (c.capacity != null && !(c.capacity > 0 && c.capacity < 1e10)) {
    rejectReasons.push(`capacity ${c.capacity} outside sanity band`);
    row.capacity = null;
    row.capacityUnit = null;
  }

  if (row.capacity != null && !row.capacityUnit) {
    rejectReasons.push("capacity without a unit — nulled (never stored unitless)");
    row.capacity = null;
  }

  if (c.announcedDateKey != null) {
    if (!DATE_KEY_RE.test(c.announcedDateKey)) {
      rejectReasons.push(`announcedDateKey "${c.announcedDateKey}" malformed`);
      row.announcedDateKey = null;
    } else {
      const d = Date.parse(`${c.announcedDateKey}T00:00:00Z`);
      if (!Number.isFinite(d) || d < nowMs - 10 * 365.25 * 86_400_000 || d > nowMs + 2 * 86_400_000) {
        rejectReasons.push(`announcedDateKey "${c.announcedDateKey}" outside sane window`);
        row.announcedDateKey = null;
      }
    }
  }

  if (c.commissioningDateKey != null) {
    if (!DATE_KEY_RE.test(c.commissioningDateKey)) {
      rejectReasons.push(`commissioningDateKey "${c.commissioningDateKey}" malformed`);
      row.commissioningDateKey = null;
    } else {
      const d = Date.parse(`${c.commissioningDateKey}T00:00:00Z`);
      if (!Number.isFinite(d) || d < nowMs - 10 * 365.25 * 86_400_000 || d > nowMs + 15 * 365.25 * 86_400_000) {
        rejectReasons.push(`commissioningDateKey "${c.commissioningDateKey}" outside sane window`);
        row.commissioningDateKey = null;
      }
    }
  }
  return { row, rejectReasons };
}

const CAPEX_SWEEP_MIN_INTERVAL_MS = 20 * 60_000;

const CAPEX_WINDOW_DAYS = 1095;

const SCAN_BATCH = 800;

const LLM_CHUNK_SIZE = 24;
const LLM_PAYLOAD_CAP = 8_000;

const AI_OUTPUT_DAM = 2_000;

const STATUS_LADDER: Record<CapexProjectStatus, number> = {
  ANNOUNCED: 0,
  "UNDER BUILD": 1,
  COMMISSIONED: 2,
  SHELVED: -1,
};

function statusMayAdvance(from: string, to: CapexProjectStatus): boolean {
  if (from === to) return false;
  if (from === "SHELVED" || to === "SHELVED") return true;
  const fromRank = STATUS_LADDER[from as CapexProjectStatus];
  return Number.isFinite(fromRank) && STATUS_LADDER[to] > fromRank;
}

export interface CapexSweepResult {
  ok: boolean;
  scanned: number;
  candidates: number;
  extracted: number;
  created: number;
  updated: number;

  rejected: number;

  extraction: "ai" | "rule-based" | "skipped";
  error?: string;
}

const CAPEX_SWEEP_GLOBAL = globalThis as typeof globalThis & {
  __ccCapexSweepClock?: number;
  __ccCapexSweepInFlight?: Promise<CapexSweepResult> | null;
};

export function getCapexLastSweepMs(): number {
  return CAPEX_SWEEP_GLOBAL.__ccCapexSweepClock ?? 0;
}

interface LlmCapexItem {
  idx: number;
  name: string;
  capacity: number | null;
  capacityUnit: string | null;
  capexCrore: number | null;
  status: string | null;
  announcedDate: string | null;
  commissioningDate: string | null;
}

interface AnnItem {
  ticker: string;
  companyName: string;
  dateKey: string;
  title: string;
  snippet: string;
  url: string;
  text: string;
}

async function llmExtractCapex(items: AnnItem[]): Promise<Array<{ item: AnnItem; ex: LlmCapexItem }> | null> {
  if (items.length === 0) return null;
  const payload = JSON.stringify(
    items.map((a, i) => ({
      idx: i,
      company: a.companyName,
      title: a.title.slice(0, 200),
      snippet: a.snippet.slice(0, 200),
    })),
  );
  try {
    const client = await aiClient();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract capex-project facts from Indian stock-market announcements (capacity expansion, new plants, brownfield/greenfield projects). " +
            "Use ONLY the provided text — never invent numbers, names or dates. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Items (JSON):\n${payload}\n\n` +
            "For EACH item that announces or updates a CAPACITY EXPANSION / NEW PLANT / BROWNFIELD / GREENFIELD project, return " +
            '{"idx": <item idx>, "name": "<short project descriptor as written, e.g. \\"Salboni brownfield expansion\\" — NEVER the company name; use the location/product/segment words>", ' +
            '"capacity": <number or null>, "capacityUnit": <"TPA"|"MTPA"|"MW"|"GWh"|"KLD"|"units/yr" or null>, ' +
            '"capexCrore": <the ₹-crore outlay or null — "Rs 1,200 crore" → 1200; "million" → value*0.1; "bn" → value*100; USD → null>, ' +
            '"status": "ANNOUNCED"|"UNDER BUILD"|"COMMISSIONED"|"SHELVED" (ANNOUNCED when the item is a fresh approval and states nothing later), ' +
            '"announcedDate": <"YYYY-MM-DD" as written in the item, else null — never guess>, ' +
            '"commissioningDate": <"YYYY-MM-DD" when a full date is written; when only a month+year is written ("by March 2027") use the first day of that month "2027-03-01"; else null>}.\n' +
            "Rules: capacity is the stated figure with its multiplier applied (\"1 lakh TPA\" → 100000, unit \"TPA\"); per-share or revenue figures are NEVER capexCrore.\n" +
            "Skip items that are NEITHER capex announcements NOR capex lifecycle updates (order wins, dividends, results are NOT capex). Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as LlmCapexItem[];
    const out: Array<{ item: AnnItem; ex: LlmCapexItem }> = [];
    for (const x of parsed) {
      if (!x || !Number.isInteger(x.idx) || x.idx < 0 || x.idx >= items.length) continue;
      if (typeof x.name !== "string" || x.name.trim().length < 3) continue;
      out.push({
        item: items[x.idx],
        ex: {
          idx: x.idx,
          name: x.name.trim().slice(0, 120),
          capacity:
            typeof x.capacity === "number" && Number.isFinite(x.capacity) && x.capacity > 0 ? x.capacity : null,
          capacityUnit:
            typeof x.capacityUnit === "string" && x.capacityUnit.trim().length > 0
              ? x.capacityUnit.trim().slice(0, 12).toUpperCase()
              : null,
          capexCrore:
            typeof x.capexCrore === "number" && Number.isFinite(x.capexCrore) && x.capexCrore > 0
              ? x.capexCrore
              : null,
          status: typeof x.status === "string" ? x.status.trim().toUpperCase() : null,
          announcedDate:
            typeof x.announcedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.announcedDate) ? x.announcedDate : null,
          commissioningDate:
            typeof x.commissioningDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.commissioningDate)
              ? x.commissioningDate
              : null,
        },
      });
    }
    return out;
  } catch (err) {
    if (isAiNotConfigured(err)) throw err;
    console.error("[capex-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

function ruleExtractCapex(items: AnnItem[]): Array<{ item: AnnItem; ex: LlmCapexItem }> {
  const out: Array<{ item: AnnItem; ex: LlmCapexItem }> = [];
  for (const item of items) {
    const name = deriveCapexProjectName(item.title);
    if (!name) continue;
    const cap = parseCapexCapacity(item.text);
    out.push({
      item,
      ex: {
        idx: 0,
        name,
        capacity: cap?.capacity ?? null,
        capacityUnit: cap?.capacityUnit ?? null,
        capexCrore: parseTransactionValueCr(item.text),
        status: parseCapexStatusFromText(item.text),

        announcedDate: item.dateKey,
        commissioningDate: parseCommissioningMonthYearKey(item.text, Date.now()),
      },
    });
  }
  return out;
}

export function runCapexProjectsSweep(options?: { force?: boolean }): Promise<CapexSweepResult> {
  const force = options?.force === true;
  if (CAPEX_SWEEP_GLOBAL.__ccCapexSweepInFlight) return CAPEX_SWEEP_GLOBAL.__ccCapexSweepInFlight;
  if (!force && Date.now() - getCapexLastSweepMs() < CAPEX_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, scanned: 0, candidates: 0, extracted: 0, created: 0, updated: 0, rejected: 0,
      extraction: "skipped", error: "rate-limited (swept recently)",
    });
  }
  const sweepPromise = (async (): Promise<CapexSweepResult> => {
    const now = Date.now();
    const cutoffKey = istDateKey(now - CAPEX_WINDOW_DAYS * 86_400_000);

    let annRows: Array<{
      ticker: string; companyName: string; dateKey: string; title: string;
      snippet: string | null; url: string | null;
    }> = [];
    try {
      annRows = await db.announcement.findMany({
        where: { dateKey: { gte: cutoffKey } },
        orderBy: [{ dateKey: "desc" }, { occurredAt: "desc" }],
        take: SCAN_BATCH,
        select: { ticker: true, companyName: true, dateKey: true, title: true, snippet: true, url: true },
      });
    } catch (e) {
      logFetchFailure("[capex-sweep] announcement read failed", (e as Error).message);
      return {
        ok: false, scanned: 0, candidates: 0, extracted: 0, created: 0, updated: 0, rejected: 0,
        extraction: "skipped", error: (e as Error).message?.slice(0, 160) ?? "announcement read failed",
      };
    }

    const items: AnnItem[] = [];
    for (const a of annRows) {
      const snippet = a.snippet ?? "";
      const text = `${a.title} ${snippet}`;
      if (!looksLikeCapexAnnouncement(text)) continue;
      items.push({
        ticker: a.ticker,
        companyName: a.companyName,
        dateKey: a.dateKey,
        title: a.title,
        snippet,
        url: a.url ?? "",
        text,
      });
    }

    let extraction: CapexSweepResult["extraction"] = "rule-based";
    let extractedPairs: Array<{ item: AnnItem; ex: LlmCapexItem }> = [];
    if (items.length > 0) {
      for (const chunk of chunkByPayloadBudget(items, LLM_PAYLOAD_CAP, LLM_CHUNK_SIZE)) {
        let chunkPairs: Array<{ item: AnnItem; ex: LlmCapexItem }> | null = null;
        try {
          chunkPairs = await llmExtractCapex(chunk);
        } catch {
          chunkPairs = null;
        }
        if (chunkPairs != null) {
          extraction = "ai";
        } else {
          chunkPairs = ruleExtractCapex(chunk);
        }
        extractedPairs.push(...chunkPairs);
      }
    } else {
      extraction = "skipped";
    }

    if (extractedPairs.length > AI_OUTPUT_DAM) {
      console.warn(
        `[capex-sweep] AI-output dam: ${extractedPairs.length} extracted rows exceed the ${AI_OUTPUT_DAM} runaway dam — implementing the first ${AI_OUTPUT_DAM} (hallucination guard, not a data cap)`,
      );
      extractedPairs = extractedPairs.slice(0, AI_OUTPUT_DAM);
    }

    const verificationLogs: VerificationEntry[] = [];
    const verifiedRows: Array<CapexVerifiedRow & { sourceUrl: string | null }> = [];
    for (const { item, ex } of extractedPairs) {
      const status = CAPEX_PROJECT_STATUSES.includes(ex.status as CapexProjectStatus)
        ? (ex.status as CapexProjectStatus)
        : parseCapexStatusFromText(item.text);
      let capexCr = ex.capexCrore;

      if (capexCr != null && extraction === "ai") {
        const gate = valueAppearsInText(capexCr, item.text);
        if (!gate.pass) {
          verificationLogs.push({
            entityKind: "capex-project",
            entityKey: `${item.ticker} | ${ex.name}`,
            verdict: "REJECTED",
            field: "capexCr",
            reason: `${gate.detail} — the LLM-extracted outlay was NOT implemented`,
            values: { extracted: capexCr },
          });
          capexCr = null;
        }
      }
      const v = validateCapexCandidate(
        {
          ticker: item.ticker,
          name: ex.name,
          capacity: ex.capacity,
          capacityUnit: ex.capacityUnit,
          capexCr,
          status,

          announcedDateKey: ex.announcedDate ?? item.dateKey,
          commissioningDateKey: ex.commissioningDate,
          sourceUrl: item.url || null,
        },
        now,
      );
      if (v.row == null) {
        verificationLogs.push({
          entityKind: "capex-project",
          entityKey: `${item.ticker} | ${ex.name}`,
          verdict: "REJECTED",
          reason: v.rejectReasons.join("; "),
          values: { status, capexCr },
        });
        continue;
      }
      for (const reason of v.rejectReasons) {
        verificationLogs.push({
          entityKind: "capex-project",
          entityKey: `${item.ticker} | ${ex.name}`,
          verdict: "REJECTED",
          field: "band",
          reason,
          values: { capexCr, capacity: ex.capacity },
        });
      }
      verifiedRows.push({
        ...v.row,
        companyName: item.companyName,
        origin: extraction === "ai" ? "ai" : "rule-based",
      });
    }
    const rejected = verificationLogs.length;

    let created = 0;
    let updated = 0;
    try {
      const tickers = [...new Set(verifiedRows.map((r) => r.ticker))];
      const existing = tickers.length
        ? await db.capexProject.findMany({
            where: { ticker: { in: tickers } },
            select: {
              id: true, ticker: true, name: true, status: true, capexCr: true,
              capacity: true, capacityUnit: true, commissioningDateKey: true, sourceUrl: true,
            },
          })
        : [];
      const existingByKey = new Map<string, (typeof existing)[number]>(
        existing.map((r) => [`${r.ticker}|${normalizeProjKey(r.name)}`, r] as const),
      );
      for (const c of verifiedRows) {
        const key = `${c.ticker}|${normalizeProjKey(c.name)}`;
        const prior = existingByKey.get(key);
        if (!prior) {
          const inserted = await db.capexProject.create({
            data: {
              ticker: c.ticker,
              name: c.name,
              capacity: c.capacity,
              capacityUnit: c.capacityUnit,
              capexCr: c.capexCr,
              status: c.status,
              announcedDateKey: c.announcedDateKey,
              commissioningDateKey: c.commissioningDateKey,
              sourceUrl: c.sourceUrl,
            },
          });
          existingByKey.set(key, {
            id: inserted.id,
            ticker: inserted.ticker,
            name: inserted.name,
            status: inserted.status,
            capexCr: inserted.capexCr,
            capacity: inserted.capacity,
            capacityUnit: inserted.capacityUnit,
            commissioningDateKey: inserted.commissioningDateKey,
            sourceUrl: inserted.sourceUrl,
          });
          created++;
        } else {
          const data: Prisma.CapexProjectUpdateInput = {};
          if (statusMayAdvance(prior.status, c.status)) data.status = c.status;
          if (c.capexCr != null && c.capexCr !== prior.capexCr) data.capexCr = c.capexCr;
          if (c.capacity != null && c.capacity !== prior.capacity) data.capacity = c.capacity;
          if (c.capacityUnit != null && c.capacityUnit !== prior.capacityUnit) data.capacityUnit = c.capacityUnit;
          if (c.commissioningDateKey != null && c.commissioningDateKey !== prior.commissioningDateKey) {
            data.commissioningDateKey = c.commissioningDateKey;
          }
          if (c.sourceUrl != null && c.sourceUrl !== prior.sourceUrl) data.sourceUrl = c.sourceUrl;
          if (Object.keys(data).length > 0) {
            await db.capexProject.update({ where: { id: prior.id }, data });
            updated++;
          }
        }
      }
    } catch (e) {
      console.error("[capex-sweep] persist failed:", (e as Error).message?.slice(0, 160));
      CAPEX_SWEEP_GLOBAL.__ccCapexSweepClock = now;
      return {
        ok: false, scanned: annRows.length, candidates: items.length, extracted: extractedPairs.length,
        created, updated, rejected, extraction, error: (e as Error).message?.slice(0, 160) ?? "persist failed",
      };
    }

    if (verifiedRows.length > 0 || rejected > 0) {
      verificationLogs.push({
        entityKind: "capex-project",
        entityKey: `sweep ${new Date(now).toISOString().slice(0, 10)}`,
        verdict: verifiedRows.length > 0 ? "VERIFIED" : "UNVERIFIED",
        reason:
          `${verifiedRows.length} capex project row(s) passed the sanity bands${extraction === "ai" ? " + value-in-text gate" : ""} (${extraction} extraction); ${rejected} field/row rejection(s)`,
        values: { extraction, created, updated, rejected },
      });
      await logVerificationBatch(verificationLogs);
      void pruneVerificationLogs();
    }

    CAPEX_SWEEP_GLOBAL.__ccCapexSweepClock = Date.now();
    console.log(
      `[capex-sweep] done: ${annRows.length} announcements scanned · ${items.length} candidates · ${created} created · ${updated} updated · ${rejected} rejected · extraction=${extraction}`,
    );
    return {
      ok: true, scanned: annRows.length, candidates: items.length, extracted: extractedPairs.length,
      created, updated, rejected, extraction,
    };
  })().finally(() => {
    CAPEX_SWEEP_GLOBAL.__ccCapexSweepInFlight = null;
  });
  CAPEX_SWEEP_GLOBAL.__ccCapexSweepInFlight = sweepPromise;
  return sweepPromise;
}

function normalizeProjKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

export interface CapexProjectRowOut {
  id: string;
  ticker: string;
  name: string;
  capacity: number | null;
  capacityUnit: string | null;
  capexCr: number | null;
  status: string;
  announcedDateKey: string | null;
  commissioningDateKey: string | null;
  sourceUrl: string | null;
}

export interface CapexProjectsStats {
  total: number;
  byStatus: Record<string, number>;
  totalCapexCr: number;
  largestCapexCr: number | null;
  largestName: string | null;
  tickers: number;
}

export interface CapexProjectsQuery {
  ticker: string | null;
  status: string | null;
  search: string | null;
  limit: number;
}

const CAPEX_SWEEP_SLOT_IST = 20 * 60 + 45;
const SLOT_WINDOW_MIN = 120;
const AUTO_TICK_MS = 10 * 60_000;

interface CapexSweepGlobalState {
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;
  bootDeferLogged: boolean;
}
const CAPEX_SCHED_GLOBAL = globalThis as typeof globalThis & { __ccCapexSweepSched?: CapexSweepGlobalState };

function capexSchedGlobal(): CapexSweepGlobalState {
  return (CAPEX_SCHED_GLOBAL.__ccCapexSweepSched ??= {
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
    bootDeferLogged: false,
  });
}

function istMinutesOf(now: number): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

async function capexProjectsAutoTick(nowMs?: number): Promise<{ ran: boolean; reason?: string; result?: CapexSweepResult }> {
  try {
    const g = capexSchedGlobal();
    if (!g.armed) return { ran: false, reason: "not armed" };

    if (!(await autoFetchEnabled())) return { ran: false, reason: "auto-fetch OFF" };

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.capexProjects);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("capex-projects tracker", graceLeft);
      }
      return { ran: false, reason: "boot-stagger grace" };
    }
    const now = nowMs ?? Date.now();
    const key = istDateKey(now);
    const mins = istMinutesOf(now);
    const slotKey = `${key}#${CAPEX_SWEEP_SLOT_IST}`;
    if (mins >= CAPEX_SWEEP_SLOT_IST && mins < CAPEX_SWEEP_SLOT_IST + SLOT_WINDOW_MIN && g.lastSlotKey !== slotKey) {
      console.log("[capex-sweep] daily auto slot 20:45 IST — scanning the stored announcements for capex projects…");
      const res = await runCapexProjectsSweep({ force: true });
      g.lastAutoSweepAtMs = Date.now();
      console.log(
        `[capex-sweep] auto sweep done: ${res.created} created · ${res.updated} updated · extraction=${res.extraction}${res.error ? ` · ${res.error}` : ""}`,
      );

      if (res.ok) g.lastSlotKey = slotKey;
      return { ran: true, result: res };
    }
    return { ran: false, reason: "outside the 20:45 IST slot window" };
  } catch (err) {
    console.error("[capex-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false, reason: `error: ${(err as Error).message?.slice(0, 80)}` };
  } finally {
    if (capexSchedGlobal().armed) capexAutoSchedule(AUTO_TICK_MS);
  }
}

function capexAutoSchedule(ms: number): void {
  const g = capexSchedGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    capexSchedGlobal().timer = null;
    void capexProjectsAutoTick();
  }, ms);
}

export interface CapexSweepSchedule {
  armed: boolean;
  slot: string;
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
}

export function ensureCapexProjectsScheduler(): void {
  const g = capexSchedGlobal();
  g.armed = true;
  if (g.timer != null) return;
  capexAutoSchedule(2_000);
}
