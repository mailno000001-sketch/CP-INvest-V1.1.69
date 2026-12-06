import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import { db } from "@/lib/db";
import { getStockDetail } from "@/lib/analytics-service";
import { istDateKey } from "@/lib/engine/order-tracking";
import { pdfText } from "@/lib/export/export-utils";
import type { StockDetail } from "@/lib/engine/types";

function resolveReportsDir(): string {
  const home = os.homedir();
  const current = path.join(home, "cp-invest-reports");
  const legacy = path.join(home, "saurabh-mukherjea-reports");
  if (!fsSync.existsSync(current) && fsSync.existsSync(legacy)) return legacy;
  return current;
}

export const REPORTS_DIR = resolveReportsDir();
const FILENAME_RE = /^[A-Z0-9-]+-\d{4}-\d{2}-\d{2}\.pdf$/;

async function ensureReportsDir(): Promise<void> {
  await fs.mkdir(REPORTS_DIR, { recursive: true });
}

const DASH = "—";
const fmtNum = (v: number | null | undefined, digits = 0): string =>
  v == null || !Number.isFinite(v) ? DASH : v.toLocaleString("en-IN", { maximumFractionDigits: digits });
const fmtPct = (v: number | null | undefined, digits = 1): string =>
  v == null || !Number.isFinite(v) ? DASH : `${v.toFixed(digits)}%`;

type PdfDoc = import("jspdf").default;
const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 14;
const CONTENT_W = PAGE_W - 2 * MARGIN;

interface Layout {
  doc: PdfDoc;
  y: number;
  page: number;
}

let LOGO_DATA_URL: string | null | undefined;
async function loadLogoDataUrl(): Promise<string | null> {
  if (LOGO_DATA_URL !== undefined) return LOGO_DATA_URL;
  try {
    const candidates = [
      path.join(process.cwd(), "public", "logo.png"),
      path.join(process.cwd(), "..", "public", "logo.png"),
    ];
    const file = candidates.find((c) => fsSync.existsSync(c));
    if (!file) throw new Error("logo.png not found");
    LOGO_DATA_URL = `data:image/png;base64,${fsSync.readFileSync(file).toString("base64")}`;
  } catch {
    LOGO_DATA_URL = null;
  }
  return LOGO_DATA_URL;
}

function newPage(l: Layout): void {
  l.doc.addPage();
  l.page++;
  l.y = 16;

}

function ensureRoom(l: Layout, needed: number): void {
  if (l.y + needed > PAGE_H - 22) newPage(l);
}

function headerBand(l: Layout, title: string, subtitle: string, logoDataUrl: string | null): void {
  const doc = l.doc;
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, PAGE_W, 24, "F");
  doc.setFillColor(15, 118, 110);
  doc.rect(0, 24, PAGE_W, 1.4, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(pdfText(title.slice(0, 64)), MARGIN, 11, { maxWidth: CONTENT_W - 60 });
  doc.setTextColor(148, 210, 189);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.text(pdfText(subtitle.slice(0, 110)), MARGIN, 18, { maxWidth: CONTENT_W });
  let logoDrawn = false;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", PAGE_W - MARGIN - 15, 4.5, 15, 15);
      logoDrawn = true;
    } catch {
      logoDrawn = false;
    }
  }
  doc.setTextColor(148, 163, 184);
  doc.setFontSize(7);
  doc.text(pdfText("CP INvest"), PAGE_W - MARGIN - (logoDrawn ? 18 : 0), 11, { align: "right" });
  l.y = 34;
}

function footerBand(l: Layout): void {
  const doc = l.doc;
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(0.3);
  doc.line(MARGIN, PAGE_H - 14, PAGE_W - MARGIN, PAGE_H - 14);
  doc.setTextColor(100, 116, 139);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.text(pdfText("Information only — not investment advice. Verify every number against annual reports and exchange filings."), MARGIN, PAGE_H - 10);
  doc.text(pdfText(`Page ${l.page}`), PAGE_W - MARGIN - 14, PAGE_H - 10);
}

function drawFooters(l: Layout): void {
  const pages = l.doc.getNumberOfPages();
  const current = l.page;
  for (let p = 1; p <= pages; p++) {
    l.page = p;
    l.doc.setPage(p);
    footerBand(l);
  }
  l.page = current;
  l.doc.setPage(current);
}

function sectionTitle(l: Layout, text: string): void {
  ensureRoom(l, 14);
  const doc = l.doc;
  doc.setTextColor(13, 148, 136);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text(pdfText(text.toUpperCase()), MARGIN, l.y);
  doc.setDrawColor(45, 212, 191);
  doc.setLineWidth(0.5);
  doc.line(MARGIN, l.y + 2, MARGIN + 34, l.y + 2);
  l.y += 9;
}

