import { db } from "@/lib/db";
import { httpFetch, readBodyBounded } from "./http";

const FDA_ENFORCEMENT_ENDPOINT = "https://api.fda.gov/drug/enforcement.json";

const FDA_PAGE_LIMIT = 100;

const FDA_PAGE_GAP_MS = 400;

const FDA_MAX_PAGES = 3;

export interface ParsedFdaRecallRow {
  recallNumber: string;
  recallingFirm: string;
  brandName: string | null;
  genericName: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  productDescription: string | null;
  reasonForRecall: string | null;
  classification: string | null;
  status: string | null;
  reportDateKey: string | null;
}

export function fdaRecallUrlFor(page: number): string {
  const skip = Math.max(0, Math.floor(page)) * FDA_PAGE_LIMIT;
  return `${FDA_ENFORCEMENT_ENDPOINT}?search=country:"India"&limit=${FDA_PAGE_LIMIT}&skip=${skip}`;
}

export function fdaReportDateKey(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^\d{8}$/.test(raw)) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

export function mapFdaRecall(rec: unknown): ParsedFdaRecallRow | null {
  if (rec === null || typeof rec !== "object" || Array.isArray(rec)) return null;
  const r = rec as Record<string, unknown>;
  if (typeof r.recall_number !== "string" || r.recall_number.trim().length === 0) return null;
  if (typeof r.recalling_firm !== "string" || r.recalling_firm.trim().length === 0) return null;
  const openfda =
    r.openfda !== null && typeof r.openfda === "object" && !Array.isArray(r.openfda)
      ? (r.openfda as Record<string, unknown>)
      : {};
  const firstString = (v: unknown): string | null => {
    if (!Array.isArray(v) || v.length === 0) return null;
    const s = v[0];
    return typeof s === "string" && s.trim().length > 0 ? s.trim().slice(0, 300) : null;
  };
  const optString = (v: unknown, max = 600): string | null => {
    if (typeof v !== "string" || v.trim().length === 0) return null;
    return v.trim().slice(0, max);
  };
  return {
    recallNumber: r.recall_number.trim(),
    recallingFirm: r.recalling_firm.trim().slice(0, 300),
    brandName: firstString(openfda.brand_name),
    genericName: firstString(openfda.generic_name),
    city: optString(r.city, 120),
    state: optString(r.state, 120),
    country: optString(r.country, 120),
    productDescription: optString(r.product_description),
    reasonForRecall: optString(r.reason_for_recall),
    classification: optString(r.classification, 60),
    status: optString(r.status, 60),
    reportDateKey: fdaReportDateKey(r.report_date),
  };
}

export interface FdaRecallFetchResult {
  ok: boolean;

  rowsWritten: number;

  rowsStored: number;
  note: string;
}

