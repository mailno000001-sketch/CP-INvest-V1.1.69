import { aiClient, sdkWebSearch, type SearchHit } from "@/lib/ai/universal";
import { db } from "@/lib/db";
import { valueAppearsInText } from "@/lib/engine/data-verification";
import { logVerificationRowForKind } from "./verification-service";
import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";
import { dedupeSearchHits } from "@/lib/ai/universal";

export interface RegulatorMetricDef {
  regulator: string;
  metricKey: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  searchQuery: string;
  sourceHint: string;
}

export const REGULATOR_METRICS: readonly RegulatorMetricDef[] = [
  {
    regulator: "SIAM",
    metricKey: "PASSENGER_VEHICLES_DISPATCHES",
    label: "SIAM passenger vehicle domestic dispatches",
    unit: "units",
    min: 0,
    max: 500_000,
    searchQuery: "SIAM monthly passenger vehicle domestic sales units India site:siam.in",
    sourceHint: "SIAM monthly flash report / sales statistics (siam.in), echoed by auto news the same day",
  },
  {
    regulator: "SIAM",
    metricKey: "COMMERCIAL_VEHICLES_DISPATCHES",
    label: "SIAM commercial vehicle domestic dispatches",
    unit: "units",
    min: 0,
    max: 150_000,
    searchQuery: "SIAM monthly commercial vehicle domestic sales units India site:siam.in",
    sourceHint: "SIAM monthly flash report / sales statistics (siam.in), CV coverage in ET Autoline etc.",
  },
  {
    regulator: "TRAI",
    metricKey: "WIRELESS_VLR_SUBSCRIBERS",
    label: "TRAI wireless VLR subscribers (all India)",
    unit: "Cr",
    min: 80,
    max: 125,
    searchQuery: "TRAI wireless VLR subscribers India monthly telecom subscriber figures trai.gov.in",
    sourceHint: "TRAI Indian Telecom Performance Indicator press release (trai.gov.in)",
  },
  {
    regulator: "IRDAI",
    metricKey: "PREMIUM_GROWTH_PCT",
    label: "IRDAI gross direct premium growth (YoY)",
    unit: "%",
    min: -15,
    max: 40,
    searchQuery: "IRDAI gross direct premium growth percent Indian insurers irdai.gov.in",
    sourceHint: "IRDAI monthly business figures press release (irdai.gov.in)",
  },
  {
    regulator: "CEA",
    metricKey: "POWER_PLF_PCT",
    label: "CEA power plant load factor (thermal, all India)",
    unit: "%",
    min: 30,
    max: 90,
    searchQuery: "CEA central electricity authority plant load factor PLF percent India monthly",
    sourceHint: "CEA monthly generation report / executive summary (cea.nic.in)",
  },
  {
    regulator: "USFDA",
    metricKey: "FDA_483_OBSERVATIONS_INDIA",
    label: "USFDA 483 observations issued to India-based plants",
    unit: "count",
    min: 0,
    max: 3_000,
    searchQuery: "USFDA 483 observations India pharma plants inspections fda.gov",
    sourceHint: "FDA inspection classification database (fda.gov), echoed by pharma news",
  },
  {
    regulator: "NPCI",
    metricKey: "UPI_VOLUME_CR",
    label: "NPCI UPI monthly transaction volume",
    unit: "Cr",
    min: 0,
    max: 400,
    searchQuery: "NPCI UPI monthly transactions volume crore India npci.org.in",
    sourceHint: "NPCI monthly product statistics (npci.org.in)",
  },

  {
    regulator: "RBI",
    metricKey: "RBI_WSS_BANK_CREDIT_GROWTH",
    label: "RBI bank credit growth (YoY, WSS)",
    unit: "%",
    min: 0,
    max: 25,
    searchQuery: "India bank credit growth YoY percent RBI weekly statistical supplement latest month site:rbi.org.in",
    sourceHint: "RBI weekly statistical supplement (rbi.org.in) — scheduled commercial banks' non-food credit growth",
  },

  {
    regulator: "RBI",
    metricKey: "RBI_WSS_BANK_DEPOSIT_GROWTH",
    label: "RBI bank deposit growth (YoY, WSS)",
    unit: "%",
    min: 0,
    max: 20,
    searchQuery: "India bank deposit growth YoY percent RBI weekly statistical supplement latest month site:rbi.org.in",
    sourceHint: "RBI weekly statistical supplement (rbi.org.in) — aggregate deposits of scheduled commercial banks",
  },

  {
    regulator: "GSTN/PIB",
    metricKey: "GST_GROSS_COLLECTIONS_CR",
    label: "Gross GST collections (monthly)",
    unit: "Cr",
    min: 50_000,
    max: 250_000,
    searchQuery: "India gross GST collections crore month press release PIB site:pib.gov.in",
    sourceHint: "Ministry of Finance monthly GST collections press release (pib.gov.in), echoed same-day by business press",
  },

  {
    regulator: "EPFO/PIB",
    metricKey: "EPFO_NET_PAYROLL_ADDITIONS",
    label: "EPFO net payroll additions (members)",
    unit: "members",
    min: 500_000,
    max: 2_000_000,
    searchQuery: "EPFO net new payroll additions members month press release site:pib.gov.in",
    sourceHint: "EPFO payroll data — net new members — via the monthly Labour Ministry/PIB press release (pib.gov.in)",
  },

  {
    regulator: "FADA",
    metricKey: "FADA_AUTO_RETAIL_TOTAL",
    label: "FADA total vehicle retail registrations",
    unit: "units",
    min: 1_000_000,
    max: 2_500_000,
    searchQuery: "FADA vehicle retail registrations total units month site:fada.in",
    sourceHint: "FADA monthly vehicle retail data press release (fada.in) — retail registrations, the SIAM-wholesale complement",
  },

  {
    regulator: "DGCA",
    metricKey: "DGCA_AIR_PASSENGERS",
    label: "DGCA domestic air passengers carried",
    unit: "pax",
    min: 5_000_000,
    max: 20_000_000,
    searchQuery: "DGCA domestic air passengers carried month site:dgca.gov.in",
    sourceHint: "DGCA monthly domestic air traffic statistics (dgca.gov.in), echoed by aviation press",
  },

  {
    regulator: "MoSPI/OEA",
    metricKey: "WPI_YOY",
    label: "WPI inflation (YoY, all India)",
    unit: "%",
    min: -5,
    max: 15,
    searchQuery: "India WPI wholesale price index YoY percent month Office of Economic Adviser site:eaindustry.gov.in",
    sourceHint: "Office of the Economic Adviser monthly WPI press note (eaindustry.gov.in), echoed by business press",
  },

  {
    regulator: "S&P Global",
    metricKey: "INDIA_MFG_PMI",
    label: "India manufacturing PMI headline",
    unit: "index",
    min: 40,
    max: 65,
    searchQuery: "India manufacturing PMI headline S&P Global press release month",
    sourceHint: "S&P Global India manufacturing PMI press release (pmi.spglobal.com), echoed same-minute by business press",
  },
];

