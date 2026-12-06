import { startFetchAllData, getFetchAllStatus } from "../src/lib/market-data/data-actions-service";
import { getAutoImportStatus, getSyncStatus } from "../src/lib/market-data/live-import";
import { db } from "../src/lib/db";

process.env.CC_DETACHED_FETCH_RUNNER = "1";

function ts(): string {
  return new Date().toISOString();
}

function emit(kind: string, data: Record<string, unknown>): void {
  console.log(JSON.stringify({ t: ts(), kind, ...data }));
}

async function census(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};

  const tables = [
    "LiveStock",
    "Company",
    "MutualFund",
    "FundNavPoint",
    "StockPricePoint",
    "AnalystEstimateSnapshot",
    "QuarterlyResult",
    "QuarterlyBalanceSheetRow",
    "ShareholdingSnapshot",
    "MarketIndicatorPoint",
    "Announcement",
    "SastTrade",
    "CorporateActionRow",
    "IpoEvent",
    "ProblemLog",
  ];
  for (const t of tables) {
    try {
      const rows = await db.$queryRawUnsafe(`SELECT COUNT(*) c FROM "${t}"`);
      out[t] = Number((rows as Array<{ c: number }>)[0].c);
    } catch {
      out[t] = -1;
    }
  }
  return out;
}

async function unresolvedProblems(): Promise<number> {
  try {
    return await db.problemLog.count({ where: { status: "open" } });
  } catch {
    return -1;
  }
}

async function main(): Promise<void> {
  emit("boot", { pid: process.pid, note: "FETCH ALL DATA standalone runner (JOURNAL #104 pattern)" });

  const before = await getFetchAllStatus();
  const beforeUpdated = (before as { updatedAt?: number }).updatedAt;
  if (before.status === "running" && typeof beforeUpdated === "number" && Date.now() - beforeUpdated < 120_000) {
    emit("refused", { note: "another FETCH ALL runner is alive (fresh heartbeat on the persisted status) — not stacking a second chain" });
    process.exit(0);
  }

  const started = startFetchAllData();
  emit("started", { startedAt: started.startedAt, stages: started.stages.map((s) => s.id).join(">") });

  let prevSig = "";
  let doneLogged = false;
  let heartbeat = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 15_000));
    try {
      const st = await getFetchAllStatus();
      const sig = `${st.status}|${st.stage}|${st.stages.map((x) => `${x.id}:${x.status}:${x.note ?? ""}`).join(",")}`;
      if (sig !== prevSig) {
        prevSig = sig;
        emit("stage", {
          status: st.status,
          stage: st.stage,
          stages: st.stages.map((x) => ({ id: x.id, status: x.status, note: x.note })),
          counts: st.counts,
        });
      }
      if ((st.status === "done" || st.status === "error" || st.status === "interrupted") && !doneLogged) {
        doneLogged = true;
        emit("chain-finished", {
          status: st.status,
          finishedAt: st.finishedAt,
          error: st.error,
          note: "the AUTO-IMPORT pilot keeps filling fundamentals in THIS process — kill it to stop; relaunching later resumes",
        });
      }

      heartbeat++;
      if (heartbeat % 4 === 0) {
        const auto = getAutoImportStatus();
        const sync = getSyncStatus();
        emit("heartbeat", {
          chain: st.status,
          autoMode: auto.mode,
          cycles: auto.cycles,
          companyCount: auto.companyCount,
          verifiedCount: auto.verifiedCount,
          remainingCandidates: auto.remainingCandidates,
          givenUp: auto.givenUp.length,
          syncRunning: sync.running,
          syncPhase: sync.phase,
          syncDone: sync.done,
          syncTotal: sync.total,
          problems: await unresolvedProblems(),
        });
        if (heartbeat % 40 === 0) {
          emit("census", { tables: await census() });
        }
      }
    } catch (e) {
      emit("poll-error", { error: String(e).slice(0, 160) });
    }
  }
}

void main();
