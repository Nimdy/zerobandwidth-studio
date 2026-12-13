"use client";
import type { ReactNode } from "react";
import { DirectorAvatar } from "@/components/director/director-avatar";
import { WELL } from "@/components/ui/primitives";
import { useFollowNewest } from "@/components/director/director-thinking";
import type { DirectorAvatarState } from "@/lib/director/director-avatar-state";
import { cn } from "@/lib/utils";

/**
 * THE DIRECTOR AT WORK, LIVE (owner, 2026-12-06: "telemetry or show what is happening... this needs to be standard where
 * we have waiting promises so the user can see the matrix and glass box"). The one block every wait on the Director
 * shows: its avatar in the state of the work, what it is doing in plain words with its clock, the model and the live
 * counts (how much it has thought and written, how fast), and the words themselves streaming in a glass well: its
 * newest thoughts, then the answer as it forms, said to be unvalidated and unapproved.
 *
 * Presentation only, from what the page already reads (`DirectorLivePanel`'s live planning record). It reads, writes
 * and runs nothing, so it can sit on the step card, in the panel and in the Now strip alike.
 */
export interface DirectorAtWorkView {
  readonly state: DirectorAvatarState;
  /** What the work is, in the artist's words ("Blocking each scene"). */
  readonly title: string;
  /** The step in progress ("Writing a draft", "Writing look B"); null when nothing has been reported yet. */
  readonly step: string | null;
  readonly elapsed: string | null;
  readonly model: string | null;
  readonly thinkingChars: number | null;
  readonly answerChars: number | null;
  /** Characters a second, from the last seconds of the live record; null until it can be told. */
  readonly rate: number | null;
  /** The newest window of the thoughts, and whether older ones rolled out of it. */
  readonly thoughts: string | null;
  readonly thoughtsRolled: boolean;
  readonly answer: string | null;
  readonly answerTruncated: boolean;
  /** Still forming: a caret marks where the next words land. */
  readonly live: boolean;
  /** A quiet line about the record itself ("Stream reconnecting…"). */
  readonly note?: string | null;
}

const number = (value: number) => value.toLocaleString("en-US");
const modelName = (model: string) => model.replace(/\.gguf$/i, "");

export function DirectorAtWork({ view, compact = false, actions }: {
  view: DirectorAtWorkView;
  /** The panel's narrow variant: a smaller avatar and a shorter well. */
  compact?: boolean;
  /** The block's own presses (Stop, Details), on its header line. */
  actions?: ReactNode;
}) {
  const stream = `${view.thoughts ?? ""}\u0000${view.answer ?? ""}`;
  const well = useFollowNewest(stream);
  const words = !!(view.thoughts || view.answer);
  const chips = [
    view.model ? { key: "model", text: modelName(view.model), title: `Model · ${view.model}` } : null,
    view.thinkingChars !== null ? { key: "thought", text: `${number(view.thinkingChars)} thought`, title: "Characters of thinking so far" } : null,
    view.answerChars !== null ? { key: "answer", text: `${number(view.answerChars)} written`, title: "Characters of the answer so far" } : null,
    view.rate !== null && view.live ? { key: "rate", text: `${number(view.rate)} chars/s`, title: "How fast it is writing, over the last seconds" } : null,
  ].filter((chip): chip is { key: string; text: string; title: string } => chip !== null);

  return <section aria-label="The Director at work" data-director-at-work={view.state}
    className={cn("relative isolate min-w-0 overflow-hidden rounded-xl border border-accent/25 bg-linear-to-br from-accent/[0.07] via-bg/40 to-brand-violet/[0.08]",
      compact ? "p-2.5" : "p-3.5", "shadow-[0_0_40px_-22px_var(--color-accent)]")}>
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-px bg-linear-to-r from-transparent via-accent/70 to-transparent" />
    <div className={cn("flex min-w-0 items-center", compact ? "gap-2.5" : "gap-3.5")}>
      <DirectorAvatar state={view.state} size={compact ? 44 : 72} />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-[0.22em] text-accent">
          <span aria-hidden className={cn("inline-block size-1.5 rounded-full bg-accent", view.live && "zb-ws-breathe")} />Director · live
        </p>
        <p className={cn("min-w-0 truncate font-semibold text-fg", compact ? "text-sm" : "text-base")} title={view.title}>{view.title}</p>
        <p className="min-w-0 truncate text-xs text-fg/80"><span role="status">{view.step ?? "Starting…"}</span>{view.elapsed ? <span className="tabular-nums text-muted"> · {view.elapsed}</span> : null}</p>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1 self-start">{actions}</div>}
    </div>
    {chips.length > 0 && <ul aria-label="What the Director is using" className="mt-2 flex min-w-0 flex-wrap gap-1.5">
      {chips.map(chip => <li key={chip.key} title={chip.title} data-chip={chip.key}
        className={cn("max-w-full truncate rounded-full border px-2 py-0.5 font-mono text-2xs tabular-nums", chip.key === "model" ? "border-brand-violet/40 bg-brand-violet/10 text-fg/90" : "border-line bg-bg/50 text-fg/80")}>{chip.text}</li>)}
    </ul>}
    <div ref={well} role="log" aria-label="What the Director is writing · unvalidated and unapproved"
      className={cn(WELL, "relative mt-2 min-w-0 overflow-y-auto px-2.5 py-2 font-mono text-meta leading-relaxed shadow-[inset_0_0_24px_-10px_var(--color-accent)]",
        "bg-[repeating-linear-gradient(0deg,rgba(255,255,255,0.022)_0px,rgba(255,255,255,0.022)_1px,transparent_1px,transparent_3px)]",
        compact ? "max-h-28" : "max-h-44")}>
      {!words && <p className="text-muted">{view.live ? "Waiting for its first words…" : "No words were recorded for this pass."}</p>}
      {view.thoughts && <p className="whitespace-pre-wrap break-words italic text-muted"><span className="not-italic text-accent/70">thinking › </span>{view.thoughtsRolled ? "…" : ""}{view.thoughts}{view.live && !view.answer && <span aria-hidden className="zb-ws-caret not-italic text-accent">▍</span>}</p>}
      {view.answer && <>
        <p className={cn("text-2xs uppercase tracking-wider text-accent/70", view.thoughts && "mt-2 border-t border-accent/10 pt-1.5")}>The answer as it forms · unvalidated and unapproved</p>
        <p className="whitespace-pre-wrap break-words text-fg/90">{view.answer}{view.live && <span aria-hidden className="zb-ws-caret text-accent">▍</span>}</p>
        {view.answerTruncated && <p className="mt-1 text-2xs text-muted">The live view stops at 6,000 characters; the finished draft keeps the whole answer.</p>}
      </>}
    </div>
    {view.note && <p className="mt-1.5 text-2xs text-muted">{view.note}</p>}
  </section>;
}