export const REGULATOR_SEARCH_GAP_MS = 200;

const SEARCH_NUM = 8;
const RECENCY_DAYS = 120;
const PERIOD_LABEL_MAX_CHARS = 24;
const LLM_PAYLOAD_CAP = 16_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const gapSleep = () => sleep(REGULATOR_SEARCH_GAP_MS + Math.floor(Math.random() * 60));

async function zai() {
  return aiClient();
}

const webSearch = (query: string, num = SEARCH_NUM, recencyDays?: number): Promise<SearchHit[]> =>
  sdkWebSearch(query, num, recencyDays, { tag: "[regulator-sweep]", propagateNotConfigured: false });

function groupWestern(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  let rest = digits.slice(0, -3);
  const parts: string[] = [];
  while (rest.length > 2) {
    parts.unshift(rest.slice(-2));
    rest = rest.slice(0, -2);
  }
  if (rest.length > 0) parts.unshift(rest);
  return [...parts, last3].join(",");
}

export function figureVariants(value: number): string[] {
  if (!Number.isFinite(value)) return [];
  const out = new Set<string>();
  const isInt = Number.isInteger(value);
  const plain = isInt ? String(value) : String(Number(value.toFixed(4)));
  out.add(plain);
  if (isInt && Math.abs(value) >= 1000) {
    const sign = value < 0 ? "-" : "";
    const digits = String(Math.abs(value));
    out.add(sign + groupWestern(digits));
    out.add(sign + groupIndian(digits));
  }

  if (isInt && value > 0 && value >= 100_000) {
    const lakh = value / 100_000;
    if (lakh <= 10_000) out.add(`${String(Number(lakh.toFixed(2)))} lakh`);
  }
  if (isInt && value > 0 && value >= 10_000_000) {
    const crore = value / 10_000_000;
    if (crore <= 10_000) out.add(`${String(Number(crore.toFixed(2)))} crore`);
  }

  if (value < 0) out.add(String(Math.abs(value)));
  return [...out];
}

