import { db } from "@/lib/db";
import { httpFetch, readBodyBounded } from "./http";

const DRUGSFDA_ENDPOINT = "https://api.fda.gov/drug/drugsfda.json";

const DRUGSFDA_PAGE_LIMIT = 100;

export interface ParsedApproval {
  applicationNumber: string;
  drugName: string | null;
  applicantName: string | null;
  approvalDateKey: string | null;
  approvalType: string | null;
  dosageForm: string | null;
  note: string | null;
}

const QUARTER_END: string[] = ["", "03-31", "06-30", "09-30", "12-31"];

export function quarterBoundsFor(asOfKey: string): { start: string; end: string } | null {
  if (typeof asOfKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(asOfKey)) return null;
  const year = asOfKey.slice(0, 4);
  const month = Number(asOfKey.slice(5, 7));
  const day = Number(asOfKey.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const quarter = Math.ceil(month / 3);
  const startMonth = String((quarter - 1) * 3 + 1).padStart(2, "0");
  return {
    start: `${year}-${startMonth}-01`,
    end: `${year}-${QUARTER_END[quarter] ?? "12-31"}`,
  };
}

export function drugsfdaUrlFor(asOfKey: string): string {
  const bounds = quarterBoundsFor(asOfKey);
  if (bounds === null) return "";
  return `${DRUGSFDA_ENDPOINT}?search=submissions.submission_status_date:[${bounds.start}+TO+${bounds.end}]&limit=${DRUGSFDA_PAGE_LIMIT}`;
}

export function submissionDateKey(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{8}$/.test(raw)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

export function mapDrugsFdaApplication(rec: unknown): ParsedApproval | null {
  if (rec === null || typeof rec !== "object" || Array.isArray(rec)) return null;
  const r = rec as Record<string, unknown>;
  if (typeof r.application_number !== "string" || r.application_number.trim().length === 0) return null;

  let chosenDate: string | null = null;
  let chosen: Record<string, unknown> | null = null;
  const submissions = Array.isArray(r.submissions) ? r.submissions : [];
  for (const s of submissions) {
    if (s === null || typeof s !== "object" || Array.isArray(s)) continue;
    const sub = s as Record<string, unknown>;
    if (sub.submission_type !== "ORIG" || sub.submission_status !== "AP") continue;
    const dateKey = submissionDateKey(sub.submission_status_date);

    if (chosen === null || (dateKey ?? "") >= (chosenDate ?? "")) {
      chosen = sub;
      chosenDate = dateKey;
    }
  }
  if (chosen === null) return null;
  const optString = (v: unknown, max: number): string | null => {
    if (typeof v !== "string" || v.trim().length === 0) return null;
    return v.trim().slice(0, max);
  };

  let drugName: string | null = null;
  let dosageForm: string | null = null;
  const products = Array.isArray(r.products) ? r.products : [];
  for (const p of products) {
    if (p === null || typeof p !== "object" || Array.isArray(p)) continue;
    const prod = p as Record<string, unknown>;
    if (drugName === null) drugName = optString(prod.brand_name, 300);
    if (dosageForm === null) dosageForm = optString(prod.dosage_form, 120);
  }

  const appNum = r.application_number.trim();
  const typeMatch = /^([A-Z]+)-\d+$/.exec(appNum);
  const approvalType = typeMatch === null ? null : typeMatch[1] ?? null;

  const subType = optString(chosen.submission_type, 20);
  const subNum = optString(chosen.submission_number, 20);
  const priority = optString(chosen.review_priority, 60);
  const noteParts: string[] = [];
  if (subType !== null && subNum !== null) noteParts.push(`${subType}-${subNum}`);
  else if (subType !== null) noteParts.push(subType);
  if (priority !== null) noteParts.push(`${priority} review`);
  const note = noteParts.length > 0 ? noteParts.join(" · ").slice(0, 600) : null;
  return {
    applicationNumber: appNum.slice(0, 100),
    drugName,
    applicantName: optString(r.sponsor_name, 300),
    approvalDateKey: chosenDate,
    approvalType,
    dosageForm,
    note,
  };
}

export function parseDrugsFdaResults(json: unknown): ParsedApproval[] {
  if (json === null || typeof json !== "object" || Array.isArray(json)) return [];
  const results = (json as Record<string, unknown>).results;
  if (!Array.isArray(results)) return [];
  const rows: ParsedApproval[] = [];
  for (const rec of results) {
    const row = mapDrugsFdaApplication(rec);
    if (row !== null) rows.push(row);
  }
  return rows;
}

export interface FdaApprovalsSyncResult {
  ok: boolean;

  rowsWritten: number;
  note: string;
}

export async function syncFdaApprovals(asOfKey?: string): Promise<FdaApprovalsSyncResult> {
  const key = asOfKey ?? "";
  const bounds = quarterBoundsFor(key);
  if (bounds === null) {
    return {
      ok: false,
      rowsWritten: 0,
      note: `the as-of date key "${key === "" ? "(none)" : key}" is not a YYYY-MM-DD key — the quarter window was refused rather than guessed (the scheduler passes today's key; this leg never reads the clock)`,
    };
  }
  const url = drugsfdaUrlFor(key);
  let parsed: ParsedApproval[];
  try {

    const res = await httpFetch(url, {
      timeoutMs: 15_000,
      cache: "no-store",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return {
        ok: false,
        rowsWritten: 0,
        note: `the openFDA drugsfda API refused the request (HTTP ${res.status}) — no approval rows were written; try FETCH ALL again later`,
      };
    }
    const body: unknown = await readBodyBounded(res, 15_000)
      .then((txt) => JSON.parse(txt) as unknown)
      .catch(() => null);
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return {
        ok: false,
        rowsWritten: 0,
        note: "the openFDA drugsfda API served an unparseable body — no approval rows were written (parse refused rather than mis-stored)",
      };
    }
    parsed = parseDrugsFdaResults(body);
  } catch (err) {
    return {
      ok: false,
      rowsWritten: 0,
      note: `api.fda.gov unreachable from this network (${err instanceof Error ? err.message : "network error"}) — no approval rows were written`,
    };
  }
  let rowsWritten = 0;
  try {
    for (const row of parsed) {
      const existing = await db.fdaApprovalRow.findUnique({
        where: { applicationNumber: row.applicationNumber },
        select: {
          drugName: true,
          applicantName: true,
          approvalDateKey: true,
          approvalType: true,
          dosageForm: true,
          note: true,
        },
      });
      const unchanged =
        existing !== null &&
        (existing.drugName ?? null) === row.drugName &&
        (existing.applicantName ?? null) === row.applicantName &&
        (existing.approvalDateKey ?? null) === row.approvalDateKey &&
        (existing.approvalType ?? null) === row.approvalType &&
        (existing.dosageForm ?? null) === row.dosageForm &&
        (existing.note ?? null) === row.note;
      await db.fdaApprovalRow.upsert({
        where: { applicationNumber: row.applicationNumber },
        create: {
          applicationNumber: row.applicationNumber,
          drugName: row.drugName,
          applicantName: row.applicantName,
          approvalDateKey: row.approvalDateKey,
          approvalType: row.approvalType,
          dosageForm: row.dosageForm,
          note: row.note,
          source: "drugsfda-json",
        },
        update: {
          drugName: row.drugName,
          applicantName: row.applicantName,
          approvalDateKey: row.approvalDateKey,
          approvalType: row.approvalType,
          dosageForm: row.dosageForm,
          note: row.note,
        },
      });
      if (!unchanged) rowsWritten++;
    }
  } catch (err) {
    return {
      ok: false,
      rowsWritten,
      note: `the database write failed mid-pass (${err instanceof Error ? err.message : "db error"}) — the ${rowsWritten} approval rows written so far stand, the rest were not written`,
    };
  }
  return {
    ok: true,
    rowsWritten,
    note:
      parsed.length > 0
        ? `the FDA's own Drugs@FDA record: ${parsed.length} application records parsed from the ${bounds.start} to ${bounds.end} quarter window (one request, limit ${DRUGSFDA_PAGE_LIMIT} — a wide quarter may hold more than one page serves), ${rowsWritten} new or revised approval rows upserted by application_number; ALL approvals are stored unfiltered — India-relevance matching (applicant name vs the Indian pharma universe) happens at the consumer side, not in this leg`
        : `the openFDA drugsfda API served no application records for the ${bounds.start} to ${bounds.end} quarter window yet — the table stands as-is (an honest empty, never a guessed row)`,
  };
}
