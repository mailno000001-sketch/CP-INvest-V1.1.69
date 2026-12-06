"use client";

import { motion, type Transition } from "framer-motion";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const EASE_CURVE: [number, number, number, number] = [0.25, 0.46, 0.45, 0.94];

export const EASE_OUT: Transition = { duration: 0.15, ease: EASE_CURVE };

const EASE_OUT_VIEW: Transition = { duration: 0.22, ease: [0.25, 0.46, 0.45, 0.94] };

export function MotionView({ viewKey, children, className }: { viewKey: string; children: ReactNode; className?: string }) {
  return (
    <motion.div
      key={viewKey}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={EASE_OUT_VIEW}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function FadeIn({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...EASE_OUT, delay }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function PulseOnChange({ pulseKey, children, className }: { pulseKey: string | number; children: ReactNode; className?: string }) {
  return (
    <motion.span key={pulseKey} initial={{ opacity: 0.55 }} animate={{ opacity: 1 }} transition={{ duration: 0.35, ease: EASE_CURVE }} className={className}>
      {children}
    </motion.span>
  );
}

export function FlashDirection({ direction, flashKey, children, className }: { direction: "up" | "down" | null; flashKey: string | number; children: ReactNode; className?: string }) {
  if (direction == null) return <span className={className}>{children}</span>;
  return (
    <motion.span
      key={flashKey}
      initial={{ backgroundColor: direction === "up" ? "var(--flash-up)" : "var(--flash-down)" }}
      animate={{ backgroundColor: "transparent" }}
      transition={{ duration: 0.9, ease: EASE_CURVE }}
      className={cn("rounded-sm", className)}
    >
      {children}
    </motion.span>
  );
}

export function TabIndicator({ layoutId, className }: { layoutId: string; className?: string }) {
  return (
    <motion.span
      layoutId={layoutId}
      transition={{ duration: 0.2, ease: [0.25, 0.46, 0.45, 0.94] }}
      className={cn("absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-teal-600 dark:bg-teal-400", className)}
    />
  );
}
