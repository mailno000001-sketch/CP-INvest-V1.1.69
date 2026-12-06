import { NextResponse } from "next/server";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invalidateCache } from "@/lib/analytics-service";
import { adminGateOk } from "@/lib/admin-gate";
import { readBoundedBytes, readJsonBody } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { runtimeDbPath } from "@/lib/paths";
import { readBackupBytes, backupFileFor } from "@/lib/backup-service";

const AI_KEY_ROW = "aiApiKey";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface MergeSpec {
  table: string;

  conflict: string[];

  keepLiveId?: boolean;
}

const MERGE_ORDER: MergeSpec[] = [

  { table: "Company", conflict: ["ticker"], keepLiveId: true },
  { table: "FinancialYear", conflict: ["companyId", "fiscalYear"] },
  { table: "CompanyOrder", conflict: ["id"] },
  { table: "OrderBookYear", conflict: ["companyId", "year"] },

  { table: "LiveStock", conflict: ["ticker"], keepLiveId: true },
  { table: "ResearchResult", conflict: ["ticker"], keepLiveId: true },
  { table: "ResearchDay", conflict: ["dateKey"] },
  { table: "WatchlistItem", conflict: ["ticker"], keepLiveId: true },
  { table: "DeepResearchRow", conflict: ["ticker"] },
  { table: "Announcement", conflict: ["ticker", "dateKey", "category", "title"] },
  { table: "OrderWin", conflict: ["companyName", "dateKey", "title"] },
  { table: "SastTrade", conflict: ["companyName", "dateKey", "person", "type", "title"] },
  { table: "CorporateActionRow", conflict: ["companyName", "dateKey", "title"] },
  { table: "AlertEvent", conflict: ["key", "dateKey"] },
  { table: "ScoreSnapshotRow", conflict: ["ticker", "dateKey"] },

  { table: "ScoreChangelog", conflict: ["id"] },

  { table: "WeightLearnLog", conflict: ["id"] },
  { table: "IpoEvent", conflict: ["companyName", "listingDateKey"] },
  { table: "DataSourceFlag", conflict: ["entityKind", "entityKey", "sourceId"] },

  { table: "Portfolio", conflict: ["id"] },
  { table: "Holding", conflict: ["id"] },
  { table: "ThesisReview", conflict: ["id"] },
  { table: "AppSetting", conflict: ["key"] },
];

const FUND_CHILDREN: MergeSpec[] = [
  { table: "FundHolding", conflict: ["fundId", "stockName"] },
  { table: "FundNavPoint", conflict: ["fundId", "dateKey"] },

  { table: "FundStyleSnapshot", conflict: ["fundId", "asOfKey"] },
];

const EXPECTED_TABLES = ["Company", "FinancialYear", "ResearchResult", "StockPricePoint", "MutualFund"];

const CHUNK = 500;

const MAX_PARAMS_PER_STMT = 900;

const TX_OPTS = { timeout: 120_000, maxWait: 60_000 } as const;

function param(v: unknown): number | string | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number" || typeof v === "string") return v;
  if (typeof v === "bigint") return Number(v);
  return String(v);
}

