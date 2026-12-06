import { aiClient, isAiNotConfigured } from "@/lib/ai/universal";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { autoFetchEnabled } from "@/lib/auto-fetch-control";
import { bootGraceRemainingMs, bootDeferNote, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/engine/order-tracking";
import { valueAppearsInText } from "@/lib/engine/data-verification";

import { logVerificationBatch, pruneVerificationLogs, type VerificationEntry } from "@/lib/market-data/verification-service";

interface DossierJson {
  moat?: string | null;
  outlook?: string | null;
  risks?: string[];
  growthDrivers?: string[];
  quotes?: Array<{ text?: string; url?: string }>;
  sources?: Array<{ url?: string }>;
}

export function parseDossierJson(researchJson: string): DossierJson | null {
  try {
    const parsed = JSON.parse(researchJson) as DossierJson;
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}

const CORPUS_CHAR_CAP = 6_000;

export function buildDossierCorpus(d: DossierJson): string {
  const parts: string[] = [];
  if (typeof d.moat === "string" && d.moat.trim()) parts.push(d.moat.trim().slice(0, 800));
  if (typeof d.outlook === "string" && d.outlook.trim()) parts.push(d.outlook.trim().slice(0, 800));
  for (const r of Array.isArray(d.risks) ? d.risks : []) {
    if (typeof r === "string" && r.trim()) parts.push(r.trim().slice(0, 400));
  }
  for (const g of Array.isArray(d.growthDrivers) ? d.growthDrivers : []) {
    if (typeof g === "string" && g.trim()) parts.push(g.trim().slice(0, 400));
  }
  for (const q of Array.isArray(d.quotes) ? d.quotes : []) {
    if (typeof q?.text === "string" && q.text.trim()) parts.push(q.text.trim().slice(0, 600));
  }
  return parts.join("\n").slice(0, CORPUS_CHAR_CAP);
}

export function dossierSourceUrls(d: DossierJson): string[] {
  const urls = new Set<string>();
  for (const s of Array.isArray(d.sources) ? d.sources : []) {
    if (typeof s?.url === "string" && /^https?:\/\//i.test(s.url)) urls.add(s.url);
  }
  for (const q of Array.isArray(d.quotes) ? d.quotes : []) {
    if (typeof q?.url === "string" && /^https?:\/\//i.test(q.url)) urls.add(q.url);
  }
  return [...urls];
}

export interface SubsidiaryCandidate {
  parentTicker: string;
  subsidiaryName: string;
  ownershipPct: number | null;
  fy: number;
  revenueCr: number | null;
  patCr: number | null;
  netWorthCr: number | null;
  sourceUrl: string | null;
}

export const SUBSIDIARY_MONEY_CEILING_CR = 1_000_000;

export function validateSubsidiaryCandidate(
  c: SubsidiaryCandidate,
  nowMs: number,
): { row: SubsidiaryCandidate | null; rejectReasons: string[] } {
  const rejectReasons: string[] = [];
  if (!c.parentTicker || c.parentTicker.trim().length < 1) {
    return { row: null, rejectReasons: ["missing parent ticker"] };
  }
  if (!c.subsidiaryName || c.subsidiaryName.trim().length < 2 || c.subsidiaryName.trim().length > 160) {
    return { row: null, rejectReasons: ["subsidiary name missing/invalid"] };
  }

  const maxFy = new Date(nowMs).getUTCFullYear() + 1;
  if (!Number.isInteger(c.fy) || c.fy < 1990 || c.fy > maxFy) {
    return { row: null, rejectReasons: [`fy ${c.fy} outside sane window (1990…${maxFy})`] };
  }
  const row: SubsidiaryCandidate = {
    parentTicker: c.parentTicker.trim(),
    subsidiaryName: c.subsidiaryName.trim().slice(0, 160),
    ownershipPct: c.ownershipPct,
    fy: c.fy,
    revenueCr: c.revenueCr,
    patCr: c.patCr,
    netWorthCr: c.netWorthCr,
    sourceUrl: c.sourceUrl,
  };
  if (row.ownershipPct != null && !(row.ownershipPct >= 0 && row.ownershipPct <= 100)) {
    rejectReasons.push(`ownershipPct ${row.ownershipPct} outside 0–100`);
    row.ownershipPct = null;
  }
  for (const field of ["revenueCr", "patCr", "netWorthCr"] as const) {
    const v = row[field];
    if (v != null && !(Math.abs(v) > 0 && Math.abs(v) < SUBSIDIARY_MONEY_CEILING_CR)) {
      rejectReasons.push(`${field} ${v} outside sanity band (±${SUBSIDIARY_MONEY_CEILING_CR} cr)`);
      row[field] = null;
    }
  }
  return { row, rejectReasons };
}

const SUBSIDIARY_SWEEP_MIN_INTERVAL_MS = 20 * 60_000;

const DOSSIERS_PER_SWEEP = 25;
const PACE_MS = 400;

const AI_OUTPUT_DAM = 200;

const EXTRACTED_AT_SETTING_KEY = "subsidiary.financials.extractedAtMap";
const EXTRACTED_AT_MAP_MAX = 10_000;

async function readExtractedAtMap(): Promise<Record<string, number>> {
  try {
    const stored = await db.appSetting.findUnique({ where: { key: EXTRACTED_AT_SETTING_KEY } });
    const parsed = JSON.parse(stored?.value ?? "{}") as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

async function persistExtractedAtMap(map: Record<string, number>): Promise<void> {
  try {
    const keys = Object.keys(map);
    if (keys.length > EXTRACTED_AT_MAP_MAX) {
      for (const k of keys.slice(0, keys.length - EXTRACTED_AT_MAP_MAX)) delete map[k];
    }
    const value = JSON.stringify(map);
    await db.appSetting.upsert({
      where: { key: EXTRACTED_AT_SETTING_KEY },
      create: { key: EXTRACTED_AT_SETTING_KEY, value },
      update: { value },
    });
  } catch (err) {
    console.warn("[subsidiary-sweep] extracted-at marker persist skipped:", err);
  }
}

export interface SubsidiarySweepResult {
  ok: boolean;
  dossiers: number;
  extracted: number;
  created: number;
  updated: number;

  rejected: number;

  extraction: "ai" | "skipped-no-key" | "skipped";
  note?: string;
  error?: string;
}

const SUBS_SWEEP_GLOBAL = globalThis as typeof globalThis & {
  __ccSubsidiarySweepClock?: number;
  __ccSubsidiarySweepInFlight?: Promise<SubsidiarySweepResult> | null;
};

export function getSubsidiaryLastSweepMs(): number {
  return SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepClock ?? 0;
}

interface LlmSubsidiaryItem {
  subsidiaryName: string;
  ownershipPct: number | null;
  fy: number | null;
  revenueCr: number | null;
  patCr: number | null;
  netWorthCr: number | null;
  sourceUrl: string | null;
}

async function llmExtractSubsidiaries(
  parentTicker: string,
  companyName: string,
  corpus: string,
  allowedUrls: string[],
): Promise<LlmSubsidiaryItem[] | null> {
  try {
    const client = await aiClient();
    const completion = await client.chat.completions.create({
      messages: [
        {
          role: "system",
          content:
            "You extract subsidiary / joint-venture / associate financial facts for Indian listed companies from stored research text (annual-report notes, subsidiary disclosures). " +
            "Use ONLY the provided text — never invent numbers, names or years. Respond with STRICT JSON only, no markdown fences.",
        },
        {
          role: "user",
          content:
            `Parent: ${companyName} (${parentTicker}). Allowed source URLs (the ONLY urls you may return):\n${allowedUrls.slice(0, 12).join("\n") || "(none)"}\n\n` +
            `Research text:\n${corpus}\n\n` +
            "For EACH subsidiary / JV / associate of the parent whose annual numbers the text states, return " +
            '{"subsidiaryName": "<subsidiary name as written>", "ownershipPct": <the parent\'s stake in % or null>, "fy": <the fiscal year as its END year integer — "FY2024"/"FY24"/"2023-24" → 2024; null when the text states none>, ' +
            '"revenueCr": <revenue in ₹ crore or null>, "patCr": <profit after tax in ₹ crore or null — negative for losses>, "netWorthCr": <net worth in ₹ crore or null>, ' +
            '"sourceUrl": <the ONE allowed URL the facts came from, or null>}.\n' +
            "Rules: extract a row ONLY when the text states at least one of the numbers (a bare subsidiary mention without numbers is NOT a row — skip it); never mix up revenue with PAT or net worth; \"million\" → value*0.1 crore; \"bn\" → value*100 crore; USD → null.\n" +
            "Output: a JSON array, possibly empty.",
        },
      ],
      temperature: 0.1,
      thinking: { type: "disabled" },
    });
    const raw = completion.choices[0]?.message?.content ?? "";
    const arrMatch = raw.match(/\[[\s\S]*\]/);
    if (!arrMatch) return null;
    const parsed = JSON.parse(arrMatch[0]) as LlmSubsidiaryItem[];
    const out: LlmSubsidiaryItem[] = [];
    for (const x of parsed) {
      if (!x || typeof x.subsidiaryName !== "string" || x.subsidiaryName.trim().length < 2) continue;
      out.push({
        subsidiaryName: x.subsidiaryName.trim().slice(0, 160),
        ownershipPct:
          typeof x.ownershipPct === "number" && Number.isFinite(x.ownershipPct) && x.ownershipPct >= 0 && x.ownershipPct <= 100
            ? x.ownershipPct
            : null,

        fy: typeof x.fy === "number" && Number.isInteger(x.fy) && x.fy >= 1900 && x.fy <= 2100 ? x.fy : null,
        revenueCr:
          typeof x.revenueCr === "number" && Number.isFinite(x.revenueCr) && x.revenueCr !== 0 ? x.revenueCr : null,
        patCr: typeof x.patCr === "number" && Number.isFinite(x.patCr) && x.patCr !== 0 ? x.patCr : null,
        netWorthCr:
          typeof x.netWorthCr === "number" && Number.isFinite(x.netWorthCr) && x.netWorthCr !== 0 ? x.netWorthCr : null,
        sourceUrl:
          typeof x.sourceUrl === "string" && allowedUrls.includes(x.sourceUrl) ? x.sourceUrl : null,
      });
    }
    return out;
  } catch (err) {
    if (isAiNotConfigured(err)) throw err;
    console.error(
      `[subsidiary-sweep] LLM extraction failed for ${parentTicker}:`,
      (err as Error).message?.slice(0, 120),
    );
    return null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function runSubsidiaryFinancialsSweep(options?: { force?: boolean }): Promise<SubsidiarySweepResult> {
  const force = options?.force === true;
  if (SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepInFlight) return SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepInFlight;
  if (!force && Date.now() - getSubsidiaryLastSweepMs() < SUBSIDIARY_SWEEP_MIN_INTERVAL_MS) {
    return Promise.resolve({
      ok: true, dossiers: 0, extracted: 0, created: 0, updated: 0, rejected: 0,
      extraction: "skipped", error: "rate-limited (swept recently)",
    });
  }
  const sweepPromise = (async (): Promise<SubsidiarySweepResult> => {
    const now = Date.now();

    const due: Array<{ ticker: string; companyName: string; researchJson: string; refreshedAt: Date }> = [];
    let extractedAtMap: Record<string, number> = {};
    let markersDirty = false;
    try {
      extractedAtMap = await readExtractedAtMap();
      const all = await db.deepResearchRow.findMany({
        orderBy: { refreshedAt: "asc" },
        select: { ticker: true, companyName: true, researchJson: true, refreshedAt: true },
      });
      for (const row of all) {
        if (due.length >= DOSSIERS_PER_SWEEP) break;

        const markerMs = extractedAtMap[row.ticker];
        if (markerMs != null && markerMs >= row.refreshedAt.getTime()) continue;
        const lastExtract = await db.subsidiaryFinancial.findFirst({
          where: { parentTicker: row.ticker },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        });

        if (lastExtract && lastExtract.createdAt.getTime() > row.refreshedAt.getTime()) continue;
        due.push(row);
      }
    } catch (e) {
      console.error("[subsidiary-sweep] dossier read failed:", (e as Error).message?.slice(0, 120));
      return {
        ok: false, dossiers: 0, extracted: 0, created: 0, updated: 0, rejected: 0,
        extraction: "skipped", error: (e as Error).message?.slice(0, 160) ?? "dossier read failed",
      };
    }
    if (due.length === 0) {
      SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepClock = Date.now();
      return {
        ok: true, dossiers: 0, extracted: 0, created: 0, updated: 0, rejected: 0,
        extraction: "skipped", note: "no due dossiers (every stored dossier already extracted since its last refresh)",
      };
    }

    const extraction: SubsidiarySweepResult["extraction"] = "ai";
    let extractedTotal = 0;
    let created = 0;
    let updated = 0;
    const verificationLogs: VerificationEntry[] = [];
    try {
      for (let i = 0; i < due.length; i++) {
        const dossier = due[i];
        const parsed = parseDossierJson(dossier.researchJson);
        if (!parsed) continue;
        const corpus = buildDossierCorpus(parsed);
        if (!corpus.trim()) continue;
        const allowedUrls = dossierSourceUrls(parsed);
        let items: LlmSubsidiaryItem[] | null;
        try {
          items = await llmExtractSubsidiaries(dossier.ticker, dossier.companyName, corpus, allowedUrls);
        } catch (err) {
          if (isAiNotConfigured(err)) {

            SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepClock = Date.now();
            return {
              ok: true, dossiers: due.length, extracted: 0, created: 0, updated: 0, rejected: 0,
              extraction: "skipped-no-key",
              note: "AI not configured — subsidiary financials need the AI extraction leg (paste any provider's API key in Settings → AI API key); no deterministic pattern is safe for subsidiary note tables, so nothing was written",
            };
          }
          throw err;
        }
        if (items == null) continue;

        extractedAtMap[dossier.ticker] = dossier.refreshedAt.getTime();
        markersDirty = true;
        if (items.length > AI_OUTPUT_DAM) {
          console.warn(
            `[subsidiary-sweep] AI-output dam: ${items.length} rows for ${dossier.ticker} exceed the ${AI_OUTPUT_DAM} runaway dam — implementing the first ${AI_OUTPUT_DAM}`,
          );
          items = items.slice(0, AI_OUTPUT_DAM);
        }

        const existingRows = await db.subsidiaryFinancial.findMany({
          where: { parentTicker: dossier.ticker },
          select: { id: true, subsidiaryName: true, fy: true, ownershipPct: true, revenueCr: true, patCr: true, netWorthCr: true, sourceUrl: true },
        });
        const existingByKey = new Map<string, (typeof existingRows)[number]>(
          existingRows.map((r) => [`${normalizeSubKey(r.subsidiaryName)}|${r.fy}`, r] as const),
        );
        for (const it of items) {
          if (it.fy == null) {

            verificationLogs.push({
              entityKind: "subsidiary-financial",
              entityKey: `${dossier.ticker} | ${it.subsidiaryName}`,
              verdict: "REJECTED",
              reason: "no fiscal year stated in the dossier text — the [parent, subsidiary, fy] row cannot be keyed honestly",
              values: { subsidiaryName: it.subsidiaryName },
            });
            continue;
          }
          let revenueCr = it.revenueCr;
          let patCr = it.patCr;
          let netWorthCr = it.netWorthCr;

          for (const [field, value] of [
            ["revenueCr", revenueCr],
            ["patCr", patCr],
            ["netWorthCr", netWorthCr],
          ] as const) {
            if (value != null && !valueAppearsInText(value, corpus).pass) {
              verificationLogs.push({
                entityKind: "subsidiary-financial",
                entityKey: `${dossier.ticker} | ${it.subsidiaryName} | FY${it.fy}`,
                verdict: "REJECTED",
                field,
                reason: `₹${value} crore does not match any figure written in the dossier text — the LLM-extracted ${field} was NOT implemented`,
                values: { extracted: value },
              });
              if (field === "revenueCr") revenueCr = null;
              else if (field === "patCr") patCr = null;
              else netWorthCr = null;
            }
          }
          const v = validateSubsidiaryCandidate(
            {
              parentTicker: dossier.ticker,
              subsidiaryName: it.subsidiaryName,
              ownershipPct: it.ownershipPct,
              fy: it.fy,
              revenueCr,
              patCr,
              netWorthCr,
              sourceUrl: it.sourceUrl,
            },
            now,
          );
          if (v.row == null) {
            verificationLogs.push({
              entityKind: "subsidiary-financial",
              entityKey: `${dossier.ticker} | ${it.subsidiaryName}`,
              verdict: "REJECTED",
              reason: v.rejectReasons.join("; "),
              values: { fy: it.fy, ownershipPct: it.ownershipPct },
            });
            continue;
          }
          for (const reason of v.rejectReasons) {
            verificationLogs.push({
              entityKind: "subsidiary-financial",
              entityKey: `${dossier.ticker} | ${it.subsidiaryName} | FY${it.fy}`,
              verdict: "REJECTED",
              field: "band",
              reason,
              values: { revenueCr, patCr, netWorthCr, ownershipPct: it.ownershipPct },
            });
          }
          const candidate = v.row;
          const key = `${normalizeSubKey(candidate.subsidiaryName)}|${candidate.fy}`;
          const prior = existingByKey.get(key);
          if (!prior) {
            const inserted = await db.subsidiaryFinancial.create({
              data: {
                parentTicker: candidate.parentTicker,
                subsidiaryName: candidate.subsidiaryName,
                ownershipPct: candidate.ownershipPct,
                fy: candidate.fy,
                revenueCr: candidate.revenueCr,
                patCr: candidate.patCr,
                netWorthCr: candidate.netWorthCr,
                sourceUrl: candidate.sourceUrl,
              },
            });
            existingByKey.set(key, {
              id: inserted.id,
              subsidiaryName: inserted.subsidiaryName,
              fy: inserted.fy,
              ownershipPct: inserted.ownershipPct,
              revenueCr: inserted.revenueCr,
              patCr: inserted.patCr,
              netWorthCr: inserted.netWorthCr,
              sourceUrl: inserted.sourceUrl,
            });
            created++;
          } else {

            const data: Prisma.SubsidiaryFinancialUpdateInput = {};
            if (candidate.ownershipPct != null && candidate.ownershipPct !== prior.ownershipPct) {
              data.ownershipPct = candidate.ownershipPct;
            }
            if (candidate.revenueCr != null && candidate.revenueCr !== prior.revenueCr) data.revenueCr = candidate.revenueCr;
            if (candidate.patCr != null && candidate.patCr !== prior.patCr) data.patCr = candidate.patCr;
            if (candidate.netWorthCr != null && candidate.netWorthCr !== prior.netWorthCr) {
              data.netWorthCr = candidate.netWorthCr;
            }
            if (candidate.sourceUrl != null && candidate.sourceUrl !== prior.sourceUrl) data.sourceUrl = candidate.sourceUrl;
            if (Object.keys(data).length > 0) {
              await db.subsidiaryFinancial.update({ where: { id: prior.id }, data });
              updated++;
            }
          }
          extractedTotal++;
        }

        if (i < due.length - 1) await sleep(PACE_MS);
      }
    } catch (e) {
      console.error("[subsidiary-sweep] persist failed:", (e as Error).message?.slice(0, 160));
      if (markersDirty) await persistExtractedAtMap(extractedAtMap);
      SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepClock = now;
      return {
        ok: false, dossiers: due.length, extracted: extractedTotal, created, updated,
        rejected: verificationLogs.length, extraction, error: (e as Error).message?.slice(0, 160) ?? "persist failed",
      };
    }

    const rejected = verificationLogs.length;
    if (extractedTotal > 0 || rejected > 0) {
      verificationLogs.push({
        entityKind: "subsidiary-financial",
        entityKey: `sweep ${new Date(now).toISOString().slice(0, 10)}`,
        verdict: extractedTotal > 0 ? "VERIFIED" : "UNVERIFIED",
        reason:
          `${extractedTotal} subsidiary row(s) extracted from ${due.length} dossier(s), ownership/fy/money bands + value-in-text gate applied; ${rejected} field/row rejection(s)`,
        values: { dossiers: due.length, created, updated, rejected },
      });
      await logVerificationBatch(verificationLogs);
      void pruneVerificationLogs();
    }

    SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepClock = Date.now();
    if (markersDirty) await persistExtractedAtMap(extractedAtMap);
    console.log(
      `[subsidiary-sweep] done: ${due.length} dossier(s) · ${extractedTotal} rows · ${created} created · ${updated} updated · ${rejected} rejected · extraction=${extraction}`,
    );
    return { ok: true, dossiers: due.length, extracted: extractedTotal, created, updated, rejected, extraction };
  })().finally(() => {
    SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepInFlight = null;
  });
  SUBS_SWEEP_GLOBAL.__ccSubsidiarySweepInFlight = sweepPromise;
  return sweepPromise;
}

function normalizeSubKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

export interface SubsidiaryFinancialRowOut {
  id: string;
  parentTicker: string;
  subsidiaryName: string;
  ownershipPct: number | null;
  fy: number;
  revenueCr: number | null;
  patCr: number | null;
  netWorthCr: number | null;
  sourceUrl: string | null;
}

export interface SubsidiaryFinancialsStats {
  parents: number;
  subsidiaries: number;
  totalRevenueCr: number | null;
  totalPatCr: number | null;
  totalNetWorthCr: number | null;
  byFy: Array<{ fy: number; count: number }>;
}

export interface SubsidiaryFinancialsQuery {
  parentTicker: string | null;
  fy: number | null;
  search: string | null;
  limit: number;
}

const SUBSIDIARY_SWEEP_WEEKDAY = 0;
const SUBSIDIARY_SWEEP_SLOT_IST = 21 * 60 + 15;
const SLOT_WINDOW_MIN = 240;
const AUTO_TICK_MS = 30 * 60_000;

interface SubsidiarySweepGlobalState {
  timer: ReturnType<typeof setTimeout> | null;
  armed: boolean;
  lastSlotKey: string | null;
  lastAutoSweepAtMs: number | null;
  bootDeferLogged: boolean;
}
const SUBS_SCHED_GLOBAL = globalThis as typeof globalThis & { __ccSubsidiarySweepSched?: SubsidiarySweepGlobalState };

function subsSchedGlobal(): SubsidiarySweepGlobalState {
  return (SUBS_SCHED_GLOBAL.__ccSubsidiarySweepSched ??= {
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

function istWeekdayOf(now: number): number {
  const d = new Date(now + 5.5 * 3600_000);
  return d.getUTCDay();
}

async function subsidiaryFinancialsAutoTick(nowMs?: number): Promise<{ ran: boolean; reason?: string; result?: SubsidiarySweepResult }> {
  try {
    const g = subsSchedGlobal();
    if (!g.armed) return { ran: false, reason: "not armed" };

    if (!(await autoFetchEnabled())) return { ran: false, reason: "auto-fetch OFF" };

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.subsidiaryFinancials);
    if (graceLeft > 0) {
      if (!g.bootDeferLogged) {
        g.bootDeferLogged = true;
        bootDeferNote("subsidiary-financials tracker", graceLeft);
      }
      return { ran: false, reason: "boot-stagger grace" };
    }
    const now = nowMs ?? Date.now();
    const key = istDateKey(now);
    const mins = istMinutesOf(now);
    const weekday = istWeekdayOf(now);
    const slotKey = `${key}#${SUBSIDIARY_SWEEP_SLOT_IST}`;
    if (
      weekday === SUBSIDIARY_SWEEP_WEEKDAY &&
      mins >= SUBSIDIARY_SWEEP_SLOT_IST &&
      mins < SUBSIDIARY_SWEEP_SLOT_IST + SLOT_WINDOW_MIN &&
      g.lastSlotKey !== slotKey
    ) {
      console.log("[subsidiary-sweep] weekly auto slot Sunday 21:15 IST — extracting subsidiary numbers from the stored dossiers…");
      const res = await runSubsidiaryFinancialsSweep({ force: true });
      g.lastAutoSweepAtMs = Date.now();
      console.log(
        `[subsidiary-sweep] auto sweep done: ${res.created} created · ${res.updated} updated · extraction=${res.extraction}${res.error ? ` · ${res.error}` : ""}`,
      );

      if (res.ok) g.lastSlotKey = slotKey;
      return { ran: true, result: res };
    }
    return { ran: false, reason: "outside the Sunday 21:15 IST slot window" };
  } catch (err) {
    console.error("[subsidiary-sweep] auto tick failed (re-arming anyway):", (err as Error).message);
    return { ran: false, reason: `error: ${(err as Error).message?.slice(0, 80)}` };
  } finally {
    if (subsSchedGlobal().armed) subsAutoSchedule(AUTO_TICK_MS);
  }
}

function subsAutoSchedule(ms: number): void {
  const g = subsSchedGlobal();
  if (g.timer != null) return;
  g.timer = setTimeout(() => {
    subsSchedGlobal().timer = null;
    void subsidiaryFinancialsAutoTick();
  }, ms);
}

export interface SubsidiarySweepSchedule {
  armed: boolean;
  slot: string;
  nextRunAt: string | null;
  lastAutoSweepAt: string | null;
}

export function ensureSubsidiaryFinancialsScheduler(): void {
  const g = subsSchedGlobal();
  g.armed = true;
  if (g.timer != null) return;
  subsAutoSchedule(2_000);
}

