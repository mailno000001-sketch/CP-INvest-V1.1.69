"use client";

import * as React from "react";
import { Settings } from "lucide-react";

const SettingsDialog = React.lazy(() =>
  import("./settings-dialog").then((m) => ({ default: m.SettingsDialog })),
);

export function SettingsButton() {
  const [open, setOpen] = React.useState(false);
  const [everOpened, setEverOpened] = React.useState(false);

  const show = () => {
    setEverOpened(true);
    setOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-label="Open settings"
        aria-haspopup="dialog"
        title="Settings — AI key · data · websites · health · improvements"
        className="inline-flex h-10 shrink-0 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Settings className="h-4 w-4" />
        <span className="hidden xl:inline">Settings</span>
      </button>

      {everOpened && (
        <React.Suspense fallback={null}>
          <SettingsDialog open={open} onClose={() => setOpen(false)} />
        </React.Suspense>
      )}
    </>
  );
}
