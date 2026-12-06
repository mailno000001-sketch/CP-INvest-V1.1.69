"use client";

import * as React from "react";
import { Link2, Copy, FileSearch, FlaskConical, Ghost, Share2, Search, Loader2, RefreshCw, AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import type {
  LinkDatabase,
  LinkSearchResult,
  LinkSymbolDetail,
  LinkSymbolRow,
  LinkFileRow,
  SymbolKind,
  FileKind,
  TestStatus,
} from "@/lib/code-links/types";

const SYMBOL_KIND_LABELS: Record<SymbolKind, string> = {
  function: "function",
  "async-function": "async fn",
  const: "const",
  let: "let",
  var: "var",
  class: "class",
  type: "type",
  interface: "interface",
  enum: "enum",
  default: "default",
};

const FILE_KIND_LABELS: Record<FileKind, string> = {
  component: "screen component",
  route: "api route",
  app: "app shell",
  lib: "engine code",
  test: "test file",
  script: "script",
};

const TEST_STATUS: Record<TestStatus, { label: string; cls: string }> = {
  "direct-test": { label: "direct test", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  "reached-by-test": { label: "reached by a test", cls: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" },
  "no-test": { label: "NO TEST", cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" },
};

const KIND_TAG_CLS = "border-term-border bg-term-wash/40 text-term-subtle";
const fmtInt = (n: number) => n.toLocaleString("en-IN");
const plural = (n: number, noun: string) => `${fmtInt(n)} ${n === 1 ? noun : noun === "copy" ? "copies" : `${noun}s`}`;

const fmtIst = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  }) + " IST";

function Tag({ children, cls }: { children: React.ReactNode; cls: string }) {
  return <span className={`rounded-md border px-1 py-1 font-mono text-12 font-semibold uppercase ${cls}`}>{children}</span>;
}

function KindTag({ kind }: { kind: SymbolKind }) {
  return <Tag cls={KIND_TAG_CLS}>{SYMBOL_KIND_LABELS[kind]}</Tag>;
}

function SymbolResultRow({ s }: { s: LinkSymbolRow }) {
  const [phase, setPhase] = React.useState<"idle" | "loading" | "done" | "error">("idle");
  const [detail, setDetail] = React.useState<LinkSymbolDetail | null>(null);

  const loadDetail = React.useCallback(() => {
    if (phase === "loading" || phase === "done") return;
    setPhase("loading");
    fetch(`/api/code-links?symbol=${encodeURIComponent(s.name)}`)
      .then((r) => r.json())
      .then((d: LinkSymbolDetail) => {
        if (d && d.ok) {
          setDetail(d);
          setPhase("done");
        } else setPhase("error");
      })
      .catch(() => setPhase("error"));
  }, [phase, s.name]);

  return (
    <details
      className="rounded-lg border border-term-border bg-term-surface"
      onToggle={(e) => {
        if (e.currentTarget.open) loadDetail();
      }}
    >
      <summary className="flex cursor-pointer select-none flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md px-3 py-2 text-12 font-medium text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
        <span className="font-semibold">{s.name}</span>
        <KindTag kind={s.kind} />
        <span className="font-mono text-12 text-term-faint">
          {s.file}:{s.line}
        </span>
        <span
          className={`rounded-md border px-1 py-1 font-mono text-12 font-semibold uppercase ${
            s.importerCount > 0
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : "border-term-border bg-term-wash/40 text-term-faint"
          }`}
        >
          used by {plural(s.importerCount, "file")}
        </span>
      </summary>
      <div className="space-y-2 border-t border-term-border/50 px-3 py-2">
        {s.importers.length === 0 ? (
          <p className="text-12 leading-snug text-term-faint">no file imports this by name</p>
        ) : (
          <div>
            <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">Files that use it (imports):</p>
            <ul className="space-y-1">
              {s.importers.map((im) => (
                <li key={im} className="font-mono text-12 leading-snug text-term-muted">
                  {im}
                </li>
              ))}
            </ul>
          </div>
        )}
        {s.sameNameElsewhere.length > 0 && (
          <p className="text-12 leading-snug text-amber-700 dark:text-amber-300">
            <span className="font-semibold">also defined in</span> (same name, other file{ s.sameNameElsewhere.length === 1 ? "" : "s"} — make sure you change the right one):{" "}
            <span className="font-mono">{s.sameNameElsewhere.join(" · ")}</span>
          </p>
        )}
        {phase === "loading" && (
          <p className="flex items-center gap-2 font-mono text-12 text-term-subtle">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> counting how far a change would spread…
          </p>
        )}
        {phase === "error" && (
          <p className="text-12 leading-snug text-rose-600 dark:text-rose-400">
            could not load the change-impact count — close and open this row again to retry
          </p>
        )}
        {phase === "done" && detail && detail.definitions.length === 1 && (
          <p className="text-13 leading-snug text-amber-700 dark:text-amber-300">
            <span className="font-semibold">changing this can touch {plural(detail.definitions[0].transitiveAffected, "file")} in total</span>{" "}
            (direct users + files that use those — the full blast radius)
          </p>
        )}
        {phase === "done" && detail && detail.definitions.length > 1 && (
          <div>
            <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">
              same name defined in {detail.definitions.length} places — impact of each:
            </p>
            <ul className="space-y-1">
              {detail.definitions.map((d) => (
                <li key={`${d.file}:${d.line}`} className="text-12 leading-snug text-amber-700 dark:text-amber-300">
                  <span className="font-mono">{d.file}:{d.line}</span> — changing it can touch{" "}
                  <span className="font-semibold">{plural(d.transitiveAffected, "file")}</span> in total (direct + indirect)
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

function FileResultRow({ f }: { f: LinkFileRow }) {
  const t = TEST_STATUS[f.testStatus];
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-term-inset/40 px-2 py-1">
      <span className="font-mono text-13 font-semibold text-term-fg">{f.path}</span>
      <Tag cls={KIND_TAG_CLS}>{FILE_KIND_LABELS[f.kind]}</Tag>
      <span className="font-mono text-12 text-term-faint">{plural(f.loc, "line")}</span>
      <span className="font-mono text-12 text-term-subtle">{plural(f.dependents, "file")} import{f.dependents === 1 ? "s" : ""} this</span>
      <Tag cls={t.cls}>{t.label}</Tag>
    </li>
  );
}

export function CodeLinksPanel() {
  const [db, setDb] = React.useState<LinkDatabase | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [errMsg, setErrMsg] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState<LinkSearchResult | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [searchFailed, setSearchFailed] = React.useState(false);
  const [searchedFor, setSearchedFor] = React.useState("");

  const searchReqRef = React.useRef(0);

  const load = React.useCallback((refresh: boolean) => {
    setFailed(false);
    setErrMsg(null);
    if (refresh) setBusy(true);
    fetch(`/api/code-links${refresh ? "?refresh=1" : ""}`)
      .then(async (r) => {
        const d = (await r.json()) as LinkDatabase & { error?: string };
        if (!r.ok || !d.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
        return d;
      })
      .then((d) => setDb(d))
      .catch((e: unknown) => {
        setFailed(true);
        setErrMsg((e as Error).message);
      })
      .finally(() => {
        if (refresh) setBusy(false);
      });
  }, []);

  React.useEffect(() => {
    load(false);
  }, [load]);

  const runSearch = React.useCallback((text: string) => {
    const t = text.trim();
    if (t.length < 2) {
      setResults(null);
      setSearchFailed(false);
      setSearchedFor("");
      return;
    }

    const my = ++searchReqRef.current;
    setSearching(true);
    setSearchFailed(false);
    fetch(`/api/code-links?q=${encodeURIComponent(t)}`)
      .then((r) => r.json())
      .then((d: LinkSearchResult) => {
        if (searchReqRef.current !== my) return;
        if (d && d.ok) {
          setResults(d);
          setSearchedFor(t);
        } else {
          setResults(null);
          setSearchFailed(true);
        }
      })
      .catch(() => {
        if (searchReqRef.current !== my) return;
        setResults(null);
        setSearchFailed(true);
      })
      .finally(() => {
        if (searchReqRef.current === my) setSearching(false);
      });
  }, []);

  React.useEffect(() => {
    if (q.trim().length < 2) {
      setResults(null);
      setSearchFailed(false);
      setSearchedFor("");
      return;
    }
    const id = setTimeout(() => runSearch(q), 500);
    return () => clearTimeout(id);
  }, [q, runSearch]);

  if (failed) {
    return (
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <Link2 className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Code links — this app&apos;s own source map
        </h3>
        <p className="mb-2 flex items-center gap-2 text-12 text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          Could not read the code map{errMsg ? ` — ${errMsg}` : ""}. Nothing was changed.
        </p>
        <button
          type="button"
          onClick={() => load(false)}
          className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
        >
          <RefreshCw className="h-4 w-4" aria-hidden /> RETRY
        </button>
      </section>
    );
  }

  if (!db) {
    return (
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <Link2 className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Code links — this app&apos;s own source map
        </h3>
        <p className="flex items-center gap-2 py-4 font-mono text-13 text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> reading this app&apos;s source files… (the first scan takes a few seconds)
        </p>
      </section>
    );
  }

  const st = db.stats;
  const coveredFiles = st.coverageDirect + st.coverageReached;
  const shownHubs = db.hubs.slice(0, 15);
  const shownSymbols = results ? results.symbols.slice(0, 25) : [];
  const shownFiles = results ? results.files.slice(0, 15) : [];

  return (
    <>
      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <Link2 className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Code links — this app&apos;s own source map
        </h3>
        <p className="mb-2 text-xs leading-relaxed text-term-muted">
          A live map of the app&apos;s <span className="font-medium text-term-fg">own source code</span> (the program files this terminal is
          built from — plus the prisma seed script), read straight from this machine — no internet, no AI tokens. It answers four questions:{" "}
          <span className="font-medium text-term-fg">where every function lives</span> (its home file),{" "}
          <span className="font-medium text-term-fg">which files use it</span>,{" "}
          <span className="font-medium text-term-fg">where the SAME code was copied into more than one file</span> — the classic bug
          factory: a future change lands in some copies and the others silently keep the old behaviour — and{" "}
          <span className="font-medium text-term-fg">which parts of the app no test ever runs</span>. Plain words: a{" "}
          <span className="font-medium text-term-fg">function</span> is one named job inside the program; an{" "}
          <span className="font-medium text-term-fg">import</span> is one file using another file&apos;s work.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => load(true)}
            className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} RE-SCAN CODE
          </button>
          <p className="font-mono text-12 text-term-faint">
            API: /api/code-links · map generated at {fmtIst(st.generatedAt)} · scanned in {fmtInt(st.scanMs)}ms
          </p>
        </div>
      </section>

      <section aria-label="Code map stats">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-teal-600 dark:text-teal-400">{fmtInt(st.srcFiles)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">source files</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{fmtInt(st.testFiles)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">test files</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-teal-600 dark:text-teal-400">{fmtInt(st.functions)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">app functions found</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-violet-600 dark:text-violet-400">{fmtInt(st.internalEdges)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">import links</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-rose-600 dark:text-rose-400">{fmtInt(st.duplicateClusters)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">duplicate clusters</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{st.coveragePctFiles}%</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">test coverage (files)</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{st.coveragePctLoc}%</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">coverage (code lines)</p>
          </div>
          <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
            <p className="font-mono text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">{fmtInt(st.deadExports)}</p>
            <p className="text-12 uppercase tracking-wider text-term-faint">dead exports (truly dead)</p>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <FileSearch className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Find a function or file
        </h3>
        <form
          className="mb-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            runSearch(q);
          }}
        >
          <Input
            id="code-links-search"
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="search by name — results appear as you type"
            autoComplete="off"
            aria-label="Find a function or file in the code map"
            className="h-8 w-full max-w-md border-input bg-term-surface font-mono text-12"
          />
          <button
            type="submit"
            disabled={searching || q.trim().length < 2}
            className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
          >
            {searching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Search className="h-4 w-4" aria-hidden />} SEARCH
          </button>
        </form>
        <div aria-live="polite">
          {q.trim().length < 2 && !results && (
            <p className="text-13 leading-relaxed text-term-faint">
              type a function name (e.g. <span className="font-mono">runFieldCascade</span>) or a file path — at least 2 letters, results
              appear while you type. Kinds you will see: <span className="font-mono">function</span> /{" "}
              <span className="font-mono">async fn</span> (a named job; async = it waits for slow work like web fetches) ·{" "}
              <span className="font-mono">const</span> (a stored value) · <span className="font-mono">type</span> /{" "}
              <span className="font-mono">interface</span> (a shape description) · <span className="font-mono">class</span> (a bundle of
              related jobs).
            </p>
          )}
          {searching && (
            <p className="flex items-center gap-2 font-mono text-13 text-term-subtle">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> searching…
            </p>
          )}
          {searchFailed && (
            <p className="text-13 leading-relaxed text-rose-600 dark:text-rose-400">
              the search failed — press SEARCH again to retry
            </p>
          )}
          {results && !searching && !searchFailed && results.symbols.length === 0 && results.files.length === 0 && (
            <p className="text-13 leading-relaxed text-term-muted">
              nothing matches <span className="font-mono">&quot;{searchedFor}&quot;</span> — try a shorter or different spelling.
            </p>
          )}
          {results && shownSymbols.length > 0 && (
            <div className="mb-2">
              <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">
                Functions &amp; values matching &quot;{searchedFor}&quot; — click a row to see who uses it and how far a change spreads
                {results.symbols.length > 25 ? ` (top 25 of ${fmtInt(results.symbols.length)} shown)` : ""}
              </p>
              <div className="space-y-1">
                {shownSymbols.map((s) => (
                  <SymbolResultRow key={`${s.name}-${s.file}-${s.line}`} s={s} />
                ))}
              </div>
            </div>
          )}
          {results && shownFiles.length > 0 && (
            <div>
              <p className="mb-1 text-12 font-semibold uppercase tracking-wider text-term-faint">
                Files matching &quot;{searchedFor}&quot;
                {results.files.length > 15 ? ` (top 15 of ${fmtInt(results.files.length)} shown)` : ""}
              </p>
              <ul className="space-y-1">
                {shownFiles.map((f) => (
                  <FileResultRow key={f.path} f={f} />
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <details open className="rounded-lg border border-term-border bg-term-surface">
        <summary className="flex cursor-pointer select-none flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-md px-3 py-2 text-12 font-medium text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
          <span className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden />
            <span className="font-semibold uppercase tracking-wider">Most-shared functions — change carefully</span>
          </span>
          <span className="font-mono text-12 text-term-faint">top {fmtInt(shownHubs.length)}</span>
        </summary>
        <div className="border-t border-term-border/50 px-3 py-2">
          <p className="mb-2 text-13 leading-snug text-term-muted">
            These are the load-bearing parts of the app: many files import them, so one careless change spreads everywhere. Use{" "}
            <span className="font-medium text-term-fg">Find a function or file</span> above to see exactly which files.
          </p>
          {shownHubs.length === 0 ? (
            <p className="text-13 text-term-faint">no shared functions found</p>
          ) : (
            <div className="max-h-[40vh] space-y-1 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
              {shownHubs.map((h, i) => (
                <div key={`${h.name}-${h.file}-${h.line}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-term-inset/40 px-2 py-1">
                  <span className="font-mono text-12 font-bold text-term-faint">#{i + 1}</span>
                  <span className="text-12 font-semibold text-term-fg">{h.name}</span>
                  <KindTag kind={h.kind} />
                  <span className="font-mono text-12 text-term-faint">
                    {h.file}:{h.line}
                  </span>
                  <span className="ml-auto flex items-baseline gap-1">
                    <span className="font-mono text-14 font-bold tabular-nums text-violet-600 dark:text-violet-400">
                      {fmtInt(h.importerCount)}
                    </span>
                    <span className="text-12 text-term-faint">files import this</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>

      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <Copy className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden /> Same code in more than one file —{" "}
          {fmtInt(db.duplicates.length)} cluster{db.duplicates.length === 1 ? "" : "s"}
        </h3>
        <p className="mb-2 text-xs leading-relaxed text-term-muted">
          <span className="font-medium text-term-fg">The classic bug factory.</span> Each cluster below is the same code copied into
          more than one file (a &quot;copy&quot; = one of the identical or near-identical functions). Because they are separate copies,
          a future change lands in some of them and the others silently keep the old behaviour — the app then behaves differently
          depending on which screen you use. Cross-file clusters are shown first: they are the dangerous ones.
        </p>
        {db.duplicates.length === 0 ? (
          <p className="text-13 text-term-faint">no duplicate code found — nothing is copied twice.</p>
        ) : (
          <div className="space-y-2">
            {db.duplicates.map((c) => {
              const names = Array.from(new Set(c.copies.map((cp) => cp.name))).join(" / ");
              return (
                <details key={c.id} className="rounded-lg border border-term-border bg-term-surface">
                  <summary className="flex cursor-pointer select-none flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md px-3 py-2 text-12 font-medium text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
                    {c.match === "exact" ? (
                      <Tag cls="border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300">EXACT COPY</Tag>
                    ) : (
                      <Tag cls="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                        NEAR COPY ({Math.round(c.similarity * 100)}% same)
                      </Tag>
                    )}
                    <span className="text-12 font-semibold">{names}</span>
                    <span className="font-mono text-12 text-term-faint">
                      {plural(c.copies.length, "copy")} · ~{plural(c.locPerCopy, "line")} each
                    </span>
                    {c.crossFile && (
                      <Tag cls="border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300">DIFFERENT FILES</Tag>
                    )}
                  </summary>
                  <div className="space-y-2 border-t border-term-border/50 px-3 py-2">
                    <ul className="space-y-1">
                      {c.copies.map((cp) => (
                        <li key={`${cp.file}:${cp.line}`} className="font-mono text-12 leading-snug text-term-muted">
                          {cp.file}:{cp.line} — {cp.name}
                        </li>
                      ))}
                    </ul>
                    <pre className="line-clamp-3 whitespace-pre-wrap rounded-md bg-term-inset/40 p-2 font-mono text-12 leading-snug text-term-muted">
                      {c.preview}
                    </pre>
                    <p className="text-12 leading-snug text-amber-700 dark:text-amber-300">
                      Fix once in ONE shared file and import it everywhere — or a future change will land in some copies and the
                      others keep the old behaviour (the classic bug factory).
                    </p>
                  </div>
                </details>
              );
            })}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
          <FlaskConical className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> Which files no test reaches
        </h3>
        <p className="mb-2 text-xs leading-relaxed text-term-muted">
          <span className="font-semibold text-term-fg">
            {fmtInt(coveredFiles)} of {fmtInt(st.srcFiles)} source files
          </span>{" "}
          ({st.coveragePctLoc}% of code lines) are touched by some test file — the rest only work because they always worked. A{" "}
          <span className="font-medium text-term-fg">test</span> is an automatic check that runs a piece of code with known inputs and
          compares the answer; <span className="font-medium text-term-fg">reached by a test</span> means the test runs this file
          indirectly, through another file it imports.
        </p>
        {db.uncovered.length === 0 ? (
          <p className="text-13 text-emerald-600 dark:text-emerald-400">
            every source file is reached by some test — no blind spots.
          </p>
        ) : (
          <div className="max-h-[40vh] space-y-1 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
            {db.uncovered.map((u) => (
              <div key={u.path} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-term-inset/40 px-2 py-1">
                <span className="font-mono text-13 font-semibold text-term-fg">{u.path}</span>
                <Tag cls={KIND_TAG_CLS}>{FILE_KIND_LABELS[u.kind]}</Tag>
                <span className="font-mono text-12 text-term-faint">{plural(u.loc, "line")}</span>
                <span
                  className={`font-mono text-12 ${
                    u.dependents > 0 ? "font-semibold text-rose-600 dark:text-rose-400" : "text-term-faint"
                  }`}
                >
                  {plural(u.dependents, "file")} depend{u.dependents === 1 ? "s" : ""} on this
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-12 leading-snug text-term-faint">
          Files here have NO test file importing them, directly or through any depth. Tests can&apos;t prevent bugs in code they never
          run — and a file with many dependents and no test is the risky one.
        </p>
      </section>

      <details className="rounded-lg border border-term-border bg-term-surface">
        <summary className="flex cursor-pointer select-none flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-md px-3 py-2 text-12 font-medium text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
          <span className="flex items-center gap-2">
            <Ghost className="h-4 w-4 text-term-faint" aria-hidden />
            <span className="font-semibold uppercase tracking-wider">Dead export candidates</span>
          </span>
          <span className="font-mono text-12 text-term-faint">{fmtInt(st.deadExports)} found</span>
        </summary>
        <div className="border-t border-term-border/50 px-3 py-2">
          <p className="mb-2 text-13 leading-snug text-term-muted">
            Exported code that is truly dead: no file imports it AND nothing else in its own file uses it. Framework-called files
            (pages, routes), the standard component library and dynamically-loaded modules are never listed. Never auto-deleted —
            these are cleanup candidates. (<span className="font-medium text-term-fg">exported</span> = made available for other
            files to use.)
          </p>
          {db.orphans.length === 0 ? (
            <p className="text-13 text-term-faint">no dead exports found — everything exported is used.</p>
          ) : (
            <div className="max-h-[30vh] space-y-1 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
              {db.orphans.map((o) => (
                <div key={`${o.name}-${o.file}-${o.line}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-term-inset/40 px-2 py-1">
                  <span className="text-12 font-semibold text-term-fg">{o.name}</span>
                  <KindTag kind={o.kind} />
                  <span className="font-mono text-12 text-term-faint">
                    {o.file}:{o.line}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </>
  );
}