function para(l: Layout, text: string, opts?: { size?: number; color?: [number, number, number]; bold?: boolean; indent?: number }): void {
  const size = opts?.size ?? 8.6;
  const indent = opts?.indent ?? 0;
  const doc = l.doc;
  doc.setFont("helvetica", opts?.bold ? "bold" : "normal");
  doc.setFontSize(size);
  doc.setTextColor(...(opts?.color ?? [51, 65, 85]));
  const lines = doc.splitTextToSize(pdfText(text), CONTENT_W - indent) as string[];
  for (const line of lines) {
    ensureRoom(l, size / 2 + 3);
    doc.text(line, MARGIN + indent, l.y);
    l.y += size * 0.55 + 1.6;
  }
  l.y += 2;
}

function kvBoxes(l: Layout, pairs: Array<[string, string]>): void {
  const doc = l.doc;
  const boxW = CONTENT_W / 3;
  for (let i = 0; i < pairs.length; i += 3) {
    ensureRoom(l, 22);
    const y0 = l.y;
    for (let c = 0; c < 3 && i + c < pairs.length; c++) {
      const [k, v] = pairs[i + c];
      const x = MARGIN + c * boxW;
      doc.setFillColor(241, 245, 249);
      doc.rect(x, y0, boxW - 3, 17, "F");
      doc.setTextColor(100, 116, 139);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.6);
      doc.text(pdfText(k.toUpperCase()), x + 3, y0 + 5.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.2);
      doc.text(pdfText(v.slice(0, 24)), x + 3, y0 + 13);
    }
    l.y += 21;
  }
}

function bulletList(l: Layout, items: string[], emptyNote: string): void {
  if (items.length === 0) {
    para(l, emptyNote, { color: [100, 116, 139] });
    return;
  }
  for (const item of items.slice(0, 8)) {
    ensureRoom(l, 8);
    const doc = l.doc;
    doc.setTextColor(13, 148, 136);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.6);
    doc.text("•", MARGIN, l.y);
    para(l, item, { indent: 5 });
  }
}

interface FactorScoreLite {
  id: string;
  label: string | null;
  verdict: string;
  dataAvailability?: string;
}

