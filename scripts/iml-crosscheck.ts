import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..");
const ZIP = path.join(ROOT, "upload", "Investment_Masters_Library.zip");
const TMP = path.join(ROOT, "scripts", ".tmp", "iml");
const REPORT = path.join(ROOT, "scripts", ".tmp", "iml-crosscheck-report.json");
const ALLOWLIST = path.join(ROOT, "scripts", ".tmp", "iml-allowlist.json");
const VERBOSE = process.argv.includes("--verbose");

interface LibItem {
  author: string;
  book: string;
  n: number;
  order: number;
  name: string;
  body: string;
  citation: string;
  category: string;
}

interface CategoryRow {
  category: string;
  localN: number;
  flatN: number;
  book: string;
  name: string;
  summary: string;
  citation: string;
}

interface CiteHit {
  file: string;
  line: number;
  raw: string;
  context: string;
}

interface Flag {
  gate: "R1" | "R2" | "T1" | "N1";
  file: string;
  line: number;
  cite: string;
  detail: string;
}

function ensureLibrary(): string {
  if (!fs.existsSync(ZIP)) throw new Error(`zip not found: ${ZIP}`);
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });
  execSync(`unzip -oq "${ZIP}" -d "${TMP}"`, { stdio: "pipe" });
  const libRoot = path.join(TMP, "Investment_Masters_Library");
  if (!fs.existsSync(libRoot)) throw new Error("library root missing after unzip");
  return libRoot;
}

const AUTHOR_DIRS: Record<string, string> = {
  lynch: "peter_lynch",
  mukherjea: "saurabh_mukherjea",
  greenblatt: "joel_greenblatt",
  minervini: "mark_minervini",
  halan: "monika_halan",
};

function detailFiles(libRoot: string, author: string): { book: string; file: string }[] {
  const dir = path.join(libRoot, AUTHOR_DIRS[author]);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^(?!00_)[0-9]{2}_.*\.md$/.test(f))
    .sort()
    .map((f) => ({ book: f.replace(/^\d{2}_/, "").replace(/\.md$/, ""), file: path.join(dir, f) }));
}

function parseDetail(file: string, author: string, book: string): LibItem[] {
  const text = fs.readFileSync(file, "utf8");
  const lines = text.split("\n");
  const items: LibItem[] = [];
  let cur: LibItem | null = null;
  let category = "";
  let order = 0;
  for (const line of lines) {
    const cat = line.match(/^## Category:\s*(.+)$/);
    if (cat) category = cat[1].trim();
    const m = line.match(/^###\s+(\d+)\.\s+(.*)$/);
    if (m) {
      if (cur) items.push(cur);
      order += 1;
      cur = {
        author,
        book,
        n: parseInt(m[1], 10),
        order,
        name: m[2].trim(),
        body: "",
        citation: "",
        category,
      };
      continue;
    }
    if (cur) {
      cur.body += line + "\n";
      const c = line.match(/^-?\s*\*\*Citation\*\*:\s*(.*)$/);
      if (c) cur.citation = c[1].trim();
    }
  }
  if (cur) items.push(cur);
  return items;
}

function parseCategoryIndex(libRoot: string, author: string): CategoryRow[] {
  const dir = path.join(libRoot, AUTHOR_DIRS[author]);
  const complete = fs.readdirSync(dir).find((f) => /^00_.*\.md$/.test(f));
  if (!complete) return [];
  const lines = fs.readFileSync(path.join(dir, complete), "utf8").split("\n");
  const rows: CategoryRow[] = [];
  let inIndex = false;
  let category = "";
  let flat = 0;
  let headerCols: string[] = [];
  for (const line of lines) {
    if (/^## Complete Formula \/ Rule \/ Strategy Index/.test(line)) {
      inIndex = true;
      continue;
    }
    if (inIndex && /^## /.test(line) && !/^### Category/.test(line)) break;
    if (inIndex && /^### Category:\s*(.+)$/.test(line)) {
      category = RegExp.$1.trim();
      headerCols = [];
      continue;
    }
    if (!inIndex) continue;
    const hm = line.match(/^\|\s*#\s*\|(.+)\|\s*$/);
    if (hm) {
      headerCols = hm[1].split("|").map((s) => s.trim().toLowerCase());
      continue;
    }
    const rm = line.match(/^\|\s*(\d+)\s*\|(.+)\|\s*$/);
    if (!rm || !headerCols.length) continue;
    const cells = rm[2].split("|").map((s) => s.trim());
    const col = (needle: string) => {
      const idx = headerCols.findIndex((h) => h.includes(needle));
      return idx >= 0 ? (cells[idx] ?? "") : "";
    };
    flat += 1;
    rows.push({
      category,
      localN: parseInt(rm[1], 10),
      flatN: flat,
      book: col("book") || "",
      name: col("item") || cells[0] || "",
      summary: col("summary") || col("one-line") || "",
      citation: col("citation") || "",
    });
  }
  return rows;
}

const ENGINE_DIR = path.join(ROOT, "src", "lib", "engine");

function engineFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".ts")) out.push(p);
    }
  };
  walk(ENGINE_DIR);
  return out.sort();
}

