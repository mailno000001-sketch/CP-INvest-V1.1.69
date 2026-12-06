import { db } from "@/lib/db";
import { unzipSync, strFromU8 } from "fflate";

import { httpFetch, readBodyBoundedAsBytes } from "./http";
import { istDateKey } from "./market-indicators";
import { isoDateKeyOf } from "./nse-corp-actions";

const BSE_GROSS_STEM = "https://www.bseindia.com/BSEDATA/gross/";
const FETCH_TIMEOUT_MS = 30_000;
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export interface BseDeliveryRowParsed {
  scripCode: string;
  dateKey: string;
  scripName: string | null;
  deliveryQty: bigint | null;
  deliveryVal: number | null;
  daysVolume: bigint | null;
  daysTurnover: number | null;
  deliveryPct: number | null;
}

export interface BseDeliveryParseResult {
  rows: BseDeliveryRowParsed[];

  lines: number;

  skipped: number;

  computedPct: number;
  note: string;
}

export interface BseDeliveryFetchResult {
  ok: boolean;
  dateKey: string;
  rowsSeen: number;
  rowsWritten: number;
  note: string;
}

function canon(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const COLUMN_ALIASES: Record<string, string[]> = {
  scripCode: ["scripcode", "scripcd", "code"],
  scripName: ["scripname", "securityname", "name", "security"],
  deliveryQty: ["deliveryqty", "deliveredqty", "delqty"],
  deliveryVal: ["deliveryval", "deliveredvalue", "delvalue"],
  daysVolume: ["daysvolume", "volume", "totalvolume", "daysvol"],
  daysTurnover: ["daysturnover", "turnover", "totalturnover"],
  deliveryPct: ["delvper", "deliverypercent", "delper", "deliverypercentage", "delvpercent"],
  date: ["date", "traddt", "tradingdate"],
};

function toCount(v: string): bigint | null {
  const t = (v ?? "").trim().replace(/,/g, "");
  if (t === "" || t === "-") return null;
  const n = Number.parseInt(t, 10);
  return Number.isFinite(n) && n >= 0 ? BigInt(n) : null;
}

function toAmount(v: string): number | null {
  const t = (v ?? "").trim().replace(/,/g, "");
  if (t === "" || t === "-") return null;
  const n = Number.parseFloat(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function parseBseGrossDateKey(raw: string): string | null {
  const v = (raw ?? "").trim();
  if (v === "") return null;
  const m = /^(\d{2})(\d{2})(\d{4})$/.exec(v);
  if (m) return isoDateKeyOf(Number(m[3]), Number(m[2]), Number(m[1]));
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m2) return isoDateKeyOf(Number(m2[1]), Number(m2[2]), Number(m2[3]));
  const m3 = /^(\d{1,2})[- /](\d{1,2})[- /](\d{4})$/.exec(v);
  if (m3) return isoDateKeyOf(Number(m3[3]), Number(m3[2]), Number(m3[1]));
  const months: Record<string, number> = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  };
  const m4 = /^(\d{1,2})[- /]([A-Za-z]{3,4})[- /](\d{4})$/.exec(v);
  if (m4) {
    const mon = months[m4[2]!.toLowerCase()];
    if (mon != null) return isoDateKeyOf(Number(m4[3]), mon, Number(m4[1]));
  }
  return null;
}

export function parseBseGrossDeliveryCsv(csvText: string): BseDeliveryParseResult {
  const out: BseDeliveryRowParsed[] = [];
  const text = typeof csvText === "string" ? csvText : "";
  if (text.trim() === "") {
    return { rows: [], lines: 0, skipped: 0, computedPct: 0, note: "empty CSV text — nothing to parse (honest)" };
  }
  const lines = text.split(/\r?\n/);
  let headerIdx = -1;
  let colIdx: Record<string, number> = {};
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const cells = splitPipeLine(lines[i]!).map(canon);
    const idx: Record<string, number> = {};
    for (const [field, aliases] of Object.entries(COLUMN_ALIASES)) {
      const at = cells.findIndex((c) => aliases.includes(c));
      if (at >= 0) idx[field] = at;
    }
    if (idx.scripCode != null && idx.deliveryQty != null) {
      headerIdx = i;
      colIdx = idx;
      break;
    }
  }
  if (headerIdx === -1) {
    return { rows: [], lines: 0, skipped: 0, computedPct: 0, note: "no recognizable header (SCRIP CODE + DELIVERY QTY columns not found) — honest empties, never guessed" };
  }
  let lines_ = 0;
  let skipped = 0;
  let computedPct = 0;
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const raw = lines[i]!;
    if (raw.trim() === "") continue;
    lines_++;
    const cells = splitPipeLine(raw);
    const at = (field: string): string => (colIdx[field] != null ? (cells[colIdx[field]] ?? "").trim() : "");
    const scripCode = at("scripCode");
    const dateKey = parseBseGrossDateKey(at("date"));
    if (scripCode === "" || dateKey === null) {
      skipped++;
      continue;
    }
    const deliveryQty = toCount(at("deliveryQty"));
    const daysVolume = toCount(at("daysVolume"));
    const printedPct = toAmount(at("deliveryPct"));

    let deliveryPct: number | null = printedPct != null && printedPct >= 0 && printedPct <= 100 ? printedPct : null;
    if (deliveryPct == null && deliveryQty != null && daysVolume != null && daysVolume > BigInt(0)) {
      deliveryPct = Number((Number(deliveryQty) / Number(daysVolume)) * 100);
      if (!(deliveryPct >= 0 && deliveryPct <= 100)) deliveryPct = null;
      else computedPct++;
    }
    out.push({
      scripCode,
      dateKey,
      scripName: at("scripName") || null,
      deliveryQty,
      deliveryVal: toAmount(at("deliveryVal")),
      daysVolume,
      daysTurnover: toAmount(at("daysTurnover")),
      deliveryPct,
    });
  }
  return {
    rows: out,
    lines: lines_,
    skipped,
    computedPct,
    note: `${lines_} data line(s): ${out.length} delivery row(s), ${skipped} skipped (missing scrip code or date), ${computedPct} delivery-% computed from qty ÷ volume (the exchange's own % absent)`,
  };
}

