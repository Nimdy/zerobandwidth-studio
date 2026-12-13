import "server-only";
import { BrainError, brainChat } from "@/lib/brain/client";
import { extractJson, type ChatMsg } from "@/lib/brain/prompts";
import { DIRECTOR_PLAIN_WITHHELD, directorInstructionPieces, directorPackVocabulary, directorPlainAnswer, type DirectorInstruction } from "./plain-names";
import { startRoomPass, type RoomPassDependencies } from "@/lib/brain/room-pass";
import { readDirectorMessages } from "@/lib/projects/director";
import { adoptProjectStoryIfCurrent, createProject, getProjectReadOnly, recordDirectorStoryPlanningJob } from "@/lib/projects/store";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { listCharacters } from "@/lib/projects/character-store";
import { getLocation, listLocations } from "@/lib/projects/location-store";
import { planningCastDigest, planningCastableDigest } from "@/lib/projects/planning/sources";
import { DIRECTOR_STORY_NOTE_MAX_CHARS, directorIdeaLengthMismatch, directorLengthClock, directorLibraryNamesIn, directorTypedStoryNote, directorTypedStoryRequest,
  type DirectorFirstConversationProject, type DirectorFirstConversationState } from "./first-conversation";
import { CHARACTER_CAST_EMBODIMENTS, CHARACTER_CAST_FORM_MAX_CHARS, CHARACTER_CAST_PRONOUNS, castFormWriterRule, parseCharacterCastForm, splitCastFormAppearance } from "@/lib/projects/character-cast-form";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { queuePlanningRun } from "@/lib/projects/planning/planning-route-server";
import { planningJsonValue, planningSha, type PlanningJob } from "@/lib/projects/planning/staleness";
import { getPlanningJob } from "@/lib/projects/planning/job-store";
import { readExistingDirectorLedger } from "./read-store";
import { directorStoryAdoptionState, pinnedDirectorStoryMessage } from "./story-adoption-server";
import { DIRECTOR_STORY_ADOPT_PRESS, directorStoryAlreadyAdoptedWords, directorStoryDraftStaleWords, directorStoryLapseWords } from "./story-adoption-words";
import { DIRECTOR_FILM_PLANNING_STAGES, DIRECTOR_STORY_NOUNS, directorStageNouns, directorStatedVersions, directorStatedVersionWords, resolveDirectorStatedVersions } from "./stated-version";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import { directorRequestConflictWords, directorRequestHead, directorRequestScopedVersions } from "./request-head";
import { directorAnswerProvenance, directorProvenanceRecords, directorWithheldBy } from "./answer-provenance";
import { directorRoutedCalls, selectDirectorModel, type DirectorModelSelection } from "./model-routing";
import type { CharacterCastFormV1, Project } from "@/lib/projects/types";
import type { DirectorAnswerProvenanceCall, DirectorConversationMessage, DirectorConversationReading } from "./conversation-types";
import type { DirectorStoryBinding, DirectorStoryCommand, DirectorStoryContent, DirectorStoryProposal, DirectorStoryReading, DirectorStoryDecision } from "./story-development-types";

export { directorStorySourceSha } from "@/lib/projects/director-story-source";
const SHA = /^[a-f0-9]{64}$/;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function words(value: unknown, max: number, field: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new PlanningError(`Story ${field} must be nonempty text of at most ${max} characters.`, 400);
  return value;
}

/**
 * Generation constraints; the historical proposal reader below still reads every earlier proposal.
 * `existing` is offered only when the artist's own words name castable library assets, so a request that
 * names none sends exactly the schema it always did.
 */
function storyGenerationSchema(characterCount: number, existing: false | { readonly characters: boolean; readonly locations: boolean } = false): Record<string, unknown> {
  const text = (maxLength: number) => ({ type: "string", minLength: 1, maxLength });
  /* Only the kind the artist named carries the mark (owner live test, 2026-11-16: a draft that named Bandwidth marked
     an invented place, "Neon Gutter Nook", as existing, and the whole draft was refused). */
  const people = !!existing && existing.characters, places = !!existing && existing.locations;
  const mark = { existing: { type: "boolean" } };
  /*
   * NAMES BEFORE PROSE (r15, STORY-WRITER-DIAGNOSIS.md). Constrained decoding writes the properties in this order, and with
   * title and outline first the 4B wrote the whole story before any name existed, then invented names for "the lake" and
   * "a small figure" that its outline never used: 10 of 11 fresh first answers refused by the outline check, against 0 of 4
   * revisions, whose prompt already carried the names. So the characters and locations are chosen first and the outline is
   * written with them in context. The reader (`parseDirectorStoryContent`) rebuilds a fixed key order, so the parsed content
   * and its sha do not depend on this order; the outline check is unchanged.
   */
  return {
    type: "object", additionalProperties: false, required: ["characters", "locations", "title", "outline"],
    properties: {
      characters: { type: "array", minItems: characterCount, maxItems: characterCount, items: {
        type: "object", additionalProperties: false, required: ["name", "role", "design", "castForm", ...(people ? ["existing"] : [])],
        properties: { name: text(60), role: text(200), design: text(700), castForm: {
          type: "object", additionalProperties: false, required: ["embodiment", "form", "pronoun"],
          properties: { embodiment: { type: "string", enum: CHARACTER_CAST_EMBODIMENTS },
            form: text(CHARACTER_CAST_FORM_MAX_CHARS),
            pronoun: { type: "string", enum: CHARACTER_CAST_PRONOUNS } },
        }, ...(people ? mark : {}) },
      } },
      locations: { type: "array", minItems: 2, maxItems: 2, items: {
        type: "object", additionalProperties: false, required: ["name", "description", ...(places ? ["existing"] : [])],
        properties: { name: text(60), description: text(700), ...(places ? mark : {}) },
      } },
      // The pinned sampler refuses a {1,12000} repetition. The proposal reader
      // still enforces the full 12,000-character limit without truncating it.
      title: text(120), outline: { type: "string", minLength: 1 },
    },
  };
}
/**
 * A FIELD THE DECODER CUT ENDS AT ITS LAST WHOLE SENTENCE (Four Seasons take 2, 2026-11-19). The story grammar caps a
 * place description or a character design at 700 characters, and a model still writing at the cap is stopped
 * mid-word: The Cabin's description ended "It is a慰", the small model drifting into another script in its last
 * token. A field exactly at its cap was cut, so it ends at its last full sentence; one with no sentence end is left as
 * it was, and nothing under its cap changes.
 */
export function endAtSentence(text: string, cap: number): string {
  if (text.length < cap) return text;
  const whole = /^[\s\S]*[.!?]["'”’)\]]?(?=\s|$)/.exec(text);
  return whole && whole[0].trim().length > 0 ? whole[0].trim() : text;
}
/** The story answer's capped fields, each ended at its last whole sentence (`endAtSentence`). Arrays are never trimmed. */
function endCappedFields(value: unknown): unknown {
  if (!object(value)) return value;
  const rows = (list: unknown, fields: readonly (readonly [string, number])[]) => Array.isArray(list)
    ? list.map(row => object(row) ? { ...row, ...Object.fromEntries(fields.filter(([key]) => typeof row[key] === "string").map(([key, cap]) => [key, endAtSentence(row[key] as string, cap)])) } : row)
    : list;
  return { ...value, characters: rows(value.characters, [["role", 200], ["design", 700]]), locations: rows(value.locations, [["description", 700]]) };
}
function libraryId(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value !== "string" || !value || value.length > 200 || /\s/.test(value)) throw new PlanningError("A library-cast asset needs its exact library record id.", 400);
  return value;
}
/**
 * WHY A PROPOSED PERSON'S FORM WAS REFUSED, IN THE ARTIST'S WORDS. A form is what render text says in place of the name
 * ("a woman"), and the cast form's reader (`parseCharacterCastForm`) refuses what someone wears or looks like there and
 * any shape it cannot use; its message names the record's field, which belongs in the server log, not the conversation.
 */
export function directorStoryCastFormWords(name: string, error: string): string {
  const who = name.trim().slice(0, 60) || "one of the people";
  const worn = /describes clothing or appearance \(([^)]*)\)/.exec(error)?.[1];
  return worn
    ? `The story writer described ${who} by what they wear or look like (${worn}) instead of what they are, such as “a woman”; what someone wears is written later, on the Cast step. No story was drafted; ask again for a new one.`
    : `The story writer described ${who} in a way the Studio cannot use: it should be a short phrase saying what they are, such as “a woman”, with he, she, they or it. No story was drafted; ask again for a new one.`;
}
/** The outline check's own sentence (Film Notes grounds every proposed name in the adopted outline). */
export const DIRECTOR_STORY_OUTLINE_CHECK = "The outline must name every proposed character and location so Film Notes can ground them in the approved story.";
/**
 * NO DRAFT, SAID PLAINLY (r15, C2 of STORY-WRITER-DIAGNOSIS.md). When the outline check still refuses after its one
 * repair, the reply was the check's bare sentence, which never said that no story was drafted or what is waiting; the
 * artist's next "yes that's the one, use it" then had nothing to use. The check's sentence and the missing names stay in
 * the call's `why`; the artist reads what happened and what, if anything, still waits for a decision.
 */
