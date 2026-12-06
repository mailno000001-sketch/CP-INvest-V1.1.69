import { db } from "@/lib/db";
import { tryBseAnnouncements, bseCategoryAnnouncementsUrl, BSE_CATEGORY_SAST, BSE_CATEGORY_CREDIT_RATING, parseFeedDateMs } from "./exchange-feeds";
import { parseTransactionValueCr } from "./order-tracker";
import {
  parseInsiderPerson,
  parseInsiderType,
  parseSharesLakh,
} from "@/lib/engine/insider-tracking";
import { canonicalAgency, extractLeadingGrade, isPlausibleRating } from "./credit-ratings";
import { istDateKey } from "@/lib/engine/order-tracking";

export interface BseDeterministicLegResult {
  ok: boolean;
  rowsSeen: number;
  rowsWritten: number;
  skippedUnparsed: number;
  skippedUnresolved: number;
  note: string;
}

export async function loadBseCodeIndex(): Promise<Map<string, { ticker: string; name: string; sector: string | null; marketCapCr: number | null }>> {
  const out = new Map<string, { ticker: string; name: string; sector: string | null; marketCapCr: number | null }>();
  try {
    const rows = await db.liveStock.findMany({
      where: { bseCode: { not: null } },
      select: { bseCode: true, ticker: true, name: true, sector: true, marketCapCr: true },
    });
    for (const r of rows) {
      if (r.bseCode == null || r.bseCode.trim() === "") continue;
      out.set(r.bseCode.trim(), { ticker: r.ticker, name: r.name, sector: r.sector, marketCapCr: r.marketCapCr });
    }
  } catch {
  }
  return out;
}