export function splitPipeLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === "|" && !inQuotes) {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export function bseGrossDeliveryUrlFor(dateKey: string): string {
  const y = dateKey.slice(0, 4);
  const dd = dateKey.slice(8, 10);
  const mm = dateKey.slice(5, 7);
  return `${BSE_GROSS_STEM}${y}/SCBSEALL${dd}${mm}.zip`;
}

export async function fetchBseGrossDelivery(dateKey?: string): Promise<BseDeliveryFetchResult> {
  const key = dateKey ?? istDateKey(new Date());
  try {
    const res = await httpFetch(bseGrossDeliveryUrlFor(key), {
      headers: { "User-Agent": USER_AGENT, Accept: "application/zip,*/*" },
      timeoutMs: FETCH_TIMEOUT_MS,
      cache: "no-store",
    });
    if (res.status === 403 || res.status === 401) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: `BSE refused the gross-deliverables request (HTTP ${res.status} — Akamai blocks datacenter IPs; the owner's desktop build fetches it directly; the day stays honestly absent)`,
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: "no BSE gross-deliverables file for this date (a holiday or ahead of publication) — nothing stored, nothing guessed",
      };
    }
    if (!res.ok) {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `BSE gross-deliverables fetch failed: HTTP ${res.status}` };
    }
    const buf = new Uint8Array(await readBodyBoundedAsBytes(res, FETCH_TIMEOUT_MS));

    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(buf);
    } catch {
      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: "the payload is not a readable ZIP — rejected whole (a guessed file is stored never)" };
    }
    const entries = Object.keys(files);

    if (entries.length !== 1) {
      return {
        ok: false,
        dateKey: key,
        rowsSeen: 0,
        rowsWritten: 0,
        note: `the ZIP carried ${entries.length} entr(ies) — rejected whole`,
      };
    }
    const csv = strFromU8(files[entries[0]!]);
    const parsed = parseBseGrossDeliveryCsv(csv);
    if (parsed.rows.length === 0) {

      return { ok: false, dateKey: key, rowsSeen: 0, rowsWritten: 0, note: `BSE gross-deliverables: ${parsed.note}` };
    }
    let written = 0;
    const BATCH = 500;
    for (let i = 0; i < parsed.rows.length; i += BATCH) {
      const batch = parsed.rows.slice(i, i + BATCH);
      try {

        await db.$transaction(
          async (tx) => {
            for (const r of batch) {
              await tx.bseDeliveryRow.upsert({
                where: { scripCode_dateKey: { scripCode: r.scripCode, dateKey: r.dateKey } },
                create: {
                  scripCode: r.scripCode,
                  dateKey: r.dateKey,
                  scripName: r.scripName,
                  deliveryQty: r.deliveryQty,
                  deliveryVal: r.deliveryVal,
                  daysVolume: r.daysVolume,
                  daysTurnover: r.daysTurnover,
                  deliveryPct: r.deliveryPct,
                  source: "bse-gross-deliverables",
                },
                update: {
                  scripName: r.scripName,
                  deliveryQty: r.deliveryQty,
                  deliveryVal: r.deliveryVal,
                  daysVolume: r.daysVolume,
                  daysTurnover: r.daysTurnover,
                  deliveryPct: r.deliveryPct,
                },
              });
            }
          },
          { timeout: 30_000 },
        );
        written += batch.length;
      } catch (e) {
        return {
          ok: false,
          dateKey: key,
          rowsSeen: parsed.rows.length,
          rowsWritten: written,
          note: `BSE gross-deliverables parsed ${parsed.rows.length} row(s) but the persist failed at batch ${Math.floor(i / BATCH) + 1}: ${(e as Error).message?.slice(0, 120)}`,
        };
      }
    }
    return {
      ok: true,
      dateKey: key,
      rowsSeen: parsed.rows.length,
      rowsWritten: written,
      note: `BSE gross-deliverables (deterministic, zero-AI): ${parsed.rows.length} row(s) upserted for ${key} · ${parsed.note}`,
    };
  } catch (e) {
    return {
      ok: false,
      dateKey: key,
      rowsSeen: 0,
      rowsWritten: 0,
      note: `BSE gross-deliverables fetch failed: ${(e as Error).message?.slice(0, 120)} (the day stays honestly absent)`,
    };
  }
}