export function directorStoryOutlineRefusalWords(missing: readonly string[], waitingRevision: number | null): string {
  const names = missing.slice(0, 6).map(name => `“${name.slice(0, 60)}”`), them = missing.length === 1 ? "it" : "them";
  const proposed = names.length ? `the writer proposed ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`} but its story never used ${them}` : "the writer's story left out a person or place it proposed";
  return waitingRevision === null
    ? `No story was drafted: ${proposed}. Nothing is waiting for you to adopt; ask again for a draft.`
    : `No new story was drafted: ${proposed}. Story draft ${waitingRevision}, shown earlier, is still the one waiting for your decision; ask again for a new draft.`;
}
export function parseDirectorStoryContent(value: unknown): DirectorStoryContent {
  if (!object(value) || Object.keys(value).some(key => !["title", "outline", "characters", "locations"].includes(key))) throw new PlanningError("The story proposal has unsupported fields.", 400);
  const title = words(value.title, 120, "title"), outline = words(value.outline, 12000, "outline");
  if (!Array.isArray(value.characters) || value.characters.length > 8 || !Array.isArray(value.locations) || !value.locations.length || value.locations.length > 8) throw new PlanningError("The story needs bounded character and location proposals.", 400);
  // `libraryId` is additive: absent, a row (and so every earlier proposal's content hash) reads exactly as before.
  const characters = value.characters.map(row => {
    if (!object(row) || Object.keys(row).some(key => !["name", "role", "design", "castForm", "libraryId"].includes(key))) throw new PlanningError("A character proposal has unsupported fields.", 400);
    let castForm = row.castForm === undefined ? null : parseCharacterCastForm(row.castForm);
    let design = words(row.design, 700, "character design");
    if (castForm && !castForm.ok && object(row.castForm)) {
      /* Appearance the writer put in `form` belongs in `design`: split it, re-read the head with the same reader, and keep
         the whole phrase in the design. Anything that does not split into a valid head is refused as before. */
      const split = splitCastFormAppearance(row.castForm as { embodiment: unknown; form: unknown; pronoun: unknown });
      if (split) {
        const sentence = `${split.moved.charAt(0).toUpperCase()}${split.moved.slice(1)}.`;
        const kept = design.toLowerCase().includes(split.moved.toLowerCase()) ? design : `${design} ${sentence}`;
        const reread = parseCharacterCastForm(split.form);
        if (kept.length <= 700 && reread.ok) {
          console.warn(`Director story proposal: moved appearance out of castForm.form into design for ${typeof row.name === "string" ? row.name : "a character"}: "${split.moved}" -> "${split.form.form}"`);
          design = kept; castForm = reread;
        }
      }
    }
    if (castForm && !castForm.ok) {
      /* The artist reads plain words; the record's field path stays in the server log (Director baseline probe 006,
         2026-11-23: "castForm.form describes clothing or appearance (hair)…" reached the conversation). */
      console.warn(`Director story proposal refused: ${castForm.error}`);
      throw new PlanningError(directorStoryCastFormWords(typeof row.name === "string" ? row.name : "", castForm.error), 400);
    }
    const id = libraryId(row.libraryId);
    return { name: words(row.name, 60, "character name"), role: words(row.role, 200, "character role"), design,
      ...(castForm?.ok && castForm.value ? {castForm:castForm.value} : {}), ...(id ? { libraryId: id } : {}) };
  });
  const locations = value.locations.map(row => {
    if (!object(row) || Object.keys(row).some(key => !["name", "description", "libraryId"].includes(key))) throw new PlanningError("A location proposal has unsupported fields.", 400);
    const id = libraryId(row.libraryId);
    return { name: words(row.name, 60, "location name"), description: words(row.description, 700, "location description"), ...(id ? { libraryId: id } : {}) };
  });
  for (const group of [characters, locations]) if (new Set(group.map(row => row.name.trim().toLowerCase())).size !== group.length) throw new PlanningError("Each proposed asset needs a distinct name.", 400);
  for (const group of [characters, locations]) {
    const ids = group.flatMap(row => row.libraryId ? [row.libraryId] : []);
    if (new Set(ids).size !== ids.length) throw new PlanningError("One library record can be cast only once in a story.", 400);
  }
  if ([...characters, ...locations].some(row => !outline.toLowerCase().includes(row.name.trim().toLowerCase()))) throw new PlanningError(DIRECTOR_STORY_OUTLINE_CHECK, 422);
  return { title, outline, characters, locations };
}
export function parseDirectorStoryBinding(value: unknown): DirectorStoryBinding {
  if (!object(value) || Object.keys(value).some(key => !["projectId", "messageId", "revision", "contentSha", "sourceSha"].includes(key))
    || typeof value.projectId !== "string" || !value.projectId || typeof value.messageId !== "string" || !value.messageId
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1 || typeof value.contentSha !== "string" || !SHA.test(value.contentSha)
    || typeof value.sourceSha !== "string" || !SHA.test(value.sourceSha)) throw new PlanningError("Review the exact current story proposal before deciding.", 400);
  return value as unknown as DirectorStoryBinding;
}
export function parseDirectorStoryCommand(value: unknown): DirectorStoryCommand | null {
  if (!object(value) || typeof value.kind !== "string") return null;
  const fields: Record<string, readonly string[]> = { "propose-story": ["kind", "sourceSha", "note"], "revise-story": ["kind", "binding", "note"],
    "adopt-story": ["kind", "binding"], "start-film-planning": ["kind", "sourceSha"], "create-film": ["kind", "name", "targetSeconds"] };
  const allowedFields = fields[value.kind];
  if (!allowedFields) return null;
  if (Object.keys(value).some(key => !allowedFields.includes(key))) throw new PlanningError("This story action has unsupported fields.", 400);
  if (value.kind === "create-film") {
    if (!Number.isSafeInteger(value.targetSeconds) || Number(value.targetSeconds) < 4 || Number(value.targetSeconds) > 120) throw new PlanningError("Choose a film target between 4 and 120 seconds.", 400);
    return { kind: value.kind, name: words(value.name, 120, "project name"), targetSeconds: Number(value.targetSeconds) };
  }
  if (value.kind === "adopt-story") return { kind: value.kind, binding: parseDirectorStoryBinding(value.binding) };
  if (value.kind === "revise-story") return { kind: value.kind, binding: parseDirectorStoryBinding(value.binding), note: words(value.note, 2000, "revision request") };
  if (typeof value.sourceSha !== "string" || !SHA.test(value.sourceSha)) throw new PlanningError("The current project source is required.", 400);
  if (value.kind === "start-film-planning") return { kind: value.kind, sourceSha: value.sourceSha };
  return { kind: "propose-story", sourceSha: value.sourceSha, note: words(value.note, 4000, "assignment") };
}

/** GET projects immutable conversation records; it cannot generate, adopt or queue. */
export async function readDirectorStory(project: Project, supplied?: readonly DirectorConversationMessage[]): Promise<DirectorStoryReading> {
  const messages = withPinnedStory(project, supplied ?? await readDirectorMessages(project.id, 1000)), sourceSha = directorStorySourceSha(project);
  const marker = project.directorStoryAdoption;
  const proposals = recordedStoryProposals(project, messages);
  const proposal = proposals.at(-1) ?? null;
  /* An adoption is the exact draft and the words it wrote (story-adoption-server.ts): a later name, length or cast-policy
     change keeps it, and changed story words or a written brief end it. `decision.sourceSha` stays the source at adoption.
     WITH A MARKER, THE MARKER IS THE ONLY ADOPTION (wave-2 review, 2026-11-23). The conversation keeps every earlier
     adopt reply; with no source fence left on them, an earlier draft whose words were typed back after a later adoption
     read as adopted here while the marker, the planner and its designs said the adoption had lapsed. The replies count
     only on a project adopted before the marker existed. */
  const decisions: DirectorStoryDecision[] = marker
    ? marker.version === 1 ? [{ kind: "adopt", proposalMessageId: marker.proposalMessageId, contentSha: marker.contentSha, sourceSha: marker.sourceSha, planningJobId: marker.planningJobId }] : []
    : messages.flatMap(message => message.role === "assistant" && message.conversation?.storyDecision ? [message.conversation.storyDecision] : []);
  const adoption = decisions.findLast(decision => decision.kind === "adopt" && proposals.some(row => row.binding.messageId === decision.proposalMessageId
    && row.binding.contentSha === decision.contentSha && row.content.outline === project.treatment && !project.brief?.trim())) ?? null;
  const adoptedProposal = adoption ? proposals.find(row => row.binding.messageId === adoption.proposalMessageId) ?? null : null;
  /* Why a recorded adoption stopped counting, named for the card and the refusal; the record cause when the draft itself could not be read. */
  const state = marker && !adoption ? directorStoryAdoptionState(project, messages.find(message => message.id === marker.proposalMessageId) ?? null) : null;
  const lapsed = marker && !adoption ? { proposalMessageId: marker.proposalMessageId, cause: state && "lapsed" in state ? state.lapsed : "record" as const } : null;
  return { sourceSha, proposal, adoption, adoptedProposal, stale: !!proposal && proposal.binding.sourceSha !== sourceSha && adoptedProposal !== proposal, ...(lapsed ? { lapsed } : {}) };
}

/** The conversation a story is read from: the display window, and the exact adopted draft's pinned row when it fell out. */
function withPinnedStory(project: Pick<Project, "id" | "directorStoryAdoption">, supplied: readonly DirectorConversationMessage[]): DirectorConversationMessage[] {
  const messages = [...supplied], marker = project.directorStoryAdoption;
  // The chat display window must not evict the exact adopted story: its one pinned row (`pinnedDirectorStoryMessage`).
  if (marker?.version === 1 && !messages.some(message => message.id === marker.proposalMessageId)) {
    const pinned = pinnedDirectorStoryMessage(project);
    if (pinned) messages.push(pinned);
  }
  return messages;
}
/** Every recorded story draft whose binding and words check, oldest first; the conversation's own records. */
function recordedStoryProposals(project: Pick<Project, "id">, messages: readonly DirectorConversationMessage[]): DirectorStoryProposal[] {
  return [...messages].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id)).flatMap(message => {
    const proposal = message.role === "assistant" ? message.conversation?.story : null;
    if (!proposal || proposal.binding.projectId !== project.id || proposal.binding.messageId !== message.id) return [];
    try {
      parseDirectorStoryBinding(proposal.binding);
      const content = parseDirectorStoryContent(proposal.content);
      return planningSha(planningJsonValue(content)) === proposal.binding.contentSha ? [proposal] : [];
    } catch { return []; }
  }).sort((a, b) => a.binding.revision - b.binding.revision);
}

/**
 * THE STORY DRAFT A REVISION'S WORDS STATE, RESOLVED BEFORE IT IS ADMITTED (shared repair S2, 2026-11-26): the story
 * owner's equivalent of `directorStatedPlanningVersionRefusal`. A revision is bound to the draft waiting; words that name
 * another recorded draft ("Revise this story like draft 1", "like the previous one"), the adopted one when it is not the
 * one waiting, a planning artifact by its Film name, any draft set aside ("not draft 2"), or a draft that matches no record
 * or more than one, are refused with a clarification that names the drafts, and nothing is drafted or queued. A match, or
 * words that state no draft of the story, are unchanged. Adoption is untouched: it is the artist's press, as on deploy 205.
 * `messages` are the conversation the reading was made from. Null admits; a string is the refusal.
 */
export function directorStatedStoryDraftRefusal(project: Pick<Project, "id" | "directorStoryAdoption">, messages: readonly DirectorConversationMessage[], reading: DirectorStoryReading,
  binding: DirectorStoryBinding, text: string): string | null {
  if (!directorStatedVersions(text).length) return null; // no draft stated: the revision is unchanged
  const adopted = reading.adoption?.proposalMessageId ?? null;
  const records = recordedStoryProposals(project, withPinnedStory(project, messages)).map(row => ({ id: row.binding.messageId, version: row.binding.revision,
    status: row.binding.messageId === adopted ? "accepted" : "draft" }));
  const bound = records.find(row => row.id === binding.messageId) ?? { id: binding.messageId, version: binding.revision, status: binding.messageId === adopted ? "accepted" : "draft" };
  /* Only the draft waiting is a draft; an earlier one is earlier, so "the draft" names the one waiting. */
  const scoped = records.map(row => row.status === "draft" && row.id !== bound.id ? { ...row, status: "earlier" } : row);
  const scope = { records: scoped, bound, ownNouns: DIRECTOR_STORY_NOUNS, otherNouns: DIRECTOR_FILM_PLANNING_STAGES.flatMap(directorStageNouns) };
  return directorStatedVersionWords(resolveDirectorStatedVersions(text, scope, directorRequestScopedVersions(text)), scope, {
    artifact: "story", short: row => `draft ${row.version}`, status: row => row.status === "accepted" ? "adopted" : row.id === bound.id ? "waiting" : "earlier",
    waiting: "the draft waiting",
    rule: "A revision rewrites the draft it answers, and reads only that draft.",
    next: `Only story draft ${bound.version} can be revised now: reply “Revise this story …” with what to change in draft ${bound.version}, or press “${DIRECTOR_STORY_ADOPT_PRESS}” to adopt it.`,
  });
}

/** Synchronous ledger read used at the existing project's final precommit fence. */
function assertStoryHead(projectId: string, binding: DirectorStoryBinding): void {
  const rows = readExistingDirectorLedger(db => db.prepare("SELECT action_json FROM director_ledger WHERE project_id = ? AND kind = 'project-chat-director' ORDER BY updated_at DESC LIMIT 1000").all(projectId) as { action_json: string | null }[]) ?? [];
  const proposals = rows.flatMap(row => {
    try {
      const message = JSON.parse(row.action_json ?? "null")?.message as DirectorConversationMessage | undefined;
      const proposal = message?.conversation?.story;
      return proposal && proposal.binding.projectId === projectId && proposal.binding.messageId === message?.id ? [{ proposal, ts: message.ts, id: message.id }] : [];
    } catch { return []; }
  }).sort((a, b) => a.proposal.binding.revision - b.proposal.binding.revision || a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
  const latest = proposals.at(-1)?.proposal.binding;
  if (!latest || planningSha(planningJsonValue(latest)) !== planningSha(planningJsonValue(binding))) throw new PlanningError("The story proposal changed before adoption. Review its latest version.", 409);
}

function exactStory(project: Project, reading: DirectorStoryReading, binding: DirectorStoryBinding, revising = false): DirectorStoryProposal {
  const current = reading.proposal;
  if (binding.projectId !== project.id || !current || planningSha(planningJsonValue(binding)) !== planningSha(planningJsonValue(current.binding))) throw new PlanningError("That is not the current story proposal. Review its latest version.", 409);
  if (!revising && reading.adoption?.proposalMessageId === binding.messageId) throw new PlanningError(directorStoryAlreadyAdoptedWords(binding.revision, !!reading.adoption.planningJobId), 409);
  if (reading.stale) throw new PlanningError(reading.lapsed?.proposalMessageId === binding.messageId
    ? directorStoryLapseWords(reading.lapsed.cause, binding.revision) : directorStoryDraftStaleWords(binding.revision), 409);
  return current;
}

/** A closed, deterministic formatting edit; unsupported creative requests never fall through to a model. */
function storyFormattingAnchor(text: string): string | null {
  const clean = directorConversationEntry(text).text;
  if (!/^(?:please\s+)?(?:revise|change)\s+(?:this|the)\s+story\s+formatting\s+only\b/i.test(clean)) return null;
  const match = /^(?:please\s+)?(?:revise|change)\s+(?:this|the)\s+story\s+formatting\s+only\s*[;:.]\s*insert\s+a\s+blank\s+line\s+immediately\s+before\s+(?:"([^"\r\n]+)"|“([^”\r\n]+)”)([\s\S]*)$/i.exec(clean);
  const clauses = match?.[3].replace(/^[;.\s]+/, "").split(/[.;]\s*/).filter(clause => clause.trim()).map(clause => clause.trim());
  if (!match || clean.length > 2000 || clauses?.some(clause => ![
    /^(?:preserve|keep)\s+(?:all|every)\s+(?:existing\s+)?words?(?:\s+and\s+(?:(?:all|every)\s+)?(?:existing\s+)?(?:assets?|asset\s+descriptions?))?(?:\s+unchanged)?$/i,
    /^do\s+not\s+(?:adopt|accept|save|generate)(?:\s+(?:or|and|adopt|accept|save|generate|anything|it|images?|clips?|media))*$/i,
    /^return\s+(?:one|an?)\s+unaccepted\s+(?:formatting\s+)?proposal\s+for\s+review$/i,
  ].some(pattern => pattern.test(clause)))) throw new PlanningError("A format-only revision may insert one blank line before one exact quoted anchor and preserve every word and asset. Additional creative edits require their own revision.", 409);
  return match[1] ?? match[2];
}

/**
 * A revision of a draft named by its number or ordinal alone ("Rewrite draft 1 so it starts at noon", "Rework the second
 * draft"), or by taking it up and changing it ("Take the first draft and have it end at the door", "Start from draft 2 and
 * make it shorter"), while a story proposal exists. The revision goes through the same version resolver as every other
 * (`directorStatedStoryDraftRefusal`), which clarifies a draft that is not the one waiting. "Use/switch to/update" the
 * draft, and "Take the first draft" with no change asked, are not rewrites.
 */
const DRAFT_REF = String.raw`(?:(?:the|this|that|my|your|our)\s+)?(?:(?:[a-z]+(?:st|nd|rd|th)|first|second|third|original|earlier|previous|older|newer|newest|latest|last|current)\s+)?draft(?:\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))?\b`;
const BARE_DRAFT_REVISE = new RegExp(String.raw`^(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:revise|rewrite|rework|redo|adjust|amend|fix|change)\s+(?:${DRAFT_REF})(?!\s+(?:\d+\s+)?of\b)`, "i");
/* The verbs that ask a draft to change once it is taken up or named as the turn's scope. */
const DRAFT_CHANGE_VERB = String.raw`(?:have|make|let|get|change|rewrite|revise|rework|adjust|amend|fix|redo|end|start|open|close|add|cut|remove|move|turn|shorten|lengthen)`;
const TAKE_DRAFT_REVISE = new RegExp(String.raw`^(?:please\s+)?(?:(?:can|could|would)\s+you\s+(?:please\s+)?)?(?:take|start\s+(?:from|with)|work\s+from|begin\s+(?:from|with))\s+(?:${DRAFT_REF})(?:\s*,\s*|\s+)(?:(?:and|then|but|so)\s+)*(?:please\s+)?${DRAFT_CHANGE_VERB}\b`, "i");
/* A planning record by its app name ("the Film Notes", "the shot list"): a story revision never takes a turn that names one. */
const OTHER_RECORD = new RegExp(String.raw`\bfilm\s+(?:${[...new Set(DIRECTOR_FILM_PLANNING_STAGES.flatMap(directorStageNouns))].join("|")})\b|\bshot\s+lists?\b`, "i");
const SCOPED_DRAFT_CHANGE = new RegExp(String.raw`^${DRAFT_CHANGE_VERB}\b`, "i");
/* A draft scope is the STORY's draft only when it carries a number or ordinal ("draft 2", "the second draft", "the latest draft"),
   says "story", or is bound to the waiting story card ("this draft" while the card is bound). "For the draft, make the logo darker"
   names no story draft. */
const NUMBER_WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve";
const STORY_DRAFT_SCOPE = new RegExp(String.raw`\bstory\b|\b(?:\d+|${NUMBER_WORDS}|[a-z]+(?:st|nd|rd|th)|first|second|third|original|earlier|previous|older|newer|newest|latest|last|current)\b`, "i");
function bareDraftRevision(clean: string, reading: DirectorStoryReading, bound = false): boolean {
  if (!reading.proposal) return false;
  /* The turn read once (`request-head.ts`): a draft named as its scope ("For the second draft, have her wait at the jetty",
     "In story draft 2, make the ending quieter") is a revision of that draft when the request clause opens with a change
     verb and names no planning record; a question keeps every word and is none. The version is the scope's, read again by
     the same resolver below (`directorStatedStoryDraftRefusal`). */
  const read = directorRequestHead(clean);
  if (read.target?.kind === "draft" && (read.target.story || STORY_DRAFT_SCOPE.test(read.target.said) || bound && /^(?:this|that)\s+draft$/i.test(read.target.said.replace(/^(?:the\s+)?/i, ""))) && (read.scopes.some(scope => scope.at === "lead") || !!read.trailing) && SCOPED_DRAFT_CHANGE.test(read.request) && !OTHER_RECORD.test(clean)) return true;
  /* Number words count as digits (round 5, I2): "Rewrite draft two" is "Rewrite draft 2". */
  const draft = new RegExp(String.raw`\bdraft\s*(?:\d+|${NUMBER_WORDS})\b`, "i").test(clean) || /\b(?:first|second|third|fourth|fifth|original|earlier|previous|older|latest|last|current|\d+(?:st|nd|rd|th))\s+draft\b|\b(?:the|this|that|my|your|our)\s+draft\b/i.test(clean);
  return draft && (BARE_DRAFT_REVISE.test(read.request) || TAKE_DRAFT_REVISE.test(read.request));
}
/** The conversation a typed story request is read in: its project and the turns before it, as the route read them. */
export interface DirectorTypedStoryContext {
  readonly project: DirectorFirstConversationProject;
  readonly messages: readonly DirectorConversationMessage[];
  readonly state?: DirectorFirstConversationState | null;
}
/**
 * `context` is the conversation the route read before this turn. With it, a story request on a Film with a brief gets the
 * note the Draft press sends (`directorTypedStoryNote`); without it, or on a Film with no brief, the note is the typed words.
 * A request is BARE only when it is courtesy ("please", "can you", "me"), the request itself and a reference to this film
 * or its brief ("Propose a story for this film."); any other word, a qualifier such as "short", "new" or "20-second"
 * included, is the artist's own, and the whole message goes into the note verbatim (`directorTypedStoryRequest`).
 */
/** The typed create-film request, from the artist's cleaned words; the route's parser and the owner's check share it. */
function typedCreateFilm(clean: string): DirectorStoryCommand | null {
  const create = /^(?:please\s+)?create\s+(?:a\s+)?new\s+film\s+project\s+(?:named|called)\s+["“]?(.+?)["”]?\s+(?:lasting|for)\s+(\d{1,3})\s+seconds[.!]?$/i.exec(clean);
  return create ? parseDirectorStoryCommand({ kind: "create-film", name: create[1], targetSeconds: Number(create[2]) }) : null;
}
export function typedDirectorStoryCommand(text: string, reading: DirectorStoryReading, replyToMessageId?: string, context?: DirectorTypedStoryContext): DirectorStoryCommand | null {
  const clean = directorConversationEntry(text).text;
  /* Two records or two versions in the turn's scope (round 5, I3): the same one question every owner asks; nothing is drafted. */
  const scopeConflict = directorRequestConflictWords(clean);
  if (scopeConflict) throw new PlanningError(scopeConflict, 409);
  const create = typedCreateFilm(clean);
  if (create) return create;
  if (/^(?:please\s+)?(?:adopt|accept|use)\s+(?:this|the)\s+(?:exact\s+)?story(?:\s+and\s+(?:start|continue)\s+(?:film\s+)?planning)?[.!]?$/i.test(clean)) {
    if (!reading.proposal || replyToMessageId !== reading.proposal.binding.messageId) throw new PlanningError("Review the current story proposal before adopting it.", 409);
    return { kind: "adopt-story", binding: reading.proposal.binding };
  }
  /* A draft named by its ordinal or number ("the first story draft", "story draft 1", "draft 2 of the story") is the same
     request: S2 below resolves which draft the words name against the recorded drafts, and asks when it is not the one
     waiting (round 2, S3 VB07: "Revise the first story draft" reached no owner and the first conversation answered it). */
  if (bareDraftRevision(clean, reading, !!reading.proposal && replyToMessageId === reading.proposal.binding.messageId) || /^(?:please\s+)?(?:revise|rewrite|change|rework|redo|adjust|amend|fix|bring\s+back|go\s+back\s+to)\s+(?:(?:this|the)\s+(?:(?:[a-z]+(?:st|nd|rd|th)|original|earlier|previous|older|newer|newest|latest|last|current|\d+(?:st|nd|rd|th))\s+)?(?:story\s+)?(?:story\b|draft\b)|story\s+draft\s+\d+\b|(?:the\s+)?(?:(?:first|second|third|original|earlier|previous|latest|last)\s+)?draft\s+(?:\d+\s+)?of\s+the\s+story\b)/i.test(clean) && (/\bstory\b/i.test(clean) || !/^(?:please\s+)?(?:\w+\s+)?(?:this|the)\s+(?:[a-z0-9]+\s+)?draft\b/i.test(clean) || (!!reading.proposal && replyToMessageId === reading.proposal.binding.messageId)) && (!/^(?:please\s+)?(?:bring|go)\b/i.test(clean) || /\b(?:draft|version|first|second|third|original|previous|earlier|older|latest|last)\b/i.test(clean))) {
    const formatting = storyFormattingAnchor(clean);
    const adoptedFormatting = formatting !== null && !replyToMessageId && reading.adoption?.proposalMessageId === reading.proposal?.binding.messageId;
    if (!reading.proposal || replyToMessageId !== reading.proposal.binding.messageId && !adoptedFormatting) throw new PlanningError("Review the current story proposal before revising it.", 409);
    /* The draft the words state is resolved against the recorded drafts before the revision is admitted (S2); the
       executor checks the words again (`directorStatedStoryDraftRefusal`), and alone when no conversation is given. */
    const refusal = context ? directorStatedStoryDraftRefusal({ id: reading.proposal.binding.projectId, directorStoryAdoption: context.project.directorStoryAdoption },
      context.messages, reading, reading.proposal.binding, clean) : null;
    if (refusal) throw new PlanningError(refusal, 409);
    return { kind: "revise-story", binding: reading.proposal.binding, note: clean };
  }
  if (/^(?:please\s+)?start\s+(?:the\s+)?(?:film\s+notes|film\s+planning)[.!]?$/i.test(clean)) return { kind: "start-film-planning", sourceSha: reading.sourceSha };
  // One reading with the idea lines (`directorTypedStoryRequest`): a negation before the request in its own clause, or a
  // question about an earlier draft, is not a request.
  const request = directorTypedStoryRequest(text);
  if (request) {
    const typed = context ? directorTypedStoryNote(context.project, context.messages, context.state, request.bare ? null : clean) : null;
    if (typed && typed.note === null) {
      throw new PlanningError(`Your brief and this request are longer than the story writer's ${DIRECTOR_STORY_NOTE_MAX_CHARS.toLocaleString("en-US")}-character limit, so no story was drafted. Shorten the brief on the Brief step, or ask in fewer words.`, 409);
    }
    return { kind: "propose-story", sourceSha: reading.sourceSha, note: typed?.note ?? clean };
  }
  /*
   * NO TYPED REPLY BECOMES A STORY REWRITE BY ITSELF (fix round part 2, finding 5). Wave 2 corr-8 read a reply to the
   * pending draft that opened with an edit verb as that draft's revision, and the review found it turned "Correct.",
   * "Move on to the next step.", "Change nothing, it is perfect." and "Cut! That's a wrap, adopt it." into 4B rewrites.
   * A typed reply now keeps the "Story draft N is unchanged." lead and offers "Revise draft N with these words"
   * (`directorDraftRevisePress`); the revision happens on that press, or on "Revise this story …" above.
   */
  return null;
}