export async function fetchFdaRecalls(): Promise<FdaRecallFetchResult> {
  let rowsWritten = 0;
  let rowsSeen = 0;
  for (let page = 0; page < FDA_MAX_PAGES; page++) {
    try {

      const res = await httpFetch(fdaRecallUrlFor(page), {
        timeoutMs: 15_000,
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {

        if (page === 0) {
          return {
            ok: false,
            rowsWritten,
            rowsStored: await storedCount(),
            note: `the openFDA API refused the request (HTTP ${res.status}) — no recall rows were written; try FETCH ALL again later`,
          };
        }
        break;
      }
      const body: unknown = await readBodyBounded(res, 15_000)
        .then((txt) => JSON.parse(txt) as unknown)
        .catch(() => null);
      if (body === null || typeof body !== "object" || Array.isArray(body)) {
        if (page === 0) {
          return {
            ok: false,
            rowsWritten,
            rowsStored: await storedCount(),
            note: "the openFDA API served an unparseable body — no recall rows were written (parse refused rather than mis-stored)",
          };
        }
        break;
      }
      const results = (body as Record<string, unknown>).results;
      if (!Array.isArray(results) || results.length === 0) break;
      for (const rec of results) {
        const row = mapFdaRecall(rec);
        if (row === null) continue;
        rowsSeen++;
        const existing = await db.fdaRecallRow.findUnique({
          where: { recallNumber: row.recallNumber },
          select: { status: true, classification: true, reasonForRecall: true, reportDateKey: true },
        });
        const unchanged =
          existing !== null &&
          (existing.status ?? null) === row.status &&
          (existing.classification ?? null) === row.classification &&
          (existing.reasonForRecall ?? null) === row.reasonForRecall &&
          (existing.reportDateKey ?? null) === row.reportDateKey;
        await db.fdaRecallRow.upsert({
          where: { recallNumber: row.recallNumber },
          create: {
            recallNumber: row.recallNumber,
            recallingFirm: row.recallingFirm,
            brandName: row.brandName,
            genericName: row.genericName,
            city: row.city,
            state: row.state,
            country: row.country,
            productDescription: row.productDescription,
            reasonForRecall: row.reasonForRecall,
            classification: row.classification,
            status: row.status,
            reportDateKey: row.reportDateKey,
            source: "openfda-json",
          },
          update: {
            status: row.status,
            classification: row.classification,
            reasonForRecall: row.reasonForRecall,
            reportDateKey: row.reportDateKey,
          },
        });
        if (!unchanged) rowsWritten++;
      }
      if (results.length < FDA_PAGE_LIMIT) break;
      await new Promise((r) => setTimeout(r, FDA_PAGE_GAP_MS));
    } catch (err) {
      if (page === 0) {
        return {
          ok: false,
          rowsWritten,
          rowsStored: await storedCount(),
          note: `the openFDA API was unreachable (${err instanceof Error ? err.message : "network error"}) — no recall rows were written`,
        };
      }
      break;
    }
  }
  const rowsStored = await storedCount();
  return {
    ok: true,
    rowsWritten,
    rowsStored,
    note:
      rowsSeen > 0
        ? `the FDA's own openFDA record: ${rowsSeen} India recall records read (${rowsWritten} new or revised, ${rowsStored} stored in total — the FDA's recall_number is the key, a recall's evolving status is upserted)`
        : "the openFDA API served no India recall records yet — the table stands as-is (an honest empty, never a guessed row)",
  };
}

async function storedCount(): Promise<number> {
  try {
    return await db.fdaRecallRow.count();
  } catch {
    return 0;
  }
}

export async function getRecentFdaRecalls(limit = 25): Promise<ParsedFdaRecallRow[]> {
  try {
    const rows = await db.fdaRecallRow.findMany({
      orderBy: [{ reportDateKey: "desc" }, { recallNumber: "asc" }],
      take: Math.max(1, Math.min(200, Math.floor(limit))),
    });
    return rows.map((r) => ({
      recallNumber: r.recallNumber,
      recallingFirm: r.recallingFirm,
      brandName: r.brandName,
      genericName: r.genericName,
      city: r.city,
      state: r.state,
      country: r.country,
      productDescription: r.productDescription,
      reasonForRecall: r.reasonForRecall,
      classification: r.classification,
      status: r.status,
      reportDateKey: r.reportDateKey,
    }));
  } catch {
    return [];
  }
}

export async function getFdaRecallsMatching(nameWords: readonly string[], limit = 8): Promise<ParsedFdaRecallRow[]> {
  const words = nameWords.filter((w) => w.length >= 4).map((w) => w.toLowerCase());
  if (words.length === 0) return [];
  try {
    const rows = await getRecentFdaRecalls(200);
    return rows
      .filter((r) => {
        const hay = `${r.recallingFirm} ${r.brandName ?? ""} ${r.genericName ?? ""}`.toLowerCase();
        return words.some((w) => hay.includes(w));
      })
      .slice(0, Math.max(1, limit));
  } catch {
    return [];
  }
}