async function buildCompanyPdf(ticker: string, dateKey: string): Promise<Uint8Array> {
  const detail = await getStockDetail(ticker);
  if (!detail) throw new Error("no analytics for this company (not in the deep-research universe)");
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const l: Layout = { doc, y: 0, page: 1 };
  const d: StockDetail = detail;
  const p = d.profile;
  const fr = d.finalReport;

  headerBand(l, `${p.name} (${p.ticker})`, `${p.sector} · ${p.industry} · ${p.exchanges} · Report of ${dateKey}`, await loadLogoDataUrl());

  kvBoxes(l, [
    ["Price", p.price != null ? `Rs ${fmtNum(p.price, 1)}` : DASH],
    ["Market cap", p.marketCapCr != null ? `Rs ${fmtNum(p.marketCapCr)} cr` : DASH],
    ["Listing year", p.listingYear != null ? String(p.listingYear) : DASH],
    ["Moat score", p.moatScore != null && Number.isFinite(p.moatScore) ? `${p.moatScore}/10` : DASH],
    ["52-week band", p.w52Low != null && p.w52High != null ? `${fmtNum(p.w52Low, 1)}–${fmtNum(p.w52High, 1)}` : DASH],
    ["Business type", p.companyType],
  ]);

  sectionTitle(l, "The day's engine scores");
  kvBoxes(l, [
    ["Defensive Strength", fr?.defensiveStrengthScore != null ? `${Math.round(fr.defensiveStrengthScore)}/100` : DASH],
    ["Business Quality", fr?.businessQuality != null ? `${Math.round(fr.businessQuality)}/100` : DASH],
    ["Compounder", fr?.compounderScore != null ? `${Math.round(fr.compounderScore)}/100` : DASH],
    ["Saurabh Mukherjea", fr?.coffeeCanScore != null ? `${Math.round(fr.coffeeCanScore)}/100 yrs` : DASH],

    ["Margin of safety (±80% cap)", fr?.marginOfSafetyPct != null ? fmtPct(fr.marginOfSafetyPct) : DASH],
    ["LT Investment Score", fr?.longTermInvestmentScore != null ? String(Math.round(fr.longTermInvestmentScore)) : DASH],
  ]);

  sectionTitle(l, "Classification");
  para(l, `${fr?.classification ?? "Not yet classified"} — ${fr?.classificationWhy ?? "no classification recorded"}`, { size: 9, bold: true });
  para(l, `Valuation verdict: ${fr?.valuationVerdict ?? DASH}${fr?.valuationStage ? ` · ${fr.valuationStage}` : ""}${fr?.valuationStageWhy ? ` — ${fr.valuationStageWhy}` : ""}`, { size: 8.2, color: [71, 85, 105] });

  sectionTitle(l, "Thesis — why this business may compound");
  para(l, fr?.thesis ?? "No thesis recorded.", { size: 8.8 });
  if (d.management?.notes?.length) {
    para(l, `Management: ${d.management.notes.join(" ")}`, { size: 7.8, color: [71, 85, 105] });
  }

  newPage(l);
  sectionTitle(l, "Dated fundamentals (filed years)");
  const latest = d.financials[d.financials.length - 1];
  kvBoxes(l, [
    ["Latest FY", latest?.fiscalYear ?? DASH],
    ["Revenue", latest?.revenue != null ? `Rs ${fmtNum(latest.revenue)} cr` : DASH],
    ["PAT", latest?.pat != null ? `Rs ${fmtNum(latest.pat)} cr` : DASH],
    ["EBITDA", latest?.ebitda != null ? `Rs ${fmtNum(latest.ebitda)} cr` : DASH],
    ["Equity", latest?.equity != null ? `Rs ${fmtNum(latest.equity)} cr` : DASH],
    ["Total debt", latest?.totalDebt != null ? `Rs ${fmtNum(latest.totalDebt)} cr` : DASH],
    ["CFO", latest?.cfo != null ? `Rs ${fmtNum(latest.cfo)} cr` : DASH],
    ["Promoter holding", latest?.promoterHolding != null ? fmtPct(latest.promoterHolding) : DASH],
    ["Pledge", latest?.promoterPledge != null ? fmtPct(latest.promoterPledge) : DASH],
  ]);

  sectionTitle(l, "Growth history");
  kvBoxes(l, [
    ["Revenue CAGR 5y", fmtPct(d.growth?.revenueCagr5y)],
    ["Revenue CAGR 10y", fmtPct(d.growth?.revenueCagr10y)],
    ["EPS CAGR 5y", fmtPct(d.growth?.epsCagr5y)],
    ["PAT CAGR 5y", fmtPct(d.growth?.patCagr5y)],
    ["FCF CAGR 5y", fmtPct(d.growth?.fcfCagr5y)],
    ["Profitable years", `${d.growth?.profitableYears ?? 0}/${d.growth?.totalYears ?? 0}`],
  ]);
  if (d.growth?.notes?.length) {
    para(l, d.growth.notes.join(" "), { size: 7.6, color: [100, 116, 139] });
  }

  const factorScores = (d as { factorScores?: FactorScoreLite[] }).factorScores;
  sectionTitle(l, "Factor engines");
  if (Array.isArray(factorScores) && factorScores.length > 0) {
    for (const f of factorScores) {
      ensureRoom(l, 10);
      para(l, `${f.label ?? f.id} — ${f.verdict}`, { size: 8, bold: f.dataAvailability !== "INSUFFICIENT" });
    }
  } else {
    para(l, "Factor-engine scores are not attached to this company's analytics yet (they compute on the next daily pass).", { size: 7.8, color: [100, 116, 139] });
  }

  newPage(l);
  sectionTitle(l, "Major risks");
  bulletList(l, fr?.majorRisks ?? [], "No major risks recorded.");
  sectionTitle(l, "Thesis breakers — what would invalidate it");
  bulletList(l, fr?.thesisBreakers ?? [], "No thesis breakers recorded.");
  sectionTitle(l, "Red flags");
  const redLines = (d.redFlags?.flags ?? [])
    .filter((f) => f.severity === "high" || f.severity === "medium")
    .map((f) => `${f.rule}: ${f.message}`);
  bulletList(l, redLines, "No medium/high red flags fired.");

  sectionTitle(l, "Disclaimer");
  para(
    l,
    fr?.disclaimer ??
      "This report is a structured summary of computed evidence under stated assumptions — not investment advice, not a guarantee, not a prediction. Verify every number against annual reports and exchange filings before acting; think for yourself — that is the entire point of the tool.",
    { size: 7.4, color: [100, 116, 139] },
  );

  drawFooters(l);
  return new Uint8Array(doc.output("arraybuffer") as ArrayBuffer);
}

export interface ReportWriteResult {
  ticker: string;
  file: string;
  bytes: number;
}

export interface ReportError {
  ticker: string;
  error: string;
}

export interface WatchlistReportResult {
  written: ReportWriteResult[];
  errors: ReportError[];
}

export const REPORTS_RATE_LIMIT_MS = 60 * 60_000;

const REPORTS_RETENTION_DAYS = 90;
const REPORTS_MAX_FILES = 2000;