export function figureInEvidence(value: number, evidenceQuote: string): boolean {
  if (!Number.isFinite(value) || typeof evidenceQuote !== "string" || evidenceQuote.trim().length === 0) return false;
  const low = evidenceQuote.toLowerCase();
  if (figureVariants(value).some((v) => low.includes(v.toLowerCase()))) return true;
  return valueAppearsInText(value, evidenceQuote).pass;
}

export function periodLabelOk(label: string | null | undefined): boolean {
  if (typeof label !== "string") return false;
  const t = label.trim();
  return t.length > 0 && t.length <= PERIOD_LABEL_MAX_CHARS;
}

export function sourceNameFromUrl(url: string | null | undefined): string {
  if (typeof url !== "string" || url.trim().length === 0) return "ai-web-search";
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "ai-web-search";
  }
}

function serializeHits(hits: SearchHit[], snippetCap: number): string {
  return JSON.stringify(
    hits.map((h) => ({
      title: (h.name ?? "").slice(0, 200),
      snippet: (h.snippet ?? "").slice(0, snippetCap),
      url: (h.url ?? "").slice(0, 200),
    })),
  );
}
function searchPayload(hits: SearchHit[]): string {
  let snippetCap = 320;
  let payload = serializeHits(hits, snippetCap);
  while (payload.length > LLM_PAYLOAD_CAP && snippetCap > 80) {
    snippetCap = Math.floor(snippetCap / 2);
    payload = serializeHits(hits, snippetCap);
  }
  return payload;
}

interface RegulatorExtraction {
  periodLabel?: unknown;
  value?: unknown;
  unit?: unknown;
  sourceUrl?: unknown;
  evidenceQuote?: unknown;
}

async function llmExtractRegulatorFigure(def: RegulatorMetricDef, hits: SearchHit[]): Promise<RegulatorExtraction | null> {
  if (hits.length === 0) return null;
  const payload = searchPayload(hits);
  try {
    const client = await zai();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract the latest published figure of an Indian sector-regulator metric from search-result headlines and snippets. " +
            "Use ONLY the provided text — never invent numbers. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Metric: ${def.label} — regulator ${def.regulator} (key ${def.metricKey}).\n` +
            `Expected unit: ${def.unit} (report the value in THIS unit).\n` +
            `Search results (JSON):\n${payload}\n\n` +
            "Return STRICT JSON with EXACTLY these keys:\n" +
            '{"periodLabel": "<the regulator\'s own period label as written, at most 24 chars, e.g. 2026-09 | Q2 FY26 | April 2026>", ' +
            '"value": <number>, ' +
            `"unit": "${def.unit}", ` +
            '"sourceUrl": "<URL of the result the figure was read from, or null>", ' +
            '"evidenceQuote": "<the sentence from the results containing the figure, copied EXACTLY>"}\n\n' +
            "HARD RULES:\n" +
            `- The value must be a number stated in the search results, in the expected unit ${def.unit}; convert ONLY when the text itself states the conversion (e.g. "3.35 lakh units" with expected unit units → 335000; "116.3 crore subscribers" with expected unit Cr → 116.3).\n` +
            "- evidenceQuote MUST be copied character-for-character from the results and MUST contain the figure.\n" +
            "- If these results do not state this metric's latest figure, return {} — never guess.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const objMatch = raw.match(/\{[\s\S]*\}/);
    if (!objMatch) return null;
    const parsed: unknown = JSON.parse(objMatch[0]);
    if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).length === 0) return null;
    return record as RegulatorExtraction;
  } catch (err) {
    console.error("[regulator-sweep] LLM extraction failed:", (err as Error).message?.slice(0, 120));
    return null;
  }
}