interface StoryDependencies {
  readonly brain: RoomPassDependencies["brain"];
  readonly queue: typeof queuePlanningRun;
  /** The writer's model for this turn (wave 2 U6); null while the routing is off, which writes exactly as before. */
  readonly selectModel: () => Promise<DirectorModelSelection | null>;
  /** The queued Film Notes job's record, read back after the queue (S1): its status is what the reply says. */
  readonly job: (id: string) => Pick<PlanningJob, "id" | "status" | "error"> | null;
}
/**
 * WHAT THE FILM NOTES JOB IS, FROM ITS RECORD (S1, failure class 4). "Film Notes is queued" was said whenever the queue
 * returned an id; the runner may already have taken it, finished it or failed it, and an id the store does not hold is
 * no queued pass. Said from the job record read back once after the queue; a record that cannot be read says so.
 */
export function directorFilmNotesJobWords(job: Pick<PlanningJob, "status" | "error"> | null, form: "start" | "adopt"): string {
  const tail = form === "start" ? " No image or video generation was authorized." : "";
  const draft = form === "start" ? " Its result will remain a draft for your review." : "; its reading remains unaccepted.";
  if (!job) return `Film Notes was requested, but its job record could not be read, so whether it is queued is not known.${tail}`;
  if (job.status === "queued") return form === "start" ? `Film Notes is queued through the existing Planner.${draft}${tail}` : `Film Notes is queued with the existing Planner${draft}`;
  if (job.status === "running") return `Film Notes is being written by the existing Planner now${form === "start" ? "." : ""}${draft}${tail}`;
  if (job.status === "done") return `Film Notes has already finished${form === "start" ? "; its reading is a draft for your review." : "; its reading remains unaccepted."}${tail}`;
  if (job.status === "failed") return `Film Notes was started but failed: ${(job.error ?? "no readable result was recorded").trim().replace(/[.!]$/, "")}.${tail}`;
  return `Film Notes was started and then cancelled.${tail}`;
}
function readJob(read: StoryDependencies["job"], id: string): Pick<PlanningJob, "status" | "error"> | null {
  try { return read(id); } catch { return null; }
}
/** The story writer's own output limit (n = 5 measured, max 636, none cut; `answer-budgets.ts` lists it as the story owner's). */
export const DIRECTOR_STORY_MAX_TOKENS = 2400;
/** Each story call's own bound; with the model routing on, the 35B and a 4B answering in its place share it. */
const STORY_CALL_TIMEOUT_MS = 300_000;
/**
 * A STORY THE WRITER WAS ASKED FOR AND DID NOT DELIVER (review of cadc719d, 2026-11-24): refused by the owner's checks
 * after its repair, an answer that could not be read, or a call that failed. The error it throws is the very one it threw
 * before, so the artist's words and the HTTP status stay exactly as they were (an untyped error still reads as the route's
 * fixed sentence). Its record travels with that error: the reading and provenance of the calls made, and the Room Pass
 * they were written to, which the route puts on the refusal reply.
 */
