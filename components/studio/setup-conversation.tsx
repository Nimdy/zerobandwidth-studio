"use client";

import { useState } from "react";
import { Button, TextInput, Textarea } from "@/components/ui/primitives";
import {
  SETUP_FIELD_LABELS,
  type SetupProposal,
} from "@/lib/studio/kernel/setup-proposal";
import { SETUP_DECISIONS, pieceKind, type PieceDraft } from "@/lib/studio/kernel/piece";
import { styleCatalogEntry } from "@/lib/projects/style-catalog";

/**
 * BASIC SETUP -- THE DIRECTOR FILLS THE FORM, THE PRODUCER CONFIRMS IT.
 *
 * This component holds no draft of its own. It reads the one the form already
 * owns and hands back a new one, so Basic and Advanced are two ways of filling
 * the SAME state and there is exactly one create path (rule 8a). Switching tabs
 * keeps everything either side put in.
 *
 * WHAT IT PROPOSES IS SHOWN BEFORE ANYTHING IS CREATED, including the fields it
 * could NOT decide. A proposal that quietly defaulted four fields reads as four
 * decisions nobody made, which is the opposite of asking for validation.
 */
export function SetupConversation({
  draft,
  onApply,
  onNameChange,
  onBriefChange,
}: {
  draft: PieceDraft;
  /*
   * The second argument is the fields the Director actually DECIDED from the
   * producer's words -- every setup decision it did not report as `unfilled`.
   * A field it fell back on must not count as settled, or the gate would let a
   * producer through on the Director's defaults, which is the failure this
   * whole path exists to stop.
   */
  onApply: (next: PieceDraft, decided: readonly string[]) => void;
  /*
   * THE ONE FIELD THE DIRECTOR WILL NOT GUESS, so Basic has to offer it.
   *
   * `validatePiece` refuses a piece with no name, and the prompt tells the brain
   * "Do not guess a name" -- deliberately, because an invented name is exactly
   * the field that LOOKS chosen. Both are right, and together they left Basic
   * unfinishable: the summary said "Name: not decided", the disabled button
   * said "Give the piece a name", and the only input that could was on the
   * Advanced tab. Told what was wrong, and given nowhere to fix it.
   */
  onNameChange: (name: string) => void;
  /*
   * The producer's own sentence, kept verbatim as the project's brief.
   * The board generator seeds its concept box from it, so a piece described at
   * length here no longer arrives with an empty brief.
   */
  onBriefChange: (brief: string) => void;
}) {
  const [message, setMessage] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [thinking, setThinking] = useState(false);
  const [proposal, setProposal] = useState<SetupProposal | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function ask() {
    const text = message.trim();
    if (!text || thinking) return;
    setThinking(true);
    setNote(null);
    try {
      const res = await fetch("/api/studio/setup-proposal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, draft }),
      });
      const body = (await res.json().catch(() => null)) as {
        proposal?: SetupProposal;
        brainOnline?: boolean;
        note?: string;
        error?: string;
      } | null;
      if (!res.ok || !body?.proposal) {
        setNote(body?.error ?? `The Director could not answer (HTTP ${res.status}).`);
      } else {
        setProposal(body.proposal);
        /*
         * APPLIED IMMEDIATELY, and that is not the same as created. The fields
         * fill in so the producer can see and edit them on the Advanced tab;
         * nothing is written until they press Create the piece.
         */
        onApply(
          body.proposal.draft,
          SETUP_DECISIONS
            .map((entry) => entry.field)
            .filter((field) => !body.proposal!.unfilled.includes(field)),
        );
        /*
         * CLEARED, so the next thing typed is an ANSWER rather than a re-ask.
         *
         * The Director asks a follow-up question and the box still held the
         * paragraph that produced it, so the only apparent move was to press
         * the same button on the same words. That is not a conversation; it is
         * a form with a rhetorical question on it. The turn is kept above the
         * reply box so nothing feels lost, and the route already carries the
         * draft forward, so a short answer refines rather than restarts.
         */
        /* The FIRST thing they said is the brief; later turns are refinements. */
        if (!asked) onBriefChange(text);
        setAsked(text);
        setMessage("");
        if (body.note) setNote(body.note);
      }
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : "The Director could not answer.");
    }
    setThinking(false);
  }

  const look = styleCatalogEntry(draft.styleCatalogId);

  return (
    /*
     * TWO COLUMNS, DESKTOP ONLY. This stacked the answer UNDER the question in a
     * 768px column, so on a 1900px screen two thirds was empty and "what the
     * Director understood" sat below the fold -- the producer typed, submitted,
     * then scrolled to find out what happened. Side by side, the proposal lands
     * next to the words that produced it.
     */
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="flex flex-col">
        <h2 className="text-sm font-semibold text-fg">
          {asked ? "Answer, or say more" : "Describe the piece"}
        </h2>
        <p className="mt-1 text-meta leading-snug text-muted">
          {asked
            ? "Everything below is kept. A short answer refines it; it does not start over."
            : "Say what you want to make in your own words. The Director fills the form in and shows you what it decided. Nothing is created until you say so."}
        </p>

        {asked ? (
          <p
            title={asked}
            className="mt-2.5 line-clamp-2 rounded-lg border border-line bg-panel px-3 py-2 text-meta leading-snug text-muted"
          >
            <span className="font-semibold text-fg">You said:</span> {asked}
          </p>
        ) : null}

        {proposal?.question ? (
          <p className="mt-2.5 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs leading-relaxed text-fg">
            {proposal.question}
          </p>
        ) : null}

        <div className="mt-2.5">
          <Textarea
            rows={asked ? 5 : 9}
            value={message}
            placeholder={asked
              ? "Answer the question, or add anything else that matters."
              : "A three minute night piece. One figure moving through a wet city, cold light, one warm lamp. Nobody speaks."}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void ask();
            }}
          />
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button onClick={() => void ask()} disabled={!message.trim() || thinking}>
            {thinking ? "Reading…" : asked ? "Send" : "Ask the Director"}
          </Button>
          <span className="text-xs text-muted">Or press Cmd/Ctrl + Enter.</span>
        </div>
      </section>

      <div className="flex flex-col gap-3">
      {/*
        THE NAME, ALWAYS, IN BOTH STATES.
        `validatePiece` refuses a piece without one, and the Director is told
        not to guess a name because an invented one is the field that LOOKS
        chosen. Both correct, and together they made Basic unfinishable: the
        summary said "not decided", the disabled button said "Give the piece a
        name", and the only input that could was on the other tab.
      */}
      <div className="rounded-xl border border-line bg-panel-2/50 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold text-fg">Name</h3>
          <span className="text-meta text-muted">The Director will not invent one.</span>
        </div>
        <div className="mt-2">
          <TextInput
            value={draft.name}
            placeholder="The Cold Aisle"
            aria-label="Name of the piece"
            onChange={(e) => onNameChange(e.target.value)}
          />
        </div>
        <p className="mt-1.5 text-meta leading-snug text-muted">
          Becomes the project&rsquo;s address and the prefix on every file it renders.
          Nothing else here blocks creation.
        </p>
      </div>

      {note ? (
        <p className="rounded-lg border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">{note}</p>
      ) : null}

      {proposal ? (
        <section className="rounded-xl border border-line bg-panel-2/50 p-4">
          <h3 className="text-sm font-semibold text-fg">What the Director understood</h3>
          {proposal.reading ? (
            <p className="mt-1 text-xs leading-relaxed text-muted">{proposal.reading}</p>
          ) : null}

          <dl className="mt-3 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2">
            <Row label="Kind" value={pieceKind(draft.kindId).label} />
            <Row label="Runtime" value={`${draft.targetSeconds}s`} />
            <Row
              label="Cast"
              value={
                draft.castPolicy === "none" ? "nobody appears"
                  : draft.castPolicy === "ensemble" ? "two people" : "one person"
              }
            />
            <Row label="Look" value={look ? look.name : "decide in the board"} />
            <Row label="Frame" value="16:9" />
          </dl>

          {proposal.unfilled.length > 0 ? (
            <p className="mt-3 rounded-lg border border-line bg-panel px-3 py-2 text-xs leading-relaxed text-muted">
              <strong className="text-fg">Not decided from what you said:</strong>{" "}
              {proposal.unfilled.map((field) => SETUP_FIELD_LABELS[field]).join(", ")}. These are
              showing what the form would use. Say more here, or set them on the Advanced tab.
            </p>
          ) : null}

        </section>
      ) : (
        /*
         * A PLACEHOLDER, NOT AN EMPTY COLUMN. Half a wide screen showing
         * nothing reads as a broken layout; saying what will appear there
         * reads as a form waiting for you.
         */
        <section className="flex min-h-[220px] flex-col items-start justify-center rounded-xl border border-dashed border-line px-4 py-6">
          <h3 className="text-sm font-semibold text-fg">What the Director understood</h3>
          <p className="mt-1.5 max-w-[42ch] text-xs leading-relaxed text-muted">
            Nothing yet. Describe the piece and the Director fills this in: what kind
            of thing it is, how long, who is in it and the look. Every field it could
            not decide from your words is named, so nothing arrives looking chosen when
            it was not.
          </p>
        </section>
      )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line/60 pb-1.5">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-medium text-fg">{value}</dd>
    </div>
  );
}
