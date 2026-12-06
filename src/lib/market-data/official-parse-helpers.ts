import { httpFetch, readBodyBounded, readBodyBoundedAsBytes, HTTP_UA } from "./http";

const TIMEOUT_MS = 15_000;

export async function httpGet(
  url: string,
  read: "text" | "bytes",
): Promise<{ status: number; ok: boolean; text: string; bytes: ArrayBuffer } | null> {
  let res: Response;
  try {
    res = await httpFetch(url, {
      timeoutMs: TIMEOUT_MS,
      headers: {
        "User-Agent": HTTP_UA,
        Accept:
          "text/html,application/xhtml+xml,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,*/*",
      },
    });
  } catch {
    return null;
  }
  if (!res.ok) return { status: res.status, ok: false, text: "", bytes: new ArrayBuffer(0) };

  try {
    return read === "text"
      ? { status: res.status, ok: true, text: await readBodyBounded(res, TIMEOUT_MS), bytes: new ArrayBuffer(0) }
      : { status: res.status, ok: true, text: "", bytes: await readBodyBoundedAsBytes(res, TIMEOUT_MS) };
  } catch {
    return null;
  }
}

export function decodeEntities(s: string): string {
  const codePoint = (raw: string): string => {
    const cp = parseInt(raw, 16);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
  };
  const codePointDec = (raw: string): string => {
    const cp = Number(raw);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
  };
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => codePoint(h))
    .replace(/&#(\d+);/g, (_, d: string) => codePointDec(d))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/gi, " ");
}

export function visibleText(html: string, decode: (s: string) => string = decodeEntities): string {
  return decode(
    html
      .replace(/<script[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
      .replace(/<style[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
      .replace(/<noscript[^>]*>[\s\S]*?<\/noscript\s*>/gi, " ")
      .replace(/<head[^>]*>[\s\S]*?<\/head\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function istDateKeyFrom(epochMs: number): string {
  const ist = new Date(epochMs + (5 * 60 + 30) * 60_000);
  const y = ist.getUTCFullYear();
  const mo = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${day}`;
}

export function normalizeNumericDate(raw: string): string | null {
  const m = raw.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})$/);
  if (!m) return null;
  const dd = Number(m[1]);
  const mm = Number(m[2]);
  const yyyy = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 2000 || yyyy > 2100) return null;
  return `${yyyy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

const MONTH_WORDS: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const MONTH_WORD_RE = new RegExp(
  `(?:^|[^a-z])(${Object.keys(MONTH_WORDS).sort((a, b) => b.length - a.length).join("|")})(?![a-z])`,
  "i",
);

export function monthYearIn(minYear: number, ...texts: string[]): { year: number; month: number } | null {
  const hay = texts.join(" ");
  const pair = hay.match(
    new RegExp(
      `${MONTH_WORD_RE.source}(?:[^0-9]{0,12})((?:19|20)\\d{2})`,
      "i",
    ),
  );
  if (pair) {
    const month = MONTH_WORDS[(pair[1] ?? "").toLowerCase()] ?? 0;
    const year = Number(pair[2]);
    if (month >= 1 && month <= 12 && year >= minYear && year <= 2100) return { year, month };
  }
  const mm = hay.match(MONTH_WORD_RE);
  if (!mm) return null;
  const ym = hay.match(/(?:^|\D)(\d{4})(?!\d)/);
  if (!ym) return null;
  const year = Number(ym[1]);
  const month = MONTH_WORDS[(mm[1] ?? "").toLowerCase()] ?? 0;
  if (month < 1 || month > 12 || year < minYear || year > 2100) return null;
  return { year, month };
}

export function isLegacyXls(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 4) return false;
  const b = new Uint8Array(buf.slice(0, 4));
  return b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
}

export async function loadExcelJs(): Promise<typeof import("exceljs")> {
  const mod = await import("exceljs");
  return (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "string") return v;
  if (typeof v === "boolean" || v instanceof Date) return "";
  if (typeof v === "object") {
    const o = v as { richText?: Array<{ text?: unknown }>; result?: unknown; text?: unknown; hyperlink?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((t) => (typeof t?.text === "string" ? t.text : "")).join("");
    if (o.result !== undefined && o.result !== null) return cellText(o.result);
    if (typeof o.text === "string") return o.text;
    if (typeof o.hyperlink === "string") return o.hyperlink;
  }
  return "";
}

export async function workbookGrid(buf: ArrayBuffer): Promise<string[][] | null> {
  try {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();

    await wb.xlsx.load(buf);
    const grid: string[][] = [];
    for (const ws of wb.worksheets) {
      ws.eachRow((row) => {
        const vals = row.values;
        if (!Array.isArray(vals)) return;
        const cells: string[] = [];
        for (let c = 1; c < vals.length; c++) cells.push(cellText(vals[c]));
        if (cells.length) grid.push(cells);
      });
    }
    return grid;
  } catch {
    return null;
  }
}

function normKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function normObj(o: unknown): Record<string, unknown> | null {
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) out[normKey(k)] = v;
  return out;
}