function quoteIdent(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

function columnsOfDb(syncDb: DatabaseSync, table: string): string[] {
  return (syncDb.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all() as unknown as Array<{ name: string }>).map((c) => c.name);
}

async function liveColumnsOf(table: string): Promise<string[]> {
  const rows = await db.$queryRawUnsafe<Array<{ name: string }>>(
    `PRAGMA table_info(${quoteIdent(table)})`,
  );
  return (rows ?? []).map((c) => c.name);
}

async function liveTableCount(table: string): Promise<number> {
  const rows = await db.$queryRawUnsafe<Array<{ n: number | bigint }>>(
    `SELECT COUNT(*) AS n FROM ${quoteIdent(table)}`,
  );
  return Number(rows?.[0]?.n ?? 0);
}

async function liveUniqueIndexes(table: string): Promise<string[][]> {
  const list = await db.$queryRawUnsafe<Array<{ name: string; unique: number | bigint; origin: string }>>(
    `PRAGMA index_list(${quoteIdent(table)})`,
  );
  const out: string[][] = [];
  for (const idx of list ?? []) {
    if (!idx || Number(idx.unique) !== 1) continue;
    const idxCols = await db.$queryRawUnsafe<Array<{ name: string | null }>>(
      `PRAGMA index_info(${quoteIdent(idx.name)})`,
    );
    const cols = (idxCols ?? []).map((c) => c.name).filter((c): c is string => c !== null);
    if (cols.length) out.push(cols);
  }
  return out;
}

export async function POST(request: Request) {

  if (!adminGateOk(request.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) — nothing was changed" }, { status: 403 });
  }

  const livePath = runtimeDbPath();
  if (livePath === null || !existsSync(livePath)) {
    return NextResponse.json(
      {
        ok: false,
        error: `the live database could not be resolved from DATABASE_URL (${livePath ?? "not a SQLite file: URL"}) — nothing was changed`,
      },
      { status: 400 },
    );
  }

  let tmpDir: string | null = null;

  let up: InstanceType<typeof DatabaseSync> | null = null;
  try {
    tmpDir = await mkdtemp(join(tmpdir(), "cp-restore-"));
    const uploadPath = join(tmpDir, "upload.db");

    let buf: Buffer;
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    if (contentType.includes("application/json")) {
      const parsed = await readJsonBody<{ file?: string }>(request, { fallback: {} });
      if (!parsed.ok) return NextResponse.json({ ok: false, error: "unreadable JSON body" }, { status: 400 });
      const name = parsed.body.file;
      if (typeof name !== "string" || name.length === 0) {
        return NextResponse.json(
          { ok: false, error: 'send {"file": "<backup name>"} as JSON, or the raw .db file as the body' },
          { status: 400 },
        );
      }
      const bytes = await readBackupBytes(name);
      if (bytes == null) {
        return NextResponse.json({ ok: false, error: `no valid saved backup named "${name}" — nothing was changed` }, { status: 404 });
      }
      const sidecarFile = (await backupFileFor(name)) + ".sha256";
      if (existsSync(sidecarFile)) {
        try {
          const expected = readFileSync(sidecarFile, "utf-8").trim().split(/\s+/)[0]?.toLowerCase();
          const actual = createHash("sha256").update(bytes).digest("hex");
          if (expected != null && expected.length === 64 && expected !== actual) {
            throw new Error(`the backup failed its sha256 check (sidecar says ${expected.slice(0, 8)}…, file hashes to ${actual.slice(0, 8)}…) — the snapshot was modified after it was written; nothing was changed`);
          }
        } catch (e) {
          if (e instanceof Error && e.message.includes("sha256 check")) throw e;
        }
      }
      buf = bytes;
    } else {
      const bounded = await readBoundedBytes(request, { maxBytes: 512 * 1024 * 1024 });
      if (!bounded.ok) {
        return NextResponse.json({ ok: false, error: bounded.error }, { status: 413 });
      }
      buf = bounded.body;
    }

    if (buf.length < 4096) throw new Error("the uploaded file is too small to be a database — nothing was changed");
    if (buf.subarray(0, 15).toString("latin1") !== "SQLite format 3") {
      throw new Error("the uploaded file is not a SQLite database (missing the file signature) — nothing was changed");
    }
    await writeFile(uploadPath, buf);

    const upDb = new DatabaseSync(uploadPath, { readOnly: true });
    up = upDb;
    const integ = upDb.prepare("PRAGMA integrity_check").get() as { integrity_check: string } | undefined;
    if ((integ?.integrity_check ?? "fail") !== "ok") {
      throw new Error("the uploaded file failed its integrity check — it is damaged; nothing was changed");
    }
    const upTables = new Set(
      (upDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>).map((r) => r.name),
    );
    for (const t of EXPECTED_TABLES) {
      if (!upTables.has(t)) {
        throw new Error(`the uploaded file has no "${t}" table — it does not look like a CP INvest backup; nothing was changed`);
      }
    }

    const result: Record<string, { processed: number; added: number; refreshed: number; skippedColumns?: string[] }> = {};

    const mergeTable = async (spec: MergeSpec, rowFilter?: (row: Record<string, unknown>) => Record<string, unknown> | null) => {
      const liveCols = await liveColumnsOf(spec.table);
      const backupCols = columnsOfDb(upDb, spec.table);
      const cols = liveCols.filter((c) => backupCols.includes(c));
      if (cols.length === 0) {
        result[spec.table] = { processed: 0, added: 0, refreshed: 0, skippedColumns: backupCols.filter((c) => !liveCols.includes(c)) };
        return;
      }
      const before = await liveTableCount(spec.table);
      const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((v) => b.includes(v));
      const clauses: string[] = [];
      for (const idxCols of await liveUniqueIndexes(spec.table)) {
        const isPrimary = sameSet(idxCols, spec.conflict);

        const setCols = cols.filter((c) => !idxCols.includes(c) && (c !== "id" || spec.conflict.includes("id")));
        if (setCols.length === 0) {
          if (isPrimary) continue;
          clauses.push(`ON CONFLICT(${idxCols.map(quoteIdent).join(", ")}) DO NOTHING`);
          continue;
        }
        if (!isPrimary && clauses.length === 0) continue;
        clauses.push(
          `ON CONFLICT(${idxCols.map(quoteIdent).join(", ")}) DO UPDATE SET ${setCols.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(", ")}`,
        );
      }
      const conflictTail = clauses.length ? ` ${clauses.join(" ")}` : "";
      const rows = (upDb.prepare(`SELECT ${cols.map(quoteIdent).join(", ")} FROM ${quoteIdent(spec.table)}`).all() as Array<Record<string, unknown>>)
        .map((r) => (rowFilter ? rowFilter(r) : r))
        .filter((r) => r !== null);
      let processed = 0;
      try {
        for (let start = 0; start < rows.length; start += CHUNK) {
          const chunkRows = rows.slice(start, start + CHUNK);
          await db.$transaction(async (tx) => {
            try {
              await tx.$executeRawUnsafe("PRAGMA defer_foreign_keys = true");
            } catch {
            }
            const rowsPerStmt = Math.max(1, Math.floor(MAX_PARAMS_PER_STMT / cols.length));
            for (let s = 0; s < chunkRows.length; s += rowsPerStmt) {
              const stmtRows = chunkRows.slice(s, s + rowsPerStmt);
              const placeholders = stmtRows.map(() => `(${cols.map(() => "?").join(", ")})`).join(", ");
              const sql = `INSERT INTO ${quoteIdent(spec.table)} (${cols.map(quoteIdent).join(", ")}) VALUES ${placeholders}${conflictTail}`;
              const values: Array<number | string | null> = [];
              for (const row of stmtRows) for (const c of cols) values.push(param(row[c]));
              await tx.$executeRawUnsafe(sql, ...values);
            }
          }, TX_OPTS);
          processed += chunkRows.length;
        }
      } catch (e) {
        throw new Error(`${spec.table} merge failed: ${(e as Error).message} — that transaction was rolled back; earlier tables stay restored`);
      }
      const after = await liveTableCount(spec.table);
      const added = Math.max(0, after - before);
      const droppedCols = backupCols.filter((c) => !liveCols.includes(c));
      result[spec.table] = { processed, added, refreshed: processed - added, ...(droppedCols.length ? { skippedColumns: droppedCols } : {}) };
    };

    await mergeTable(MERGE_ORDER[0]);
    const companyMap = new Map<string, string>();
    {
      const liveIds = new Map<string, string>();
      const liveRows = await db.$queryRawUnsafe<Array<{ id: string; ticker: string }>>("SELECT id, ticker FROM Company");
      for (const r of liveRows ?? []) liveIds.set(r.ticker, r.id);
      for (const r of upDb.prepare("SELECT id, ticker FROM Company").all() as Array<{ id: string; ticker: string }>) {
        const liveId = liveIds.get(r.ticker);
        if (liveId && liveId !== r.id) companyMap.set(r.id, liveId);
      }
    }

    const remapCompany = (row: Record<string, unknown>) => ({ ...row, companyId: companyMap.get(String(row.companyId)) ?? row.companyId });
    for (const spec of MERGE_ORDER.slice(1)) {
      if (spec.table === "FinancialYear" || spec.table === "OrderBookYear" || spec.table === "CompanyOrder") {
        await mergeTable(spec, remapCompany);
      } else if (spec.table === "AppSetting") {
        await mergeTable(spec, (row) => (row.key === AI_KEY_ROW ? null : row));
      } else {
        await mergeTable(spec);
      }
    }

    const fundMap = new Map<string, string>();
    {
      const liveByAmfi = new Map<string, string>();
      const liveByName = new Map<string, string>();
      const liveRows = await db.$queryRawUnsafe<Array<{ id: string; amfiCode: string | null; schemeName: string }>>(
        "SELECT id, amfiCode, schemeName FROM MutualFund",
      );
      for (const r of liveRows ?? []) {
        if (r.amfiCode) liveByAmfi.set(r.amfiCode, r.id);
        liveByName.set(r.schemeName, r.id);
      }
      const liveCols = await liveColumnsOf("MutualFund");
      const backupCols = columnsOfDb(upDb, "MutualFund");
      const cols = liveCols.filter((c) => backupCols.includes(c));
      const before = await liveTableCount("MutualFund");
      let processed = 0;
      const backupFunds = upDb.prepare(`SELECT ${cols.map(quoteIdent).join(", ")} FROM MutualFund`).all() as Array<Record<string, unknown>>;
      try {
        for (let start = 0; start < backupFunds.length; start += CHUNK) {
          const chunkFunds = backupFunds.slice(start, start + CHUNK);
          await db.$transaction(async (tx) => {
            try {
              await tx.$executeRawUnsafe("PRAGMA defer_foreign_keys = true");
            } catch {
            }
            for (const f of chunkFunds) {
              const backupId = String(f.id);
              const amfi = f.amfiCode != null ? String(f.amfiCode) : null;
              const name = String(f.schemeName ?? "");
              const targetId = (amfi ? liveByAmfi.get(amfi) : undefined) ?? liveByName.get(name);
              if (targetId) {
                fundMap.set(backupId, targetId);
                const setCols = cols.filter((c) => c !== "id");
                if (setCols.length > 0) {
                  const sql = `UPDATE MutualFund SET ${setCols.map((c) => `${quoteIdent(c)} = ?`).join(", ")} WHERE id = ?`;
                  await tx.$executeRawUnsafe(sql, ...setCols.map((c) => param(f[c])), targetId);
                }
              } else {
                fundMap.set(backupId, backupId);
                const placeholders = `(${cols.map(() => "?").join(", ")})`;
                await tx.$executeRawUnsafe(
                  `INSERT INTO MutualFund (${cols.map(quoteIdent).join(", ")}) VALUES ${placeholders}`,
                  ...cols.map((c) => param(f[c])),
                );
                if (amfi) liveByAmfi.set(amfi, backupId);
                liveByName.set(name, backupId);
              }
              processed++;
            }
          }, TX_OPTS);
        }
      } catch (e) {
        throw new Error(`MutualFund merge failed: ${(e as Error).message} — rolled back; earlier tables stay restored`);
      }
      const after = await liveTableCount("MutualFund");
      const added = Math.max(0, after - before);
      result["MutualFund"] = { processed, added, refreshed: processed - added };
    }
    const remapFund = (row: Record<string, unknown>) => ({ ...row, fundId: fundMap.get(String(row.fundId)) ?? row.fundId });
    for (const spec of FUND_CHILDREN) {
      await mergeTable(spec, remapFund);
    }

    await mergeTable({ table: "StockPricePoint", conflict: ["ticker", "dateKey"] });

    const liveIntegRows = await db.$queryRawUnsafe<Array<{ integrity_check: string }>>("PRAGMA integrity_check");
    const liveInteg = liveIntegRows?.[0]?.integrity_check ?? "unknown";
    upDb.close();
    up = null;

    invalidateCache();

    const totals = Object.values(result).reduce(
      (acc, r) => ({ processed: acc.processed + r.processed, added: acc.added + r.added, refreshed: acc.refreshed + r.refreshed }),
      { processed: 0, added: 0, refreshed: 0 },
    );
    console.log(`[restore] backup imported: ${totals.processed} rows processed · ${totals.added} added · ${totals.refreshed} refreshed · integrity ${liveInteg}`);

    return NextResponse.json({
      ok: true,
      message: `Restore complete — ${totals.added.toLocaleString()} rows added, ${totals.refreshed.toLocaleString()} refreshed, nothing deleted. The live database passed its integrity check.`,
      totals,
      tables: result,
      liveIntegrity: liveInteg,
    });
  } catch (error) {
    console.error("[restore] failed:", (error as Error).message);
    return NextResponse.json({ ok: false, error: `${(error as Error).message.slice(0, 200)}` }, { status: 400 });
  } finally {

    if (up) {
      try {
        up.close();
      } catch {
      }
    }
    if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
