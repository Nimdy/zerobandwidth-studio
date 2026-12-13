"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { WELL } from "@/components/ui/primitives";
import { stepClock, type ThinkingStep } from "@/lib/director/thinking-timeline";
import { cn } from "@/lib/utils";

/**
 * THE DIRECTOR THINKING, LIVE (owner, 2026-11-16: "we need to have more feedback so the User does just see
 * thinking... its okay to show if possible the aucal thoughts and processes firing off and anything else like they
 * see in current frontier lab chat prompts"). One look for every place the Director works out loud: a header that
 * shimmers "Thinking…" while it works, the current step in one line, and, one press away, the steps so far with
 * their times (the current one pulsing), the newest of its thoughts as they stream, and the answer as it forms.
 *
 * Presentation only. Everything shown is what the existing live progress already carries; nothing here reads,
 * accepts or stops anything. Every motion stops under prefers-reduced-motion (app/globals.css, zb-ws).
 */

/** This viewer's choice, in this browser only: the Director's thinking opened or closed. */
export const THINKING_OPEN_STORAGE = "zb-director-thinking";

/** Collapsed until the viewer opens it once; then open on every surface until they close it again. */
export function useThinkingOpen(): readonly [boolean, () => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try { setOpen(window.localStorage.getItem(THINKING_OPEN_STORAGE) === "open"); } catch { /* closed by default */ }
  }, []);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { window.localStorage.setItem(THINKING_OPEN_STORAGE, next ? "open" : "closed"); } catch { /* remembered for this page only */ }
  };
  return [open, toggle] as const;
}

/** Follows the newest text while the reader is at the bottom; a reader who scrolled up to read is left where they are. */
export function useFollowNewest(content: string) {
  const ref = useRef<HTMLDivElement | null>(null);
  const height = useRef<number | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const before = height.current;
    if (before === null || element.scrollTop + element.clientHeight >= before - 24) element.scrollTop = element.scrollHeight;
    height.current = element.scrollHeight;
  }, [content]);
  return ref;
}

/**
 * The one-line header and its disclosure: the Director's mark breathing and "Thinking…" shimmering while it works,
 * then the current step. The whole line is the one press that opens and closes the rest.
 */
export function ThinkingToggle({ open, onToggle, live, controls, summary, children }: {
  open: boolean;
  onToggle: () => void;
  /** Working now: the mark breathes and "Thinking…" shimmers. */
  live: boolean;
  /** The id of the body this press shows and hides. */
  controls: string;
  /** The whole line in words, for the tooltip a narrow sidebar's truncated line needs. */
  summary?: string;
  /** The current step, in one line. */
  children: ReactNode;
}) {
  return <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle}
    title={`${summary ? `${summary} · ` : ""}${open ? "Hide the Director's thinking" : "Show the Director's thinking"}`}
    className="focusable flex min-w-0 flex-1 items-center gap-1.5 rounded-md text-left">
    <span aria-hidden className={cn("w-2.5 shrink-0 text-center text-2xs text-muted transition-transform duration-200 motion-reduce:transition-none", open && "rotate-90")}>▸</span>
    <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full bg-linear-to-br from-accent via-brand-violet to-brand-magenta", live && "zb-ws-breathe")} />
    {live && <span className="zb-ws-think shrink-0 font-medium">Thinking…</span>}
    <span role="status" className="min-w-0 truncate">{children}</span>
  </button>;
}

const DOT: Record<ThinkingStep["state"], string> = {
  done: "bg-good/70", current: "bg-accent", failed: "bg-danger", stopped: "bg-warm",
};
const WORDS: Record<ThinkingStep["state"], string> = {
  done: "text-muted", current: "text-fg", failed: "text-danger", stopped: "text-warm",
};

/** The steps so far, oldest first, each with its time; the step in progress pulses. Only the newest few are listed. */
export function ThinkingSteps({ steps, now, partial = false, label, limit = 6 }: {
  steps: readonly ThinkingStep[];
  now: number;
  /** The first steps were no longer readable. */
  partial?: boolean;
  label: string;
  limit?: number;
}) {
  if (steps.length === 0) return null;
  const shown = steps.slice(-limit);
  const hidden = steps.length - shown.length;
  return <ol aria-label={label} className="space-y-1">
    {(hidden > 0 || partial) && <li className="pl-4 text-meta text-muted">{hidden > 0 ? `${hidden} earlier step${hidden === 1 ? "" : "s"}` : "Earlier steps are no longer in the live record"}</li>}
    {shown.map((step) => <li key={step.id} data-step-state={step.state} aria-current={step.state === "current" ? "step" : undefined} className="flex min-w-0 items-start gap-2 text-meta">
      <span aria-hidden className={cn("mt-1 inline-block size-2 shrink-0 rounded-full", DOT[step.state], step.state === "current" && "zb-ws-breathe")} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", WORDS[step.state])} title={step.label}>{step.label}</span>
        {step.detail && <span className="block truncate text-muted" title={step.detail}>{step.detail}</span>}
      </span>
      <span className="shrink-0 tabular-nums text-2xs text-muted">{stepClock(step, now)}</span>
    </li>)}
  </ol>;
}

/** The newest of the model's own thoughts, streaming: quieter type, the newest line kept in view. */
export function ThoughtStream({ text, chars, live }: {
  /** The newest window of the reasoning. */
  text: string;
  /** Every reasoning character so far; more than `text` holds once the window rolls. */
  chars: number;
  /** Still thinking: a caret marks where the next words land. */
  live: boolean;
}) {
  const box = useFollowNewest(text);
  const rolled = chars > text.length;
  return <section aria-label="The Director's thoughts" className="min-w-0 space-y-1">
    <p className="flex items-baseline justify-between gap-2 text-2xs font-semibold uppercase tracking-wider text-muted">
      <span>Thoughts</span>
      <span className="font-normal normal-case tracking-normal tabular-nums">{chars.toLocaleString("en-US")} characters{rolled ? " · the newest shown" : ""}</span>
    </p>
    <div ref={box} className={cn(WELL, "max-h-36 overflow-y-auto px-2.5 py-2")}>
      <p className="whitespace-pre-wrap break-words font-mono text-meta italic leading-relaxed text-muted">
        {rolled ? "…" : ""}{text}{live && <span aria-hidden className="zb-ws-caret not-italic text-accent">▍</span>}
      </p>
    </div>
  </section>;
}

/** The answer as it forms, unvalidated: the newest of it kept in view. */
export function AnswerForming({ text, label, note }: {
  text: string;
  label: string;
  /** A line under it: why it stops growing, what it is not. */
  note?: string | null;
}) {
  const box = useFollowNewest(text);
  return <section aria-label={label} className="min-w-0 space-y-1">
    <p className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</p>
    <div ref={box} className={cn(WELL, "max-h-32 overflow-y-auto px-2.5 py-2")}>
      <p className="whitespace-pre-wrap break-words font-mono text-meta leading-relaxed text-fg/85">{text}</p>
    </div>
    {note && <p className="text-meta text-muted">{note}</p>}
  </section>;
}
