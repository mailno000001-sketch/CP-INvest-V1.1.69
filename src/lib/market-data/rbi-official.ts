import { db } from "../db";
import { fetchTextWithTimeout } from "./yahoo";

import { persistIndicatorPoints } from "./market-indicators";

const RBI_HOME_URL = "https://www.rbi.org.in/";
const CCIL_YIELDS_URL = "https://www.ccilindia.com/tenorwise-indicative-yields";

export const REPO_RATE_OFFICIAL_NAME = "REPO_RATE_OFFICIAL";
export const GSEC_10Y_CCIL_NAME = "GSEC_10Y_CCIL";

const CROSSCHECK_TOLERANCE_PP = 0.4;

export interface RbiRatesParse {
  repoPct: number | null;
  sdfPct: number | null;
  msfPct: number | null;
  bankRatePct: number | null;
  note: string;
}

function rateAfter(html: string, label: RegExp): number | null {
  const m = html.replace(/&nbsp;/g, " ").match(label);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function parseRbiPolicyRates(html: string): RbiRatesParse {
  const flat = html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const repoPct = rateAfter(flat, /Policy Repo Rate\s*:\s*(\d+(?:\.\d+)?)\s*%/i);
  const sdfPct = rateAfter(flat, /Standing Deposit Facility Rate\s*:\s*(\d+(?:\.\d+)?)\s*%/i);
  const msfPct = rateAfter(flat, /Marginal Standing Facility Rate\s*:\s*(\d+(?:\.\d+)?)\s*%/i);
  const bankRatePct = rateAfter(flat, /Bank Rate\s*:\s*(\d+(?:\.\d+)?)\s*%/i);
  return {
    repoPct,
    sdfPct,
    msfPct,
    bankRatePct,
    note: repoPct == null ? "policy-rates table not found on the RBI homepage" : "",
  };
}

export interface CcilYieldRow {
  dateKey: string;
  tenor: string;
  security: string;
  yieldPct: number;
}

function ccilDateKey(cell: string): string | null {
  const iso = cell.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dm = cell.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (!dm) return null;
  const day = Number(dm[1]);
  const mon = Number(dm[2]);
  const yr = Number(dm[3]);
  if (!Number.isFinite(day) || !Number.isFinite(mon) || !Number.isFinite(yr)) return null;
  if (mon < 1 || mon > 12 || day < 1 || day > 31) return null;
  const lastDay = new Date(Date.UTC(yr, mon, 0)).getUTCDate();
  if (day > lastDay) return null;
  return `${yr}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export interface CcilParseResult {
  rows: CcilYieldRow[];

  gsec10y: CcilYieldRow | null;
  note: string;
}

export function parseCcilIndicativeYields(html: string): CcilParseResult {
  const rows: CcilYieldRow[] = [];
  for (const tr of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? []) {
    const cells = (tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? []).map((c) =>
      c
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim(),
    );
    if (cells.length < 4) continue;
    const dateKey = ccilDateKey(cells[0]);
    const ym = cells[3].match(/^(\d+(?:\.\d+)?)%?$/);
    if (!dateKey || !ym) continue;
    const y = Number(ym[1]);
    if (!Number.isFinite(y) || y <= 0 || y > 30) continue;
    rows.push({ dateKey, tenor: cells[1], security: cells[2], yieldPct: y });
  }
  const gsec10y =
    rows.find(
      (r) => /^9Y-10Y$|^10Y$/i.test(r.tenor.trim()) && /\d+\.\d+%\s+GS\s+\d{4}/i.test(r.security),
    ) ?? null;
  return {
    rows,
    gsec10y,
    note: rows.length ? "" : "no tenor rows parsed from the CCIL page",
  };
}

export function crosscheckVerdict(official: number | null, stored: number | null): {
  verdict: "agree" | "differ" | "unavailable";
  gapPp: number | null;
} {
  if (official == null || stored == null) return { verdict: "unavailable", gapPp: null };
  const gap = Math.abs(official - stored);
  return { verdict: gap <= CROSSCHECK_TOLERANCE_PP ? "agree" : "differ", gapPp: Number(gap.toFixed(3)) };
}

export interface RbiOfficialSweepResult {
  ok: boolean;
  repoStored: boolean;
  gsecStored: boolean;
  repoOfficialPct: number | null;
  gsec10yOfficialPct: number | null;
  crosschecks: { repo: ReturnType<typeof crosscheckVerdict> & { storedPct: number | null }; gsec: ReturnType<typeof crosscheckVerdict> & { storedPct: number | null } };
  note: string;
}

async function latestStored(name: string): Promise<number | null> {
  try {
    const row = await db.marketIndicatorPoint.findFirst({
      where: { name },
      orderBy: { dateKey: "desc" },
      select: { value: true },
    });
    return row && Number.isFinite(row.value) ? row.value : null;
  } catch {
    return null;
  }
}

export async function sweepRbiOfficialRates(): Promise<RbiOfficialSweepResult> {
  const out: RbiOfficialSweepResult = {
    ok: false,
    repoStored: false,
    gsecStored: false,
    repoOfficialPct: null,
    gsec10yOfficialPct: null,
    crosschecks: {
      repo: { ...crosscheckVerdict(null, null), storedPct: null },
      gsec: { ...crosscheckVerdict(null, null), storedPct: null },
    },
    note: "",
  };
  const notes: string[] = [];
  try {

    try {
      const rbiHtml = await fetchTextWithTimeout(RBI_HOME_URL);
      const rates = parseRbiPolicyRates(rbiHtml);
      out.repoOfficialPct = rates.repoPct;
      if (rates.repoPct != null) {
        const persisted = await persistIndicatorPoints([
          { name: REPO_RATE_OFFICIAL_NAME, value: rates.repoPct },
        ]);
        out.repoStored = persisted[0]?.ok ?? false;
        notes.push(`RBI repo ${rates.repoPct}%${out.repoStored ? " stored" : " (store failed)"}`);
      } else {
        notes.push("RBI homepage: rates table unreadable");
      }
    } catch (e) {
      notes.push(`RBI homepage unreachable (${(e as Error).message?.slice(0, 60) ?? "?"})`);
    }

    try {
      const ccilHtml = await fetchTextWithTimeout(CCIL_YIELDS_URL);
      const parsed = parseCcilIndicativeYields(ccilHtml);
      out.gsec10yOfficialPct = parsed.gsec10y?.yieldPct ?? null;
      if (parsed.gsec10y) {
        const persisted = await persistIndicatorPoints([
          { name: GSEC_10Y_CCIL_NAME, value: parsed.gsec10y.yieldPct },
        ]);
        out.gsecStored = persisted[0]?.ok ?? false;
        notes.push(
          `CCIL 10Y ${parsed.gsec10y.yieldPct}% (${parsed.gsec10y.security}, ${parsed.gsec10y.dateKey})${out.gsecStored ? " stored" : " (store failed)"}`,
        );
      } else {
        notes.push(parsed.note || "CCIL page: no central-GS 10Y row");
      }
    } catch (e) {
      notes.push(`CCIL unreachable (${(e as Error).message?.slice(0, 60) ?? "?"})`);
    }

    const repoStoredPct = await latestStored("REPO_RATE");
    const gsecStoredPct = await latestStored("GSEC_10Y");
    const repoV = crosscheckVerdict(out.repoOfficialPct, repoStoredPct);
    const gsecV = crosscheckVerdict(out.gsec10yOfficialPct, gsecStoredPct);
    out.crosschecks = {
      repo: { ...repoV, storedPct: repoStoredPct },
      gsec: { ...gsecV, storedPct: gsecStoredPct },
    };

    if (repoV.verdict === "differ" || gsecV.verdict === "differ") {
      try {
        await db.verificationLog.create({
          data: {
            entityKind: "macro-crosscheck",
            entityKey: "official-vs-te",
            field: null,
            verdict: "REJECTED",
            reason: `repo official ${out.repoOfficialPct ?? "?"} vs TE ${repoStoredPct ?? "?"} (${repoV.verdict}); gsec10y official ${out.gsec10yOfficialPct ?? "?"} vs TE ${gsecStoredPct ?? "?"} (${gsecV.verdict})`,
          },
        });
      } catch {
      }
    }

    out.ok = out.repoStored || out.gsecStored;
    out.note = notes.join(" · ");
    if (out.ok) console.log(`[rbi-official] ${out.note}`);
    return out;
  } catch (err) {
    out.note = (err as Error).message?.slice(0, 160) ?? "unknown error";
    console.warn("[rbi-official] sweep failed:", out.note);
    return out;
  }
}
