"use client";

import { useEffect, useRef } from "react";
import { Button, PANEL_2, Spinner, Textarea } from "@/components/ui/primitives";
import { cn, formatClock } from "@/lib/utils";
import type { GuidedOption, GuidedStage, GuidedState } from "@/lib/projects/guided-script";

/**
 * THE CONVERSATION (#118): the Director's side of the guided face, and the
 * artist's way of answering it.
 *
 * The INPUT IS ALWAYS THERE. What typing does is fixed by the stage
 * (`replyAction`) and the placeholder says it: at the start the words go to
 * the Director, who reads them and proposes the piece's fields; at the look
 * they are the concept three directions come from; at the board they steer
 * what gets written; elsewhere they are a note and the work is on the table.
 *
 * The Director's turn carries PICKS: chips for the decisions a stage takes
 * (who is in it, propose directions, the board's size) and cards for what
 * the Director proposed (the piece's fields, the three directions). A pick
 * is the one control for that decision on the guided face; the GPU buttons
 * stay on the table, where the cost is written next to them.
 *
 * Nothing here writes. Every pick and every reply is handed up to the face,
 * which calls the route the workshop calls.
 */
export type GuidedTurn =
  | { readonly kind: "artist"; readonly text: string }
  | { readonly kind: "director"; readonly lines: readonly string[] };

/** What the Director proposed for the piece, shown as a card before anything is written. */
export interface GuidedSetupProposal {
  readonly name: string;
  readonly brief: string;
  readonly castPolicy: "none" | "single" | "ensemble";
  readonly targetSeconds: number;
  readonly reading: string;
  readonly question: string;
}

const CAST_WORD = { none: "nobody appears", single: "one person", ensemble: "two together" } as const;

export function GuidedConversation({
  state,
  viewing,
  turns,
  pendingSetup,
  draft,
  onDraftChange: setDraft,
  busy,
  onReply,
  onPick,
  onUseSetup,
}: {
  state: GuidedState;
  viewing: GuidedStage;
  /** This session's exchange, newest last; the face owns it. */
  turns: readonly GuidedTurn[];
  pendingSetup: { readonly proposal: GuidedSetupProposal; readonly recovered: boolean } | null;
  draft: string;
  onDraftChange: (draft: string) => void;
  busy: boolean;
  onReply: (text: string) => Promise<void>;
  onPick: (option: GuidedOption) => Promise<void>;
  onUseSetup: (proposal: GuidedSetupProposal) => Promise<void>;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const history = state.stages.filter((stage) => stage.done);
  const isCurrent = viewing.id === state.current;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns.length, viewing.id]);

  async function send() {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    await onReply(text);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto pr-1">
        {history.map((stage) => (
          <p key={stage.id} className="flex gap-2 text-meta leading-relaxed text-muted">
            <span className="mt-0.5 shrink-0 text-good">✓</span>
            <span>{stage.did}</span>
          </p>
        ))}
        {state.complete ? (
          <Bubble lines={["That is the piece, kept. Open the workshop for any dial you want to turn, or start the next one."]} />
        ) : (
          <>
            {!isCurrent && (
              <p className={cn(PANEL_2, "px-3 py-2 text-2xs leading-relaxed text-muted")}>
                You are looking back at <strong className="text-fg">{viewing.label}</strong>. The next step is on the spine.
              </p>
            )}
            <Bubble lines={viewing.say} ask={viewing.ask}>
              {viewing.options.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {viewing.options.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      disabled={busy}
                      title={option.hint}
                      onClick={() => void onPick(option)}
                      className="focusable rounded-full border border-accent/50 bg-accent/5 px-2.5 py-1 text-meta text-fg hover:bg-accent/15 disabled:opacity-40"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </Bubble>
          </>
        )}
        {turns.map((turn, index) => {
          switch (turn.kind) {
            case "artist":
              return (
                <p key={index} className={cn(PANEL_2, "ml-8 rounded-tr-none px-3 py-2 text-[12px] leading-relaxed text-fg")}>
                  {turn.text}
                </p>
              );
            case "director":
              return <Bubble key={index} lines={turn.lines} />;
          }
        })}
        {pendingSetup && (
          <Bubble lines={[pendingSetup.proposal.reading || "Here is how I read it."]}>
            {pendingSetup.recovered && <p className="text-meta text-warm">Recovered setup draft from this browser session. Review it before using it.</p>}
            <SetupCard proposal={pendingSetup.proposal} busy={busy} onUse={onUseSetup} />
            {pendingSetup.proposal.question && <p className="pt-1 text-meta text-muted">{pendingSetup.proposal.question}</p>}
          </Bubble>
        )}
        {busy && (
          <p className="flex items-center gap-2 pl-8 text-meta text-muted"><Spinner /> The Director is working on it.</p>
        )}
        <div ref={endRef} />
      </div>
      <div className="mt-3 space-y-2 border-t border-line pt-3">
        <Textarea
          aria-label="Say it to the Director"
          rows={3}
          value={draft}
          placeholder={state.complete ? "Anything else?" : viewing.replyPlaceholder}
          disabled={busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-2xs text-muted">Enter sends. Shift+Enter for a new line.</span>
          <Button variant="primary" size="sm" disabled={busy || draft.trim().length === 0} onClick={() => void send()}>
            {busy ? <Spinner /> : null} Send
          </Button>
        </div>
      </div>
    </div>
  );
}

function Bubble({ lines, ask, children }: { lines: readonly string[]; ask?: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-accent/60 bg-accent/10 text-meta text-accent"
        title="The Director"
        aria-hidden
      >
        ◈
      </span>
      <div className={cn(PANEL_2, "min-w-0 flex-1 space-y-1.5 rounded-tl-none px-3 py-2")}>
        {lines.map((line, index) => (
          <p key={index} className="text-[12px] leading-relaxed text-fg">{line}</p>
        ))}
        {ask && <p className="text-meta font-medium text-accent">{ask}</p>}
        {children}
      </div>
    </div>
  );
}

function SetupCard({ proposal, busy, onUse }: { proposal: GuidedSetupProposal; busy: boolean; onUse: (proposal: GuidedSetupProposal) => Promise<void> }) {
  return (
    <div className={cn(PANEL_2, "space-y-1.5 px-3 py-2 text-meta")}>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-muted">
        <span>Name</span><span className="text-fg">{proposal.name || "—"}</span>
        <span>Who</span><span className="text-fg">{CAST_WORD[proposal.castPolicy]}</span>
        <span>Planning length</span><span className="text-fg">{formatClock(proposal.targetSeconds)}</span>
        <span>The piece</span><span className="whitespace-pre-line text-fg">{proposal.brief || "—"}</span>
      </div>
      <div className="flex justify-end pt-1">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void onUse(proposal)} title="Write these fields on the project">
          Use this
        </Button>
      </div>
    </div>
  );
}
