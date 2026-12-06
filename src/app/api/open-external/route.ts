import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import { readJsonBody } from "@/lib/api-helpers";
import { appendAppLog } from "@/lib/app-log";

export const dynamic = "force-dynamic";


const MAX_URL = 2000;

const SPAWN_GRACE_MS = 1200;

interface LaunchOutcome {
  ok: boolean;
  how: string;
  error?: string;
}

function launch(
  command: string,
  args: string[],
  label: string,
  url: string,
): Promise<LaunchOutcome> {
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (outcome: LaunchOutcome) => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimeout(timer);
      if (!outcome.ok) {
        appendAppLog("open-external", `browser launch failed via ${label} for ${url}: ${outcome.error ?? "unknown error"}`);
      }
      resolve(outcome);
    };
    let child;
    try {
      child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
    } catch (err) {
      finish({ ok: false, how: label, error: (err as Error).message.slice(0, 200) });
      return;
    }
    const onSpawnError = (err: Error) => finish({ ok: false, how: label, error: err.message.slice(0, 200) });
    child.once("error", onSpawnError);
    child.unref();
    timer = setTimeout(() => {
      child.removeListener("error", onSpawnError);
      finish({ ok: true, how: label });
    }, SPAWN_GRACE_MS);
    if (typeof timer.unref === "function") timer.unref();
  });
}

async function openOnWindows(url: string): Promise<LaunchOutcome> {
  const attempts: Array<{ command: string; args: string[]; label: string }> = [
    { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url], label: "rundll32 url.dll,FileProtocolHandler (default browser)" },
    { command: "explorer.exe", args: [url], label: "explorer.exe (default browser)" },
    { command: "cmd.exe", args: ["/c", "start", "", url], label: "cmd /c start (default browser)" },
  ];
  let last: LaunchOutcome = { ok: false, how: "no attempt made" };
  for (const a of attempts) {
    last = await launch(a.command, a.args, a.label, url);
    if (last.ok) return last;
  }
  return last;
}

async function openOnUnixLike(url: string): Promise<LaunchOutcome> {
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  return launch(opener, [url], `${opener} (default browser)`, url);
}

function isBlockedHost(hostname: string): boolean {
  let h = hostname.toLowerCase();
  while (h.endsWith(".")) h = h.slice(0, -1);
  if (h === "localhost" || h.endsWith(".localhost") || h === "0.0.0.0") return true;
  const bare = h.startsWith("[") && h.endsWith("]") ? h.slice(1, -1) : h;
  if (bare.includes(":")) return true;
  if (/^0x[0-9a-f]+$/i.test(bare)) return true;
  if (/^[0-9.]+$/.test(bare)) {
    const parts = bare.split(".");
    if (parts.length !== 4) return true;
    const octets: number[] = [];
    for (const p of parts) {
      if (p.length > 1 && p.startsWith("0")) return true;
      if (!/^\d{1,3}$/.test(p)) return true;
      const n = Number(p);
      if (n > 255) return true;
      octets.push(n);
    }
    const a = octets[0] ?? -1;
    const b = octets[1] ?? -1;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (/^[0-9a-f]{7,}$/i.test(bare)) {
    const asHex = Number.parseInt(bare, 16);
    if (Number.isFinite(asHex) && asHex >= 0x01000000) return true;
  }
  return false;
}

function safeExternalUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string") return { ok: false, error: "url is required" };
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL) return { ok: false, error: "url is empty or too long" };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "the url is not a valid absolute link" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: `refused scheme "${parsed.protocol}" — only http/https links can be opened` };
  }
  if (isBlockedHost(parsed.hostname)) {
    return { ok: false, error: "refusing to open a loopback/private/link-local address in the browser (this app IS the local network server)" };
  }
  return { ok: true, url: parsed.toString() };
}

function openInDefaultBrowser(url: string): Promise<LaunchOutcome> {
  const clean = url.replace(/["<>|]/g, (c) => encodeURIComponent(c));
  if (process.platform === "win32") {
    return openOnWindows(clean);
  }
  return openOnUnixLike(clean);
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ url?: unknown }>(request, { fallback: {} });
    if (!parsed.ok) {
      return NextResponse.json({ ok: false, error: "unreadable body" }, { status: 400 });
    }
    const check = safeExternalUrl(parsed.body.url);
    if (!check.ok) {
      return NextResponse.json({ ok: false, error: check.error, url: null }, { status: 400 });
    }
    const opened = await openInDefaultBrowser(check.url);
    appendAppLog(
      "open-external",
      opened.ok ? `opened ${check.url} via ${opened.how}` : `could not open ${check.url}: ${opened.error ?? "unknown error"}`,
    );
    if (!opened.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: `could not launch the browser on this machine (${opened.error ?? "spawn failed"}) — copy the link and open it yourself`,
          url: check.url,
        },
        { status: 500 },
      );
    }
    return NextResponse.json({ ok: true, url: check.url, how: opened.how });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