export interface DirectorStoryFailure {
  readonly reading: DirectorConversationReading;
  readonly roomPassId: string;
}
const STORY_FAILURES = new WeakMap<object, DirectorStoryFailure>();
/** The record of an undelivered story turn, for the error its executor threw; null for any other error. */
export function directorStoryFailure(error: unknown): DirectorStoryFailure | null {
  return typeof error === "object" && error !== null ? STORY_FAILURES.get(error) ?? null : null;
}
/** Why a call's answer could not be read, in plain words: no JSON object at all, or JSON cut off or malformed. */
function unreadableWhy(error: unknown): string {
  return error instanceof SyntaxError ? "The story writer's answer was cut off or malformed, so its JSON could not be read."
    : "The story writer's answer held no JSON for a story, so it could not be read.";
}
export interface DirectorStoryOperation {
  readonly text: string;
  /** A model-written draft's reading: its sources, timings and provenance (the owner's audit record; never shown to the artist). */
  readonly reading?: DirectorConversationReading;
  readonly project?: Project;
  readonly createdProjectId?: string;
  readonly story?: DirectorStoryProposal;
  readonly storyDecision?: DirectorStoryDecision;
  readonly roomPassId?: string;
  readonly planningJobId?: string | null;
}
export function isDirectorStoryCommand(command: { readonly kind: string }): command is DirectorStoryCommand {
  return ["propose-story", "revise-story", "adopt-story", "start-film-planning", "create-film"].includes(command.kind);
}
export async function executeDirectorStoryCommand(input: { readonly projectId: string; readonly requestId: string; readonly userMessageId: string; readonly assistantMessageId: string; readonly command: DirectorStoryCommand }, overrides: Partial<StoryDependencies> = {}): Promise<DirectorStoryOperation> {
  const deps: StoryDependencies = { brain: brainChat, queue: queuePlanningRun, selectModel: () => selectDirectorModel("story"), job: getPlanningJob, ...overrides }, command = input.command;
  const project = await getProjectReadOnly(input.projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  if (command.kind === "create-film") {
    /*
     * A NEW PROJECT NEEDS THE ARTIST'S RECORDED REQUEST (r14). This branch used to create whatever command reached it.
     * It now re-reads the recorded turn with the typed create-film parser, or accepts the semantic basis recorded on this
     * same request (the artist pressed the proposal card naming this exact command). Neither: nothing is created.
     */
    const turn = (await readDirectorMessages(project.id, 1000)).find(row => row.role === "user" && row.id === input.userMessageId);
    const semantic = await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
    let typed: DirectorStoryCommand | null = null;
    if (turn && !semantic) try { typed = typedCreateFilm(directorConversationEntry(turn.text).text); } catch { typed = null; }
    if (!input.requestId || !turn || !semantic && (typed?.kind !== "create-film" || typed.name !== command.name || typed.targetSeconds !== command.targetSeconds))
      throw new PlanningError("This new film does not match an explicit recorded request to create it. No project was created.", 409);
    const created = await createProject({ name: command.name, kind: "visual", castPolicy: "ensemble", targetDurationSeconds: command.targetSeconds,
      directorCastsLibrary: false, aspect: "16:9", fps: 24, defaultDurationSeconds: 8 });
    /* The length the created record holds, not the one asked for (S1 boundary): the confirmation is read from the result. */
    return { text: `Created “${created.name}”, a separate ${created.targetDurationSeconds}-second film project. No story, asset or render has been accepted. Open its Director conversation to develop the story.`, createdProjectId: created.id, project: created };
  }
  const messages = await readDirectorMessages(project.id, 1000), reading = await readDirectorStory(project, messages);
  if (command.kind === "start-film-planning") {
    if (command.sourceSha !== reading.sourceSha || !project.treatment?.trim() && !project.brief?.trim()) throw new PlanningError("Adopt or save the story before starting Film Notes.", 409);
    const queued = await deps.queue(project.id, "film-notes", { key: "", fresh: false }, { projectSourceSha: command.sourceSha }), jobId = queued.body.planningJobId;
    /* Only a place design or a blocking waits for its pictures (wave 2 corr-9); Film Notes never does, so this is said, never kept. */
    if (jobId === null) throw new PlanningError(`Film Notes is waiting: ${queued.body.waiting?.words ?? "its inputs are not read yet"}`, 409);
    if (reading.adoption) await recordDirectorStoryPlanningJob(project.id, command.sourceSha, reading.adoption.proposalMessageId, jobId);
    return { text: directorFilmNotesJobWords(readJob(deps.job, jobId), "start"), planningJobId: jobId };
  }
  let previous: DirectorStoryProposal | null = null;
  if (command.kind !== "propose-story") previous = exactStory(project, reading, command.binding, command.kind === "revise-story");
  else if (command.sourceSha !== reading.sourceSha) throw new PlanningError("The story source changed. Read its current state before requesting a proposal.", 409);
  /* The draft a revision's words name is the one it is bound to (S2), typed or pressed, before anything is drafted. */
  if (command.kind === "revise-story") {
    const refusal = directorStatedStoryDraftRefusal(project, messages, reading, command.binding, command.note);
    if (refusal) throw new PlanningError(refusal, 409);
  }
  if (command.kind === "adopt-story") {
    await assertStoryLibraryCast(project, previous!.content);
    const saved = await adoptProjectStoryIfCurrent(project.id, command.binding.sourceSha, previous!.content,
      { proposalMessageId: command.binding.messageId, contentSha: command.binding.contentSha, userMessageId: input.userMessageId, requestId: input.requestId },
      () => assertStoryHead(project.id, command.binding));
    if (saved.outcome !== "saved") throw new PlanningError("The story source changed before adoption. Nothing was overwritten.", 409);
    let planningJobId: string | null = null, queueError: string | null = null;
    try {
      const queued = (await deps.queue(project.id, "film-notes", { key: "", fresh: false }, { projectSourceSha: directorStorySourceSha(saved.project) })).body;
      if (queued.planningJobId === null) throw new PlanningError(`Film Notes is waiting: ${queued.waiting?.words ?? "its inputs are not read yet"}`, 409);
      planningJobId = queued.planningJobId;
      if (!await recordDirectorStoryPlanningJob(project.id, directorStorySourceSha(saved.project), command.binding.messageId, planningJobId)) queueError = "The saved source changed while Film Notes was being queued. Review its recorded job.";
    }
    catch (error) { queueError = error instanceof Error ? error.message : "Film Notes could not be queued."; }
    /* Say what the adoption did to the brief (story-identity U3): only when it replaced one, whose words the marker keeps. */
    const replaced = !!project.brief?.trim() && saved.project.directorStoryAdoption?.replacedBrief === project.brief;
    const replacedBrief = replaced ? "Your starting idea (the brief) is now replaced by this story; its words are kept with the adoption on the Brief step. " : "";
    /* A length the replaced idea stated, beside the saved one (story-identity U4): said, never written. Only the artist's own
       Length on the Brief step changes it, and a length change keeps the adoption (story-identity U1). */
    const mismatch = replaced ? directorIdeaLengthMismatch(saved.project, [project.brief ?? ""]) : null;
    const lengthWords = mismatch ? `Your idea said about ${directorLengthClock(mismatch.stated)}; the film is set to ${directorLengthClock(mismatch.saved)}. Change it on the Brief step's Length if you want; the story stays adopted. ` : "";
    return { text: `Adopted story version ${command.binding.revision} exactly as reviewed. ${replacedBrief}${lengthWords}${planningJobId ? directorFilmNotesJobWords(readJob(deps.job, planningJobId), "adopt") : `The story is saved, but Film Notes did not start: ${queueError}` } No images or video were authorized.`,
      storyDecision: { kind: "adopt" as const, proposalMessageId: command.binding.messageId, contentSha: command.binding.contentSha,
        sourceSha: directorStorySourceSha(saved.project), planningJobId }, planningJobId, project: await getProjectReadOnly(project.id) ?? saved.project };
  }
  const formattingAnchor = command.kind === "revise-story" ? storyFormattingAnchor(command.note) : null;
  if (formattingAnchor !== null) {
    const turn = (await readDirectorMessages(project.id, 1000)).find(row => row.role === "user" && row.id === input.userMessageId);
    if (!turn || !input.requestId || directorConversationEntry(turn.text).text !== command.note || storyFormattingAnchor(turn.text) !== formattingAnchor)
      throw new PlanningError("The formatting revision must match the exact recorded artist request.", 409);
    if (!previous || reading.adoption?.proposalMessageId !== previous.binding.messageId || previous.content.outline !== project.treatment || project.brief?.trim())
      throw new PlanningError("Formatting requires the exact current adopted story; no source or unaccepted proposal was replaced.", 409);
    const source = previous.content.outline, at = source.indexOf(formattingAnchor);
    if (at <= 0 || source.indexOf(formattingAnchor, at + 1) !== -1)
      throw new PlanningError("The quoted formatting anchor must occur exactly once inside the current adopted story.", 409);
    if (/[\r\n]$/.test(source.slice(0, at))) throw new PlanningError("That story boundary already has a line break; no formatting change was proposed.", 409);
    const content: DirectorStoryContent = { ...previous.content, outline: `${source.slice(0, at)}\n\n${source.slice(at)}` };
    const current = await getProjectReadOnly(project.id);
    if (!current || directorStorySourceSha(current) !== reading.sourceSha) throw new PlanningError("The story source changed before the formatting proposal could be issued.", 409);
    assertStoryHead(project.id, previous.binding);
    const proposal: DirectorStoryProposal = { binding: { projectId: project.id, messageId: input.assistantMessageId, revision: previous.binding.revision + 1,
      contentSha: planningSha(planningJsonValue(content)), sourceSha: reading.sourceSha }, content, roomPassId: null, origin: "artist-formatting",
      formatting: { parent: { ...previous.binding }, userMessageId: turn.id, actor: directorConversationEntry(turn.text).actor, anchor: formattingAnchor, insertion: "\n\n" } };
    return { text: `Artist formatting proposal · story version ${proposal.binding.revision}. I inserted only one blank line before the exact quoted boundary; every existing word, title and asset description is unchanged. No model was invoked. This proposal remains unaccepted and the saved story is unchanged. Review it, then adopt it to save the new source and start Film Notes.\n\n${content.outline}`, story: proposal };
  }
  const [characters, locations] = await Promise.all([listCharacters(), listLocations()]);
  const names = { characters: characters.map(row => row.name), locations: locations.map(row => row.name) };
  const count = project.castPolicy === "none" ? 0 : project.castPolicy === "single" ? 1 : 2;
  const offered = storyLibraryOffer(project, characters, locations, count, command.note, previous?.content ?? null);
  /* Every library asset a draft could bind by its exact name: castable characters and every location. */
  const pool: StoryLibraryOffer = { characters: count === 0 ? [] : planningCastableDigest(project, planningCastDigest(characters)).characters
    .map(row => ({ id: row.id, name: row.name, castForm: row.castForm ? { ...row.castForm } : null })), locations: locations.map(row => ({ id: row.id, name: row.name })) };
  const casting = offered.characters.length > 0 || offered.locations.length > 0;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  // With no library asset named by the artist, the request is word for word the one it always was.
  /*
   * WHO A LIBRARY CHARACTER IS, FROM THE RECORD (owner live test, 2026-11-16): told only the name "Bandwidth", the writer
   * made her "a being of pure bandwidth flow" and called her "they", while her Canvas card records a woman, she. The
   * recorded form and pronoun are facts the card already holds, not description; the writer gets them, never her looks.
   */
  const recorded = offered.characters.filter(row => row.castForm).map(row => `${row.name} is ${row.castForm!.form} (${row.castForm!.pronoun})`);
  /* The facts inside the writer's rules: the library names and what the cards record. Never its instruction text. */
  const assetNames = JSON.stringify({ characters: offered.characters.map(row => row.name), locations: offered.locations.map(row => row.name) });
  const recordedRule = recorded.length ? ` What the library records about who they are, which the outline must keep: ${recorded.join("; ")}. Refer to each by name and by that pronoun, and do not make them into something else.` : "";
  const assetRule = casting
    ? `Propose exactly ${count} characters and exactly two locations. The artist's own words name these existing library assets, which you must cast as they are: ${assetNames}.${recordedRule} Give each of them its exact library name and existing: true; they count toward those totals. Every other character and location is genuinely new, with a name and a setting you invent (existing: false wherever the schema asks). An existing asset's design or description says only what it does in this story, never how it looks, because its library picture already shows that. Do not add other named characters or locations in the prose.`
    : `Propose exactly ${count} genuinely new characters and exactly two new locations, with names you invent. Do not add other named characters or locations in the prose.`;
  const pass = startRoomPass({ pass: "director", projectId: project.id }, { brain: deps.brain });
  /* WHICH MODEL WRITES IT (wave 2 U6): once for the turn; each call falls back to the 4B inside its own 300 s if the 35B
     gives way or goes away, and the turn's later calls stay on the 4B. Null writes exactly as before. */
  const routed = directorRoutedCalls({ selection: await deps.selectModel(), call: pass.chat });
  /*
   * WHERE A STORY ANSWER CAME FROM (2026-11-24). The live evaluation on deploy 198 found the story presses, 3 calls to the
   * 4B with one repair, the only model answers with no reading and no provenance. Every call is recorded: how long it
   * waited for the 4B's capacity, its first word once the wait was over, its prompt and pieces, and whether its answer
   * was the one shown, refused by the checks (and why, in the check's own words) or replaced by a repair's.
   */
  const started = performance.now(), calls: StoryCall[] = [];
  let modelId: string | null = null, reasoningTokens: number | null = null;
  const sources: DirectorConversationReading["sources"] = [{ kind: "project", id: project.id, label: `Project · ${project.name}` },
    ...(previous ? [{ kind: "story-proposal", id: previous.binding.messageId, version: previous.binding.revision, label: `Story draft ${previous.binding.revision}` }] : []),
    ...offered.characters.map(row => ({ kind: "character", id: row.id, label: row.name })), ...offered.locations.map(row => ({ kind: "location", id: row.id, label: row.name }))];
  const storyReading = (outcome: { readonly delivered: true } | { readonly delivered: false; readonly refused?: string; readonly error?: string }): DirectorConversationReading => {
    const ended = performance.now(), first = calls[0] ?? null, sum = (values: readonly (number | null)[]) => values.some(value => value !== null) ? values.reduce<number>((total, value) => total + (value ?? 0), 0) : null;
    const timings = { answerMs: ended - started, budgetWaitMs: sum(calls.map(call => call.waitMs)), firstTokenMs: first?.firstPieceAt != null ? first.firstPieceAt - first.startedAt : null,
      inferenceMs: sum(calls.map(call => call.endedAt === null ? null : call.endedAt - call.startedAt)) };
    const validation = !outcome.delivered && outcome.refused ? [`story-format: ${outcome.refused}`] : [];
    /* A call the model never received (the writer offline) invoked no model, as an offline general answer records it. */
    const invoked = calls.some(call => call.reached);
    const recorded: DirectorAnswerProvenanceCall[] = calls.map(call => ({ purpose: call.purpose, outcome: call.outcome, why: call.why,
      latency: { callMs: call.endedAt === null ? null : call.endedAt - call.startedAt, capacityWaitMs: call.waitMs,
        firstWordAfterWaitMs: call.firstPieceAt !== null && call.heldAt !== null ? call.firstPieceAt - call.heldAt : null },
      tokens: { prompt: call.prompt, answerPieces: call.pieces } }));
    return { mode: "creative", sources, timings, modelInvoked: invoked, validation, status: outcome.delivered || outcome.refused ? "completed" : "failed",
      ...(!outcome.delivered && outcome.error ? { error: outcome.error } : {}), stateSourceSha: reading.sourceSha,
      provenance: directorAnswerProvenance({ path: "story",
        why: command.kind === "revise-story" ? "a revision of the story draft under review (revise-story): the story owner's writer rewrites it from the artist's words"
          : "a story proposal (propose-story): the story owner's writer drafts it from the artist's note",
        model: invoked ? routed.model(modelId) : null, operation: { kind: "story", maxTokens: DIRECTOR_STORY_MAX_TOKENS }, stateSourceSha: reading.sourceSha,
        records: directorProvenanceRecords(sources, null, previous ? [{ id: previous.binding.messageId, contentSha: previous.binding.contentSha }] : []),
        timings, firstWordAfterWaitMs: recorded[0]?.latency.firstWordAfterWaitMs ?? null,
        /* Summed over the calls the answer took; each call's own are in `calls`. */
        tokens: { prompt: sum(calls.map(call => call.prompt)), answerPieces: sum(calls.map(call => call.pieces)), reasoning: reasoningTokens },
        delivered: outcome.delivered, withheldBy: directorWithheldBy(validation), calls: recorded }) };
  };
  try {
    /* The writer's rules as its builder emits them. The response format (the JSON fields, the outline's names, the lengths
       and castForm) is marked as one, all of it a directive to the model (third check of plain names, b62e4938). */
    const writerRules: readonly DirectorInstruction[] = [
      `Propose an original fictional film story for an artist. This is creative authorship, so an empty project is valid: invent the requested story instead of refusing for lack of an existing brief.`,
      { format: `Return JSON only with characters (name, role, design, castForm${offered.characters.length ? ", existing" : ""}) and locations (name, description${offered.locations.length ? ", existing" : ""}) first, then title and outline (ordinary connected story prose), following the supplied response schema. The outline tells the story of exactly those characters in exactly those locations: it must use the exact full name of every proposed character and location, name who performs each physical action, and give a clear beginning, progression and ending.` },
      assetRule,
      { format: `Keep names under 60 characters, roles under 200, and each design or location description under 700. Give each character a castForm object with embodiment (${CHARACTER_CAST_EMBODIMENTS.join(" | ")}), form and pronoun (${CHARACTER_CAST_PRONOUNS.join(" | ")}). ${castFormWriterRule()} The form is the unnamed noun phrase used in shot instructions.` },
      `Asset designs are proposals, not generated pictures. Do not add scene headings, timestamps, technical settings, dialogue or actions the artist did not request merely to fill duration. The saved target is ${project.targetDurationSeconds ?? 90} seconds. Do not claim to save, accept, generate images or execute anything. Follow the artist's creative assignment; no fixed genre, anatomy, framing or palette is imposed.`,
    ];
    const messages: ChatMsg[] = [{ role: "system", content: writerRules.map(part => typeof part === "string" ? part : part.format).join(" ") },
        ...(previous ? [{ role: "user" as const, content: `Revise this exact prior proposal using the following request. Keep its unrequested details: ${JSON.stringify(previous.content)}` }] : []),
        { role: "user", content: command.note }];
    const ask = async (conversation: ChatMsg[], purpose: StoryCall["purpose"]): Promise<string> => {
      const call: StoryCall = { purpose, outcome: "failed", why: null, reached: true, startedAt: performance.now(), endedAt: null, waitMs: null, heldAt: null, firstPieceAt: null, pieces: null, prompt: null };
      calls.push(call);
      try {
        const answer = await routed.chat(conversation, { json: true, jsonSchema: storyGenerationSchema(count, casting ? { characters: offered.characters.length > 0, locations: offered.locations.length > 0 } : false), maxTokens: DIRECTOR_STORY_MAX_TOKENS, temperature: 0.7, timeoutMs: STORY_CALL_TIMEOUT_MS,
          /* Observation only: the wait for capacity ends when the reservation is held, and the first piece after it is the first word. */
          onTiming: observation => { if (observation.budgetWaitMs !== undefined) { call.waitMs = observation.budgetWaitMs; call.heldAt = performance.now(); } },
          onProgress: progress => { if (progress.model) modelId = progress.model; call.pieces = progress.pieces; if (progress.pieces > 0 && call.firstPieceAt === null) call.firstPieceAt = performance.now(); },
          onResult: result => { modelId = result.model ?? modelId; call.prompt = result.promptTokens ?? null; reasoningTokens = (reasoningTokens ?? 0) + result.reasoningTokens; } },
          /* The 4B in the 35B's place has what remains of this call's 300 s, and its own first word and pieces. */
          { purpose, beforeFallback: spent => {
            if (spent >= STORY_CALL_TIMEOUT_MS) return false;
            modelId = null; call.waitMs = null; call.heldAt = null; call.firstPieceAt = null; call.pieces = null;
            return { timeoutMs: STORY_CALL_TIMEOUT_MS - spent };
          } });
        call.outcome = "accepted";
        return answer;
      } catch (error) {
        // Say plainly why nothing was drafted. The artist's turn is already recorded, so the idea stays in the conversation.
        const offline = error instanceof BrainError && (error.code === "not-running" || error.status === 503);
        const said = offline
          ? new PlanningError("The Director’s story writer (the local language model) is offline right now, so no story was drafted. Your idea is saved in this conversation; press Draft again once the model is running.", 503)
          : error instanceof BrainError && error.status === 504 ? new PlanningError("The story writer did not finish in time, so no story was drafted. Your idea is saved in this conversation; you can press Draft again.", 504) : null;
        call.reached = !offline;
        call.why = said?.message ?? "The story writer's call to the model failed, so its answer could not be used.";
        throw said ?? error;
      } finally { call.endedAt = performance.now(); }
    };
    /** A call's answer the owner's checks refused, that a repair replaced or that could not be read, and why in plain words. */
    const mark = (call: StoryCall | undefined, outcome: "refused" | "replaced" | "failed", why: string) => { if (call) { call.outcome = outcome; call.why = why; } };
    const read = (raw: string) => {
      const value = endCappedFields(extractJson(raw));
      // Report a cardinality violation before deeper grounding errors; never trim arrays.
      if (object(value) && Array.isArray(value.characters) && Array.isArray(value.locations)
        && (value.characters.length !== count || value.locations.length !== 2)) throw new PlanningError(`The proposal must contain exactly ${count} characters and two locations. Its raw response is preserved; nothing was adopted.`, 422);
      return castFromLibrary(value, pool, names);
    };
    /*
     * ONE REPAIR, THEN THE PLAIN ANSWER (owner live test, 2026-11-16). The small model sometimes leaves a proposed
     * person or place out of its outline, which Film Notes needs to ground them, and the whole draft was thrown away.
     * The exact problem goes back once with the draft it returned; a second miss is reported as before. Both calls are
     * recorded on the same room pass.
     */
    let raw = await ask(messages, "answer");
    let content: DirectorStoryContent;
    try {
      content = read(raw);
    } catch (error) {
      /* An answer with no readable JSON is not repaired, as before; its call is recorded as failed, and why. */
      if (!(error instanceof PlanningError)) { mark(calls.at(-1), "failed", unreadableWhy(error)); throw error; }
      mark(calls.at(-1), "refused", refusedWhy(error.message, raw));
      raw = await ask([...messages, { role: "assistant", content: raw }, { role: "user", content: storyRepairRequest(raw, error.message) }], "repair");
      try { content = read(raw); }
      catch (again) {
        mark(calls.at(-1), again instanceof PlanningError ? "refused" : "failed", again instanceof PlanningError ? refusedWhy(again.message, raw) : unreadableWhy(again));
        /* The outline check after its repair: no draft, said plainly; the check's sentence and the names stay in the `why`. */
        if (again instanceof PlanningError && again.message === DIRECTOR_STORY_OUTLINE_CHECK) {
          const waiting = reading.proposal && !reading.stale && reading.adoption?.proposalMessageId !== reading.proposal.binding.messageId ? reading.proposal.binding.revision : null;
          throw new PlanningError(directorStoryOutlineRefusalWords(storyMissingNames(raw), waiting), 422);
        }
        throw again;
      }
    }
    /*
     * A REVISION THAT LEAVES A PLACE IT WAS ASKED ABOUT WORD FOR WORD (Four Seasons take 2, 2026-11-19, replayed on the
     * 4B 2026-11-20). Asked "At the end she … goes inside to the warm light. Remove the lines saying she does not enter.
     * The cabin description ends in a broken character; finish that sentence", the writer fixed the outline and copied
     * The Cabin's description back unchanged, "Bandwidth does not enter" and all, 3 times in 3 seeds; so the place design
     * built from it had no inside and the film ended on the doorstep. Rewording the revision request changed nothing (3
     * in 3 again). One repair naming the place rewrote it 3 times in 3. So a revised draft whose place the request names
     * but whose description came back unchanged goes back once; a repair that cannot be read keeps the first answer.
     */
    const stale = previous && command.kind === "revise-story" ? storyStaleNamedPlaces(previous.content, content, command.note) : [];
    if (stale.length) {
      const kept = calls.at(-1);
      const again = await ask([...messages, { role: "assistant", content: raw }, { role: "user", content: storyStalePlacesRequest(stale, command.note) }], "place-repair");
      try { content = read(again); raw = again; mark(kept, "replaced", `The revision left the description of ${stale.join(", ")} exactly as it was, though the request changes it, so the writer was asked once more.`); }
      catch (error) { /* `read` only parses: an answer it cannot use leaves the first, valid draft */ mark(calls.at(-1), "refused", error instanceof PlanningError ? error.message : unreadableWhy(error)); }
    }
    /*
     * PLAIN NAMES (2026-11-24): the draft's words (title, outline, roles, designs, place descriptions) are read against the
     * messages the writer was given before the draft is recorded. A Studio id or a name of the prompt's is put in its words
     * and recorded with the pass; a copied instruction or a record id means no draft, saying why. Names are left as written,
     * because the outline must use them exactly.
     */
    const vocabulary = directorPackVocabulary({ messages, artistText: command.note,
      instructions: writerRules.flatMap((part): DirectorInstruction[] => typeof part === "string" ? directorInstructionPieces(part, casting ? [assetNames, ...recorded] : [])
        : directorInstructionPieces(part.format, casting ? [assetNames, ...recorded] : []).map(format => ({ format }))) }), plainNames: { name: string; label: string; count: number }[] = [], leaks = new Set<"record" | "instruction">();
    const plainField = (field: string) => {
      const plain = directorPlainAnswer(field, vocabulary);
      for (const row of plain.withheld) leaks.add(row.class);
      for (const row of plain.renamed) { const seen = plainNames.find(entry => entry.name === row.name); if (seen) seen.count += row.count; else plainNames.push({ name: row.name, label: row.label, count: row.count }); }
      return plain.text;
    };
    content = { ...content, title: plainField(content.title), outline: plainField(content.outline),
      characters: content.characters.map(row => ({ ...row, role: plainField(row.role), design: plainField(row.design) })),
      locations: content.locations.map(row => ({ ...row, description: plainField(row.description) })) };
    if (leaks.size) throw new PlanningError(`The story draft ${[...leaks].map(kind => DIRECTOR_PLAIN_WITHHELD[kind].what).join(" and ")}, so no story was drafted. Your idea is saved in this conversation; you can press Draft again.`, 422);
    const proposal: DirectorStoryProposal = { binding: { projectId: project.id, messageId: input.assistantMessageId, revision: (reading.proposal?.binding.revision ?? 0) + 1,
      contentSha: planningSha(planningJsonValue(content)), sourceSha: reading.sourceSha }, content, roomPassId: pass.id };
    pass.finish({ status: "ok", summary: `Unaccepted story proposal v${proposal.binding.revision}`, result: { stage: "story-proposal", contentSha: proposal.binding.contentSha, sourceSha: reading.sourceSha,
      ...(plainNames.length ? { plainNames } : {}) } });
    const library = [...content.characters, ...content.locations].filter(row => row.libraryId).map(row => row.name);
    const formless = content.characters.filter(row => row.libraryId && !row.castForm).map(row => row.name);
    const fromLibrary = library.length ? ` ${library.join(" and ")} ${library.length === 1 ? "comes" : "come"} from your library as ${library.length === 1 ? "it is" : "they are"}; nothing new is made for ${library.length === 1 ? "it" : "them"}.` : "";
    const formNote = formless.length ? ` ${formless.join(" and ")} ${formless.length === 1 ? "has" : "have"} no recorded form and pronoun on ${formless.length === 1 ? "its" : "their"} Canvas card yet; record ${formless.length === 1 ? "it" : "them"} there so later planning can cast ${formless.length === 1 ? "that character" : "them"}.` : "";
    return { text: `${content.title}\n\n${content.outline}\n\nThis is story draft ${proposal.binding.revision}.${fromLibrary}${formNote} Read it, then adopt it, ask me to change something, or ask for a fresh take. Nothing is saved, and no assets, images or planning work are accepted, until you adopt it.`, story: proposal, roomPassId: pass.id,
      reading: storyReading({ delivered: true }) };
  } catch (error) {
    pass.finish({ status: "failed", summary: "Story proposal was not adopted", result: { stage: "story-proposal" }, dropped: [{ what: "proposal", reason: error instanceof Error ? error.message : String(error) }] });
    /*
     * Nothing was shown. A draft the checks refused after its repair was withheld; an unreadable answer or a failed call
     * delivered nothing; and an answer that passed the checks before the turn failed was not delivered either, so no call
     * is left saying "accepted". The thrown error is unchanged; the record goes with it (`directorStoryFailure`).
     */
    if (calls.length && typeof error === "object" && error !== null) {
      for (const call of calls) if (call.outcome === "accepted") { call.outcome = "undelivered"; call.why = "Its answer passed the checks, but the turn failed before it could be shown."; }
      const last = calls.at(-1)!, refused = last.outcome === "refused";
      const said = refused ? last.why! : error instanceof PlanningError ? error.message : last.outcome === "failed" && last.why ? last.why : "The story turn failed before a draft could be shown.";
      STORY_FAILURES.set(error, { reading: storyReading(refused ? { delivered: false, refused: said } : { delivered: false, error: said }), roomPassId: pass.id });
    }
    throw error;
  }
}
/** One call to the story writer, as `storyReading` records it. */
interface StoryCall {
  readonly purpose: DirectorAnswerProvenanceCall["purpose"];
  outcome: DirectorAnswerProvenanceCall["outcome"];
  why: string | null;
  /** False when the model never received the call: the writer was offline. */
  reached: boolean;
  readonly startedAt: number;
  endedAt: number | null;
  waitMs: number | null;
  heldAt: number | null;
  firstPieceAt: number | null;
  pieces: number | null;
  prompt: number | null;
}

const PLACE_NAME_STOPWORDS = new Set(["the", "and", "of", "at", "in", "on", "a", "an", "old", "new"]);
/**
 * The places a revision request names whose description came back exactly as it was. A place is named when one of its
 * name's words (three letters or more, not an article) stands as a whole word in the request: "The Cabin" by "cabin".
 */
export function storyStaleNamedPlaces(before: DirectorStoryContent, after: DirectorStoryContent, note: string): string[] {
  const asked = note.toLowerCase();
  const said = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(asked);
  return after.locations.filter(place => {
    const prior = before.locations.find(row => row.name.trim().toLowerCase() === place.name.trim().toLowerCase());
    if (!prior || prior.description !== place.description) return false;
    return place.name.toLowerCase().split(/[^\p{L}\p{N}']+/u).some(word => word.length >= 3 && !PLACE_NAME_STOPWORDS.has(word) && said(word));
  }).map(place => place.name);
}
/** The repair that rewrote the place 3 times in 3 on the 4B (2026-11-20). */
function storyStalePlacesRequest(names: readonly string[], note: string): string {
  return `Your revision left the description of ${names.join(", ")} exactly as it was, but the request changes it: ${note} Return the whole proposal again with that description rewritten to agree with the request and the revised outline, and every other part as you just wrote it.`;
}

/** The proposed names an answer's outline never uses, as the outline check reads them; empty when it cannot be read. */
function storyMissingNames(raw: string): string[] {
  try {
    const value = extractJson(raw);
    if (object(value) && typeof value.outline === "string" && Array.isArray(value.characters) && Array.isArray(value.locations)) {
      const outline = value.outline.toLowerCase();
      return [...value.characters, ...value.locations].map(row => object(row) && typeof row.name === "string" ? row.name.trim() : "")
        .filter(name => name && !outline.includes(name.toLowerCase()));
    }
  } catch { /* unreadable: no names */ }
  return [];
}
/** A refused call's `why`: the check's own sentence, and for the outline check the names the outline left out (r15). */
function refusedWhy(problem: string, raw: string): string {
  const missing = problem === DIRECTOR_STORY_OUTLINE_CHECK ? storyMissingNames(raw) : [];
  return missing.length ? `${problem} Missing from the outline: ${missing.map(name => JSON.stringify(name)).join(", ")}.` : problem;
}
/** What to fix, in the words the model can act on: the exact names its outline left out, or the check that failed. */
function storyRepairRequest(raw: string, problem: string): string {
  const missing = storyMissingNames(raw);
  const fix = missing.length
    ? `The outline never names ${missing.map(name => JSON.stringify(name)).join(", ")}. Write each of them into the outline by that exact name, where they take part in the story.`
    : problem.replace(/\s*Its (?:raw )?response is preserved[^.]*\.(?:\s*nothing was adopted\.)?/i, "").trim();
  return `That draft cannot be used yet. ${fix} Return the whole draft again as JSON in the same format, with only that fixed and everything else kept as it was.`;
}

interface StoryLibraryOffer {
  readonly characters: readonly { readonly id: string; readonly name: string; readonly castForm: CharacterCastFormV1 | null }[];
  readonly locations: readonly { readonly id: string; readonly name: string }[];
}
/**
 * The existing assets a story may cast: castable library characters (the project's own library switch is
 * honoured) and library locations that the artist's words name, plus any a revised draft already cast.
 * Nothing the artist did not name is offered, so an ordinary request keeps inventing new people and places.
 */
function storyLibraryOffer(project: Project, characters: Awaited<ReturnType<typeof listCharacters>>, locations: Awaited<ReturnType<typeof listLocations>>,
  count: number, note: string, previous: DirectorStoryContent | null): StoryLibraryOffer {
  const castable = count === 0 ? [] : planningCastableDigest(project, planningCastDigest(characters)).characters;
  const namedPeople = new Set(directorLibraryNamesIn(note, castable.map(row => row.name)).map(name => name.toLowerCase()));
  const namedPlaces = new Set(directorLibraryNamesIn(note, locations.map(row => row.name)).map(name => name.toLowerCase()));
  return {
    characters: castable.filter(row => namedPeople.has(row.name.toLowerCase()) || previous?.characters.some(person => person.libraryId === row.id))
      .map(row => ({ id: row.id, name: row.name, castForm: row.castForm ? { ...row.castForm } : null })),
    locations: locations.filter(row => namedPlaces.has(row.name.toLowerCase()) || previous?.locations.some(place => place.libraryId === row.id))
      .map(row => ({ id: row.id, name: row.name })),
  };
}
/**
 * Bind every library asset a draft names, by its exact name. Its recorded form replaces any the model wrote,
 * because the library record, not a draft, owns that identity.
 *
 * A NAME FROM THE LIBRARY IS THE LIBRARY'S (owner live test, 2026-11-16: two drafts in a row were thrown away). The
 * prompt listed the library's places as names to avoid, the small model picked "Neon Gutter Nook" and then "Deep Core
 * Chamber" from that very list, and both drafts were refused. A draft that uses one of the artist's own assets now
 * casts it, marked "from your library" on the card the artist reviews, so nothing is duplicated and nothing is lost.
 * A name in no record is new, whatever the model marked it. Only a library character that cannot be cast here (the
 * cast rules refuse it) is still refused, since binding it would cast someone this film cannot hold.
 */
function castFromLibrary(value: unknown, offered: StoryLibraryOffer, names: { readonly characters: readonly string[]; readonly locations: readonly string[] }): DirectorStoryContent {
  if (!object(value) || !Array.isArray(value.characters) || !Array.isArray(value.locations)) return parseDirectorStoryContent(value);
  const strip = (rows: unknown[]) => rows.map(row => {
    if (!object(row)) return { row, existing: false };
    const { existing, ...rest } = row;
    if (existing !== undefined && typeof existing !== "boolean") throw new PlanningError("Each proposed asset must say whether it is existing as true or false.", 422);
    return { row: rest, existing: existing === true };
  });
  const people = strip(value.characters), places = strip(value.locations);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  /*
   * A LIBRARY CHARACTER IS CHECKED AS HER RECORD, NOT AS THE MODEL WROTE HER (deploy 79's live check, 2026-11-16):
   * the drafted form for Bandwidth described clothing and the whole draft was refused, twice, although that form is
   * replaced by her Canvas record when she is bound. Her record's form goes in before the checks; a record with none
   * leaves her without one, as binding always did.
   */
  const peopleRows = people.map(entry => {
    const row = entry.row;
    if (!object(row) || typeof row.name !== "string") return row;
    const name = row.name;
    const record = offered.characters.find(candidate => same(candidate.name, name));
    if (!record) return row;
    const { castForm: _drafted, ...kept } = row;
    return record.castForm ? { ...kept, castForm: record.castForm } : kept;
  });
  const parsed = parseDirectorStoryContent({ ...value, characters: peopleRows, locations: places.map(entry => entry.row) });
  // The model's existing mark is only a hint; the exact name decides, so the mark is read and checked, never trusted.
  const bind = <T extends { name: string }>(kind: "character" | "location", row: T, pool: readonly { id: string; name: string }[], library: readonly string[]) => {
    const record = pool.find(entry => same(entry.name, row.name));
    if (!record && library.some(name => same(name, row.name))) throw new PlanningError(`The draft cast “${row.name}” from your library, but that ${kind} cannot be cast in this film. Its response is preserved; nothing was adopted.`, 422);
    return record;
  };
  const characters = parsed.characters.map((row, index) => {
    const record = bind("character", row, offered.characters, names.characters) as StoryLibraryOffer["characters"][number] | undefined;
    if (!record) return row;
    const { castForm: _drafted, ...kept } = row;
    return { ...kept, name: record.name, ...(record.castForm ? { castForm: record.castForm } : {}), libraryId: record.id };
  });
  const locations = parsed.locations.map((row, index) => {
    const record = bind("location", row, offered.locations, names.locations);
    return record ? { ...row, name: record.name, libraryId: record.id } : row;
  });
  return parseDirectorStoryContent({ title: parsed.title, outline: parsed.outline, characters, locations });
}

/** Adoption binds the same records the draft cast; a renamed, removed or no-longer-castable record refuses it. */
async function assertStoryLibraryCast(project: Project, content: DirectorStoryContent): Promise<void> {
  const people = content.characters.filter(row => row.libraryId), places = content.locations.filter(row => row.libraryId);
  if (!people.length && !places.length) return;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const castable = planningCastableDigest(project, planningCastDigest(await listCharacters())).characters;
  for (const row of people) if (!castable.some(record => record.id === row.libraryId && same(record.name, row.name)))
    throw new PlanningError(`“${row.name}” was drafted from your library, but that character is no longer castable here under that name. Nothing was adopted; ask for a fresh take.`, 409);
  for (const row of places) {
    const record = await getLocation(row.libraryId!);
    if (!record || !same(record.name, row.name)) throw new PlanningError(`“${row.name}” was drafted from your library, but that place changed or was removed. Nothing was adopted; ask for a fresh take.`, 409);
  }
}
