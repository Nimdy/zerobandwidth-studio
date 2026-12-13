"use client";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button, Select } from "@/components/ui/primitives";
import { BRAIN_ARCH_GROUPS, brainArchNode } from "@/lib/director/brain-architecture";
import { brainArchGroupOf } from "@/lib/director/brain-arch-layout";
import { BRAIN_REGION_COLOR } from "@/lib/director/brain-ring";
import type { BrainStep } from "@/lib/director/brain-execution";
import { brainMs } from "@/lib/director/turn-trace-view";

/**
 * THE TURN'S STEPS, IN ORDER, AND REPLAY (Director Brain, 2026-12-01). One mark per recorded step, coloured by its region,
 * as wide as its recorded time when the whole turn holds live times (equal widths in stored order otherwise; it says
 * which). Replay steps through them at the pace they ran (bounded), or one at a time; nothing re-runs.
 */

const regionTitle = (step: BrainStep) => BRAIN_ARCH_GROUPS.find(group => group.id === brainArchGroupOf(step.node))!.title;

export function BrainStepStrip({ steps, active, playing, speed, live, onActive, onPlay, onSpeed, legend }: {
  steps: readonly BrainStep[];
  /** How many steps are shown; null: the whole turn. */
  active: number | null;
  playing: boolean;
  speed: number;
  live: boolean;
  onActive: (count: number | null) => void;
  onPlay: (on: boolean) => void;
  onSpeed: (speed: number) => void;
  /** The ring's legend, said under the steps. */
  legend?: ReactNode;
}) {
  const refs = useRef(new Map<number, HTMLButtonElement>());
  const total = steps.length, shown = active ?? total, current = steps[shown - 1] ?? null;
  const timed = total > 0 && steps.every(step => step.endMs !== null && step.startMs !== null);
  const span = timed ? Math.max(1, ...steps.map(step => step.endMs!)) : 1;
  const weight = (step: BrainStep) => timed ? Math.max(1.5, ((step.endMs! - step.startMs!) / span) * 100) : 1;
  const onKey = (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
    const to = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? total - 1 : null;
    if (to === null || to < 0 || to >= total) return;
    event.preventDefault();
    onPlay(false);
    onActive(to + 1);
    refs.current.get(to)?.focus();
  };
  return (
    <div className="space-y-2" data-brain-step-strip={total}>
      <div role="group" aria-label="The turn's steps in recorded order" className="flex h-7 items-stretch gap-0.5">
        {steps.map((step, index) => {
          const on = index < shown, isCurrent = active !== null && index === shown - 1;
          return (
            <button key={step.step} type="button" ref={(el) => { if (el) refs.current.set(index, el); else refs.current.delete(index); }}
              aria-label={`Step ${step.step}: ${regionTitle(step)}, ${brainArchNode(step.node).title}`} aria-current={isCurrent ? "step" : undefined}
              tabIndex={(active === null ? index === 0 : isCurrent) ? 0 : -1}
              onClick={() => { onPlay(false); onActive(index + 1); }} onKeyDown={(event) => onKey(index, event)} data-brain-strip-step={step.step}
              className={cn("focusable min-w-3.5 rounded-sm transition-opacity", isCurrent ? "ring-2 ring-fg/80 ring-offset-1 ring-offset-bg" : "")}
              style={{ flex: `${weight(step)} 1 0`, background: BRAIN_REGION_COLOR[brainArchGroupOf(step.node)], opacity: on ? (isCurrent || active === null ? 1 : 0.55) : 0.16 }} />
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onActive(1); }} disabled={!total}>Start</Button>
          <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onActive(Math.max(1, shown - 1)); }} disabled={!total}>Back</Button>
          <Button size="sm" variant={playing ? "primary" : "subtle"} aria-pressed={playing} disabled={!total || live}
            onClick={() => { if (!playing && (active === null || active >= total)) onActive(1); onPlay(!playing); }} data-brain-play="">{playing ? "Pause" : "Play"}</Button>
          <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onActive(Math.min(total, shown + 1)); }} disabled={!total}>Next</Button>
          <Button size="sm" variant="ghost" onClick={() => { onPlay(false); onActive(null); }} disabled={active === null}>Whole turn</Button>
          <span className="w-20 shrink-0"><Select size="sm" value={String(speed)} onChange={(event) => onSpeed(Number(event.target.value))} aria-label="Replay speed">
            {[0.5, 1, 2, 4].map(value => <option key={value} value={value}>{`${value}×`}</option>)}
          </Select></span>
        </div>
        <p className="min-w-0 flex-[1_1_18rem] text-sm leading-6" role="status" data-brain-step-now="">
          {current ? <>
            <span className="font-semibold text-fg">{active === null ? `All ${total} steps` : `Step ${shown} of ${total}`}</span>
            {active !== null && <span className="text-muted">{` · ${regionTitle(current)} · ${brainArchNode(current.node).title}${current.endMs !== null ? ` · at ${brainMs(current.endMs)}` : ""}`}</span>}
            {active !== null && current.stepEvents[0] && <span className="block whitespace-pre-wrap break-words text-fg">{current.stepEvents[0].label}</span>}
            {live && <span className="text-accent"> · following the turn live</span>}
          </> : <span className="text-muted">No step recorded yet.</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs leading-5 text-muted">
        <span>{timed ? "Each mark is a step, as wide as the time it took." : "Each mark is a step; this turn holds no live times, so they are equal and in stored order."}</span>
        {legend}
      </div>
    </div>
  );
}
