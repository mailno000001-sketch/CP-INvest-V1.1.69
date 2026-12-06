import { db } from "@/lib/db";

import { resolveCompanies } from "@/lib/market-data/company-resolver";
import { armSlotScheduler, slotSchedulerInfo, type SlotSchedulerSpec } from "./slot-scheduler";
import { fetchTextWithTimeout } from "./yahoo";

const SWEEP_RATE_LIMIT_MS = 12 * 60 * 60_000;

const PAGE_GAP_MS = 2_500;

const IBBI_NCLT_ORDERS_URL = "https://ibbi.gov.in/orders/nclt";
const IBBI_NCLAT_ORDERS_URL = "https://ibbi.gov.in/orders/nclat";

const SAT_ORDER_CANDIDATE_URLS = [
  "https://www.sat.gov.in/daily-order-slip",
  "https://www.sat.gov.in/orders",
] as const;

const LEGAL_SOURCE_IBBI = "ibbi.gov.in";
const LEGAL_SOURCE_SAT = "sat.gov.in";

export interface ParsedOrderRow {

  dateText: string | null;

  title: string;

  docUrl: string | null;

  stage: string | null;
}

export interface OrderRowsParseResult {
  rows: ParsedOrderRow[];

  skipped: number;

  tables: number;
  note: string;
}

export function parseOrderDateText(raw: string): string | null {
  const s = raw.trim().replace(/\s+/g, " ");
  const m = s.match(/^(\d{1,2})\s+([A-Z][a-z]{2})\s*,?\s*(\d{4})$/) ?? s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m && /[A-Z][a-z]{2}/.test(m[2])) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mi = months.indexOf(m[2]);
    const d = Number(m[1]);
    if (mi < 0 || d < 1 || d > 31) return null;
    return `${m[3]}-${String(mi + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  if (m) {

    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) {
      return `${m[3]}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return null;
}

