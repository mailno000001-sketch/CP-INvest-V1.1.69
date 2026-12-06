"use client";

import * as React from "react";
import { CalendarClock, Megaphone, Building2, ArrowLeftRight, Radar } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { AnnouncementsView } from "./announcements-view";
import { CorporateActionsView } from "./corporate-actions-view";
import { IndexRebalancePanel, RegulatorRadarPanel, GoogleTrendsPanel, ShortInterestPanel } from "./wave-a-panels";

const TRIGGER_BASE =
  "inline-flex h-9 items-center gap-2 rounded-t-md border-b-2 border-transparent px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

export function EventsView({
  onOpenTicker,
  dataVersion,
  onMethodology,
}: {
  onOpenTicker: (ticker: string) => void;
  dataVersion: number;
  onMethodology?: () => void;
}) {
  return (
    <div className="space-y-4">
      <Tabs defaultValue="announcements">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="h-11 bg-transparent p-0">
            <TabsTrigger value="announcements" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}>
              <Megaphone className="h-4 w-4" aria-hidden="true" />
              Announcements
            </TabsTrigger>
            <TabsTrigger value="ca" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}>
              <Building2 className="h-4 w-4" aria-hidden="true" />
              Corporate Actions
            </TabsTrigger>
            <TabsTrigger value="rebalance" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}>
              <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              Index Rebalances
            </TabsTrigger>
            <TabsTrigger value="regulator" className={cn(TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}>
              <Radar className="h-4 w-4" aria-hidden="true" />
              Regulator Radar
            </TabsTrigger>
          </TabsList>
          <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="The events view merges the announcements feed, the corporate-actions tracker, the index-rebalance feed and the regulator radar — one place for every dated company and sector event">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
            One home for every dated company and sector event
          </span>
        </div>

        <TabsContent value="announcements" className="space-y-4 pt-2 focus-visible:outline-none">
          <AnnouncementsView onOpen={onOpenTicker} />
        </TabsContent>
        <TabsContent value="ca" className="space-y-4 pt-2 focus-visible:outline-none">
          <CorporateActionsView onOpenTicker={onOpenTicker} dataVersion={dataVersion} onMethodology={onMethodology} />
        </TabsContent>
        <TabsContent value="rebalance" className="space-y-4 pt-2 focus-visible:outline-none">
          <IndexRebalancePanel onOpenTicker={onOpenTicker} />
        </TabsContent>
        <TabsContent value="regulator" className="space-y-4 pt-2 focus-visible:outline-none">
          <RegulatorRadarPanel />
          <GoogleTrendsPanel />
          <ShortInterestPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}
