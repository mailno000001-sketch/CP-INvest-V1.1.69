import { NextResponse } from "next/server";
import {
  backupFileFor,
  backupLocationStatus,
  createBackup,
  deleteBackup,
  isBackupName,
  listBackups,
  setBackupLocation,
} from "@/lib/backup-service";
import { adminGateOk } from "@/lib/admin-gate";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function listPayload() {
  const { dir, backups, lastBackupAt, locations } = await listBackups();
  const status = await backupLocationStatus();
  return NextResponse.json({
    ok: true,
    dir,
    backups,
    lastBackupAt,
    locations,
    configured: status.configured,
    defaultDir: status.default,
    lastBackupDir: status.lastBackupDir,
    keep: 10,
    note:
      status.configured != null
        ? "backups are saved to YOUR chosen location — restore resolves names through the last backup's location first, then the configured and built-in folders"
        : "backups default to the app-data folder (set your own location below) — restore resolves names through the last backup's location first",
  });
}

export async function GET(request: Request) {
  try {
    return await getImpl(request);
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message.slice(0, 200) }, { status: 500 });
  }
}

async function getImpl(request: Request) {
  if (!adminGateOk(request.headers)) {
    return NextResponse.json(
      { ok: false, error: "admin token required (x-admin-token) — a database snapshot is sensitive, nothing was changed" },
      { status: 403 },
    );
  }
  const params = new URL(request.url).searchParams;
  const file = params.get("file");
  if (params.get("download") === "1") {
    if (!isBackupName(file)) {
      return NextResponse.json({ ok: false, error: "file parameter must name a saved backup" }, { status: 400 });
    }
    const path = await backupFileFor(file);
    if (!path) {
      return NextResponse.json({ ok: false, error: "no backup with that name exists" }, { status: 404 });
    }
    const buf = await readFile(path).catch(() => null);
    if (!buf) return NextResponse.json({ ok: false, error: "the backup file could not be read" }, { status: 500 });
    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": "application/x-sqlite3",
        "Content-Disposition": `attachment; filename="${file}"`,
        "Content-Length": String(statSync(path).size),
        "Cache-Control": "no-store",
      },
    });
  }
  return listPayload();
}

export async function POST(request: Request) {
  try {
    return await postImpl(request);
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message.slice(0, 200) }, { status: 500 });
  }
}

async function postImpl(request: Request) {
  if (!adminGateOk(request.headers)) {
    return NextResponse.json(
      { ok: false, error: "admin token required (x-admin-token) — a database snapshot is sensitive, nothing was changed" },
      { status: 403 },
    );
  }
  const parsed = await readJsonBody<{ dir?: string | null }>(request, { fallback: {} });
  if (!parsed.ok) return jsonBodyErrorResponse(parsed);
  const body = parsed.body;
  const res = await createBackup(typeof body.dir === "string" ? body.dir : null);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 500 });
  const { dir, backups, lastBackupAt, locations } = await listBackups();
  return NextResponse.json({ ...res, dir, backups, lastBackupAt, locations });
}

export async function PUT(request: Request) {
  try {
    return await putImpl(request);
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message.slice(0, 200) }, { status: 500 });
  }
}

async function putImpl(request: Request) {
  if (!adminGateOk(request.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token)" }, { status: 403 });
  }
  const parsed = await readJsonBody<{ dir?: string | null }>(request, { fallback: {} });
  if (!parsed.ok) return jsonBodyErrorResponse(parsed);
  const body = parsed.body;
  const res = await setBackupLocation(body.dir ?? null);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 400 });
  const { dir, backups, lastBackupAt, locations } = await listBackups();
  return NextResponse.json({ ...res, dir, backups, lastBackupAt, locations });
}

export async function DELETE(request: Request) {
  try {
    return await deleteImpl(request);
  } catch (error) {
    return NextResponse.json({ ok: false, error: (error as Error).message.slice(0, 200) }, { status: 500 });
  }
}

async function deleteImpl(request: Request) {
  if (!adminGateOk(request.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token)" }, { status: 403 });
  }
  const file = new URL(request.url).searchParams.get("file");
  if (!isBackupName(file)) {
    return NextResponse.json({ ok: false, error: "file parameter must name a saved backup" }, { status: 400 });
  }
  const res = await deleteBackup(file);
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 404 });
  const { dir, backups, lastBackupAt, locations } = await listBackups();
  return NextResponse.json({ ok: true, dir, backups, lastBackupAt, locations });
}
