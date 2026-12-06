
const G = globalThis as typeof globalThis & { __ccLogPolicyInstalled?: boolean };

function isVerbose(): boolean {
  const v = process.env.CP_INVEST_VERBOSE_LOGS;
  return v === "1" || v === "true" || v === "yes";
}

function swallowStreamEpipe(stream: unknown): void {
  const s = stream as { on?: (ev: string, fn: (err: Error) => void) => void } | null | undefined;
  if (typeof s?.on !== "function") return;
  try {
    s.on("error", (err: Error) => {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "EPIPE") return;
      process.nextTick(() => {
        throw err;
      });
    });
  } catch {
  }
}

export function installLogPolicy(): void {
  if (G.__ccLogPolicyInstalled) return;
  G.__ccLogPolicyInstalled = true;

  swallowStreamEpipe(process.stdout);
  swallowStreamEpipe(process.stderr);

  if (isVerbose()) return;

  const quiet = (_args: unknown[]): void => {
  };
  console.log = quiet;
  console.info = quiet;
  console.debug = quiet;
}
