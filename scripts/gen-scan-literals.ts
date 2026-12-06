import { readFileSync } from "node:fs";

interface ProbeRow {
  id: string; url: string; kind: "homepage" | "endpoint"; status: number | null; ms: number; reachable: boolean; ok: boolean;
}
let report: { homepages: ProbeRow[]; endpoints: ProbeRow[] };
try {
  report = JSON.parse(readFileSync("/tmp/source-probe.json", "utf8")) as { homepages: ProbeRow[]; endpoints: ProbeRow[] };
} catch {
  console.error("/tmp/source-probe.json is absent — run scripts/probe-sources.ts first to regenerate the probe report.");
  process.exit(1);
}

function scanLit(r: ProbeRow, url?: string): string {
  const status = r.status == null ? "null" : String(r.status);
  const reachable = r.status != null && r.status < 500 && r.status !== 403;
  const parts = [`httpStatus: ${status}`, `latencyMs: ${r.ms}`, `reachable: ${reachable}`];
  if (url) parts.unshift(`url: "${url}"`);
  return `{ ${parts.join(", ")} }`;
}

const ENDPOINT_KEYS: Record<string, { key: string; url: string }> = {
  "amfi-portal-navall": { key: "amfi-portal-navall", url: "https://portal.amfiindia.com/spages/NAVAll.txt" },
  "amfi-www-navall": { key: "amfi-www-navall", url: "https://www.amfiindia.com/spages/NAVAll.txt" },
  "mfapi-scheme": { key: "mfapi", url: "https://api.mfapi.in/mf/122639" },
  "yahoo-chart": { key: "yahoo-chart", url: "https://query1.finance.yahoo.com/v8/finance/chart/RELIANCE.NS" },
  "screener-company": { key: "screener-company-page", url: "https://www.screener.in/company/RELIANCE/consolidated/" },
  "tradingview-scanner": { key: "tradingview-scanner", url: "https://scanner.tradingview.com/india/scan" },
  "google-finance-quote": { key: "google-finance-quote", url: "https://www.google.com/finance/quote/RELIANCE:NSE" },
  "moneycontrol-rss": { key: "moneycontrol-rss", url: "https://www.moneycontrol.com/rss/business.xml" },
  "valuepickr-search": { key: "valuepickr-search", url: "https://forum.valuepickr.com/search.json" },
  "bse-api-announcements": { key: "bse-announcements-api", url: "https://api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page" },
  "pib-rss": { key: "pib-news", url: "https://www.pib.gov.in/RssMain.aspx?MinId=&lang=1" },
  "fda-enforcement": { key: "fda-recalls", url: "https://api.fda.gov/drug/enforcement.json?limit=1" },
};

console.log("// ---- SOURCE_SCAN ----");
for (const r of report.homepages) {
  console.log(`  ${JSON.stringify(r.id)}: ${scanLit(r)},`);
}
for (const r of report.endpoints) {
  if (r.id === "pib-rss" || r.id === "fda-enforcement") console.log(`  ${JSON.stringify(ENDPOINT_KEYS[r.id].key)}: ${scanLit(r)},`);
}
console.log("\n// ---- ENDPOINT_SCAN ----");
const emitted = new Set<string>();
for (const r of report.endpoints) {
  const spec = ENDPOINT_KEYS[r.id];
  if (!spec || spec.key === "pib-news" || spec.key === "fda-recalls" || emitted.has(spec.key)) continue;
  emitted.add(spec.key);
  console.log(`  ${JSON.stringify(spec.key)}: ${scanLit(r, spec.url)},`);
}
