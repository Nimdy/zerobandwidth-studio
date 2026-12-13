"use client";
import { BrainNote, BrainVoiceBlock } from "@/components/director-brain/brain-ui";
import { brainReplyParts, type DirectorBrainDetail } from "@/lib/director/turn-trace-view";

/**
 * THE TURN'S CONVERSATION, BY WHO WROTE EACH PART (Director Brain redesign, 2026-12-01): the artist's words, the server's
 * own statements, and the model's words, whole and wrapped, as the chat's own reader returns them (its withheld-words scrub
 * applies). Who wrote which part is the delivery record's (`brainReplyParts`), never guessed. Where the Brain may not show
 * the words (an evaluation or experiment turn, a turn whose origin was never recorded, the header chat) it says why.
 */

const WRITER = {
  server: { voice: "server" as const, who: "Server (Studio)", note: "Written by the application, not a model." },
  model: { voice: "model" as const, who: "Model", note: "Written by a model and checked by the server before delivery." },
  mixed: { voice: "mixed" as const, who: "Model, then a server statement", note: "The record names a model's text and a server statement in this part without recording where one ends, so it is not split." },
  unrecorded: { voice: "mixed" as const, who: "Delivered reply", note: "The record does not say which part a model wrote." },
};

export function brainOmittedWords(detail: Pick<DirectorBrainDetail, "messages" | "trace">): string | null {
  if (detail.trace.summary.branch === "replay") return "A replayed request: the request ledger returned the stored answer again, and this turn wrote no message of its own.";
  switch (detail.messages.omitted) {
    case "evaluation": return "An evaluation or experiment turn: its words are never shown here.";
    case "origin-unknown": return "Recorded before live capture: who made this turn was never recorded, so its words are withheld as an evaluation's would be. The project's own conversation still shows them.";
    case "machine-scope": return "The header chat with no project: its words are not stored with a project and are not shown here.";
    case "not-found": return "The turn's messages are no longer in the project's conversation window.";
    default: return null;
  }
}

export function BrainConversation({ detail, model }: { detail: DirectorBrainDetail | null; model?: string | null }) {
  if (!detail) return <p className="text-sm text-muted">The turn&apos;s stored record has not been read yet.</p>;
  const omitted = brainOmittedWords(detail);
  if (omitted) return <BrainNote tone={detail.messages.omitted === "not-found" || detail.trace.summary.branch === "replay" ? "muted" : "warm"} data-brain-conversation={detail.messages.omitted ?? "replay"}>{omitted}</BrainNote>;
  const { user, assistant } = detail.messages;
  const parts = brainReplyParts(detail);
  const time = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString([], { hour12: false }) : iso; };
  return (
    <div className="space-y-4" data-brain-conversation="shown">
      {user ? <BrainVoiceBlock voice="artist" who="Artist" meta={time(user.ts)} data-brain-voice="artist">{user.text}</BrainVoiceBlock>
        : <BrainNote>No artist message is recorded for this turn.</BrainNote>}
      {assistant && parts ? parts.map((part, index) => {
        const meta = WRITER[part.writer];
        return (
          <BrainVoiceBlock key={index} voice={meta.voice} who={part.writer === "model" && model ? `Model · ${model}` : part.writer === "mixed" && model ? `Model · ${model}, then a server statement` : meta.who} data-brain-voice={part.writer}
            meta={`${index === 0 ? `${time(assistant.ts)} · ` : ""}recorded as “${part.recorded}”`}>
            {part.text}
          </BrainVoiceBlock>
        );
      }) : <BrainNote>No reply was stored for this turn.</BrainNote>}
      {assistant && parts && <p className="text-xs leading-5 text-muted">{`Who wrote each part is read from the delivery record. ${[...new Set(parts.map(part => WRITER[part.writer].note))].join(" ")}`}</p>}
    </div>
  );
}
