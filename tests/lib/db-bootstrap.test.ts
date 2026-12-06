import { describe, expect, test, beforeEach, afterAll } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { Database } from "bun:sqlite";

const {
  ensureDatabaseFile,
  resolveSqliteFilePath,
  resetDbBootstrapCache,
  defaultTemplatePath,
  schemaPushEnv,
} = (await import(
  require.resolve("@/lib/db-bootstrap") + "?iso=db-bootstrap-test-real"
)) as typeof import("../../src/lib/db-bootstrap");

const TMP = fs.mkdtempSync(path.join(import.meta.dir, ".db-bootstrap-tmp-"));
const realEnv = process.env.DATABASE_URL;

beforeEach(() => {
  resetDbBootstrapCache();
});

afterAll(() => {
  if (realEnv === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = realEnv;
  fs.rmSync(TMP, { recursive: true, force: true });
});

describe("resolveSqliteFilePath — engine-matching path resolution", () => {
  test("a relative file: URL resolves against the prisma schema directory (the engine's verified rule)", () => {

    process.env.DATABASE_URL = "file:../db/custom.db";
    expect(resolveSqliteFilePath()).toBe(path.resolve(process.cwd(), "prisma", "../db/custom.db"));
  });

  test("a relative file:db/… URL lands under the schema dir (never the project root)", () => {
    process.env.DATABASE_URL = "file:db/custom.db";
    expect(resolveSqliteFilePath()).toBe(path.resolve(process.cwd(), "prisma", "db/custom.db"));
  });

  test("falls back to cwd when no prisma/ dir sits next to it (standalone bundle)", () => {
    const here = process.cwd();
    try {
      process.chdir(TMP);
      process.env.DATABASE_URL = "file:db/custom.db";
      expect(resolveSqliteFilePath()).toBe(path.resolve(TMP, "db/custom.db"));
    } finally {
      process.chdir(here);
    }
  });

  test("an absolute file: URL is honoured as-is", () => {
    process.env.DATABASE_URL = "file:/abs/path/custom.db";
    expect(resolveSqliteFilePath()).toBe(path.resolve("/abs/path/custom.db"));
  });

  test("query parameters are ignored (connection_limit etc.)", () => {
    process.env.DATABASE_URL = "file:db/custom.db?connection_limit=1&socket_timeout=5";
    expect(resolveSqliteFilePath()).toBe(path.resolve(process.cwd(), "prisma", "db/custom.db"));
  });

  test("URL-encoded characters decode (Windows folder names with spaces)", () => {
    process.env.DATABASE_URL = "file:CP%20INvest%20V1.0.1/db/custom.db";
    expect(resolveSqliteFilePath()).toBe(path.resolve(process.cwd(), "prisma", "CP INvest V1.0.1/db/custom.db"));
  });

  test("non-SQLite URLs return null (postgres etc. — never bootstrapped)", () => {
    expect(resolveSqliteFilePath("postgresql://user:pw@host:5432/db")).toBeNull();
    expect(resolveSqliteFilePath("")).toBeNull();
    expect(resolveSqliteFilePath("file:")).toBeNull();
  });
});

describe("ensureDatabaseFile — the missing-database bootstrap", () => {
  const templateCopy = path.join(TMP, "template.db");

  test("a MISSING database file is created from the schema template, then left alone", () => {

    fs.copyFileSync(defaultTemplatePath(), templateCopy);

    const dbPath = path.join(TMP, "fresh", "custom.db");
    process.env.DATABASE_URL = `file:${dbPath}`;
    expect(fs.existsSync(dbPath)).toBe(false);

    const r1 = ensureDatabaseFile(templateCopy);
    expect(r1.created).toBe(true);
    expect(fs.existsSync(r1.dbPath!)).toBe(true);
    expect(r1.note).toContain("schema-only");

    const header = fs.readFileSync(dbPath).subarray(0, 16).toString("latin1");
    expect(header.startsWith("SQLite format 3")).toBe(true);

    const before = fs.statSync(dbPath).mtimeMs;
    resetDbBootstrapCache();
    const r2 = ensureDatabaseFile(templateCopy);
    expect(r2.created).toBe(false);
    expect(r2.note).toBe("database file present");
    expect(fs.statSync(dbPath).mtimeMs).toBe(before);
  });

  test("STALE -wal/-shm sidecars are removed with the fresh file (no old-data resurrection)", () => {
    const dbPath = path.join(TMP, "stale-sidecars", "custom.db");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });

    fs.writeFileSync(`${dbPath}-wal`, "stale write-ahead log from the OLD database");
    fs.writeFileSync(`${dbPath}-shm`, "stale shared-memory index from the OLD database");
    process.env.DATABASE_URL = `file:${dbPath}`;

    const r = ensureDatabaseFile(templateCopy);
    expect(r.created).toBe(true);

    expect(fs.existsSync(dbPath)).toBe(true);

    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false);
    expect(fs.existsSync(`${dbPath}-shm`)).toBe(false);
  });

  test("an EXISTING database file is never touched", () => {
    const dbPath = path.join(TMP, "existing", "custom.db");
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    fs.writeFileSync(dbPath, "sentinel-do-not-overwrite");
    process.env.DATABASE_URL = `file:${dbPath}`;

    const r = ensureDatabaseFile(path.join(TMP, "template.db"));
    expect(r.created).toBe(false);
    expect(r.note).toBe("database file present");
    expect(fs.readFileSync(dbPath, "utf8")).toBe("sentinel-do-not-overwrite");
  });

  test("a non-SQLite DATABASE_URL is skipped with an honest note", () => {
    process.env.DATABASE_URL = "postgresql://user:pw@host:5432/db";
    const r = ensureDatabaseFile();
    expect(r.created).toBe(false);
    expect(r.dbPath).toBeNull();
    expect(r.note).toContain("skipped");
  });

  test("a missing template + a FAILING schema push is reported honestly — never fatal, never created", () => {
    const dbPath = path.join(TMP, "no-template", "custom.db");
    process.env.DATABASE_URL = `file:${dbPath}`;
    const r = ensureDatabaseFile(path.join(TMP, "definitely-absent.db"), () => ({
      ok: false,
      note: "injected failure — pins the honest branch without a spawn",
    }));
    expect(r.created).toBe(false);
    expect(fs.existsSync(dbPath)).toBe(false);
    expect(r.note).toContain("MISSING");
    expect(r.note).toContain("db:push");
  });

  test("a missing template + the REAL schema push = the release-zip first-run (database created)", () => {

    const dbPath = path.join(TMP, "zip-first-run", "custom.db");
    process.env.DATABASE_URL = `file:${dbPath}`;
    expect(fs.existsSync(dbPath)).toBe(false);

    const r = ensureDatabaseFile(path.join(TMP, "definitely-absent.db"));
    expect(r.created).toBe(true);
    expect(r.dbPath).toBe(dbPath);
    expect(fs.existsSync(dbPath)).toBe(true);
    expect(r.note).toContain("via the local prisma CLI");

    const header = fs.readFileSync(dbPath).subarray(0, 16).toString("latin1");
    expect(header.startsWith("SQLite format 3")).toBe(true);
  }, 20_000);
});

