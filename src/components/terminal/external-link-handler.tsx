"use client";

import * as React from "react";
import { toast } from "sonner";


type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): TauriInvoke | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { __TAURI_INTERNALS__?: { invoke?: TauriInvoke } };
  const invoke = w.__TAURI_INTERNALS__?.invoke;
  return typeof invoke === "function" ? invoke.bind(w.__TAURI_INTERNALS__) : null;
}

function isDesktopShell(): boolean {
  return tauriInvoke() != null;
}

function shortUrl(url: string): string {
  return url.length > 80 ? `${url.slice(0, 77)}…` : url;
}

async function openViaTauriShell(url: string): Promise<boolean> {
  const invoke = tauriInvoke();
  if (!invoke) return false;
  try {
    await invoke("plugin:shell|open", { path: url });
    return true;
  } catch {
    return false;
  }
}

async function openViaServerRoute(url: string): Promise<boolean> {
  try {
    const res = await fetch("/api/open-external", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data?.ok === true;
  } catch {
    return false;
  }
}

export function ExternalLinkHandler() {
  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.("a") as HTMLAnchorElement | null;
      if (!anchor || anchor.dataset.externalHandled === "1") return;
      let href: string | null = null;
      try {
        href = anchor.getAttribute("href");
      } catch {
        return;
      }
      if (!href || href.startsWith("#")) return;

      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }

      if (!isDesktopShell()) return;

      const isHttp = url.protocol === "http:" || url.protocol === "https:";
      const wantsNewWindow = anchor.target === "_blank" || anchor.target === "blank";
      const isExternal = url.origin !== window.location.origin;

      if (!isHttp) {
        event.preventDefault();
        event.stopPropagation();
        toast.info("This kind of link cannot open inside the app", {
          description: `${url.protocol} links are blocked in the desktop terminal — copy the address and open it in the right program if you need it.`,
          duration: 8_000,
        });
        return;
      }
      if (!isExternal && !wantsNewWindow) return;

      event.preventDefault();
      event.stopPropagation();
      anchor.dataset.externalHandled = "1";
      const original = url.toString();

      void (async () => {
        const viaShell = await openViaTauriShell(original);
        if (viaShell) {
          delete anchor.dataset.externalHandled;
          toast.success("Opened in your browser", { description: shortUrl(original) });
          return;
        }
        const viaServer = await openViaServerRoute(original);
        delete anchor.dataset.externalHandled;
        if (viaServer) {
          toast.success("Opened in your browser", { description: shortUrl(original) });
        } else {
          toast.error("Could not open the link", {
            description: `The browser launch failed — copy it and open it yourself: ${original}`,
            duration: 12_000,
          });
        }
      })();
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
    };
  }, []);
  return null;
}
