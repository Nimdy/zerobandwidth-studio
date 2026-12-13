"use client";
import { useState } from "react";
import { Button, Textarea, PanelTitle } from "@/components/ui/primitives";
import type { DirectorStoryCommand, DirectorStoryReading } from "@/lib/director/story-development-types";
import { DIRECTOR_FRESH_TAKE_TEXT, DIRECTOR_STORY_NOTE_MAX_CHARS } from "@/lib/director/first-conversation";
import { DIRECTOR_STORY_ADOPT_PRESS, directorStoryDraftStaleWords, directorStoryLapseWords } from "@/lib/director/story-adoption-words";

/** An exact-source decision in the existing conversation, never an implicit approval. */
export function DirectorStoryReview({ reading, disabled, onCommand, ideaNote = null, replacesBrief = false }: {
  reading: DirectorStoryReading; disabled: boolean;
  onCommand: (text: string, command: DirectorStoryCommand) => Promise<void>;
  /** The artist's own idea words (first conversation only); with them, Fresh take proposes again from the same idea. */
  ideaNote?: string | null;
  /** The film has a brief, which adopting replaces (its words are kept with the adoption): said before the press. */
  replacesBrief?: boolean;
}) {
  const [revision, setRevision] = useState("");
  const proposal = reading.proposal;
  if (!proposal) return null;
  const adopted = reading.adoption?.proposalMessageId === proposal.binding.messageId;
  if (adopted && reading.adoption?.planningJobId) return null;
  if (adopted) return <section aria-label="Adopted story" className="mb-3 space-y-2 rounded-lg border border-accent/30 p-3 text-xs">
    <p>Your exact story is saved. Film Notes has not started.</p>
    <Button size="xs" disabled={disabled} onClick={() => void onCommand("Start Film Notes.", { kind: "start-film-planning", sourceSha: reading.sourceSha })}>Start Film Notes</Button>
  </section>;
  const freshTake = !!ideaNote?.trim() && ideaNote.length <= DIRECTOR_STORY_NOTE_MAX_CHARS;
  return <section aria-label="Story proposal review" className="mb-3 space-y-2 rounded-lg border border-accent/30 bg-accent/[0.03] p-3 text-xs">
    <div className="flex items-center justify-between gap-2"><PanelTitle>{proposal.content.title}</PanelTitle><span className="text-muted">Story draft v{proposal.binding.revision}</span></div>
    <p className="line-clamp-3 whitespace-pre-wrap leading-relaxed">{proposal.content.outline}</p>
    <details><summary className="focusable cursor-pointer text-muted">Read the exact story · {proposal.content.outline.length} characters</summary>
      <p className="mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap leading-relaxed">{proposal.content.outline}</p>
    </details>
    <details><summary className="focusable cursor-pointer text-muted">Proposed people and places · review before adoption</summary>
      <div className="mt-2 max-h-44 space-y-2 overflow-y-auto">
        {proposal.content.characters.map(row => <div key={row.name}><p className="font-medium">{row.name} · {row.role}{row.libraryId && <span className="ml-1 text-accent">· from your library</span>}</p><p className="leading-relaxed text-muted">{row.design}</p>{row.castForm && <p className="text-muted">Shot reference: {row.castForm.form} · {row.castForm.pronoun} · {row.castForm.embodiment}</p>}</div>)}
        {proposal.content.locations.map(row => <div key={row.name}><p className="font-medium">{row.name}{row.libraryId && <span className="ml-1 text-accent">· from your library</span>}</p><p className="leading-relaxed text-muted">{row.description}</p></div>)}
      </div>
    </details>
    {/* The Director's own refusal, word for word (`exactStory`): why this draft cannot be adopted, and the next press. */}
    {reading.stale && <p role="alert" className="text-warm">{reading.lapsed?.proposalMessageId === proposal.binding.messageId
      ? directorStoryLapseWords(reading.lapsed.cause, proposal.binding.revision) : directorStoryDraftStaleWords(proposal.binding.revision)}</p>}
    <Button size="xs" disabled={disabled || reading.stale} onClick={() => void onCommand(`Adopt this exact story version ${proposal.binding.revision} and start Film Notes.`, { kind: "adopt-story", binding: proposal.binding })}>{DIRECTOR_STORY_ADOPT_PRESS}</Button>
    <p className="text-2xs text-muted">{replacesBrief
      ? "Adopting saves this exact story as the film’s story in place of your brief; your brief’s words are kept with the adoption."
      : "Saves this exact outline."} The Planner’s reading will need review. No images or video are authorized.</p>
    <details><summary className="focusable cursor-pointer text-muted">Change something…</summary>
      <Textarea aria-label="Story revision request" value={revision} onChange={event => setRevision(event.target.value)} maxLength={2000} rows={2} className="mt-2" />
      <Button size="xs" disabled={disabled || reading.stale || !revision.trim()} onClick={() => void onCommand(revision.trim(), { kind: "revise-story", binding: proposal.binding, note: revision.trim() })}>Revise this story</Button>
    </details>
    {freshTake && <div className="space-y-1">
      <Button size="xs" variant="ghost" disabled={disabled} onClick={() => void onCommand(DIRECTOR_FRESH_TAKE_TEXT, { kind: "propose-story", sourceSha: reading.sourceSha, note: ideaNote! })}>✦ Fresh take</Button>
      <p className="text-2xs text-muted">Writes a new draft from your idea. This draft stays in the conversation; nothing is adopted.</p>
    </div>}
  </section>;
}
