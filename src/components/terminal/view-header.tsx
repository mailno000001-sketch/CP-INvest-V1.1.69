"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { HelpCircle, Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function ViewHeader({
  icon,
  title,
  subtitle,
  plain,
  help,
  onMethodology,
  actions,
  className,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;

  plain?: string;

  help: string;

  onMethodology?: () => void;

  actions?: React.ReactNode;

  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-3", className)}>
      <div className="min-w-0 max-w-3xl">
        <h1 className="flex items-center gap-3 text-xl font-bold tracking-tight text-term-fg">
          {icon && <span className="shrink-0">{icon}</span>}
          {title}
        </h1>
        {plain && (
          <p className="mt-2 text-sm leading-relaxed text-term-muted">{plain}</p>
        )}
        {!plain && subtitle && (

          <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-term-muted">{subtitle}</p>
        )}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {actions}
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Help — what is this view? (${title})`}
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-13 font-semibold text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
              title="What is this view?"
            >
              <HelpCircle className="h-4 w-4" />
              <span className="hidden sm:inline">Help</span>
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" sideOffset={8} className="w-96 border-term-border bg-term-surface p-4 text-term-fg">
            <p className="flex items-start gap-2 text-13 font-medium leading-relaxed text-term-fg">
              <Info className="mt-1 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
              {help}
            </p>
            {subtitle && (
              <p className="mt-3 border-t border-term-border pt-3 text-12 leading-relaxed text-term-subtle">
                {subtitle}
              </p>
            )}
            {onMethodology && (
              <button
                type="button"
                onClick={onMethodology}
                className="mt-3 inline-flex items-center gap-1 rounded-md text-12 font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
              >
                See the complete method →
              </button>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