const CITE_TOKEN_RE =
  /\b(?:OU|BTS|UB)\s*#\s*\d+(?:\s*\/\s*#?\d+)*(?:\s*·\s*(?:OU|BTS|UB)\s*#\s*\d+(?:\s*\/\s*#?\d+)*)*/g;
const ITEM_TOKEN_RE = /\bitems?\s*#\s*\d+(?:\s*(?:\/|,|and|&)\s*#?\d+)*/gi;
const LEGACY_RE = /\b(?:OU|BTS|SA|II|CC|STR)\s*-?\d*\s*R&F-\d+|\b(?:CC|STR)-\d{3}\b|\bR&F-\d{3}\b/g;

function extractCites(file: string): { cites: CiteHit[]; legacy: CiteHit[] } {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  const rel = path.relative(ENGINE_DIR, file);
  const cites: CiteHit[] = [];
  const legacy: CiteHit[] = [];
  const ctx = (i: number) => lines.slice(Math.max(0, i - 18), Math.min(lines.length, i + 8)).join("\n");
  lines.forEach((line, i) => {
    for (const m of line.matchAll(CITE_TOKEN_RE)) cites.push({ file: rel, line: i + 1, raw: m[0], context: ctx(i) });
    for (const m of line.matchAll(ITEM_TOKEN_RE)) cites.push({ file: rel, line: i + 1, raw: m[0], context: ctx(i) });
    for (const m of line.matchAll(LEGACY_RE)) legacy.push({ file: rel, line: i + 1, raw: m[0], context: ctx(i) });
  });
  return { cites, legacy };
}

const STOP = new Set(
  ("the a an and or of to in for with without on by at as is are be been was were not no yes it its this that these those "
    + "from into over under above below between during before after each every any all none some such very more most less least "
    + "than then when where which who whom whose why how what whether while since until unless if else also only just about "
    + "book books page pages item items rule rules formula formulas strategy strategies chapter pp p printed "
    + "must should can cannot could would may might will shall do does did done have has had having "
    + "company companies stock stocks share shares market markets fund funds investor investors year years "
    + "using used use uses one two three four five six seven eight nine ten "
    + "app engine check checks row rows score scores data fact facts gap")
    .split(" ")
);

function tokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const t of s.toLowerCase().match(/[a-z][a-z0-9&'’-]{3,}/g) ?? []) {
    const clean = t.replace(/['’]s$/, "");
    const joined = clean.replace(/-/g, "");
    out.add(joined);

    if (clean.includes("-")) for (const part of clean.split("-")) if (part.length >= 4) out.add(part);
  }
  for (const t of out) if (STOP.has(t)) out.delete(t);
  return out;
}

const NUM_RE = /\d+(?:[.,]\d+)?/g;

function normNums(s: string): Set<string> {
  const out = new Set<string>();
  for (let m of s.match(NUM_RE) ?? []) {
    m = m.replace(/,/g, ".");
    const v = parseFloat(m);
    if (Number.isNaN(v)) continue;
    out.add(String(v));
    if (v === 0.5) out.add("½");
    if (v === 1.5) out.add("1½");
    if (Math.abs(v - 33.333) < 0.1) out.add("33⅓");
    if (Math.abs(v - 66.667) < 0.1) out.add("66⅔");
  }
  return out;
}

interface Resolved {
  author: string;
  item?: LibItem;
  indexRow?: CategoryRow;
  note?: string;
}

interface Lib {
  details: Record<string, LibItem[]>;
  index: Record<string, CategoryRow[]>;
}

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function detailByName(author: string, row: CategoryRow, lib: Lib): LibItem | undefined {
  const details = lib.details[author] ?? [];
  const want = normName(row.name);
  let item = details.find((d) => normName(d.name) === want);
  if (!item) {

    const bookRows = (lib.index[author] ?? []).filter((r) => r.book === row.book || (!r.book && true));
    const k = bookRows.findIndex((r) => r.flatN === row.flatN);
    if (k >= 0) {
      const bookFileHint = row.book.toLowerCase();
      const pool = details.filter((d) =>
        !bookFileHint ? true : d.book.toLowerCase().includes(bookFileHint.slice(0, 6)) || d.book.toLowerCase().includes(bookFileHint)
      );
      if (pool.length) item = pool[k] ?? pool[0];
    }
  }
  return item;
}

function resolveLynch(n: number, lib: Lib, prefix?: string): Resolved {
  const rows = lib.index["lynch"] ?? [];
  const lt = rows.filter((r) => r.category.includes("Long-Term"));
  const row = lt.find((r) => r.localN === n);
  if (!row) return { author: "lynch", note: `no lynch Long-Term item #${n}` };
  const implied = n <= 93 ? "OU" : "BTS";
  if (prefix && prefix !== implied) {
    return { author: "lynch", indexRow: row, note: `book mismatch: cited ${prefix} but LT #${n} belongs to ${implied} (${row.book}) — "${row.name}"` };
  }
  return { author: "lynch", indexRow: row, item: detailByName("lynch", row, lib) };
}

function resolveDetailItem(author: string, bookNeedle: string, n: number, lib: Lib, context?: string, catHint?: string): Resolved {
  const details = (lib.details[author] ?? []).filter((d) => d.book.toLowerCase().includes(bookNeedle.toLowerCase()));
  let cands = details.filter((d) => d.n === n);
  if (!cands.length) return { author, note: `no ${author} "${bookNeedle}" detail item #${n}` };

  if (catHint && cands.length > 1) {
    const filtered = cands.filter((d) => d.category.toLowerCase().includes(catHint));
    if (filtered.length) cands = filtered;
  }
  let item = cands[0];
  if (cands.length > 1 && context) {

    const ctxTokens = tokens(context);
    let best = -1;
    for (const c of cands) {
      const its = tokens(c.name + " " + c.body.slice(0, 600));
      let score = 0;
      for (const t of ctxTokens) if (its.has(t)) score++;
      if (score > best) {
        best = score;
        item = c;
      }
    }
  }
  return { author, item };
}

function resolveMinervini(n: number, lib: Lib, bookHint?: string): Resolved {
  const rows = lib.index["minervini"] ?? [];
  const row = rows.find((r) => r.flatN === n);
  if (!row) return { author: "minervini", note: `no minervini global row #${n}` };
  if (bookHint) {
    const want = bookHint.toLowerCase().includes("wiz") ? "wizard" : "champion";
    if (row.book.toLowerCase() && !row.book.toLowerCase().includes(want)) {
      return { author: "minervini", indexRow: row, note: `book mismatch: context ${bookHint} but global #${n} is ${row.book}` };
    }
  }
  return { author: "minervini", indexRow: row, item: detailByName("minervini", row, lib) };
}

function resolveHalan(n: number, lib: Lib, bookHint?: string): Resolved {
  const rows = lib.index["halan"] ?? [];
  const row = rows.find((r) => r.flatN === n);
  if (!row) return { author: "halan", note: `no halan global row #${n}` };
  if (bookHint) {
    const want = /mutual|ltf|funds/i.test(bookHint) ? "funds" : "money";
    if (row.book && !row.book.toLowerCase().includes(want)) {
      return { author: "halan", indexRow: row, note: `book mismatch: context ${bookHint} but global #${n} is ${row.book} — "${row.name}"` };
    }
  }
  return { author: "halan", indexRow: row, item: detailByName("halan", row, lib) };
}

function classifyInline(hit: CiteHit): { mode: string; nums: number[]; hint?: string; cat?: string } {
  const raw = hit.raw;
  const f = hit.file;
  const nums = [...raw.matchAll(/#?\s*(\d+)/g)].map((m) => parseInt(m[1], 10)).filter((n) => n > 0);

  if (f === "registry.ts" && /^OU #\d+$/.test(raw)) return { mode: "skip", nums: [] };
  const codeCites = [...raw.matchAll(/\b(OU|BTS|UB)\s*#\s*\d+/g)];
  if (codeCites.length) return { mode: "codes", nums };
  const ctxLow = hit.context.toLowerCase();
  const at = ctxLow.indexOf(raw.toLowerCase());
  const seg = ctxLow.slice(Math.max(0, at - 300), at + raw.length);

  const catTail = ctxLow.slice(Math.max(0, at - 25), at);
  const catM = catTail.match(/\b(swing|intraday|day[- ]trading|long[- ]term|mutual)\s*$/);
  const CAT_MAP: Record<string, string> = {
    swing: "swing",
    intraday: "day trading",
    "day trading": "day trading",
    "day-trading": "day trading",
    "long-term": "long-term",
    "long term": "long-term",
    mutual: "mutual fund",
  };
  const cat = catM ? CAT_MAP[catM[1]] : undefined;

  if (f === "registry.ts") {
    const before = ctxLow.slice(0, at);
    const lastOf = (s: string, words: string[]): { word: string; at: number } | null => {
      let best = -1;
      let word = "";
      for (const w of words) {
        const i = s.lastIndexOf(w);
        if (i > best) {
          best = i;
          word = w;
        }
      }
      return word ? { word, at: best } : null;
    };
    const owner = lastOf(before, ["greenblatt", "minervini", "halan"]);
    if (owner) {
      const scope = before.slice(owner.at);
      if (owner.word === "halan") {
        const book = lastOf(scope, ["funds", "ltf", "money", "ltm"]);
        return { mode: "halan", nums, hint: book && /funds|ltf/.test(book.word) ? "mutual" : book ? "money" : undefined };
      }
      if (owner.word === "greenblatt") return { mode: "greenblatt", nums, cat };
      return { mode: "minervini", nums };
    }
    return { mode: "unknown", nums };
  }
  if (f.includes("peter-lynch")) return { mode: "lynch", nums };
  if (f.includes("joel-greenblatt")) return { mode: "greenblatt", nums, cat };

  if (/coffee-can/.test(f)) {
    if (/unusual|\bUB\b/.test(seg)) return { mode: "mukherjea-ub", nums, cat };
    return { mode: "mukherjea-cci", nums, cat };
  }

  if (/swing|rs-line|momentum-score/.test(f)) {
    if (/wizard/.test(seg)) return { mode: "minervini", nums, hint: "wizard" };
    if (/champion/.test(seg)) return { mode: "minervini", nums, hint: "champion" };
    return { mode: "minervini", nums };
  }
  if (/mf-investor-scores|mutual-fund|fund-/.test(f)) {
    if (/let's talk mutual|ltf|funds book/.test(seg)) return { mode: "halan", nums, hint: "mutual" };
    if (/let's talk money|ltm/.test(seg)) return { mode: "halan", nums, hint: "money" };
    return { mode: "halan", nums };
  }
  if (f.includes("saurabh-mukherjea")) {
    return { mode: "mukherjea-ub", nums, cat };
  }
  return { mode: "unknown", nums };
}

function resolveHit(hit: CiteHit, lib: Lib): { resolved: Resolved[]; unresolved: string } {
  const cls = classifyInline(hit);
  const out: Resolved[] = [];
  if (cls.mode === "unknown" || !cls.nums.length || cls.mode === "skip") {
    return { resolved: [], unresolved: cls.mode === "skip" ? "" : `cannot classify cite "${hit.raw}" in ${hit.file}` };
  }
  if (cls.mode === "codes") {
    for (const m of hit.raw.matchAll(/\b(OU|BTS|UB)\s*#\s*(\d+)/g)) {
      const code = m[1];
      const n = parseInt(m[2], 10);
      if (code === "OU") out.push(resolveLynch(n, lib, "OU"));
      else if (code === "BTS") out.push(resolveLynch(n, lib, "BTS"));
      else out.push(resolveDetailItem("mukherjea", "unusual", n, lib, hit.context, cls.cat));
    }
    return { resolved: out, unresolved: "" };
  }
  for (const n of cls.nums) {
    switch (cls.mode) {
      case "lynch":
        out.push(resolveLynch(n, lib));
        break;
      case "greenblatt":
        out.push(resolveDetailItem("greenblatt", "little_book", n, lib, hit.context, cls.cat));
        break;
      case "minervini":
        out.push(resolveMinervini(n, lib, cls.hint));
        break;
      case "halan":
        out.push(resolveHalan(n, lib, cls.hint));
        break;
      case "mukherjea-ub":
        out.push(resolveDetailItem("mukherjea", "unusual", n, lib, hit.context, cls.cat));
        break;
      case "mukherjea-cci":
        out.push(resolveDetailItem("mukherjea", "coffee_can", n, lib, hit.context, cls.cat));
        break;
      default:
        return { resolved: [], unresolved: `unhandled mode ${cls.mode}` };
    }
  }
  return { resolved: out, unresolved: "" };
}

function gateTopic(hit: CiteHit, r: Resolved): string | null {
  const item = r.item ?? r.indexRow;
  if (!item) return null;
  const name = (item as LibItem).name ?? (item as CategoryRow).name;
  const summary = (item as CategoryRow).summary ?? "";
  const body = (item as LibItem).body ?? "";
  const ruleTokens = tokens(hit.context);
  const itemTokens = tokens(`${name} ${summary} ${body.slice(0, 500)}`);
  let shared = 0;
  const sharedList: string[] = [];
  for (const t of ruleTokens) if (itemTokens.has(t)) { shared++; sharedList.push(t); }
  if (shared >= 2) return null;
  if (shared === 1) return `weak topic overlap (only "${sharedList[0]}") with "${name}"`;
  return `NO topic overlap with "${name}"`;
}

function gateNumeric(hit: CiteHit, r: Resolved): string | null {
  const item = r.item;
  if (!item) return null;
  const ctxLines = hit.context.split("\n");
  const hitIdx = ctxLines.findIndex((l) => l.includes(hit.raw));

  const isBoundary = (l: string) => /ruleId\s*:|\bid\s*:\s*"/.test(l);
  const rawLine = (ctxLines[hitIdx] ?? "").trim();
  const citeIsComment = /^(\/\/|\*|\/\*)/.test(rawLine);
  let threshold = "";
  if (!citeIsComment) {

    for (let i = hitIdx - 1; i >= 0; i--) {
      if (isBoundary(ctxLines[i])) break;
      if (/threshold\s*:/.test(ctxLines[i])) {
        threshold = ctxLines[i];
        break;
      }
    }
  }
  if (!threshold) {

    let crossed = 0;
    for (let i = hitIdx + 1; i < ctxLines.length; i++) {
      if (isBoundary(ctxLines[i])) {
        crossed += 1;
        if (crossed > 1) break;
        continue;
      }
      if (/threshold\s*:/.test(ctxLines[i])) {
        threshold = ctxLines[i];
        break;
      }
    }
  }
  if (!threshold) return null;

  threshold = threshold
    .replace(/\bpp?\.?\s*\d+(?:[–—-]\d+)?/gi, " ")
    .replace(/\b(?:OU|BTS|UB)\s*#\s*\d+(?:\s*\/\s*#?\d+)*/g, " ")
    .replace(/\bitems?\s*#\s*\d+(?:\s*(?:\/|,|and|&)\s*#?\d+)*/gi, " ")
    .replace(/\b(?:LY|PF|SM|WB|GXP?|GX[LCQM]?|GD|GE|GN|LTF?|LTM)-\d+[a-z]?/gi, " ");
  if (/app[ '’]?s? anchor|app-anchored|app floor|app-loosened|app extension|app[ '’]?s? floor|book (gives|states) no|no book number|the book quotes the eleven ratios without|direction only/i.test(threshold)) return null;
  const appNums = normNums(threshold);
  const libNums = normNums(item.body + " " + (item.citation ?? ""));
  const libNumsPct = new Set<string>();
  for (const v of libNums) {
    const f = parseFloat(v);
    if (!Number.isNaN(f)) libNumsPct.add(String(f * 100));
  }
  const ignorable = (v: string) => {
    const f = parseFloat(v);
    if (/^\d+$/.test(v) && f >= 2 && f <= 30) return true;
    if (f === 0 || f === 100) return true;
    if (f >= 1900 && f <= 2030) return true;
    return false;
  };
  const missing: string[] = [];
  for (const v of appNums) {
    if (ignorable(v)) continue;
    if (!libNums.has(v) && !libNumsPct.has(v)) missing.push(v);
  }
  if (!missing.length) return null;
  return `numbers [${missing.join(", ")}] absent from item #${item.n} "${item.name}" — verify against the book or label as app anchor`;
}

function main() {
  const libRoot = ensureLibrary();
  const lib: Lib = { details: {}, index: {} };
  for (const author of Object.keys(AUTHOR_DIRS)) {
    const items: LibItem[] = [];
    for (const { book, file } of detailFiles(libRoot, author)) items.push(...parseDetail(file, author, book));
    lib.details[author] = items;
    lib.index[author] = parseCategoryIndex(libRoot, author);
  }
  const totalItems = Object.values(lib.details).reduce((a, b) => a + b.length, 0);

  const files = engineFiles();
  const flags: Flag[] = [];
  const reviews: Flag[] = [];
  const legacy: CiteHit[] = [];
  const citedDetailKeys = new Set<string>();
  let citeCount = 0;

  const allow: Record<string, string> = fs.existsSync(ALLOWLIST) ? JSON.parse(fs.readFileSync(ALLOWLIST, "utf8")) : {};
  const allowKey = (f: Flag) => `${f.gate}|${f.file}|${f.cite}`;

  for (const file of files) {
    const { cites, legacy: leg } = extractCites(file);
    legacy.push(...leg);
    for (const hit of cites) {
      citeCount++;
      const { resolved, unresolved } = resolveHit(hit, lib);
      if (unresolved || (!resolved.length && unresolved !== "")) {
        flags.push({ gate: "R1", file: hit.file, line: hit.line, cite: hit.raw, detail: unresolved || "unresolved" });
        continue;
      }
      if (!resolved.length) continue;
      for (const r of resolved) {
        if (r.note) {
          const gate: Flag["gate"] = r.note.includes("mismatch") ? "R2" : "R1";
          flags.push({ gate, file: hit.file, line: hit.line, cite: hit.raw, detail: r.note });
          continue;
        }
        if (r.item) citedDetailKeys.add(`${r.author}|${r.item.book}|${r.item.order}`);
        const t = gateTopic(hit, r);
        if (t) reviews.push({ gate: "T1", file: hit.file, line: hit.line, cite: hit.raw, detail: t });
        const n = gateNumeric(hit, r);
        if (n) reviews.push({ gate: "N1", file: hit.file, line: hit.line, cite: hit.raw, detail: n });
      }
    }
  }

  const coverage: Record<string, { total: number; cited: number }> = {};
  for (const [author, items] of Object.entries(lib.details)) {
    let cited = 0;
    for (const it of items) if (citedDetailKeys.has(`${author}|${it.book}|${it.order}`)) cited++;
    coverage[author] = { total: items.length, cited };
  }

  const flagged = flags.filter((f) => !allow[allowKey(f)]);
  const reviewed = reviews.filter((f) => !allow[allowKey(f)]);

  const report = {
    generatedAt: new Date().toISOString(),
    libraryItems: totalItems,
    engineFiles: files.length,
    citeHits: citeCount,
    legacyCites: legacy.length,
    flags: flagged,
    reviews: reviewed,
    adjudicated: Object.keys(allow).length,
    coverage,
  };
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));

  console.log(`IML crosscheck — ${totalItems} library items · ${files.length} engine files · ${citeCount} cite hits · ${legacy.length} legacy R&F cites`);
  console.log(`Coverage (cited detail items):`);
  for (const [a, c] of Object.entries(coverage)) console.log(`  ${a.padEnd(12)} ${String(c.cited).padStart(3)}/${c.total}`);
  if (flagged.length) {
    console.log(`\nFLAGS (${flagged.length}):`);
    for (const f of flagged) console.log(`  [${f.gate}] ${f.file}:${f.line} "${f.cite}" — ${f.detail}`);
  }
  if (reviewed.length) {
    console.log(`\nREVIEWS needing adjudication (${reviewed.length}):`);
    const cap = VERBOSE ? reviewed.length : Math.min(80, reviewed.length);
    for (const f of reviewed.slice(0, cap)) console.log(`  [${f.gate}] ${f.file}:${f.line} "${f.cite}" — ${f.detail}`);
    if (reviewed.length > cap) console.log(`  … ${reviewed.length - cap} more (see ${REPORT})`);
  }
  console.log(`\nExit: ${flagged.length + reviewed.length} open (flags ${flagged.length} + reviews ${reviewed.length}); adjudicated ${report.adjudicated}`);
  process.exit(flagged.length + reviewed.length > 0 ? 1 : 0);
}

main();