describe("schemaPushEnv — the schema-push subprocess environment", () => {
  test("pins the ABSOLUTE database location as the file: URL", () => {
    const env = schemaPushEnv("/opt/CP INvest/db/custom.db", { NODE_ENV: "test", DATABASE_URL: "file:../db/custom.db", OTHER: "keep" });
    expect(env.DATABASE_URL).toBe("file:/opt/CP INvest/db/custom.db");
    expect(env.OTHER).toBe("keep");
  });

  test("is pure — never mutates the real process.env", () => {
    process.env.DATABASE_URL = "file:../db/custom.db";
    const before = process.env.DATABASE_URL;
    const env = schemaPushEnv(path.join(TMP, "fresh", "custom.db"));
    expect(env.DATABASE_URL).toBe(`file:${(path.join(TMP, "fresh", "custom.db"))}`);
    expect(process.env.DATABASE_URL).toBe(before);
  });

  test("Windows-style backslash paths become forward slashes in the URL", () => {
    const env = schemaPushEnv("C:\\Users\\Owner\\db\\custom.db", { NODE_ENV: "test" });
    expect(env.DATABASE_URL).toBe("file:C:/Users/Owner/db/custom.db");
  });
});

describe("the repo's schema template (db/schema-template.db)", () => {
  test("exists in the repository and is a real SQLite file", () => {
    const t = defaultTemplatePath();
    expect(fs.existsSync(t)).toBe(true);
    expect(fs.readFileSync(t).subarray(0, 16).toString("latin1").startsWith("SQLite format 3")).toBe(true);
  });

  test("contains the SAME table set as prisma/schema.prisma declares (schema/template sync)", () => {

    const schema = fs.readFileSync(path.resolve(import.meta.dir, "../../prisma/schema.prisma"), "utf8");
    const schemaTables = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]);
    expect(schemaTables.length).toBeGreaterThan(40);

    const sqlite = new Database(defaultTemplatePath(), { readonly: true });
    const row = sqlite
      .query("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma_%'")
      .get() as { n: number };
    sqlite.close();
    expect(row.n).toBe(schemaTables.length);
  });
});