export async function fetchBseSastDirect(): Promise<BseDeterministicLegResult> {
  try {
    const feed = await tryBseAnnouncements(12_000, bseCategoryAnnouncementsUrl(BSE_CATEGORY_SAST));
    if (feed == null || feed.length === 0) {
      return {
        ok: false,
        rowsSeen: 0,
        rowsWritten: 0,
        skippedUnparsed: 0,
        skippedUnresolved: 0,
        note: "BSE Insider/SAST category feed unreachable (Akamai blocks datacenter IPs; the desktop build fetches it directly — the AI search fallback carries this sweep)",
      };
    }
    const codeIndex = await loadBseCodeIndex();
    type SastRow = {
      ticker: string | null;
      companyName: string;
      person: string;
      role: string;
      type: string;
      valueCr: number | null;
      sharesLakh: number | null;
      dateKey: string;
      occurredAt: Date;
      title: string;
      sourceUrl: string | null;
      source: string;
      sector: string | null;
      marketCapCr: number | null;
    };
    const byKey = new Map<string, SastRow>();
    let unparsed = 0;
    let unresolved = 0;
    for (const a of feed) {
      const text = `${a.title} ${a.category ?? ""}`;
      const person = parseInsiderPerson(a.title);
      const type = parseInsiderType(text);
      if (person.person == null || type == null) {
        unparsed++;
        continue;
      }
      const code = a.scripCode?.trim() ?? "";
      const resolved = code !== "" ? codeIndex.get(code) ?? null : null;
      if (resolved == null) {
        unresolved++;
        continue;
      }
      const atMs = a.date ? parseFeedDateMs(a.date) : null;
      const at = atMs ?? Date.now();
      const dateKey = istDateKey(at);
      const row: SastRow = {
        ticker: resolved.ticker,
        companyName: resolved.name,
        person: person.person.slice(0, 120),
        role: person.role,
        type,
        valueCr: parseTransactionValueCr(text),
        sharesLakh: parseSharesLakh(text),
        dateKey,
        occurredAt: new Date(at),
        title: a.title.slice(0, 240),
        sourceUrl: a.url ?? null,
        source: "BSE Insider/SAST category feed (deterministic)",
        sector: resolved.sector,
        marketCapCr: resolved.marketCapCr,
      };
      byKey.set(`${row.companyName}|${row.dateKey}|${row.person}|${row.type}|${row.title}`, row);
    }
    const rows = [...byKey.values()];
    let written = 0;
    if (rows.length > 0) {
      try {

        const existing = await db.sastTrade.findMany({
          where: {
            companyName: { in: [...new Set(rows.map((r) => r.companyName))] },
            dateKey: { in: [...new Set(rows.map((r) => r.dateKey))] },
          },
          select: { companyName: true, dateKey: true, person: true, type: true, title: true },
        });
        const seen = new Set(existing.map((e) => `${e.companyName}|${e.dateKey}|${e.person}|${e.type}|${e.title}`));
        const fresh = rows.filter((r) => {
          const k = `${r.companyName}|${r.dateKey}|${r.person}|${r.type}|${r.title}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        if (fresh.length > 0) written = (await db.sastTrade.createMany({ data: fresh })).count;
      } catch (e) {
        return {
          ok: false,
          rowsSeen: feed.length,
          rowsWritten: 0,
          skippedUnparsed: unparsed,
          skippedUnresolved: unresolved,
          note: `BSE SAST leg parsed ${rows.length} row(s) but the persist failed: ${(e as Error).message?.slice(0, 120)}`,
        };
      }
    }
    return {
      ok: true,
      rowsSeen: feed.length,
      rowsWritten: written,
      skippedUnparsed: unparsed,
      skippedUnresolved: unresolved,
      note: `BSE Insider/SAST category feed (deterministic, zero-AI): ${feed.length} filing(s) → ${rows.length} parsed row(s) → ${written} new SastTrade row(s)${unparsed > 0 ? ` · ${unparsed} filing(s) without a parseable person/type (skipped, counted)` : ""}${unresolved > 0 ? ` · ${unresolved} filing(s) with an unresolvable scrip code (skipped, counted)` : ""}`,
    };
  } catch (e) {
    return {
      ok: false,
      rowsSeen: 0,
      rowsWritten: 0,
      skippedUnparsed: 0,
      skippedUnresolved: 0,
      note: `BSE SAST leg failed: ${(e as Error).message?.slice(0, 120)} (the AI search fallback carries this sweep)`,
    };
  }
}

function parseRatingAction(text: string): "DOWNGRADE" | "UPGRADE" | "RETAIN" | "WATCH" | "WITHDRAW" | null {
  const v = text.toLowerCase();
  if (/withdraw|withdrawn|withdrawal/.test(v)) return "WITHDRAW";
  if (/downgrad/.test(v)) return "DOWNGRADE";
  if (/upgrad/.test(v)) return "UPGRADE";
  if (/watch|on review|placed on rating watch/.test(v)) return "WATCH";
  if (/reaffirm|retained|retention|continu/.test(v)) return "RETAIN";
  return null;
}

function parseRatingGradeFromTitle(text: string): string | null {
  const anchored =
    /\b(?:to|at|of)\s+(AAA|AA[+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|C|D|A[1-5][+-]?)(?=$|[\s(,.;:])/i.exec(
      text,
    );
  if (anchored) return anchored[1]!.toUpperCase();
  const lead = extractLeadingGrade(text);
  return lead?.rating ?? null;
}

export async function fetchBseCreditRatingDirect(): Promise<BseDeterministicLegResult> {
  try {
    const feed = await tryBseAnnouncements(12_000, bseCategoryAnnouncementsUrl(BSE_CATEGORY_CREDIT_RATING));
    if (feed == null || feed.length === 0) {
      return {
        ok: false,
        rowsSeen: 0,
        rowsWritten: 0,
        skippedUnparsed: 0,
        skippedUnresolved: 0,
        note: "BSE Credit-Rating category feed unreachable (Akamai blocks datacenter IPs; the desktop build fetches it directly — the AI rating watch carries this sweep)",
      };
    }
    const codeIndex = await loadBseCodeIndex();
    type RatingRow = {
      ticker: string;
      agency: string;
      action: string;
      rating: string;
      outlook: string | null;
      dateKey: string;
      sourceUrl: string | null;
      rationale: string | null;
    };
    const byKey = new Map<string, RatingRow>();
    let unparsed = 0;
    let unresolved = 0;
    for (const a of feed) {
      const text = `${a.title} ${a.category ?? ""}`;

      const agency = canonicalAgency(a.title) ?? canonicalAgency(a.title.slice(0, 60));
      const action = parseRatingAction(text);
      const rating = parseRatingGradeFromTitle(text);
      if (agency == null || action == null || rating == null || !isPlausibleRating(rating)) {
        unparsed++;
        continue;
      }
      const code = a.scripCode?.trim() ?? "";
      const resolved = code !== "" ? codeIndex.get(code) ?? null : null;
      if (resolved == null) {
        unresolved++;
        continue;
      }
      const atMs = a.date ? parseFeedDateMs(a.date) : null;
      const at = atMs ?? Date.now();
      const outlook = /outlook.*positive|positive.*outlook/i.test(text)
        ? "POSITIVE"
        : /outlook.*negative|negative.*outlook/i.test(text)
          ? "NEGATIVE"
          : /outlook.*stable|stable.*outlook/i.test(text)
            ? "STABLE"
            : null;
      const row: RatingRow = {
        ticker: resolved.ticker,
        agency,
        action,
        rating,
        outlook,
        dateKey: istDateKey(at),
        sourceUrl: a.url ?? null,
        rationale: a.title.slice(0, 400),
      };
      byKey.set(`${row.ticker}|${row.agency}|${row.dateKey}|${row.rating}|${row.action}`, row);
    }
    const rows = [...byKey.values()];
    let written = 0;
    if (rows.length > 0) {
      try {
        const existing = await db.ratingActionRow.findMany({
          where: {
            ticker: { in: [...new Set(rows.map((r) => r.ticker))] },
            dateKey: { in: [...new Set(rows.map((r) => r.dateKey))] },
          },
          select: { ticker: true, agency: true, dateKey: true, rating: true, action: true },
        });
        const seen = new Set(existing.map((e) => `${e.ticker}|${e.agency}|${e.dateKey}|${e.rating}|${e.action}`));
        const fresh = rows.filter((r) => {
          const k = `${r.ticker}|${r.agency}|${r.dateKey}|${r.rating}|${r.action}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        if (fresh.length > 0) written = (await db.ratingActionRow.createMany({ data: fresh })).count;
      } catch (e) {
        return {
          ok: false,
          rowsSeen: feed.length,
          rowsWritten: 0,
          skippedUnparsed: unparsed,
          skippedUnresolved: unresolved,
          note: `BSE credit-rating leg parsed ${rows.length} row(s) but the persist failed: ${(e as Error).message?.slice(0, 120)}`,
        };
      }
    }
    return {
      ok: true,
      rowsSeen: feed.length,
      rowsWritten: written,
      skippedUnparsed: unparsed,
      skippedUnresolved: unresolved,
      note: `BSE Credit-Rating category feed (deterministic, zero-AI): ${feed.length} filing(s) → ${rows.length} parsed row(s) → ${written} new RatingActionRow row(s)${unparsed > 0 ? ` · ${unparsed} filing(s) without a parseable agency/rating/action triple (skipped, counted)` : ""}${unresolved > 0 ? ` · ${unresolved} filing(s) with an unresolvable scrip code (skipped, counted)` : ""}`,
    };
  } catch (e) {
    return {
      ok: false,
      rowsSeen: 0,
      rowsWritten: 0,
      skippedUnparsed: 0,
      skippedUnresolved: 0,
      note: `BSE credit-rating leg failed: ${(e as Error).message?.slice(0, 120)} (the AI rating watch carries this sweep)`,
    };
  }
}
