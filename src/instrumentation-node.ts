import { appendAppLog } from "@/lib/app-log";

export function installProcessTaps(): void {
  const taps = globalThis as unknown as { __cpProcessTaps?: boolean };
  if (taps.__cpProcessTaps) return;
  taps.__cpProcessTaps = true;
  process.on("unhandledRejection", (reason: unknown) => {
    appendAppLog(
      "unhandledRejection",
      String(reason instanceof Error ? (reason.stack ?? reason.message) : reason).slice(0, 400),
    );
  });
  process.on("uncaughtException", (err: unknown) => {
    appendAppLog(
      "uncaughtException",
      String(err instanceof Error ? (err.stack ?? err.message) : err).slice(0, 400),
    );
  });
}
