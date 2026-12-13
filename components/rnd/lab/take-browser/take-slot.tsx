"use client";

import { cn } from "@/lib/utils";
import { CONTROL_SURFACE } from "@/components/ui/primitives";
import { labTakeShortPackage } from "@/lib/lab/lab-take-lanes";
import { LabTakePoster } from "@/components/rnd/lab/take-browser/take-poster";

/**
 * ONE TAKE'S SLOT (Compare's A to D): the height of a `Select size="xs"`, a
 * 32×18 poster of the chosen take and "A · 3cf31d8f · two-stage · 424242", or
 * "choose…". Pressing it opens the take picker for that slot. A read: choosing
 * reads the take's own detail and recipe, and nothing is written.
 */

export interface LabTakeSlotTake {
  readonly runId: string;
  readonly mode: string;
  readonly packageId: string;
  readonly seed: number | string | null;
  readonly finished: boolean;
}

export function LabTakeSlot({
  slot,
  take,
  placeholder,
  onOpen,
  className,
}: {
  slot: string;
  take: LabTakeSlotTake | null;
  placeholder: string;
  onOpen: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={take ? `Run ${slot}: ${take.runId.slice(0, 8)}; choose another` : `Run ${slot}: ${placeholder}`}
      aria-haspopup="dialog"
      onClick={onOpen}
      className={cn("focusable flex h-6 min-w-0 items-center gap-1.5 pl-1 pr-2 text-left text-meta hover:border-line-strong", CONTROL_SURFACE, className)}
    >
      <span className="flex h-[18px] w-8 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-bg">
        {take && take.finished ? <LabTakePoster runId={take.runId} mode={take.mode} alt="" /> : null}
      </span>
      <span className={cn("min-w-0 flex-1 truncate font-mono", take ? "text-fg" : "text-muted")}>
        {take ? `${slot} · ${take.runId.slice(0, 8)} · ${labTakeShortPackage(take.packageId)}${take.seed !== null ? ` · ${take.seed}` : ""}` : placeholder}
      </span>
      <span aria-hidden className="shrink-0 text-2xs text-muted">▾</span>
    </button>
  );
}