function cellText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseIbbiOrderRows(html: string): OrderRowsParseResult {
  const rows: ParsedOrderRow[] = [];
  let skipped = 0;
  let tables = 0;
  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (trs.length < 2) continue;
    tables++;
    for (let r = 1; r < trs.length; r++) {
      const cells = [...trs[r][1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cellText(c[1]));
      if (cells.length < 2) continue;

      let dateText: string | null = null;
      for (const c of cells) {
        if (c && parseOrderDateText(c)) {
          dateText = c;
          break;
        }
      }

      const linkCell = [...trs[r][1].matchAll(/<a[^>]*href=\s*["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi)].find(
        (a) => /\.(pdf|html?|docx?)/i.test(a[1]) || /order/i.test(a[1]),
      );

      const title = linkCell
        ? cellText(linkCell[2]).replace(/\((?:\d+(?:\.\d+)?)\s*(?:KB|MB)\)\s*$/i, "").trim()
        : cells.find((c) => c && c.length >= 20) ?? "";
      if (!title || title.length < 10) {
        skipped++;
        continue;
      }
      if (!dateText) {
        skipped++;
        continue;
      }
      let docUrl: string | null = linkCell ? linkCell[1].trim() : null;
      if (docUrl && docUrl.startsWith("/")) docUrl = `https://ibbi.gov.in${docUrl}`;

      const stage = cells.findLast((c) => c && c !== dateText && c !== title && c.length >= 3 && !/^\d+$/.test(c) && !/\(.*KB\)/.test(c) && parseOrderDateText(c) == null) ?? null;
      rows.push({ dateText, title, docUrl, stage: stage ? stage.toUpperCase() : null });
    }
  }
  return {
    rows,
    skipped,
    tables,
    note: rows.length ? "" : "no order rows parsed from the IBBI page",
  };
}

export function parseSatOrderRows(html: string): OrderRowsParseResult {
  const rows: ParsedOrderRow[] = [];
  let skipped = 0;
  let tables = 0;
  for (const table of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const trs = [...table[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    if (trs.length < 2) continue;
    tables++;
    for (let r = 1; r < trs.length; r++) {
      const cells = [...trs[r][1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cellText(c[1]));
      if (cells.length < 2) continue;
      let dateText: string | null = null;
      for (const c of cells) {
        if (c && parseOrderDateText(c)) {
          dateText = c;
          break;
        }
      }
      const linkCell = [...trs[r][1].matchAll(/<a[^>]*href=\s*["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi)].find((a) => /\.(pdf|html?|docx?)/i.test(a[1]));
      const title = linkCell ? cellText(linkCell[2]).replace(/\((?:\d+(?:\.\d+)?)\s*(?:KB|MB)\)\s*$/i, "").trim() : "";
      if (!title || title.length < 10) {
        skipped++;
        continue;
      }
      if (!dateText) {
        skipped++;
        continue;
      }
      const docUrl = /^https?:/i.test(linkCell![1]) ? linkCell![1] : `https://www.sat.gov.in/${linkCell![1].replace(/^\/+/, "")}`;
      rows.push({ dateText, title, docUrl, stage: null });
    }
  }
  return { rows, skipped, tables, note: rows.length ? "" : "no SAT order rows parsed (shape unmatched or page refused)" };
}

export interface ExtractedParties {

  parties: string[];

  caseNumber: string | null;
}

const TITLE_LABEL_RES = [/^in\s+the\s+matter\s+of\s+/i, /^in\s+re\s+/i, /^order\s+in\s+the\s+matter\s+of\s+/i];

export function extractParties(title: string): ExtractedParties {
  let t = title.trim();
  let caseNumber: string | null = null;
  const ref = t.match(/\[([^[\]]{8,120}\d[^[\]]{0,120})\]/) ?? t.match(/\(([A-Z]{2,8}[^()]{4,60}\d[^()]{0,60})\)/);
  if (ref) {
    caseNumber = ref[1].replace(/\s+/g, " ").trim();
    t = t.replace(ref[0], " ");
  }
  for (const re of TITLE_LABEL_RES) t = t.replace(re, " ");

  if (t.includes(" - ")) t = t.slice(t.lastIndexOf(" - ") + 3);
  const parties = t
    .split(/\s+vs\.?\s+/i)
    .map((p) =>
      p
        .replace(/^[-–—:,.\s]+/, "")
        .replace(/[-–—:,.\s]+$/, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((p) => p.length >= 3 && !/^(order|judgment|order copy)$/i.test(p));
  const seen = new Set<string>();
  const uniq: string[] = [];
  for (const p of parties) {
    const k = p.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      uniq.push(p);
    }
    if (uniq.length >= 4) break;
  }
  return { parties: uniq, caseNumber };
}

export function summaryKeyOf(summary: string): string {
  return summary.replace(/\s+/g, " ").trim().slice(0, 120).toUpperCase();
}

export interface LegalProceedingsSweepResult {
  ok: boolean;
  ncltRows: number;
  nclatRows: number;
  satRows: number;
  written: number;
  duplicates: number;

  unresolved: number;
  note: string;
}

type LegalSweepState = { inflight: Promise<LegalProceedingsSweepResult> | null; lastRunMs: number };
const g = globalThis as typeof globalThis & { __legalProceedingsSweepState?: LegalSweepState };
function legalState(): LegalSweepState {
  g.__legalProceedingsSweepState ??= { inflight: null, lastRunMs: 0 };
  return g.__legalProceedingsSweepState;
}

async function fetchLeg(url: string): Promise<{ html: string | null; note: string }> {
  try {
    const html = await fetchTextWithTimeout(url);
    if (!html || html.length < 500) return { html: null, note: `${url} served an empty page` };
    return { html, note: "" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { html: null, note: `${url} unreachable (${msg.slice(0, 70)})` };
  }
}

export async function runLegalProceedingsSweep(options?: { force?: boolean }): Promise<LegalProceedingsSweepResult> {
  const st = legalState();
  if (st.inflight) return st.inflight;
  const now = Date.now();
  if (!options?.force && now - st.lastRunMs < SWEEP_RATE_LIMIT_MS) {
    return { ok: true, ncltRows: 0, nclatRows: 0, satRows: 0, written: 0, duplicates: 0, unresolved: 0, note: `rate-limited (last sweep < ${Math.round(SWEEP_RATE_LIMIT_MS / 3_600_000)}h ago — non-force no-op)` };
  }
  st.inflight = (async () => {
    const out: LegalProceedingsSweepResult = { ok: true, ncltRows: 0, nclatRows: 0, satRows: 0, written: 0, duplicates: 0, unresolved: 0, note: "" };
    const notes: string[] = [];
    type Row = ParsedOrderRow & { body: "NCLT" | "NCLAT" | "SAT"; sourceName: string };
    const collected: Row[] = [];
    try {

      const nclt = await fetchLeg(IBBI_NCLT_ORDERS_URL);
      if (nclt.html) {
        const p = parseIbbiOrderRows(nclt.html);
        out.ncltRows = p.rows.length;
        for (const r of p.rows) collected.push({ ...r, body: "NCLT", sourceName: LEGAL_SOURCE_IBBI });
      } else notes.push(`NCLT: ${nclt.note}`);
      await new Promise((res) => setTimeout(res, PAGE_GAP_MS));

      const nclat = await fetchLeg(IBBI_NCLAT_ORDERS_URL);
      if (nclat.html) {
        const p = parseIbbiOrderRows(nclat.html);
        out.nclatRows = p.rows.length;
        for (const r of p.rows) collected.push({ ...r, body: "NCLAT", sourceName: LEGAL_SOURCE_IBBI });
      } else notes.push(`NCLAT: ${nclat.note}`);

      let satDone = false;
      for (const cand of SAT_ORDER_CANDIDATE_URLS) {
        const sat = await fetchLeg(cand);
        if (sat.html) {
          const p = parseSatOrderRows(sat.html);
          if (p.rows.length > 0) {
            out.satRows = p.rows.length;
            for (const r of p.rows) collected.push({ ...r, body: "SAT", sourceName: LEGAL_SOURCE_SAT });
            satDone = true;
            break;
          }
          if (p.tables > 0) {

            notes.push(`SAT: ${cand} served ${p.tables} table(s) but no order rows matched the pinned conventions`);
            satDone = true;
            break;
          }
        }
      }
      if (!satDone && !notes.some((n) => n.startsWith("SAT:"))) notes.push("SAT: unreachable on every candidate route (HTTP 503 from this datacenter — the desktop build probes it)");

      if (collected.length > 0) {
        const partyNames = [...new Set(collected.flatMap((r) => extractParties(r.title).parties))];
        const resolved = await resolveCompanies(partyNames);
        const dateKeys: string[] = [];
        for (const r of collected) {
          const d = parseOrderDateText(r.dateText ?? "");
          if (d != null) dateKeys.push(d);
        }
        const existing = await db.legalProceedingRow.findMany({
          where: { dateKey: { in: [...new Set(dateKeys)] } },
          select: { ticker: true, body: true, dateKey: true, summaryKey: true },
        });
        const seen = new Set(existing.map((e) => `${e.ticker}|${e.body}|${e.dateKey}|${e.summaryKey}`));
        const fresh: Array<{
          ticker: string; body: string; stage: string; caseNumber: string | null; dateKey: string;
          summary: string; summaryKey: string; partyName: string; sourceUrl: string | null; sourceName: string;
        }> = [];
        for (const r of collected) {
          const dateKey = parseOrderDateText(r.dateText ?? "");
          if (!dateKey) continue;
          const { parties, caseNumber } = extractParties(r.title);
          const summary = r.title.replace(/\s+/g, " ").trim();
          const sKey = summaryKeyOf(summary);
          let matched = false;
          for (const party of parties) {
            const res = resolved.get(party);
            if (!res) continue;
            matched = true;
            const key = `${res.ticker}|${r.body}|${dateKey}|${sKey}`;
            if (seen.has(key)) {
              out.duplicates++;
              continue;
            }
            seen.add(key);
            fresh.push({
              ticker: res.ticker, body: r.body,
              stage: r.stage ?? "ORDER", caseNumber,
              dateKey, summary, summaryKey: sKey,
              partyName: party, sourceUrl: r.docUrl, sourceName: r.sourceName,
            });
          }
          if (!matched) out.unresolved++;
        }
        if (fresh.length > 0) {
          await db.legalProceedingRow.createMany({ data: fresh });
          out.written = fresh.length;
        }
      }
      out.note = notes.join("; ") || `NCLT ${out.ncltRows} + NCLAT ${out.nclatRows} + SAT ${out.satRows} order row(s) parsed — ${out.written} written, ${out.unresolved} no listed-party match`;
      st.lastRunMs = Date.now();
      return out;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      st.lastRunMs = Date.now();
      return { ...out, ok: false, note: `legal-proceedings sweep failed: ${msg.slice(0, 140)}` };
    }
  })();
  try {
    return await st.inflight;
  } finally {
    st.inflight = null;
  }
}

const LEGAL_SLOT: SlotSchedulerSpec = {
  label: "legal-proceedings-sweep",
  slotMinutesIst: 21 * 60 + 50,
  windowMinutes: 240,
  tickMs: 15 * 60_000,
  bootGraceMs: 300_000,
  job: async () => {
    const res = await runLegalProceedingsSweep();
    return { ok: res.ok, summary: `legal proceedings: NCLT ${res.ncltRows} · NCLAT ${res.nclatRows} · SAT ${res.satRows} — ${res.written} written, ${res.unresolved} unlisted` };
  },
};

export function ensureLegalProceedingsScheduler(): void {
  armSlotScheduler(LEGAL_SLOT);
}

export function getLegalProceedingsSchedule() {
  return slotSchedulerInfo(LEGAL_SLOT);
}