async function pruneOldReports(): Promise<number> {
  try {
    const names = await fs.readdir(REPORTS_DIR);
    const candidates: Array<{ name: string; mtimeMs: number }> = [];
    for (const n of names) {
      if (!FILENAME_RE.test(n)) continue;
      try {
        const st = await fs.stat(path.join(REPORTS_DIR, n));
        candidates.push({ name: n, mtimeMs: st.mtimeMs });
      } catch {
      }
    }
    const cutoff = Date.now() - REPORTS_RETENTION_DAYS * 86_400_000;
    const beyondCap = new Set(
      [...candidates].sort((a, b) => b.mtimeMs - a.mtimeMs).slice(REPORTS_MAX_FILES).map((c) => c.name),
    );
    const doomed = candidates.filter((c) => c.mtimeMs < cutoff || beyondCap.has(c.name));
    let removed = 0;
    for (const c of doomed) {
      try {
        await fs.unlink(path.join(REPORTS_DIR, c.name));
        removed++;
      } catch {
      }
    }
    if (removed > 0) {
      console.log(`[pdf-reports] retention pruned ${removed} report file(s) (>${REPORTS_RETENTION_DAYS}d old or beyond the ${REPORTS_MAX_FILES}-file cap)`);
    }
    return removed;
  } catch {
    return 0;
  }
}

const PDF_CLOCK_GLOBAL = globalThis as typeof globalThis & {
  __ccPdfReports?: { genInFlight: Promise<WatchlistReportResult> | null; lastGenAt: number };
};
function pdfClock(): NonNullable<typeof PDF_CLOCK_GLOBAL.__ccPdfReports> {
  return (PDF_CLOCK_GLOBAL.__ccPdfReports ??= { genInFlight: null, lastGenAt: 0 });
}

export function getLastGenMs(): number {
  return pdfClock().lastGenAt;
}

export function generateWatchlistReports(): Promise<WatchlistReportResult> {
  const running = pdfClock().genInFlight;
  if (running) return running;
  pdfClock().genInFlight = (async (): Promise<WatchlistReportResult> => {
    const dateKey = istDateKey(Date.now());
    await ensureReportsDir();
    const watch = await db.watchlistItem.findMany({ where: { kind: "STOCK" }, select: { ticker: true }, orderBy: { ticker: "asc" } });
    const written: ReportWriteResult[] = [];
    const errors: ReportError[] = [];
    for (const w of watch) {
      try {
        const bytes = await buildCompanyPdf(w.ticker, dateKey);
        const file = path.join(REPORTS_DIR, `${w.ticker}-${dateKey}.pdf`);
        await fs.writeFile(file, bytes);
        written.push({ ticker: w.ticker, file, bytes: bytes.byteLength });
        console.log(`[pdf-reports] wrote ${w.ticker}-${dateKey}.pdf (${bytes.byteLength} bytes)`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        errors.push({ ticker: w.ticker, error: msg.slice(0, 200) });
        console.error(`[pdf-reports] ${w.ticker} failed:`, msg.slice(0, 120));
      }
    }
    pdfClock().lastGenAt = Date.now();
    void pruneOldReports().catch(() => {});
    return { written, errors };
  })().finally(() => {
    pdfClock().genInFlight = null;
  });
  return pdfClock().genInFlight!;
}

export function generationRateLimited(): boolean {
  return Date.now() - pdfClock().lastGenAt < REPORTS_RATE_LIMIT_MS;
}

export interface ReportFileInfo {
  name: string;
  bytes: number;
  mtime: string;
  ticker: string;
  dateKey: string;
}

export async function listReports(): Promise<ReportFileInfo[]> {
  try {
    const names = await fs.readdir(REPORTS_DIR);

    const infos = (
      await Promise.all(
        names
          .filter((n) => FILENAME_RE.test(n))
          .map(async (n) => {
            try {
              const st = await fs.stat(path.join(REPORTS_DIR, n));
              const m = n.match(/^([A-Z0-9-]+)-(\d{4}-\d{2}-\d{2})\.pdf$/);
              return {
                name: n,
                bytes: st.size,
                mtime: st.mtime.toISOString(),
                ticker: m?.[1] ?? "",
                dateKey: m?.[2] ?? "",
              } satisfies ReportFileInfo;
            } catch {
              return null;
            }
          }),
      )
    ).filter((x): x is ReportFileInfo => x != null);
    return infos.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  } catch {
    return [];
  }
}

export async function readReport(name: string): Promise<Buffer> {
  if (!FILENAME_RE.test(name)) {
    throw new Error("invalid report name");
  }
  return fs.readFile(path.join(REPORTS_DIR, name));
}
