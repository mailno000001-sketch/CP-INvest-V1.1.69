"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtDataBytes } from "@/lib/format";
import { Settings, KeyRound, Loader2, CheckCircle2, XCircle, Eye, EyeOff, RefreshCw, Sparkles, Database, Download, Upload, History, LineChart, Wrench, CircleDot, Globe, Trash2, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { CodeLinksPanel } from "./code-links-panel";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PROVIDER_PRESETS, broadcastChange } from "./settings-dialog-helpers";
import type { SettingsPayload, VerificationStatsLite, SelfHealPayload, HealPassLite, RebuildPayload, DataDeleteStatusLite, DataFetchAllStatusLite } from "./settings-dialog-types";
import { ProviderKeyGuide, AutoFetchSection, ReplayTourSection, WebsitesTab, HealthTab, ImproveTab, MaintenanceTab } from "./settings-dialog-sections";

const isFail = (m: string) => /fail|error|invalid|cannot|could not/i.test(m);

export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = React.useState<SettingsPayload | null>(null);
  const [loading, setLoading] = React.useState(false);

  const [loadFailed, setLoadFailed] = React.useState(false);

  const [baseUrl, setBaseUrl] = React.useState("");
  const [apiKey, setApiKey] = React.useState("");
  const [model, setModel] = React.useState("");
  const [presetId, setPresetId] = React.useState("");
  const [showKey, setShowKey] = React.useState(false);
  const [keyBusy, setKeyBusy] = React.useState<"save" | "clear" | "test" | null>(null);
  const [keyMsg, setKeyMsg] = React.useState<string | null>(null);
  const [keyDeleteArmed, setKeyDeleteArmed] = React.useState(false);
  const [keyDeleteText, setKeyDeleteText] = React.useState("");

  const [audit, setAudit] = React.useState<{ allPass: boolean; passed: number; formulas: number; enginesAudited?: number; verdict: string } | null>(null);

  const [improve, setImprove] = React.useState<{
    score: number; verdict: string; open: number; autoApplied: number; dismissed: number;
    lastPass: { ranAt: string; reason: string; suggestionsOpen: number; suggestionsNew: number; autoApplied: number; areaSummaries: Array<{ area: string; note: string }> } | null;
    suggestions: Array<{ id: string; area: string; title: string; detail: string; impact: string; effort: string; status: string; updatedAt: string }>;
    dismissedRows?: Array<{ id: string; area: string; title: string; detail: string; impact: string; effort: string; status: string; updatedAt: string }>;
    scheduled: { armed: boolean; intervalMinutes: number; nextRunAt: string | null };
    passRunning?: boolean;
  } | null>(null);
  const [improveBusy, setImproveBusy] = React.useState(false);
  const [improveMsg, setImproveMsg] = React.useState<string | null>(null);
  const [showDismissed, setShowDismissed] = React.useState(false);

  const [verification, setVerification] = React.useState<VerificationStatsLite | null>(null);

  const [priceStatus, setPriceStatus] = React.useState<{
    totalPoints: number;
    backfilledPoints: number;
    tickersReadyForRisk: number;
    benchmarkPoints: number;
  } | null>(null);
  const [deepStatus, setDeepStatus] = React.useState<{
    companiesWithFinancials: number;
    companiesWithoutFinancials: number;
    companiesWithDeepFill: number;
    deepFilledYears: number;
    oldestFyYear: number | null;
    avgYearsPerCompany: number | null;
    capYears: number;
    minFyYear: number;
  } | null>(null);
  const [priceBusy, setPriceBusy] = React.useState(false);
  const [deepBusy, setDeepBusy] = React.useState(false);
  const [navBusy, setNavBusy] = React.useState(false);
  const [navStatus, setNavStatus] = React.useState<{
    totalFunds: number;
    fundsWithAmfiCode: number;
    fundsWithHistory: number;
    fundsDeep: number;
    totalPoints: number;
    backfilledPoints: number;
  } | null>(null);
  const [depthMsg, setDepthMsg] = React.useState<string | null>(null);

  const [heal, setHeal] = React.useState<SelfHealPayload | null>(null);
  const [healFailed, setHealFailed] = React.useState(false);
  const [healBusy, setHealBusy] = React.useState(false);
  const [healMsg, setHealMsg] = React.useState<string | null>(null);
  const [rebuild, setRebuild] = React.useState<RebuildPayload["status"] | null>(null);
  const [rebuildMsg, setRebuildMsg] = React.useState<string | null>(null);
  const [rebuildArmed, setRebuildArmed] = React.useState(false);

  React.useEffect(() => {
    if (!open) setRebuildArmed(false);
  }, [open]);

  const [deleteAll, setDeleteAll] = React.useState<DataDeleteStatusLite | null>(null);
  const [fetchAll, setFetchAll] = React.useState<DataFetchAllStatusLite | null>(null);
  const [deleteArmed, setDeleteArmed] = React.useState(false);
  const [fetchArmed, setFetchArmed] = React.useState(false);
  const [dataMsg, setDataMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      setDeleteArmed(false);
      setFetchArmed(false);
    }
  }, [open]);
  const dataActionsRef = React.useRef<{ deleteAll: DataDeleteStatusLite | null; fetchAll: DataFetchAllStatusLite | null }>({ deleteAll: null, fetchAll: null });
  React.useEffect(() => {
    dataActionsRef.current = { deleteAll, fetchAll };
  }, [deleteAll, fetchAll]);
  const loadDataActions = React.useCallback(() => {
    let alive = true;
    fetch("/api/data-actions")
      .then((r) => r.json())
      .then((d: { ok?: boolean; deleteAll?: DataDeleteStatusLite; fetchAll?: DataFetchAllStatusLite }) => {
        if (!alive) return;
        if (d.ok) {
          setDeleteAll(d.deleteAll ?? null);
          setFetchAll(d.fetchAll ?? null);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  React.useEffect(() => {
    if (open) return loadDataActions();
  }, [open, loadDataActions]);

  React.useEffect(() => {
    if (!open) return;
    if (fetchAll?.status !== "running" && deleteAll?.status !== "running") return;
    const t = setInterval(() => {

      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      loadDataActions();
    }, 5000);
    return () => clearInterval(t);
  }, [open, fetchAll?.status, deleteAll?.status, loadDataActions]);

  React.useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {

      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      fetch("/api/settings")
        .then((r) => r.json())
        .then((j: SettingsPayload) => {
          if (j && !j.error) setData(j);
        })
        .catch(() => undefined);
    }, 30_000);
    return () => clearInterval(t);
  }, [open]);


  const healRef = React.useRef<SelfHealPayload | null>(null);

  React.useEffect(() => {
    healRef.current = heal;
  }, [heal]);

  const loadHeal = React.useCallback(() => {

    let alive = true;
    fetch("/api/self-heal")
      .then((r) => r.json())
      .then((d: SelfHealPayload) => {
        if (!alive) return;
        if (d.ok) {
          setHeal(d);
          setHealFailed(false);
        } else if (healRef.current === null) {
          setHealFailed(true);
        }
      })
      .catch(() => {
        if (alive && healRef.current === null) setHealFailed(true);
      });
    fetch("/api/rebuild")
      .then((r) => r.json())
      .then((d: RebuildPayload) => {
        if (alive) setRebuild(d.ok ? d.status : null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  React.useEffect(() => {
    if (open) return loadHeal();
  }, [open, loadHeal]);

  React.useEffect(() => {
    if (!open) return;
    if (rebuild?.status !== "running" && !healBusy) return;
    const t = setInterval(() => {

      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      loadHeal();
    }, 5000);
    return () => clearInterval(t);
  }, [open, rebuild?.status, healBusy, loadHeal]);

  const runHeal = React.useCallback(async () => {
    setHealBusy(true);
    setHealMsg(null);
    try {
      const res = await fetch("/api/self-heal", { method: "POST" });
      const d = (await res.json()) as { ok?: boolean; error?: string; busy?: boolean; result?: HealPassLite };
      if (!res.ok || !d.ok || !d.result) throw new Error(d.error ?? `HTTP ${res.status}`);
      const r = d.result;
      setHealMsg(
        (d.busy ? "A heal pass was already running — its outcome is shown (your click rode along). " : "") +
          `Heal pass done: score ${r.scoreBefore} → ${r.scoreAfter} · ${r.found} new problem(s) · ${r.fixed} fixed · ${r.openAfter} still open (every later pass keeps repairing them).`,
      );
      loadHeal();
    } catch (e) {
      setHealMsg(`Heal pass failed — ${(e as Error).message}`);
    } finally {
      setHealBusy(false);
    }
  }, [loadHeal]);

  const runRebuild = React.useCallback(async () => {
    setRebuildArmed(false);
    setRebuildMsg(
      "Rebuild starting — NO automatic backup is taken (manual backups live in Settings → Data → Back up data). Every fetched row is deleted right now and re-fetched fresh under the current verification rules; deep research is NOT triggered. Watch the stage list below.",
    );
    try {
      const res = await fetch("/api/rebuild", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "WIPE-AND-REFETCH" }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string; status?: RebuildPayload["status"] };
      if (!res.ok || !d.ok || !d.status) throw new Error(d.error ?? `HTTP ${res.status}`);
      setRebuild(d.status);
    } catch (e) {
      setRebuildMsg(`Rebuild failed to start — ${(e as Error).message}. Nothing was changed.`);
    }
  }, []);

  const runDeleteAll = React.useCallback(async () => {
    setDeleteArmed(false);
    setDataMsg(
      "Deleting every fetched row — no backup is taken (manual backups live above). Nothing will re-fetch afterwards: auto-fetch switches OFF and stays off until you press FETCH ALL DATA or re-enable it yourself.",
    );
    try {
      const res = await fetch("/api/data-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete-all", confirm: "DELETE-ALL-DATA" }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string; deleteAll?: DataDeleteStatusLite };
      if (!res.ok || !d.ok || !d.deleteAll) throw new Error(d.error ?? `HTTP ${res.status}`);
      setDeleteAll(d.deleteAll);
      loadDataActions();
    } catch (e) {
      setDataMsg(`Delete failed to start — ${(e as Error).message}. Nothing was changed.`);
    }
  }, [loadDataActions]);

  const runFetchAll = React.useCallback(async () => {
    setFetchArmed(false);
    setDataMsg(
      "Fetch-all starting — every engine runs in the background (universe, funds, fundamentals deep sweep, histories, announcements, orders, insider, corporate actions, IPO, mutual-fund deep sweep, AI deep research for your list, the daily master pass, self-heal). The app stays usable; watch the stage list below.",
    );
    try {
      const res = await fetch("/api/data-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "fetch-all" }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string; fetchAll?: DataFetchAllStatusLite };
      if (!res.ok || !d.ok || !d.fetchAll) throw new Error(d.error ?? `HTTP ${res.status}`);
      setFetchAll(d.fetchAll);
      loadDataActions();
    } catch (e) {
      setDataMsg(`Fetch-all failed to start — ${(e as Error).message}. Nothing was changed.`);
    }
  }, [loadDataActions]);

  const loadDepth = React.useCallback(() => {
    fetch("/api/live/price-history")
      .then((r) => r.json())
      .then((d) => setPriceStatus(d.status ?? null))
      .catch(() => setPriceStatus(null));
    fetch("/api/live/deep-history")
      .then((r) => r.json())
      .then((d) => setDeepStatus(d.status ?? null))
      .catch(() => setDeepStatus(null));
    fetch("/api/mutual-funds/nav-backfill")
      .then((r) => r.json())
      .then((d) => setNavStatus(d.status ?? null))
      .catch(() => setNavStatus(null));
  }, []);

  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const [restoring, setRestoring] = React.useState(false);
  const [restoreMsg, setRestoreMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  const runRestore = React.useCallback(async (file: File) => {
    setRestoring(true);
    setRestoreMsg(null);
    try {
      const res = await fetch("/api/backup/restore", { method: "POST", body: file });
      const d = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        totals?: { processed: number; added: number; refreshed: number };
      };
      if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setRestoreMsg({
        ok: true,
        text: `${d.message} (${d.totals ? `${d.totals.processed.toLocaleString("en-IN")} rows checked` : ""})`,
      });
      loadDepth();
      void fetch("/api/settings").then((r) => r.json()).then((j: SettingsPayload) => setData(j)).catch(() => {});
    } catch (e) {
      setRestoreMsg({ ok: false, text: `Restore failed — ${(e as Error).message}. Nothing was changed; the live database is safe.` });
    } finally {
      setRestoring(false);
    }
  }, [loadDepth]);

  React.useEffect(() => {
    if (open) loadDepth();
  }, [open, loadDepth]);

  const [backups, setBackups] = React.useState<Array<{ name: string; bytes: number; createdAt: string; dir?: string }> | null>(null);
  const [backupLocation, setBackupLocation] = React.useState<{ configured: string | null; defaultDir: string | null; resolved: string | null; lastBackupDir: string | null } | null>(null);
  const [backupDirInput, setBackupDirInput] = React.useState("");
  const [settingLocation, setSettingLocation] = React.useState(false);
  const [backingUp, setBackingUp] = React.useState(false);
  const [restoringName, setRestoringName] = React.useState<string | null>(null);
  const [deletingName, setDeletingName] = React.useState<string | null>(null);
  const [backupMsg, setBackupMsg] = React.useState<string | null>(null);

  const loadBackups = React.useCallback(() => {
    fetch("/api/backup")
      .then((r) => r.json())
      .then(
        (d: {
          ok?: boolean;
          backups?: Array<{ name: string; bytes: number; createdAt: string; dir?: string }>;
          configured?: string | null;
          defaultDir?: string | null;
          dir?: string | null;
          lastBackupDir?: string | null;
        }) => {
          setBackups(d && d.ok && Array.isArray(d.backups) ? d.backups : []);
          if (d && d.ok) {
            setBackupLocation({ configured: d.configured ?? null, defaultDir: d.defaultDir ?? null, resolved: d.dir ?? null, lastBackupDir: d.lastBackupDir ?? null });
          }
        },
      )
      .catch(() => setBackups([]));
  }, []);

  React.useEffect(() => {
    if (open) loadBackups();
  }, [open, loadBackups]);

  const applyBackupLocation = React.useCallback(async (dir: string | null) => {
    setSettingLocation(true);
    setBackupMsg(null);
    try {
      const res = await fetch("/api/backup", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dir == null ? {} : { dir }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string; note?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setBackupMsg(d.note ?? "Backup location updated.");
      setBackupDirInput("");
      loadBackups();
    } catch (e) {
      setBackupMsg(`Set location failed — ${(e as Error).message}. Nothing was changed.`);
    } finally {
      setSettingLocation(false);
    }
  }, [loadBackups]);

  const runBackup = React.useCallback(async () => {
    setBackingUp(true);
    setBackupMsg(null);
    try {
      const res = await fetch("/api/backup", { method: "POST" });
      const d = (await res.json()) as { ok?: boolean; error?: string; note?: string; rows?: string };
      if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setBackupMsg(`${d.note ?? "Backup saved."}${d.rows ? ` Rows: ${d.rows}` : ""}`);
      loadBackups();
    } catch (e) {
      setBackupMsg(`Backup failed — ${(e as Error).message}. Nothing was changed; the live database is safe.`);
    } finally {
      setBackingUp(false);
    }
  }, [loadBackups]);

  const runRestoreSaved = React.useCallback(async (name: string) => {
    setRestoringName(name);
    setRestoreMsg(null);
    setBackupMsg(null);
    try {
      const res = await fetch("/api/backup/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file: name }),
      });
      const d = (await res.json()) as { ok?: boolean; message?: string; error?: string; totals?: { processed: number } };
      if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
      setRestoreMsg({
        ok: true,
        text: `${d.message} (restored from the saved snapshot ${name})`,
      });
      void fetch("/api/settings")
        .then((r) => r.json())
        .then((j: SettingsPayload) => {
          if (j && !j.error) setData(j);
        })
        .catch(() => {});
    } catch (e) {
      setRestoreMsg({ ok: false, text: `Restore failed — ${(e as Error).message}. Nothing was changed; the live database is safe.` });
    } finally {
      setRestoringName(null);
    }
  }, []);

  const runDeleteBackup = React.useCallback(
    async (name: string) => {
      setDeletingName(name);
      setBackupMsg(null);
      try {
        const res = await fetch(`/api/backup?file=${encodeURIComponent(name)}`, { method: "DELETE" });
        const d = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || !d.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
        setBackupMsg(`Deleted the saved snapshot ${name} (the live database was never touched).`);
        loadBackups();
      } catch (e) {
        setBackupMsg(`Delete failed — ${(e as Error).message}.`);
      } finally {
        setDeletingName(null);
      }
    },
    [loadBackups],
  );

  const runPriceBackfill = () => {
    setPriceBusy(true);
    setDepthMsg("Backfilling real daily closes (watchlist + biggest companies)…");
    fetch("/api/live/price-history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 30 }) })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setPriceStatus(d.status ?? null);
          const res = d.result ?? { processed: 0, pointsWritten: 0 };
          setDepthMsg(`Price backfill done — ${res.processed} tickers · ${res.pointsWritten.toLocaleString("en-IN")} historical closes added (real exchange data, marked per point).`);
        } else setDepthMsg(d.error ?? "Price backfill failed — try again in a moment.");
      })
      .catch((e: unknown) => setDepthMsg(`Request failed — ${(e as Error).message}`))
      .finally(() => setPriceBusy(false));
  };

  const runDeepHistory = () => {
    setDeepBusy(true);
    setDepthMsg("Extending financial history (companies with missing years, biggest first)…");
    fetch("/api/live/deep-history", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ limit: 30 }) })
      .then((r) => r.json())
      .then((d) => {
        if (d.ok) {
          setDeepStatus(d.status ?? null);
          const res = d.result ?? { processed: 0, rowsInserted: 0 };
          setDepthMsg(`Deep-history batch done — ${res.processed} companies · ${res.rowsInserted} fiscal-year rows added (create-only; screener-imported years untouched).`);
        } else setDepthMsg(d.error ?? "Deep-history batch failed — try again in a moment.");
      })
      .catch((e: unknown) => setDepthMsg(`Request failed — ${(e as Error).message}`))
      .finally(() => setDeepBusy(false));
  };

  const load = React.useCallback(() => {
    setLoading(true);
    setLoadFailed(false);
    fetch("/api/settings")
      .then((r) => r.json())
      .then((d: SettingsPayload) => {
        if (d && d.error && !d.autoFetch) {
          setData(null);
          setLoadFailed(true);
          return;
        }
        setData(d);
        setLoadFailed(false);
        setBaseUrl(d.ai?.baseUrl ?? "");

        setModel(d.ai?.model ?? "");

        const active = PROVIDER_PRESETS.find((p) => p.id === d.ai?.provider?.id);
        setPresetId(active ? active.id : d.ai?.baseUrl ? "custom" : "");
      })
      .catch(() => {

        setLoadFailed(true);
      })
      .finally(() => setLoading(false));
  }, []);

  const finishedAction =
    deleteAll?.status === "done" || deleteAll?.status === "error"
      ? `d:${deleteAll?.finishedAt ?? ""}`
      : fetchAll?.status === "done" || fetchAll?.status === "error"
        ? `f:${fetchAll?.finishedAt ?? ""}`
        : "";
  React.useEffect(() => {
    if (!open || !finishedAction) return;
    load();
    loadDepth();
  }, [finishedAction]);

  const runNavBackfill = React.useCallback(async () => {
    setNavBusy(true);
    setDepthMsg(null);
    try {
      const res = await fetch("/api/mutual-funds/nav-backfill", { method: "POST" });
      const d = (await res.json()) as { ok?: boolean; error?: string; result?: { backfilled: number; skipped: number; pointsWritten: number; remainingFunds: number; errors: number } };
      if (!res.ok || !d.ok || !d.result) throw new Error(d.error ?? `HTTP ${res.status}`);
      const r = d.result;
      setDepthMsg(
        `Fund NAV history: ${r.backfilled} fund${r.backfilled === 1 ? "" : "s"} backfilled with ${r.pointsWritten.toLocaleString("en-IN")} real AMFI NAV points (${r.skipped} needed nothing${r.errors ? `, ${r.errors} failed` : ""}). ${r.remainingFunds.toLocaleString("en-IN")} funds still shallow — run again to continue.`,
      );
      fetch("/api/mutual-funds/nav-backfill")
        .then((r2) => r2.json())
        .then((j) => setNavStatus(j.status ?? null))
        .catch(() => {});
    } catch (e) {
      setDepthMsg(`NAV history backfill failed — ${(e as Error).message}. Tracked NAVs are safe.`);
    } finally {
      setNavBusy(false);
    }
  }, []);

  React.useEffect(() => {
    if (open && !data) load();
  }, [open, data, load]);

  React.useEffect(() => {
    if (!open) return;
    fetch("/api/math-audit")
      .then((r) => r.json())
      .then(setAudit)
      .catch(() => setAudit(null));
    fetch("/api/verification")
      .then((r) => r.json())
      .then((d: VerificationStatsLite) => setVerification(d.error ? null : d))
      .catch(() => setVerification(null));
    fetch("/api/app-improvement")
      .then((r) => r.json())
      .then((d) => setImprove(d.error ? null : d))
      .catch(() => setImprove(null));
  }, [open]);

  const runImprovementPass = React.useCallback(async () => {
    setImproveBusy(true);
    setImproveMsg(null);
    try {
      const res = await fetch("/api/app-improvement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run" }),
      });
      const d = (await res.json()) as { ok?: boolean; error?: string; pass?: { suggestionsNew: number; suggestionsOpen: number; autoApplied: number } };
      if (!res.ok || !d.ok || !d.pass) throw new Error(d.error ?? `HTTP ${res.status}`);
      setImproveMsg(
        `Improvement pass done: ${d.pass.suggestionsNew} new suggestion(s) · ${d.pass.suggestionsOpen} open · ${d.pass.autoApplied} auto-applied repair(s).`,
      );
      const s = await fetch("/api/app-improvement").then((r) => r.json());
      setImprove(s.error ? null : s);
    } catch (e) {
      setImproveMsg(`Improvement pass failed — ${(e as Error).message}`);
    } finally {
      setImproveBusy(false);
    }
  }, []);

  const dismissImprovement = React.useCallback(async (id: string) => {
    try {
      await fetch("/api/app-improvement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss", id }),
      });
      const s = await fetch("/api/app-improvement").then((r) => r.json());
      setImprove(s.error ? null : s);
    } catch {
    }
  }, []);

  const restoreImprovement = React.useCallback(async (id: string) => {
    try {
      const res = await fetch("/api/app-improvement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore", id }),
      });
      const d = (await res.json()) as { ok?: boolean; message?: string };
      setImproveMsg(d?.ok ? "Suggestion restored — it is back in the open list above." : (d?.message ?? "Could not restore that suggestion."));
      const s = await fetch("/api/app-improvement").then((r) => r.json());
      setImprove(s.error ? null : s);
    } catch {
      setImproveMsg("Could not reach the improvement engine — try again.");
    }
  }, []);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const p = PROVIDER_PRESETS.find((x) => x.id === id);
    if (!p) return;
    setBaseUrl(p.baseUrl);
    setModel(p.model);
    if (p.local) setKeyMsg("Local provider selected — no API key needed; paste any placeholder (e.g. 'local-key') when saving.");
    else setKeyMsg(null);
  };

  const post = (body: Record<string, unknown>, busyTag: "save" | "clear" | "test") => {
    setKeyBusy(busyTag);
    setKeyMsg(null);
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then((r) => r.json())
      .then((d: SettingsPayload) => {
        if (d.error) setKeyMsg(d.error);
        else {
          setData(d);
          if (d.saved) setKeyMsg(d.saved);
          if (d.test) setKeyMsg(d.test.note + (d.test.latencyMs ? ` (${d.test.latencyMs} ms)` : ""));
          setApiKey("");
          broadcastChange(d.autoFetch?.enabled);
        }
      })
      .catch((err: unknown) => setKeyMsg(`Request failed — ${(err as Error).message}`))
      .finally(() => setKeyBusy(null));
  };

  const toggleAuto = (next: boolean) => {
    fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoFetch: next }),
    })
      .then((r) => r.json())
      .then((d: SettingsPayload) => {
        if (d && !d.error && d.autoFetch) {
          setData(d);
          broadcastChange(typeof d.autoFetch?.enabled === "boolean" ? d.autoFetch.enabled : next);
        } else {
          broadcastChange(next);
        }
      })
      .catch(() => {});
  };

  const replayTour = () => {
    void fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "tour-clear" }),
    })
      .catch(() => {})
      .finally(() => {
        window.dispatchEvent(new CustomEvent("cc-tour-replay"));
      });
  };

  const st = data?.storage;
  const fmtInt = (n: number | undefined) => (n ?? 0).toLocaleString("en-IN");

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-5xl">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 pr-14 backdrop-blur lg:px-6">
            <DialogTitle className="flex items-center gap-2 text-15 font-semibold text-term-fg">
              <Settings className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              Settings
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 text-term-subtle">
              Everything about this app lives in these tabs. Click the ✕ at the top right to close.
            </DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="general" className="px-4 pb-6 pt-3 lg:px-6">
            <TabsList className="mb-3 grid h-auto w-full grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-7">
              <TabsTrigger value="general" className="h-10 text-13 font-semibold" title="AI key and automatic fetching">General</TabsTrigger>
              <TabsTrigger value="data" className="h-10 text-13 font-semibold" title="What is stored, backups, storage depth">Data</TabsTrigger>
              <TabsTrigger value="websites" className="h-10 text-13 font-semibold" title="The list of websites this app can read">Websites</TabsTrigger>
              <TabsTrigger value="codelinks" className="h-10 text-13 font-semibold" title="A map of the app's own building blocks">Code Links</TabsTrigger>
              <TabsTrigger value="health" className="h-10 text-13 font-semibold" title="Self-checks: are all formulas and engines healthy?">Health</TabsTrigger>
              <TabsTrigger value="improve" className="h-10 text-13 font-semibold text-violet-700 dark:text-violet-300" title="The app's own improvement ideas, with your dismissed list">Improve</TabsTrigger>
              <TabsTrigger value="maintenance" className="h-10 text-13 font-semibold text-amber-700 dark:text-amber-300" title="Delete and rebuild data (careful actions)">Maintenance</TabsTrigger>
            </TabsList>

            <TabsContent value="general" className="space-y-5">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <KeyRound className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> AI API key — powers deep research, sweeps and the English screener
              </h3>
              <p className="mb-3 text-13 leading-relaxed text-term-muted">
                Paste a key from <span className="font-medium text-term-fg">any</span> AI provider, pick a preset below, then
                press <span className="font-medium text-term-fg">Save key</span>. The key is stored only on this computer.
              </p>
              <details className="mb-3 rounded-md border border-term-border bg-term-wash/30 px-3 py-2">
                <summary className="cursor-pointer text-13 font-medium text-term-subtle outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm">Which providers work? (details + key links)</summary>
                <p className="mt-2 text-13 leading-relaxed text-term-muted">
                  Z.AI (GLM), OpenRouter, OpenAI, Groq, DeepSeek, Together, Mistral, Gemini, Claude — or your own local
                  Ollama / LM Studio (no key needed). Z.AI keys get built-in web search; other providers use the free
                  DuckDuckGo search fallback, so deep research works on every provider. The key is saved locally (masked
                  when shown) and never leaves this machine.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {PROVIDER_PRESETS.filter((p) => p.id !== "custom").map((p) => (
                    <a
                      key={p.id}
                      href={p.keyUrl ?? "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-term-border bg-term-surface px-2 font-mono text-11 text-term-muted transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                      title={p.keyUrl ?? undefined}
                    >
                      {p.label.split(" — ")[0]} <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  ))}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  Pick a provider above to see its step-by-step key guide.
                </p>
              </details>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="ai-provider" className="text-13 text-term-subtle">
                    Provider preset (fills URL + model)
                  </Label>
                  <select
                    id="ai-provider"
                    value={presetId}
                    onChange={(e) => applyPreset(e.target.value)}
                    aria-label="AI provider preset"
                    className="h-8 w-full rounded-md border border-input bg-term-surface px-2 font-mono text-12 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <option value="">— pick a provider —</option>
                    {PROVIDER_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ai-model" className="text-13 text-term-subtle">
                    Model (blank or “auto” → always the provider’s latest)
                  </Label>
                  <Input
                    id="ai-model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder="auto · or pin e.g. glm-4.6 / gpt-5.2-mini / qwen3:8b"
                    className="h-8 border-input bg-term-surface font-mono text-12"
                    autoComplete="off"
                  />
                  <p className="text-12 leading-relaxed text-term-faint">
                    Auto keeps every AI feature on the provider’s CURRENT model (re-checked every few hours — never a stale version). Type a specific model only to pin it.
                  </p>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ai-base-url" className="text-13 text-term-subtle">
                    Base URL (normalised on save)
                  </Label>
                  <Input
                    id="ai-base-url"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    placeholder="https://openrouter.ai/api/v1"
                    className="h-8 border-input bg-term-surface font-mono text-12"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="ai-api-key" className="text-13 text-term-subtle">
                    API key
                  </Label>
                  <div className="relative">
                    <Input
                      id="ai-api-key"
                      type={showKey ? "text" : "password"}
                      value={apiKey}
                      onChange={(e) => setApiKey(e.target.value)}
                      placeholder={data?.ai?.maskedKey ?? "paste your API key"}
                      className="h-8 border-input bg-term-surface pr-8 font-mono text-12"
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      aria-label={showKey ? "Hide the API key" : "Show the API key"}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md text-term-faint hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>
              <ProviderKeyGuide presetId={presetId} data={data} />
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={keyBusy !== null || apiKey.trim().length === 0}
                  onClick={() => post({ action: "save-ai", baseUrl: baseUrl.trim() || null, apiKey, model: model.trim() }, "save")}
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                >
                  {keyBusy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Save key
                </button>
                <button
                  type="button"
                  disabled={keyBusy !== null}
                  onClick={() => post({ action: "test-ai" }, "test")}
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 font-mono text-13 font-semibold text-term-muted transition-colors hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  {keyBusy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Test
                </button>
                {data?.ai?.savedInApp && !keyDeleteArmed && (
                  <button
                    type="button"
                    disabled={keyBusy !== null}
                    onClick={() => {
                      setKeyDeleteArmed(true);
                      setKeyDeleteText("");
                    }}
                    className="inline-flex h-8 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 font-mono text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
                    title="Deleting the saved key is a deliberate two-step process — the key never disappears on its own"
                  >
                    <XCircle className="h-4 w-4" /> Delete key…
                  </button>
                )}
                <span className="flex items-center gap-2 font-mono text-13 text-term-subtle">
                  {data == null
                    ? "AI credential status unknown"
                    : data?.ai?.configured
                      ? `active: ${data.ai.provider?.label ?? data.ai.source} · key ${data.ai.maskedKey}${
                          data.ai.provider?.webSearch === "duckduckgo" ? " · search: DuckDuckGo fallback" : " · search: native"
                        }${
                          data.ai.model ? ` · model: ${data.ai.model}` : " · model: auto (always latest)"
                        }${data.ai.modelLatest ? ` · latest discovered: ${data.ai.modelLatest}` : ""}`
                      : "no AI credentials found"}
                </span>
              </div>
              {keyDeleteArmed && (
                <div className="mt-2 rounded-md border border-rose-600/50 bg-rose-500/10 p-3">
                  <p className="text-13 font-semibold leading-relaxed text-rose-700 dark:text-rose-300">
                    Delete the saved API key permanently?
                  </p>
                  <p className="mt-1 text-12 leading-relaxed text-rose-700/90 dark:text-rose-300/90">
                    The key never disappears on its own — this is the only door, and it is deliberate. Every AI feature (deep research, sweeps, the English screener, the AI rulebook engines, the confirmation layer) goes dark until a new key is pasted. Type DELETE to unlock the removal.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <input
                      value={keyDeleteText}
                      onChange={(e) => setKeyDeleteText(e.target.value)}
                      placeholder="type DELETE"
                      aria-label="Type DELETE to confirm key removal"
                      autoComplete="off"
                      className="h-8 w-40 rounded-md border border-rose-500/40 bg-term-surface px-2 font-mono text-13 text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    />
                    <button
                      type="button"
                      disabled={keyBusy !== null || keyDeleteText.trim() !== "DELETE"}
                      onClick={() => {
                        post({ action: "clear-ai", confirm: "DELETE" }, "clear");
                        setKeyDeleteArmed(false);
                        setKeyDeleteText("");
                      }}
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-destructive bg-destructive px-3 font-mono text-13 font-semibold text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                    >
                      {keyBusy === "clear" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete the key forever
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setKeyDeleteArmed(false);
                        setKeyDeleteText("");
                      }}
                      className="inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:bg-term-surface focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      Keep the key
                    </button>
                  </div>
                </div>
              )}
              {data?.ai?.provider?.hint && !keyMsg && (
                <p className="mt-2 flex items-start gap-2 text-13 leading-relaxed text-term-faint">
                  <Sparkles className="mt-1 h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
                  {data.ai.provider.hint}
                </p>
              )}
              {keyMsg && (
                <p
                  role="status"
                  className={cn(
                    "mt-2 rounded-md border px-3 py-2 text-13 leading-relaxed",
                    isFail(keyMsg)
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {keyMsg}
                </p>
              )}
            </section>

            <AutoFetchSection data={data} loadFailed={loadFailed} loading={loading} toggleAuto={toggleAuto} />

            <ReplayTourSection replayTour={replayTour} />

            </TabsContent>

            <TabsContent value="data" className="space-y-5">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Local storage — everything persists
              </h3>
              <p className="mb-2 rounded-md border border-term-border bg-term-wash/40 px-3 py-2 text-xs leading-relaxed text-term-muted">
                History window: a rolling 12 years. Every fetcher stops at 12 years back (no rule, formula or strategy in the app needs more than 10 — 12 is the safety margin), and as new rows arrive, rows older than 12 years are pruned automatically. Nothing to choose, nothing to press.
              </p>
              <p className="mb-2 text-xs leading-relaxed text-term-muted">
                All data lives in one local SQLite file. Opening the app NEVER re-fetches — it reads this file
                instantly. Fetching happens only when an engine is scheduled (auto-fetch ON) or when YOU press a
                button. A fetched value that changed replaces only the changed fields (delta) and the engines
                recompute automatically.
              </p>
              {!st ? (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-3">
                  <p className="text-xs leading-relaxed text-amber-700 dark:text-amber-300">
                    {loadFailed
                      ? "Could not read the storage stats just now — the app was likely restarting. Your saved data is NOT lost: it lives in the local SQLite file and is read again on the next open."
                      : "Reading local storage stats…"}
                  </p>
                  {loadFailed && (
                    <button
                      type="button"
                      onClick={() => load()}
                      className="mt-2 inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:bg-term-surface focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      Retry reading stats
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {[
                      ["Companies", st.companies],
                      ["Live stocks", st.liveStocks],
                      ["Research rows", st.researchResults],
                      ["Mutual funds", st.mutualFunds],
                      ["NAV points", st.fundNavPoints],
                      ["Order wins", st.orderWins],
                      ["Announcements", st.announcements],
                      ["Deep dossiers", st.deepResearchRows],
                      ["IPO events", st.ipoEvents],
                    ].map(([label, v]) => (
                      <div key={label as string} className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                        <p className="text-13 uppercase tracking-wider text-term-faint">{label as string}</p>
                        <p className="font-mono text-13 font-semibold tabular-nums text-term-fg">{fmtInt(v as number | undefined)}</p>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 font-mono text-13 leading-snug text-term-faint">
                    {st.dbFile}
                    {st.lastResearchDay ? ` · last master pass ${st.lastResearchDay}` : ""}
                  </p>
                  <div className="mt-3 rounded-md border border-term-border bg-term-surface px-3 py-2">
                    <p className="text-13 uppercase tracking-wider text-term-faint">Backup location {backupLocation?.configured != null ? "(your choice)" : "(default)"}</p>
                    <p className="mt-1 break-all font-mono text-13 leading-snug text-term-fg">
                      {backupLocation?.resolved ?? "—"}
                      {backupLocation?.lastBackupDir != null && backupLocation.lastBackupDir !== backupLocation.resolved ? (
                        <span className="block text-term-faint">last backup saved to: {backupLocation.lastBackupDir}</span>
                      ) : null}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <input
                        value={backupDirInput}
                        onChange={(e) => setBackupDirInput(e.target.value)}
                        placeholder="D:\\CP INvest Backups"
                        aria-label="Default backup save location (absolute path)"
                        className="h-8 w-full max-w-md rounded-md border border-input bg-term-bg px-2 font-mono text-12 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      />
                      <button
                        type="button"
                        disabled={settingLocation || backupDirInput.trim().length === 0}
                        onClick={() => void applyBackupLocation(backupDirInput.trim())}
                        className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                        title="Set the folder every future backup is saved to — an absolute Windows path (e.g. D:\\CP INvest Backups); the folder is created if missing. Restore follows the last backup's location."
                      >
                        {settingLocation ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                        Set location
                      </button>
                      {backupLocation?.configured != null ? (
                        <button
                          type="button"
                          disabled={settingLocation}
                          onClick={() => void applyBackupLocation(null)}
                          className="inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-muted transition-colors hover:border-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                          title="Go back to the built-in backup folder (next to the database) — snapshots already saved elsewhere stay restorable."
                        >
                          Reset
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backingUp}
                      onClick={() => void runBackup()}
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                      title="Save a complete, integrity-checked copy of the entire database to the backup location shown above — it survives reinstalls and updates. It appears in the saved-backup list below for one-click restore."
                    >
                      {backingUp ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Download className="h-4 w-4" aria-hidden />}
                      {backingUp ? "Backing up…" : "Back up now"}
                    </button>
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={restoring}
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                      title="Pick a CP INvest backup (.db) file and merge everything it contains back into this database — cp-invest-backup-* snapshots and coffee-can-backup-* files from earlier versions both open; nothing stored here is ever deleted."
                    >
                      {restoring ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Upload className="h-4 w-4" aria-hidden />}
                      {restoring ? "Restoring…" : "Restore from backup"}
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept=".db,application/x-sqlite3"
                      className="hidden"
                      aria-label="Backup database file to import"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void runRestore(f);
                      }}
                    />
                  </div>
                  {backupMsg && (
                    <div
                      role="status"
                      className={cn(
                        "mt-2 rounded-md border px-3 py-2 font-mono text-13 leading-relaxed",
                        backupMsg.startsWith("Backup failed") || backupMsg.startsWith("Delete failed")
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200"
                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
                      )}
                    >
                      {backupMsg}
                    </div>
                  )}

                  {backups != null && (
                    <div className="mt-3 rounded-md border border-term-border bg-term-surface">
                      <div className="flex items-center justify-between gap-2 border-b border-term-border px-3 py-2">
                        <p className="font-mono text-12 font-semibold text-term-subtle">
                          Saved backups on this disk{" "}
                          <span className="font-normal text-term-faint">
                            (next to the database — they survive reinstalls and updates; newest first · the newest 10 are kept)
                          </span>
                        </p>
                        <p className="font-mono text-11 text-term-faint">{backups.length} file(s)</p>
                      </div>
                      {backups.length === 0 ? (
                        <p className="px-3 py-2 font-mono text-12 leading-relaxed text-term-faint">
                          No backups yet — press BACK UP NOW. On a new computer: install, open Settings → RESTORE FROM
                          BACKUP (or pick the file) — your full dataset returns without re-fetching.
                        </p>
                      ) : (
                        <ul className="max-h-44 overflow-y-auto">
                          {backups.map((b) => (
                            <li
                              key={b.name}
                              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-term-border/60 px-3 py-2 last:border-b-0"
                            >
                              <span className="min-w-0 flex-1 truncate font-mono text-12 text-term-subtle" title={b.name}>
                                {b.name}
                              </span>
                              <span className="font-mono text-11 tabular-nums text-term-faint">{fmtDataBytes(b.bytes)}</span>
                              <span className="font-mono text-11 text-term-faint">{new Date(b.createdAt).toLocaleString("en-IN")}</span>
                              <button
                                type="button"
                                disabled={restoringName != null}
                                onClick={() => void runRestoreSaved(b.name)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 font-mono text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                                title="Merge every row from this snapshot back into the live database — nothing already stored is ever deleted"
                              >
                                {restoringName === b.name ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Upload className="h-3 w-3" aria-hidden />}
                                {restoringName === b.name ? "Restoring…" : "Restore"}
                              </button>
                              <button
                                type="button"
                                disabled={deletingName != null}
                                onClick={() => void runDeleteBackup(b.name)}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-term-border px-2 font-mono text-12 font-medium text-term-faint transition-colors hover:border-rose-500/50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:hover:text-rose-300"
                                title="Delete this saved snapshot file (the live database is never touched)"
                              >
                                {deletingName === b.name ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Trash2 className="h-3 w-3" aria-hidden />}
                                {deletingName === b.name ? "Deleting…" : "Delete"}
                              </button>
                              <a
                                href={`/api/backup?download=1&file=${encodeURIComponent(b.name)}`}
                                className="inline-flex h-8 items-center gap-1 rounded-md border border-term-border px-2 font-mono text-12 font-medium text-term-faint transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                                title="Download this snapshot file (browser mode — in the installed app use RESTORE instead)"
                              >
                                <Download className="h-3 w-3" aria-hidden /> .db
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {restoreMsg && (
                    <div
                      role="status"
                      className={cn(
                        "mt-2 rounded-md border px-3 py-2 font-mono text-13 leading-relaxed",
                        restoreMsg.ok
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200",
                      )}
                    >
                      {restoreMsg.text}
                    </div>
                  )}
                  <p className="mt-2 text-13 leading-snug text-term-faint">
                    BACK UP NOW saves the whole data file to disk in one click (integrity-checked, AI key stripped from
                    the snapshot). RESTORE imports a backup back — from the saved list above or a file you pick: the
                    file is integrity-checked first, then every row is merged (added if missing, refreshed if present) —
                    <span className="font-semibold"> nothing already stored is ever deleted</span>. On a new
                    computer: install, open Settings, RESTORE — your full dataset returns without re-fetching.
                  </p>
                </>
              )}
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Wrench className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> Data management — delete everything / fetch everything
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                Two big controls, both manual: <span className="font-medium text-term-fg">Delete all data</span> wipes every fetched row and
                re-fetches <span className="font-medium text-term-fg">nothing</span> — auto-fetch is switched OFF and even the boot-time
                universe warmup stays off until you ask for data again. <span className="font-medium text-term-fg">Fetch all data</span> is one
                button for <span className="font-medium text-term-fg">everything</span>: stock universe, AMFI funds, the company-fundamentals
                deep sweep, price/NAV/annual histories, announcements, order tracker, insider, corporate actions, IPO, the mutual-fund deep
                sweep (ALL pending funds), AI deep research for your list, the daily master pass and a self-heal verification — it works
                whether auto-fetch is ON or OFF.
              </p>

              {dataMsg && (
                <p
                  role="status"
                  className={cn(
                    "mb-3 rounded-md border px-3 py-2 font-mono text-13 leading-relaxed",
                    isFail(dataMsg)
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {dataMsg}
                </p>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3">
                  <p className="flex items-center gap-2 text-xs font-medium text-term-fg">
                    <Trash2 className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden /> DELETE ALL DATA
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Deletes <span className="font-medium text-term-fg">every fetched market row</span> (companies, statements, funds, NAVs,
                    prices, research, orders, insider, corporate actions, IPOs, announcements) and compacts the database file so the space is
                    actually freed. <span className="font-medium text-term-fg">Nothing re-fetches automatically</span> — auto-fetch switches
                    OFF and the boot warmup stays gated until you press FETCH ALL DATA or re-enable auto-fetch. Kept: your watchlist,
                    portfolios, holdings, theses, AI key + settings, and the heal change log. No backup is taken (Back up data above is
                    manual — take one first if you want a safety copy).
                  </p>

                  {deleteAll && deleteAll.status !== "never" && (
                    <div className="mt-2 rounded-md border border-term-border bg-term-surface px-3 py-2">
                      {deleteAll.status === "running" ? (
                        <p className="flex items-center gap-2 font-mono text-13 text-amber-700 dark:text-amber-300">
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Deleting every fetched row…
                        </p>
                      ) : deleteAll.status === "error" ? (
                        <p className="font-mono text-13 leading-relaxed text-rose-700 dark:text-rose-300">
                          Delete failed — {deleteAll.error} (nothing more was changed; press DELETE ALL DATA again to restart the wipe)
                        </p>
                      ) : deleteAll.status === "interrupted" ? (
                        <p className="font-mono text-13 leading-relaxed text-amber-700 dark:text-amber-300">
                          Interrupted — the server stopped before the final compaction (the wipe itself commits stage by
                          stage, so the rows already deleted stay deleted). Press DELETE ALL DATA again to finish the
                          compaction, or FETCH ALL DATA to re-download.
                        </p>
                      ) : (
                        <>
                          <p className="font-mono text-13 font-semibold text-emerald-700 dark:text-emerald-300">
                            Last delete {deleteAll.finishedAt ? new Date(deleteAll.finishedAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" }) : ""} IST — done
                          </p>
                          <p className="mt-1 font-mono text-13 leading-snug text-term-faint">
                            {Object.entries(deleteAll.before ?? {})
                              .filter(([, v]) => v > 0)
                              .slice(0, 6)
                              .map(([k, v]) => `${k} ${v.toLocaleString("en-IN")}→0`)
                              .join(" · ") || "database was already empty"}
                          </p>
                          <p className="mt-1 font-mono text-13 leading-snug text-term-faint">
                            disk {fmtDataBytes(deleteAll.dbBytesBefore)} → {fmtDataBytes(deleteAll.dbBytesAfter ?? deleteAll.dbBytesBefore)}
                            {deleteAll.freedBytes != null && deleteAll.freedBytes > 0 ? ` (freed ${fmtDataBytes(deleteAll.freedBytes)})` : ""}
                            {deleteAll.vacuum === "failed"
                              ? " — compaction failed, space returns on the next successful one"
                              : deleteAll.vacuum === "pending"
                                ? " — compaction still running…"
                                : ""}
                          </p>
                          <p className="mt-1 font-mono text-13 leading-snug text-term-faint">
                            auto-fetch {deleteAll.autoFetchOff ? "OFF (nothing re-fetches)" : "STILL ON — switch it off in the AUTO-FETCH tab"} ·
                            nothing re-fetched
                          </p>
                        </>
                      )}
                    </div>
                  )}

                  {deleteAll?.status === "running" ? (
                    <p className="mt-2 font-mono text-13 text-amber-700 dark:text-amber-300">Wipe in progress — a moment…</p>
                  ) : deleteArmed ? (
                    <div className="mt-2 rounded-md border border-rose-600/50 bg-rose-500/10 p-3">
                      <p className="mb-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
                        This deletes EVERY fetched row right now — no backup, no re-fetch (auto-fetch goes OFF). The app keeps working and
                        shows empty views until you fetch again. Are you sure?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void runDeleteAll()}
                          className="inline-flex h-8 items-center gap-2 rounded-md border border-destructive bg-destructive px-3 font-mono text-13 font-semibold text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden /> Yes — delete all data
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteArmed(false)}
                          className="inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setDeleteArmed(true)}
                      disabled={fetchAll?.status === "running"}
                      className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 font-mono text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
                      title="Wipe every fetched row, free the disk space, and re-fetch nothing — auto-fetch switches OFF"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden /> Delete all data
                    </button>
                  )}
                </div>

                <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
                  <p className="flex items-center gap-2 text-xs font-medium text-term-fg">
                    <Globe className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> FETCH ALL DATA
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    One button, every fetch engine (deep sweep + deep research included): universe, AMFI funds, fundamentals, histories,
                    announcements, order tracker, insider, corporate actions, IPO, mutual-fund deep sweep (ALL pending), AI deep research for
                    your list, the daily master pass and a self-heal pass. Runs in the <span className="font-medium text-term-fg">background</span> —
                    the app stays usable; fundamentals import in batches for a few hours (AUTO-IMPORT chip shows live progress). The tracker
                    sweeps use web searches and deep research uses your AI key.
                  </p>

                  {fetchAll && fetchAll.status !== "never" && (
                    <div className="mt-2 overflow-hidden rounded-md border border-term-border">
                      <div className="flex items-center gap-2 border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                        <span>Fetch-all progress</span>
                        <span
                          className={cn(
                            "rounded-md px-2 py-1 text-12 font-semibold",
                            fetchAll.status === "running"
                              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : fetchAll.status === "done"
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                          )}
                        >
                          {fetchAll.status === "running" ? "RUNNING" : fetchAll.status === "done" ? "DONE" : fetchAll.status.toUpperCase()}
                        </span>
                        {fetchAll.status === "running" && <Loader2 className="ml-auto h-4 w-4 animate-spin text-amber-600" aria-hidden />}
                      </div>
                      <ul className="max-h-72 divide-y divide-term-border/60 overflow-y-auto">
                        {fetchAll.stages.map((s) => (
                          <li key={s.id} className="flex items-start gap-2 px-3 py-2">
                            {s.status === "done" ? (
                              <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                            ) : s.status === "running" ? (
                              <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin text-amber-600 dark:text-amber-400" aria-hidden />
                            ) : s.status === "error" ? (
                              <XCircle className="mt-1 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                            ) : (
                              <CircleDot className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                            )}
                            <div className="min-w-0">
                              <p className="text-13 font-semibold leading-snug text-term-fg">{s.label}</p>
                              <p className="text-13 leading-snug text-term-muted">{s.note ?? s.action}</p>
                            </div>
                          </li>
                        ))}
                      </ul>
                      {fetchAll.error && (
                        <p className="border-t border-term-border px-3 py-2 font-mono text-13 text-rose-700 dark:text-rose-300">{fetchAll.error}</p>
                      )}
                    </div>
                  )}

                  {fetchAll?.status === "running" ? (
                    <p className="mt-2 font-mono text-13 text-amber-700 dark:text-amber-300">
                      Fetch-all in progress — each stage finishes into the list above; the app stays usable while it runs.
                    </p>
                  ) : fetchArmed ? (
                    <div className="mt-2 rounded-md border border-teal-600/50 bg-teal-500/10 p-3">
                      <p className="mb-2 text-13 leading-relaxed text-teal-800 dark:text-teal-200">
                        This fetches EVERYTHING now — the tracker sweeps use web searches and the deep-research stage uses your AI key (it
                        needs one configured; without it that stage degrades honestly). Fundamentals then keep importing in background batches
                        for a few hours. Start?
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void runFetchAll()}
                          className="inline-flex h-8 items-center gap-2 rounded-md border border-primary bg-primary px-3 font-mono text-13 font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <Globe className="h-4 w-4" aria-hidden /> Yes — fetch all data
                        </button>
                        <button
                          type="button"
                          onClick={() => setFetchArmed(false)}
                          className="inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setFetchArmed(true)}
                      disabled={deleteAll?.status === "running"}
                      className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                      title="Fetch everything: universe, funds, fundamentals deep sweep, histories, announcements, orders, insider, corporate actions, IPO, MF deep sweep, AI deep research for your list, master pass, self-heal"
                    >
                      <Globe className="h-4 w-4" aria-hidden /> Fetch all data
                    </button>
                  )}
                </div>
              </div>
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <History className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Data depth & history
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                Two engines deepen the terminal's own data — both write REAL numbers from real sources (marked per
                point/row), never estimates. A background pilot also runs both in small batches automatically while
                auto-fetch is ON; these buttons run an immediate batch.
              </p>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-md border border-term-border bg-term-wash/40 p-3">
                  <p className="flex items-center gap-2 text-xs font-medium text-term-fg">
                    <LineChart className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Price history (risk engine)
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Backfills 5 YEARS of real daily closes + traded volumes per company so volatility, beta, Sharpe,
                    max drawdown, RSI, SMA/EMA and trend work immediately (30+ days needed) — and the same request
                    stores the company's real dividend history (every declared payout with ex-date and ₹/share),
                    filling any blank per-year dividend figures. The NIFTYBEES benchmark (for beta) is always
                    included.
                  </p>
                  {priceStatus && (
                    <p className="mt-2 font-mono text-13 leading-snug text-term-faint">
                      {priceStatus.totalPoints.toLocaleString("en-IN")} closes stored ·{" "}
                      {priceStatus.backfilledPoints.toLocaleString("en-IN")} backfilled ·{" "}
                      {priceStatus.tickersReadyForRisk.toLocaleString("en-IN")} tickers risk-ready · benchmark{" "}
                      {priceStatus.benchmarkPoints.toLocaleString("en-IN")} pts
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={priceBusy}
                    onClick={runPriceBackfill}
                    className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                  >
                    {priceBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Backfill prices
                  </button>
                </div>
                <div className="rounded-md border border-term-border bg-term-wash/40 p-3">
                  <p className="flex items-center gap-2 text-xs font-medium text-term-fg">
                    <History className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Deep financial history
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Extends statements where a deeper source serves years we don't have yet (create-only — imported
                    years are never overwritten). Companies with <span className="font-medium text-term-fg">no data
                    yet</span> get their first real statements from here; each company is then flagged with exactly
                    how many years of data it has. The fetch is capped at the 12-year history cap — the rules
                    actually read only the 10-year decade (the deepest lookback any whitelisted master uses:
                    Mukherjea's twin filter, Lynch's 10y EPS CAGR, the twin-filter and acid-test windows need 11 FY
                    rows), so nothing older is fetched or kept.
                  </p>
                  {deepStatus && (
                    <p className="mt-2 font-mono text-13 leading-snug text-term-faint">
                      {deepStatus.companiesWithFinancials.toLocaleString("en-IN")}/{(
                        deepStatus.companiesWithFinancials + deepStatus.companiesWithoutFinancials
                      ).toLocaleString("en-IN")} companies with statements · avg{" "}
                      {deepStatus.avgYearsPerCompany ?? "—"}y · oldest FY{deepStatus.oldestFyYear ?? "—"} · deep-filled{" "}
                      {deepStatus.deepFilledYears.toLocaleString("en-IN")} rows on{" "}
                      {deepStatus.companiesWithDeepFill.toLocaleString("en-IN")} companies · fetch capped at{" "}
                      {deepStatus.capYears}y (nothing before FY{deepStatus.minFyYear} is fetched or kept)
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={deepBusy}
                    onClick={runDeepHistory}
                    className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                  >
                    {deepBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Extend history
                  </button>
                </div>
                <div className="rounded-md border border-term-border bg-term-wash/40 p-3">
                  <p className="flex items-center gap-2 text-xs font-medium text-term-fg">
                    <Database className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Fund NAV history (MFAPI.in)
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Backfills each fund's REAL AMFI-published NAV history (years of daily NAVs, one request per fund
                    from the free MFAPI source) so fund volatility, drawdown and CAGR statistics work immediately
                    instead of after months of daily tracking. Tracked values are never overwritten; every row keeps
                    its source tag. Opening a fund's drawer also backfills it automatically.
                  </p>
                  {navStatus && (
                    <p className="mt-2 font-mono text-13 leading-snug text-term-faint">
                      {navStatus.totalPoints.toLocaleString("en-IN")} NAV points stored ·{" "}
                      {navStatus.backfilledPoints.toLocaleString("en-IN")} from AMFI history ·{" "}
                      {navStatus.fundsDeep.toLocaleString("en-IN")} funds with deep history ·{" "}
                      {navStatus.totalFunds.toLocaleString("en-IN")} funds total
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={navBusy}
                    onClick={() => void runNavBackfill()}
                    className="mt-2 inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                  >
                    {navBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Backfill fund NAVs
                  </button>
                </div>
              </div>
              {depthMsg && (
                <p
                  role="status"
                  className={cn(
                    "mt-2 rounded-md border px-3 py-2 text-13 leading-relaxed",
                    isFail(depthMsg)
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {depthMsg}
                </p>
              )}
            </section>

            </TabsContent>

            <WebsitesTab />

            <TabsContent value="codelinks" className="space-y-3">
            <CodeLinksPanel />

            </TabsContent>

            <HealthTab audit={audit} verification={verification} heal={heal} healFailed={healFailed} healBusy={healBusy} healMsg={healMsg} runHeal={runHeal} loadHeal={loadHeal} />

            <ImproveTab improve={improve} improveBusy={improveBusy} improveMsg={improveMsg} showDismissed={showDismissed} runImprovementPass={runImprovementPass} dismissImprovement={dismissImprovement} restoreImprovement={restoreImprovement} setShowDismissed={setShowDismissed} />

            <MaintenanceTab rebuild={rebuild} rebuildMsg={rebuildMsg} rebuildArmed={rebuildArmed} setRebuildArmed={setRebuildArmed} runRebuild={runRebuild} healBusy={healBusy} />
          </Tabs>
        </DialogContent>
      </Dialog>
    </>
  );
}
