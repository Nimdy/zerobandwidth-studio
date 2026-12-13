"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { Button, panelSurface } from "@/components/ui/primitives";
import type { LabTakeRow } from "@/lib/lab/lab-take-search-server";
import type { SubjectWords } from "@/lib/training/training-subject";
import { starterPackQuery } from "@/lib/training/training-starter-pack";
import { trainingFillPlan, type TrainingFillEntry, type TrainingFillItem } from "@/lib/training/training-fill-plan";
import { NO_STORE, answer } from "@/components/rnd/lab/train/use-train-data";

/**
 * FILL THE SET, ONE PRESS (owner 2026-11-12: "an easy button to generate the rest ... doing whatever is best
 * recommended ... user choice or manually"). Above the starter pack while the set is short: how many pictures
 * it has and how many a press adds, from the pack's rendered takes (lib/training/training-fill-plan.ts), and
 * two ways on: "Fill the set", which opens the Add sheet with those frames picked, captions being written and
 * a few ticked to test (the artist looks at every one and presses Add), or "Pick frames myself…", the picker
 * on the pack's takes. Nothing here renders, adds or writes.
 */
export function FillSet({ subjectId, words, items, onFill, onPickYourself }: {
  subjectId: string;
  words: SubjectWords;
  items: readonly TrainingFillItem[];
  /** Open the Add sheet on these takes, with this plan. */
  onFill: (rows: readonly LabTakeRow[], plan: ReadonlyMap<string, TrainingFillEntry>) => void;
  onPickYourself: () => void;
}) {
  const [rows, setRows] = useState<readonly LabTakeRow[] | null>(null);
  const query = `${starterPackQuery(subjectId)} is:succeeded`;
  const load = useCallback(async () => {
    try {
      const body = await answer<{ runs: readonly LabTakeRow[] }>(fetch(`/api/lab/runs?q=${encodeURIComponent(query)}&limit=48&fields=tile`, NO_STORE));
      setRows(body.runs.filter((row) => row.status === "succeeded" && row.output?.mediaKind === "video"));
    } catch {
      setRows((current) => current ?? []);
    }
  }, [query]);
  useEffect(() => { void load(); }, [load]);
  const plan = useMemo(() => (rows ? trainingFillPlan({ takes: rows, items }) : null), [rows, items]);

  if (!rows || !plan) return null;
  if (rows.length === 0) {
    return (
      <p data-train-fill="no-pack" className="text-meta text-muted">{`Render ${words.possessive} starter pack below first: then one press fills the set from it.`}</p>
    );
  }
  if (plan.adding === 0) return null;
  const after = plan.current + plan.adding;
  const fill = () => {
    const byRun = new Map(plan.entries.map((entry) => [entry.runId, entry]));
    onFill(rows.filter((row) => byRun.has(row.runId)), byRun);
  };
  return (
    <section data-train-fill aria-label="Fill the set" className={cn(panelSurface(2, "selected"), "space-y-2 p-3")}>
      <div className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-sm font-semibold text-fg">{`✨ Fill ${words.possessive} set: ${plan.current} → ${after} pictures`}</p>
          <div role="progressbar" aria-label="Pictures in the set" aria-valuemin={0} aria-valuemax={plan.goal} aria-valuenow={plan.current} className="relative h-1.5 w-full max-w-md overflow-hidden rounded-full bg-panel-2">
            <span className="absolute inset-y-0 left-0 bg-good/70" style={{ width: `${Math.min(100, (plan.current / plan.goal) * 100)}%` }} />
            <span className="absolute inset-y-0 bg-accent/60" style={{ left: `${Math.min(100, (plan.current / plan.goal) * 100)}%`, width: `${Math.min(100 - Math.min(100, (plan.current / plan.goal) * 100), (plan.adding / plan.goal) * 100)}%` }} />
          </div>
          <p className="text-meta leading-relaxed text-muted">
            {`${plan.adding} frames from ${words.possessive} starter pack that the set does not have yet: the three-quarter views and backs of every turn, and the moments of every expression and move, in each outfit. Each caption is written from its picture and names what ${words.subject} ${words.subject === "they" ? "wear" : "wears"}; ${plan.holdingOut} ${plan.holdingOut === 1 ? "is" : "are"} kept to test. Nothing renders: you look at every one, then Add.`}
          </p>
          {plan.short > 0 && <p className="text-meta text-warm">{`That still leaves it ${plan.short} short of ${plan.goal}: tick a few takes below and Render again for new frames.`}</p>}
        </div>
        <div className="flex shrink-0 flex-col gap-1.5">
          <Button size="sm" variant="primary" onClick={fill}>{`✨ Fill the set (${plan.adding})`}</Button>
          <Button size="sm" variant="ghost" onClick={onPickYourself}>Pick frames myself…</Button>
        </div>
      </div>
      <p className="text-2xs leading-relaxed text-muted">
        {`Next round, once ${words.possessive} first LoRA is trained: draw ${words.object} in your places with it in Text → Video, lit by each place, and add the best. Pasting ${words.object} into a place's picture came out lit like the studio when it was tried (2026-11-12).`}
      </p>
    </section>
  );
}
