import { db } from "@/lib/db";
import { tryBseAnnouncements, parseFeedDateMs } from "./exchange-feeds";
import { dedupeInsertAnnouncements } from "./announcement-mirror";
import { istDateKey } from "@/lib/engine/order-tracking";

export function bseResultsListingUrl(pageNo: number): string {
  return `https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page?pageno=${pageNo}&strCat=results&strSrc=notification&strSearch=`;
}

export const BSE_RESULTS_MAX_PAGES = 3;

const PAGE_GAP_MS = 1_500;

export interface BseResultsSweepResult {
  ok: boolean;
  pagesFetched: number;
  rowsSeen: number;
  persisted: number;
  unresolvedScrips: number;
  note: string;
}

async function fetchResultsPage(pageNo: number): Promise<Awaited<ReturnType<typeof tryBseAnnouncements>>> {
  return tryBseAnnouncements(12_000, bseResultsListingUrl(pageNo));
}

export async function sweepBseResultsFilings(): Promise<BseResultsSweepResult> {
  const out: BseResultsSweepResult = {
    ok: false,
    pagesFetched: 0,
    rowsSeen: 0,
    persisted: 0,
    unresolvedScrips: 0,
    note: "",
  };
  try {

    const stocks = await db.liveStock.findMany({ select: { ticker: true, name: true, bseCode: true } });
    const byCode = new Map<string, { ticker: string; name: string }>();
    for (const s of stocks) if (s.bseCode) byCode.set(String(s.bseCode), { ticker: s.ticker, name: s.name });

    const annRows: Array<{
      ticker: string;
      companyName: string;
      dateKey: string;
      occurredAt: Date;
      category: string;
      title: string;
      snippet: string | null;
      url: string | null;
      source: string;
      sourceRef: string | null;
    }> = [];
    for (let pageNo = 1; pageNo <= BSE_RESULTS_MAX_PAGES; pageNo++) {
      if (pageNo > 1) await new Promise((res) => setTimeout(res, PAGE_GAP_MS));
      const rows = await fetchResultsPage(pageNo);
      if (rows == null) {
        if (pageNo === 1) {
          out.note =
            "the BSE results listing is unreachable from this datacenter (Akamai 403) — the filings mirror fills on the owner's machine; the SEBI-mandated XBRL value-parse stays the pinned-sample follow-up (a guessed taxonomy is never stored)";
          return out;
        }
        break;
      }
      out.pagesFetched++;
      out.rowsSeen += rows.length;
      for (const a of rows) {
        if (!a.scripCode) continue;
        const hit = byCode.get(a.scripCode);
        if (!hit) {
          out.unresolvedScrips++;
          continue;
        }
        const atMs = a.date ? parseFeedDateMs(a.date) : null;
        const at = atMs != null ? new Date(atMs) : new Date();

        const dateKey = istDateKey(at.getTime());
        annRows.push({
          ticker: hit.ticker,
          companyName: hit.name,
          dateKey,
          occurredAt: at,
          category: "result",
          title: a.title.slice(0, 240),
          snippet: (a.category ?? "").slice(0, 400) || null,
          url: a.url,
          source: "bse-results-api",
          sourceRef: a.scripCode,
        });
      }
      if (rows.length === 0) break;
    }
    if (out.pagesFetched === 0) {
      out.note = "no results-listing pages could be read from this network";
      return out;
    }
    out.persisted = await dedupeInsertAnnouncements("result", annRows);
    out.ok = out.pagesFetched > 0;
    out.note = `${out.pagesFetched} results page(s) read · ${out.rowsSeen} filing(s) seen · ${out.persisted} new mirrored (source bse-results-api, the attachment pointers stored on each row)${out.unresolvedScrips > 0 ? ` · ${out.unresolvedScrips} unresolved scrip(s) skipped, counted` : ""} · the XBRL structured-value parse stays the pinned-sample follow-up (the taxonomy could not be pinned from this 403-walled datacenter — never a guessed tag)`;
    return out;
  } catch (err) {
    out.note = `BSE results sweep failed (${err instanceof Error ? err.message : String(err)})`;
    return out;
  }
}