export interface RegulatorSweepResult {
  ok: boolean;
  metricsScanned: number;
  pointsWritten: number;

  failed: Array<{ metricKey: string; reason: string }>;

  notes: string[];
}

const REGULATOR_GLOBAL = globalThis as typeof globalThis & {
  __ccRegulatorSweepInFlight?: Promise<RegulatorSweepResult> | null;
};

export async function sweepRegulatorData(options?: { regulators?: string[] }): Promise<RegulatorSweepResult> {
  if (REGULATOR_GLOBAL.__ccRegulatorSweepInFlight) return REGULATOR_GLOBAL.__ccRegulatorSweepInFlight;
  const run = (async (): Promise<RegulatorSweepResult> => {
    const result: RegulatorSweepResult = { ok: true, metricsScanned: 0, pointsWritten: 0, failed: [], notes: [] };
    try {
      const regulators = options?.regulators;

      const wanted =
        regulators != null && regulators.length > 0
          ? REGULATOR_METRICS.filter((m) =>
              regulators.some((r) => r.trim().toUpperCase() === m.regulator.trim().toUpperCase()),
            )
          : [...REGULATOR_METRICS];
      if (wanted.length === 0) {
        result.notes.push("no regulator metrics matched the requested regulator filter");
        return result;
      }

      for (let i = 0; i < wanted.length; i++) {
        const def = wanted[i]!;
        result.metricsScanned++;
        try {

          const primary = await webSearch(def.searchQuery);
          if (primary.length > 0) await gapSleep();
          const openQuery = def.searchQuery.replace(/\s*site:\S+/gi, "").trim();
          const fresh = await webSearch(openQuery, SEARCH_NUM, RECENCY_DAYS);
          const hits = dedupeSearchHits([...primary, ...fresh]);
          if (hits.length === 0) {
            result.failed.push({
              metricKey: def.metricKey,
              reason: "web search returned no results (AI key missing or nothing indexed)",
            });
            continue;
          }

          const extracted = await llmExtractRegulatorFigure(def, hits);
          if (extracted == null) {
            result.failed.push({
              metricKey: def.metricKey,
              reason: "LLM extraction failed or honestly returned no figure (see server log)",
            });
            continue;
          }

          const value = typeof extracted.value === "number" ? extracted.value : Number.NaN;
          if (!Number.isFinite(value)) {
            result.failed.push({ metricKey: def.metricKey, reason: "no finite value extracted — nothing written" });
            continue;
          }
          const periodLabel = typeof extracted.periodLabel === "string" ? extracted.periodLabel.trim() : "";
          if (!periodLabelOk(periodLabel)) {
            result.failed.push({
              metricKey: def.metricKey,
              reason: `period label missing or longer than ${PERIOD_LABEL_MAX_CHARS} chars`,
            });
            continue;
          }
          const evidenceQuote = typeof extracted.evidenceQuote === "string" ? extracted.evidenceQuote.trim() : "";
          if (!figureInEvidence(value, evidenceQuote)) {
            result.failed.push({ metricKey: def.metricKey, reason: "figure not evidenced" });
            continue;
          }
          if (value < def.min || value > def.max) {
            result.failed.push({
              metricKey: def.metricKey,
              reason: `value ${value} outside sanity band [${def.min}, ${def.max}] ${def.unit}`,
            });
            continue;
          }
          const unitRead = typeof extracted.unit === "string" ? extracted.unit.trim() : "";
          if (unitRead.length > 0 && unitRead.toLowerCase() !== def.unit.toLowerCase()) {
            result.failed.push({
              metricKey: def.metricKey,
              reason: `unit mismatch (wanted ${def.unit}, read "${unitRead.slice(0, 24)}")`,
            });
            continue;
          }

          const claimedUrl = typeof extracted.sourceUrl === "string" ? extracted.sourceUrl.trim() : "";
          const sourceUrl = /^https?:\/\//i.test(claimedUrl) ? claimedUrl : null;
          const sourceName = sourceNameFromUrl(sourceUrl);
          const note = `AI-search extraction (z-ai web search); evidence: "${evidenceQuote.slice(0, 200)}${
            evidenceQuote.length > 200 ? "..." : ""
          }"; band [${def.min}, ${def.max}] ${def.unit} passed`.slice(0, 400);
          await db.regulatorDataPoint.upsert({
            where: { regulator_metricKey_periodLabel: { regulator: def.regulator, metricKey: def.metricKey, periodLabel } },
            create: {
              regulator: def.regulator,
              metricKey: def.metricKey,
              periodLabel,
              value,
              unit: def.unit,
              sourceUrl,
              sourceName,
              note,
            },
            update: { value, unit: def.unit, sourceUrl, sourceName, note },
          });
          result.pointsWritten++;

          await logVerificationRowForKind(
            "regulator-data",
            {
              entityKey: `${def.regulator} | ${def.metricKey} | ${periodLabel}`,
              verdict: "UNVERIFIED",
              reason:
                "single-source AI-search extraction — the figure literally appears in the evidence quote and passed the sanity band; no second source compared yet",
              values: { periodLabel, value, unit: def.unit, sourceUrl, sourceName },
            },
            "[regulator-sweep]",
          );
        } catch (err) {
          result.failed.push({
            metricKey: def.metricKey,
            reason: (err as Error).message?.slice(0, 140) ?? "metric sweep failed",
          });
        }
        if (i < wanted.length - 1) await gapSleep();
      }
    } catch (err) {
      result.ok = false;
      result.notes.push(`sweep aborted: ${(err as Error).message?.slice(0, 160) ?? "unknown error"}`);
    }
    return result;
  })();
  REGULATOR_GLOBAL.__ccRegulatorSweepInFlight = run;
  try {
    return await run;
  } finally {
    if (REGULATOR_GLOBAL.__ccRegulatorSweepInFlight === run) REGULATOR_GLOBAL.__ccRegulatorSweepInFlight = null;
  }
}

const REGULATOR_SLOT: SlotSchedulerSpec = {
  label: "regulator-sweep",
  slotMinutesIst: 21 * 60 + 40,
  windowMinutes: 180,
  tickMs: 15 * 60_000,
  bootGraceMs: 540_000,
  weekdays: [1],
  job: async () => {
    const res = await sweepRegulatorData();
    return {
      ok: res.ok,
      summary: `${res.metricsScanned} metric(s) scanned · ${res.pointsWritten} point(s) written${res.failed.length > 0 ? ` · ${res.failed.length} failed (${res.failed[0]?.metricKey ?? "?"}: ${res.failed[0]?.reason ?? "?"})` : ""}`,
    };
  },
};

export function ensureRegulatorScheduler(): void {
  armSlotScheduler(REGULATOR_SLOT);
}

export function getRegulatorSchedule(): ReturnType<typeof slotSchedulerInfo> {
  return slotSchedulerInfo(REGULATOR_SLOT);
}