export async function getBseDeliveryStatus(): Promise<{
  rows: number;
  days: number;
  scrips: number;
  firstDay: string | null;
  lastDay: string | null;
  note: string;
}> {
  try {
    const rows = await db.bseDeliveryRow.count();
    if (rows === 0) {
      return { rows: 0, days: 0, scrips: 0, firstDay: null, lastDay: null, note: "the BSE delivery table is empty — the lane runs from FETCH ALL's market stage / the 21:00 pass (datacenter IPs are Akamai-walled; the desktop build fetches)" };
    }
    const agg = await db.bseDeliveryRow.aggregate({ _min: { dateKey: true }, _max: { dateKey: true } });
    const days = await db.bseDeliveryRow.groupBy({ by: ["dateKey"] }).then((g) => g.length);
    const scrips = await db.bseDeliveryRow.groupBy({ by: ["scripCode"] }).then((g) => g.length);
    return {
      rows,
      days,
      scrips,
      firstDay: agg._min.dateKey,
      lastDay: agg._max.dateKey,
      note: `BSE delivery archive: ${rows} row(s) across ${days} day(s) and ${scrips} scrip(s), ${agg._min.dateKey} → ${agg._max.dateKey}`,
    };
  } catch (e) {
    return { rows: 0, days: 0, scrips: 0, firstDay: null, lastDay: null, note: `status read failed: ${(e as Error).message?.slice(0, 120)}` };
  }
}
