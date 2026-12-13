import "server-only";
import { brainChat, brainContextTokens, brainPromptTokens, BrainError, BRAIN_RESERVE_MARGIN_TOKENS, type BrainChatOptions } from "@/lib/brain/client";
import { startRoomPass } from "@/lib/brain/room-pass";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { applyEditSequenceCommand, EditSequenceError, type EditSequenceErrorCode, parseEditSequence, parseEditSequenceCommand, planEditSequence, type EditSequenceCommand } from "@/lib/projects/edit-sequence";
import { editSequenceExportVerdict, editSequenceFilmCompletionSummary, type EditSequenceReading } from "@/lib/projects/edit-sequence-state";
import { filmCompletionReadingWords } from "@/lib/projects/project-cut-state";
import { editSequenceDigest } from "@/lib/projects/edit-sequence-authority";
import { editSpineTrackId } from "@/lib/projects/edit-sequence-updates";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { DIRECTOR_PLAIN_WITHHELD, directorPackVocabulary, directorPlainAnswer } from "./plain-names";
import { directorAffirmation } from "./affirmation";
import { directorEditorRefusal } from "./edit-refusals";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import { directorRequestHead } from "./request-head";
import { directorCreativeRequest, directorFactRequest } from "./project-facts";
import { validateDirectorFactClaims, type DirectorRecordedClaims } from "./fact-claims";
import { directorRoutedCalls, selectDirectorModel } from "./model-routing";
import { directorAnswerProvenance } from "./answer-provenance";
import { directorDescribedClip, directorDescribedClipLead, directorDescribedClipQuestion } from "./edit-described-clip";
import { directorEditRequestCheck, directorEditRequestReading, EDIT_OPERATION_PATTERN, EDIT_TOPIC_PATTERN, type DirectorEditRequestGap } from "./edit-sequence-request";
import { DIRECTOR_PERFORMING_VERBS, directorOperationalRemainder, directorOperationalRequest } from "./operation-catalogue";
import { directorQuestionRoute, type DirectorQuestionRouteContext, type DirectorRouteSubject } from "./question-route";
import type { DirectorConversationExecution, DirectorConversationReading } from "./conversation-types";
import type { DirectorCurrentEditReview, DirectorEditSequenceContext, DirectorEditSequenceApplied, DirectorEditSequenceBinding, DirectorEditSequenceCommand, DirectorEditSequenceReview } from "./edit-sequence-types";

const OWNERS = {
  read: async (projectId: string) => (await import("@/lib/projects/edit-sequence-server")).getEditSequenceReading(projectId),
  execute: async (projectId: string, input: unknown) => (await import("@/lib/projects/edit-sequence-server")).executeEditSequenceCommand(projectId, input),
  messages: readDirectorMessages,
  request: readDirectorMotionDraftRequest,
  brain: brainChat,
  pass: startRoomPass,
  contextTokens: brainContextTokens,
  countTokens: brainPromptTokens,
  /** The proposal's model (wave 2 U6); null while the routing is off, which proposes exactly as before. */
  selectModel: () => selectDirectorModel("editor"),
  /**
   * The full recorded-claims set a clarification is checked against (S1 checker coverage): the general answer's, read now.
   * Null only for a project the store does not hold, which has no records to check against; a failed read fails the turn.
   */
  recorded: async (projectId: string): Promise<DirectorRecordedClaims | null> => {
    const project = await (await import("@/lib/projects/store")).getProjectReadOnly(projectId);
    return project ? (await import("./conversation-server")).readDirectorRecordedClaims(project) : null;
  },
  /** r16: the Film's Shots, for a clip described in words (`edit-described-clip.ts`); none for a project the store does not hold. */
  shots: async (projectId: string) => (await (await import("@/lib/projects/store")).getProjectReadOnly(projectId))?.shots ?? [],
};
/** The proposal call's own bound; with the model routing on, the 35B and a 4B answering in its place share it. */
const EDIT_CALL_TIMEOUT_MS = 180_000;
export type DirectorEditSequenceDependencies = typeof OWNERS;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const id = (value: unknown): value is string => typeof value === "string" && !!value && value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const hash = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const exact = (value: Record<string, unknown>, fields: readonly string[]) => Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const fail = (message: string, status = 409): never => { throw new PlanningError(message, status); };
const digest = stableJsonSha256;

/** Validate view context against the same read that the edit proposal consumes. */
export function validateDirectorEditSequenceContext(value: unknown, reading: EditSequenceReading): DirectorEditSequenceContext | null {
  if (value === undefined) return null;
  const fields = ["version", "sequenceId", "revision", "entryId", "expected", "frame", "selectedInstanceId", "sourceSelection"];
  if (!object(value) || !exact(value, fields) || value.version !== 1 || !id(value.sequenceId) || !id(value.entryId)
    || !hash(value.expected) || !Number.isSafeInteger(value.revision) || (value.revision as number) < 1
    || !Number.isSafeInteger(value.frame) || (value.frame as number) < 0
    || value.selectedInstanceId !== null && !id(value.selectedInstanceId)
    || value.sourceSelection !== null && !id(value.sourceSelection)) return fail("The Editor selection is invalid. Refresh the sequence before asking for this edit.", 400);
  const sequence = reading.sequence, editor = reading.editor;
  if (!sequence || !editor || value.expected !== reading.expected || value.sequenceId !== sequence.id
    || value.revision !== editor.revision || value.entryId !== editor.cursor)
    return fail("The Editor sequence changed after this selection was read. Refresh it before asking again; no edit was saved.");
  const plan = planEditSequence(sequence);
  if ((value.frame as number) > Math.max(0, plan.durationFrames - 1)) return fail("The selected playhead frame is outside the current sequence.");
  if (value.selectedInstanceId !== null && !sequence.instances.some(row => row.id === value.selectedInstanceId))
    return fail("The selected instance is no longer in this Editor sequence.");
  if (value.sourceSelection !== null) {
    const selection = value.sourceSelection as string;
    if (!(selection.startsWith("source:") && sequence.sources.some(row => row.id === selection.slice(7)))
      && !(selection.startsWith("bin:") && reading.sources.some(row => row.key === selection.slice(4))))
      return fail("The selected source is no longer available in this Editor's source bin.");
  }
  return value as unknown as DirectorEditSequenceContext;
}

/** Read the existing sequence/export owners; this creates no proposal or approval. */
export function directorCurrentEditReview(projectId: string, reading: EditSequenceReading, context?: unknown): DirectorCurrentEditReview {
  if (!reading.sequence || !reading.editor) return fail("Start an edit sequence before requesting its current cut.");
  const selected = validateDirectorEditSequenceContext(context, reading), sequence = reading.sequence;
  const sequenceSha256 = editSequenceDigest(sequence), editor = reading.editor;
  const saved = [...editor.exports].reverse().find(row => row.entryId === editor.cursor && row.sequenceSha256 === sequenceSha256);
  const currentExport = saved ? { id: saved.id, entryId: saved.entryId, sequenceSha256: saved.sequenceSha256,
    ref: saved.ref, sha256: saved.sha256, byteLength: saved.byteLength, createdAt: saved.createdAt } : null;
  /* The artist's film decision (owner decision D): read, never made, here. Absent when there is none, so a read of a cut
     without one keeps its earlier shape. */
  const film = editSequenceFilmCompletionSummary(editor);
  return { version: 1, projectId, expected: reading.expected, revision: editor.revision, entryId: editor.cursor,
    sequence, sequenceSha256, context: selected, exportCount: editor.exports.length, currentExport,
    releaseApproval: (saved ? editSequenceExportVerdict(editor, saved)?.verdict : null) ?? "not-recorded", ...(film ? { filmComplete: film } : {}) };
}

export function directorCurrentEditReviewText(review: DirectorCurrentEditReview): string {
  const plan = planEditSequence(review.sequence), film = filmCompletionReadingWords(review.filmComplete, review.currentExport?.id);
  return `Current Editor sequence: ${review.sequence.name}; revision ${review.revision}; ${(plan.durationFrames / plan.fps).toFixed(3)} seconds at ${plan.fps} fps.\n\n`
    + (film ? `${film} ` : "")
    + (review.currentExport ? review.releaseApproval === "approved" || review.releaseApproval === "rejected"
      ? `The artist ${review.releaseApproval} the export of this exact edit. Review the cut below or continue in the Editor.`
      : "A provisional export of this exact edit is ready to play. Artist approval is pending. Review the cut below or continue in the Editor."
      : "This exact edit has no provisional export yet. Review it in the Editor, then export this sequence version when ready. Earlier exports remain in History. Artist approval is pending.");
}

export function parseDirectorEditSequenceBinding(value: unknown): DirectorEditSequenceBinding | null {
  return object(value) && exact(value, ["messageId", "sourceSha256"]) && id(value.messageId) && hash(value.sourceSha256)
    ? { messageId: value.messageId, sourceSha256: value.sourceSha256 } : null;
}
export function parseDirectorEditSequenceCommand(value: unknown): DirectorEditSequenceCommand | null {
  if (!object(value) || value.kind !== "apply-edit-sequence-review") return null;
  if (!exact(value, ["kind", "reviewMessageId", "sourceSha256"]) || !id(value.reviewMessageId) || !hash(value.sourceSha256))
    return fail("Apply the exact edit proposal displayed in this conversation.", 400);
  return { kind: "apply-edit-sequence-review", reviewMessageId: value.reviewMessageId, sourceSha256: value.sourceSha256 };
}
export function typedDirectorEditSequenceCommand(text: string, binding: DirectorEditSequenceBinding | null): DirectorEditSequenceCommand | null {
  const words = directorConversationEntry(text).text.trim();
  const explicit = /^(?:(?:yes|okay|ok|please|sure)[, ]+)*(?:apply|save|make|use|go ahead with) (?:this|that|the|these|those) (?:reviewed |proposed )?(?:edit|edits|change|changes|proposal)(?: please)?[.!]*$/i.test(words);
  return binding && (directorAffirmation(words) || explicit)
    ? { kind: "apply-edit-sequence-review", reviewMessageId: binding.messageId, sourceSha256: binding.sourceSha256 } : null;
}
/** A reference to an earlier card: "the earlier proposal", "the previous edit", "the original changes", "the edit above". */
const CARD_NAMED = /\b(?:earlier|previous|prior|older|original)\s+(?:reviewed\s+|proposed\s+|displayed\s+)?(?:edit|edits|change|changes|proposal|card)\b|\b(?:edit|edits|change|changes|proposal|card)\s+above\b/i;
/**
 * A CONFIRMATION-SHAPED TURN (review E4b rule 1, 2026-11-26): an affirmation ("yes", "ok", "apply", "use", "go ahead
 * with", "looks good") whose only object is a card reference, with no operation and no question of its own. "Undo the
 * previous edit.", "What did the earlier edit change?" or "Trim shot 5 the same way as the edit above." each have their
 * own operation or question, so they are not this shape and go the normal route.
 */
const CONFIRMATION_SHAPED = new RegExp(String.raw`^(?:(?:yes|yeah|yep|yup|ok|okay|sure|please|fine|great|perfect|good|right|alright|all right)[\s,!.]+)*`
  + String.raw`(?:(?:apply|save|use|make|confirm|accept|take|keep|choose|pick|go with|go ahead with|let'?s go with|i'?ll take|do)\s+)?`
  + String.raw`(?:(?:the|that|this|these|those|my|your)\s+)?(?:(?:earlier|previous|prior|older|original)\s+)?(?:(?:reviewed|proposed|displayed)\s+)?`
  + String.raw`(?:edit|edits|change|changes|proposal|card)(?:\s+above)?`
  + String.raw`(?:[\s,]+(?:please|then|thanks|thank you))?(?:\s+(?:is|looks|seems)\s+(?:good|fine|great|right|ok|okay|perfect))?[\s.!]*$`, "i");
/**
 * TYPED WORDS THAT NAME A CARD AS A CONFIRMATION ("apply the earlier proposal", "use the previous edit", "the original
 * proposal", "the edit above"). They never confirm (review MEDIUM, 2026-11-26): typed text confirms only with the
 * phrasings above, and only when the card is the message it answers. Words like these cannot say which card the client
 * bound, so the bound card is shown again and the artist is asked; a card press is the way to confirm an older card. Only
 * a confirmation-shaped turn is read this way (review E4b rule 1): a turn with its own operation or question that merely
 * mentions an earlier edit is a new request or a question, and goes the normal route.
 */
export function directorEditSequenceNamesEarlier(text: string): boolean {
  const words = directorConversationEntry(text).text.trim();
  return CARD_NAMED.test(words) && CONFIRMATION_SHAPED.test(words);
}
/**
 * IS THE CARD THE REPLY THE ARTIST IS ANSWERING? (E4 (1), owner 2026-11-26; review HIGH, 2026-11-26) A bare "yes" answers
 * the latest reply, and only if nothing came between. The bound review is answered only when the message right before the
 * artist's turn is the card itself (the proposal, or its re-presentation) carrying exactly that review: after a refusal, a
 * clarification or any later reply, and after any other artist turn (a new edit that got no reply, a second tab), it is
 * an older card.
 */
export function directorEditSequenceReviewIsLatest(messages: readonly unknown[], binding: DirectorEditSequenceBinding, userMessageId: string): boolean {
  const at = messages.findIndex(row => object(row) && row.id === userMessageId);
  const before = at < 0 ? null : messages[at - 1];
  const shown = object(before) && before.role === "assistant" && object(before.conversation) ? before.conversation.editSequenceReview : null;
  return object(shown) && shown.messageId === binding.messageId && shown.sourceSha256 === binding.sourceSha256;
}
const EDIT_INTERROGATIVE_LEAD = /^\s*(?:(?:ok(?:ay)?|so|and|also|now|hey|well|then)\b[,\s]*)*(?:when|what|which|who|whose|why|how\s+(?:many|much|long|often|recently)|is|are|has|have|had|did|does|was|were)\b/i;
const EDIT_POLITE_REQUEST = /^\s*(?:(?:ok(?:ay)?|so|and|also|now|hey|well|then|please)\b[,\s]*)*(?:(?:can|could|would|will)\s+you\b|(?:are|is)\s+(?:you|it)\s+(?:able|possible|willing)\b|(?:i|we)(?:['’]d|\s+would)\s+like\b|(?:i|we)\s+(?:want|need|wish)\b|(?:please|let['’]?s)\b)/i;
/** True when every sentence of the text asks a question and none of them asks that something be done. */
function editQuestionOnly(text: string): boolean {
  const sentences = text.split(/(?<=[.!?])\s+/).map(row => row.trim()).filter(row => /[a-z]/i.test(row));
  return sentences.length > 0 && sentences.every(row => !EDIT_POLITE_REQUEST.test(row) && (EDIT_INTERROGATIVE_LEAD.test(row) || /\?["”’)]*$/.test(row)));
}
/** Routes varied editing requests into one model reading; it does not translate or execute them. */
export function directorEditSequenceRequested(text: string, cardBound = false): boolean {
  /* The turn's scope names its record once (`request-head.ts`): a request scoped to a planning record or a draft ("On Film
     shots version 2, change shot 12 …", "For the second draft, cut the pier") is that record's, never an edit of the cut. */
  const head = directorRequestHead(text), scope = head.target;
  /* Two records or two versions in the scope (round 5, I3) are asked about by the planning and story owners, never edited. */
  if (scope?.kind === "stage" || scope?.kind === "draft" || head.conflict) return false;
  const facts = directorFactRequest(text);
  /* The Editor's own vocabulary (`edit-sequence-request.ts`), the same words the request's named effects are read from. */
  const operation = EDIT_OPERATION_PATTERN.test(text);
  if (facts?.topics.includes("cut") && !operation) return false;
  /* A question about the cut ("When did the cut last change?", "How many shots were trimmed?") is read from the records, never
     routed as an edit: its operation word names what happened, not what to do. A polite request ("Can you trim shot 3?",
     "Would you mind trimming it?") and a wish are requests whatever their punctuation. A question naming the earlier card while a card is bound stays on the Editor's path, which reads the card. */
  if (facts?.topics.includes("cut") && editQuestionOnly(text) && !(cardBound && CARD_NAMED.test(text))) return false;
  return operation || EDIT_TOPIC_PATTERN.test(text);
}

/*
 * AN OPERATIONAL REQUEST ON THE EDITOR'S PATH (P2, 2026-11-27; the S1 boundary, docs/DIRECTOR_FOUNDATION.md). "Apply the
 * trim to shot 3", "Approve this edit", "Export the sequence": a request that the Studio apply, save, approve or export
 * something, which no closed path admitted (a card press, or a typed confirmation right after its card, run before this).
 * It performed nothing, and its reply's operational part is built by the server from the Editor's records, never by the
 * proposal model (`directorEditOperationalReply`). Read by the established boundary first (`directorOperationalRequest`,
 * its verb table and object rules); then by the Editor's own objects, which that boundary does not know as records: a
 * performing verb whose object is a DEFINITE reference to an edit, a proposal or the sequence ("the trim", "this edit",
 * "these changes", "the sequence"). An indefinite or measured object ("a one-second fade", "the first 2 seconds") asks for
 * a new edit, and keeps the proposal path, as does every edit asked without a performing verb ("Trim shot 3", "Make the
 * ending feel slower").
 */
export interface DirectorEditOperationalRequest {
  /** The performing verbs asked, as typed, once each. */
  readonly verbs: readonly string[];
  /** The operational parts, as typed. */
  readonly parts: readonly string[];
  /** The rest of the message when it asks something of its own (an edit, a question); null when nothing else was asked. */
  readonly rest: string | null;
}
const EDIT_REQUEST_HEAD = /^\s*(?:(?:ok(?:ay)?|now|so|then|and|also|just|please|kindly|right|alright|great|good|fine|perfect|yes)\b[,\s]*)*(?:(?:i|we)\s+(?:want|need|would\s+like)\s+you\s+to\s+|i['’]d\s+like\s+you\s+to\s+|let['’]?s\s+|go\s+ahead\s+and\s+|(?:can|could|would|will)\s+you\s+(?:please\s+|just\s+)?|(?:please|just|now)\s+)*/i;
const EDIT_PART_BREAK = /\s*,\s*|\s+(?:and(?:\s+then)?|then|but|also)\s+/i;
/* The object ends at its first preposition: "the trim TO shot 3", "this edit FOR me". */
const EDIT_OBJECT_END = /\s+(?:to|on|in|onto|into|for|at|from|of|with|over|as|by|before|after)\b[\s\S]*$/i;
const EDIT_RECORD_OBJECT = /^(?:the|this|that|these|those|my|your|our)\s+(?:(?:reviewed|proposed|pending|suggested|current|latest|last)\s+)?(?:edits?|changes?|proposals?|cards?|trims?|fades?|splits?|cuts?|dissolves?|crossfades?|holds?|moves?|sequence|timeline|versions?|exports?|masters?)$/i;
/* An object that opens indefinite or measured: a new thing asked for, not a record referred to. */
const INDEFINITE_OBJECT = /^(?:a|an|some|another|any|more|one|two|three|four|five|six|seven|eight|nine|ten|half|\d)\b/i;
const editObject = (rest: string) => rest.replace(EDIT_OBJECT_END, "").replace(/[\s.!?,;:]+$/, "").replace(/\s+(?:please|now|right\s+now|again|too|as\s+well|thanks?)$/i, "").trim();
/*
 * WHAT THE OBJECT IS ABOUT, BY THE QUESTION ROUTE'S OWN RECORD RESOLUTION (P2 review M2). "Accept the latest version OF THE
 * STORY", "Accept the changes TO THE FILM NOTES": the object's head is a word the Editor also uses, but the words around it
 * name another record, so the request is the story's or the notes', and the established boundary answers it. The whole
 * object phrase, its prepositional phrase included, is read for the subjects it names; any subject but the cut and the
 * media an edit places (shots, clips) or the film itself makes it not the Editor's.
 */
const EDITOR_SUBJECTS: ReadonlySet<DirectorRouteSubject> = new Set(["cut", "shots", "clips", "film"]);
const namesOtherRecord = (phrase: string) => directorQuestionRoute(phrase, { film: true }).subjects.some(subject => !EDITOR_SUBJECTS.has(subject));
function editorOperationalParts(text: string): { verbs: string[]; parts: string[]; remainder: string } | null {
  const verbs: string[] = [], parts: string[] = [], rest: string[] = [];
  for (const sentence of text.split(/(?<=[.!?;])\s+|\n+/)) for (const part of sentence.split(EDIT_PART_BREAK)) {
    const head = EDIT_REQUEST_HEAD.exec(part)![0], match = /^([a-z]+)\b\s*([\s\S]*)$/i.exec(part.slice(head.length));
    const verb = match?.[1].toLowerCase();
    if (match && verb && DIRECTOR_PERFORMING_VERBS.includes(verb) && EDIT_RECORD_OBJECT.test(editObject(match[2])) && !namesOtherRecord(match[2])) {
      parts.push(part.trim());
      if (!verbs.includes(verb)) verbs.push(verb);
    } else if (part.trim()) rest.push(part.trim());
  }
  return parts.length ? { verbs, parts, remainder: rest.join(", ").trim() } : null;
}
/** Whether the words are an operational request on one of the Editor's own objects ("Approve the changes"), by the Editor's reading alone. Pure. */
export function directorEditorOperationalWords(text: string): boolean {
  return !!editorOperationalParts(directorConversationEntry(text).text);
}
/** The operational request on the Editor's path, or null. Pure; the route calls it only once every closed Editor path declined the words. */
export function directorEditOperationalRequest(text: string, context: DirectorQuestionRouteContext = {}): DirectorEditOperationalRequest | null {
  const words = directorConversationEntry(text).text;
  /* The Editor's own reading first: it takes the whole part ("Apply the trim to shot 3"), its target included. The
     established boundary's reading counts only for a definite object: on this path "apply A one-second fade" or "export
     TWO versions" asks for something new, which is the proposal model's to draft and the artist's to review. */
  const general = directorOperationalRequest(words, context);
  const definite = general && general.parts.some(part => !INDEFINITE_OBJECT.test(part.slice(EDIT_REQUEST_HEAD.exec(part)![0].length).replace(/^[a-z]+\s*/i, "")));
  const read = editorOperationalParts(words) ?? (definite ? general : null);
  if (!read) return null;
  const remainder = read.remainder.trim();
  /* The rest is asked when it is an edit of its own ("…and fade shot 2 out"), or when the established boundary reads it as
     asked; a request's own trailing qualifier ("to shot 3", "in full") is the request's, not a second ask. */
  const asked = /[a-z]/i.test(remainder) && (directorEditSequenceRequested(remainder)
    || !/^(?:to|on|in|onto|into|for|at|from|of|with|over|as|by|before|after)\b/i.test(remainder)
      && !!directorOperationalRemainder({ verbs: read.verbs, kinds: [], parts: read.parts, remainder, qualifiers: [] }, context));
  return { verbs: read.verbs, parts: read.parts, rest: asked ? remainder : null };
}

/** What the Editor's operational reply read and said: its paragraph, the records it read, and the card it named. */
export interface DirectorEditOperationalParagraph {
  readonly text: string;
  readonly sources: DirectorConversationReading["sources"];
  /** The Editor's edit identity the paragraph read (`reading.expected`); null with no sequence. */
  readonly stateSourceSha: string | null;
  /** The proposal card the paragraph named, and its standing: open (can be applied), stale (drafted against an earlier sequence), applied. */
  readonly card: { readonly messageId: string; readonly sourceSha256: string; readonly standing: "open" | "stale" | "applied" } | null;
}
const orVerbs = (verbs: readonly string[]) => verbs.length < 3 ? verbs.join(" or ") : `${verbs.slice(0, -1).join(", ")} or ${verbs.at(-1)}`;
const quoted = (value: string) => `“${value.replace(/\s+/g, " ").trim().slice(0, 160)}”`;
/**
 * THE EDITOR'S OPERATIONAL PARAGRAPH, from its records (P2): that the message did not do it and this turn changed nothing; the
 * Editor's current sequence (its name, revision and length) and whether this exact edit has an export and a verdict; the
 * proposal card the conversation shows (the one the client bound, else the latest), with its request words and hash, and
 * whether it is open, drafted against an earlier sequence (an apply would be refused) or already applied; and the way to
 * do it, the card's own press or the Editor's own controls. No model, no write; the reads are the Editor's owner and the
 * stored conversation, the same reads a confirmation makes.
 */
export async function directorEditOperationalReply(input: { projectId: string; request: DirectorEditOperationalRequest; binding: DirectorEditSequenceBinding | null },
  overrides: Partial<DirectorEditSequenceDependencies> = {}): Promise<DirectorEditOperationalParagraph> {
  const deps = { ...OWNERS, ...overrides };
  const [reading, messages] = await Promise.all([deps.read(input.projectId), deps.messages(input.projectId, 1000)]);
  const sequence = reading.sequence, editor = reading.editor;
  const sources: DirectorConversationReading["sources"][number][] = [];
  const lines = [`This message did not ${orVerbs(input.request.verbs)} anything; this turn changed nothing.`];
  if (sequence && editor) {
    const review = directorCurrentEditReview(input.projectId, reading), plan = planEditSequence(sequence);
    const exported = review.currentExport ? review.releaseApproval === "approved" || review.releaseApproval === "rejected"
      ? `this exact edit has an exported master, which the artist ${review.releaseApproval}` : "this exact edit has an exported master; artist approval is pending"
      : "this exact edit has no exported master";
    lines.push(`The Editor's records: the sequence ${quoted(sequence.name)} is at revision ${editor.revision}, ${(plan.durationFrames / plan.fps).toFixed(3)} seconds at ${plan.fps} fps; ${exported}.`);
    sources.push({ kind: "edit-sequence", id: editor.cursor, label: "Current Editor sequence" });
  } else lines.push("The Editor's records: this film has no edit sequence.");
  /* The card: the one the client bound (the latest displayed and unapplied), else the latest card in the conversation. */
  const applied = (card: DirectorEditSequenceBinding) => messages.some(row => object(row.conversation) && object(row.conversation.editSequenceApplied)
    && row.conversation.editSequenceApplied.messageId === card.messageId && row.conversation.editSequenceApplied.sourceSha256 === card.sourceSha256);
  const latest = [...messages].reverse().map(row => row.role === "assistant" && object(row.conversation) && object(row.conversation.editSequenceReview)
    ? row.conversation.editSequenceReview : null).find(Boolean);
  const bound = input.binding ?? (latest && id(latest.messageId) && hash(latest.sourceSha256) ? { messageId: latest.messageId, sourceSha256: latest.sourceSha256 } : null);
  const shown = bound ? directorEditSequenceReviewFromMessages(messages, bound) : null;
  let card: DirectorEditOperationalParagraph["card"] = null;
  if (shown && shown.projectId === input.projectId) {
    const standing = applied(bound!) ? "applied" : shown.expected !== reading.expected ? "stale" : "open";
    card = { messageId: shown.messageId, sourceSha256: shown.sourceSha256, standing };
    const named = `the edit proposal for ${quoted(shown.requestText)} (${shown.commands.length} operation${shown.commands.length === 1 ? "" : "s"}; proposal ${shown.sourceSha256.slice(0, 12)})`;
    lines.push(standing === "open" ? `Open in this conversation: ${named}, drafted against this revision and not applied.`
      : standing === "stale" ? `The latest card in this conversation is ${named}. It was drafted against an earlier version of the sequence, so applying it would be refused; it is not applied.`
      : `The latest card in this conversation is ${named}; it is already applied. No other edit proposal is open.`);
    sources.push({ kind: "edit-proposal", id: shown.sourceSha256, label: "The edit proposal named" });
  } else lines.push("No edit proposal is open in this conversation.");
  /* The way to do it: the card's own press, or the Editor's own controls; never a typed sentence that would not do it. */
  const verbs = new Set(input.request.verbs), ways: string[] = [];
  if (card?.standing === "open") ways.push("press “Apply proposed edit” on that card. A typed “yes” confirms a card only when it answers the card itself, so a “yes” after this reply shows the card again and applies nothing");
  else ways.push("ask for the edit you want; it comes back as a proposal card, and only “Apply proposed edit” on that card saves it");
  if (verbs.has("save")) ways.push("a named version of the current sequence is saved with “Save named version” in the Editor");
  if (verbs.has("export")) ways.push("“Export the master” in the Editor exports this exact sequence version");
  if (verbs.has("approve") || verbs.has("accept")) ways.push("an exported master is approved by the artist's own “Approve this master” in the Editor");
  if (["render", "generate", "queue", "authorize"].some(verb => verbs.has(verb))) ways.push("the Editor generates no media; it edits what is already imported");
  lines.push(`${ways.length === 1 ? "The way to do it" : "The ways to do it"}: ${ways.join("; ")}.`);
  return { text: lines.join("\n\n"), sources, stateSourceSha: reading.expected ?? null, card };
}

/*
 * A PLAYBACK CHANGE THE EDITOR REFUSES, READ BY THE VERB'S OBJECT (round 2): the same readings the message-intent entry uses
 * (`EDITOR_REFUSES`, `UNSUPPORTED_PLAYBACK`), so a clip played backwards, faster or slower or at a rate is refused, and "a
 * slower fade", "feel faster by trimming the pauses" or "reverse the order of shots 2 and 3" go to the proposal path.
 */
const unsupportedEditRequest = directorEditorRefusal;
function applyCommands(reading: Pick<EditSequenceReading, "sequence">, commands: readonly EditSequenceCommand[]) {
  if (!reading.sequence) return fail("Start an edit sequence in the Editor first. Existing Shots and saved masters remain available.");
  let sequence = reading.sequence;
  for (const command of commands) {
    if (command.kind === "insert" && command.source) return fail("Import the project source in the Editor before using it in a proposal.");
    sequence = applyEditSequenceCommand(sequence, command);
  }
  return sequence;
}
function changesFor(base: NonNullable<EditSequenceReading["sequence"]>, commands: readonly EditSequenceCommand[]): string[] {
  let sequence = base;
  const seconds = (frames: number) => `${(frames / base.fps).toFixed(3)} s`;
  return commands.map(command => {
    const old = sequence, next = applyEditSequenceCommand(old, command);
    const named = (instanceId: string, value = old) => {
      const instance = value.instances.find(row => row.id === instanceId)!;
      return `${value.sources.find(row => row.id === instance.sourceId)!.label} on ${value.tracks.find(row => row.id === instance.trackId)!.label} at ${seconds(instance.startFrame)}`;
    };
    const patchText = (patch: object) => Object.entries(patch).map(([key, value]) => {
      if (key === "inFrame" || key === "outFrame") return `${key === "inFrame" ? "Source In" : "Source Out"} ${value} native frames`;
      if (["holdFrames", "fadeInFrames", "fadeOutFrames", "overlapFrames"].includes(key)) return `${key === "holdFrames" ? "terminal hold" : key === "fadeInFrames" ? "fade in" : key === "fadeOutFrames" ? "fade out" : "incoming pre-roll join"} ${seconds(value as number)} (${value} output frames)`;
      if (key === "transform") { const area = value as { x: number; y: number; width: number; height: number }; return `picture area ${area.width}×${area.height} at (${area.x}, ${area.y}) output pixels`; }
      return `${({ gain: "gain", opacity: "opacity", label: "track name", order: "track order", muted: "muted", solo: "solo", locked: "locked" } as Record<string, string>)[key] ?? key} ${JSON.stringify(value)}`;
    }).join(", ");
    sequence = next;
    switch (command.kind) {
      case "insert": {
        const entry = planEditSequence(next).tracks.flatMap(row => row.entries).find(row => row.instance.id === command.instance.id)!;
        const source = entry.source, rangeUnit = source.kind === "audio" ? "native sample frames" : "native frames";
        return `Place ${named(command.instance.id, next)} for ${seconds(entry.endFrame - entry.startFrame)}; source range [${command.instance.inFrame}, ${command.instance.outFrame}) ${rangeUnit} (${(command.instance.inFrame * source.fpsDenominator/source.fpsNumerator).toFixed(3)}–${(command.instance.outFrame * source.fpsDenominator/source.fpsNumerator).toFixed(3)} s). ${patchText({ fadeInFrames: command.instance.fadeInFrames, fadeOutFrames: command.instance.fadeOutFrames, gain: command.instance.gain, opacity: command.instance.opacity,
          ...(command.instance.holdFrames ? { holdFrames: command.instance.holdFrames } : {}), ...(command.instance.overlapFrames ? { overlapFrames: command.instance.overlapFrames } : {}), ...(command.instance.transform ? { transform: command.instance.transform } : {}) })}.`;
      }
      case "update": {
        const entry = planEditSequence(next).tracks.flatMap(row => row.entries).find(row => row.instance.id === command.instanceId)!;
        return `Change ${named(command.instanceId)}: ${patchText(command.patch)}. Instance duration ${seconds(entry.endFrame-entry.startFrame)}.`;
      }
      case "move": return `Move ${named(command.instanceId)} to ${named(command.instanceId, next)} (output frame ${command.startFrame}).`;
      case "split": return `Split ${named(command.instanceId)} at ${seconds(command.atFrame)} (output frame ${command.atFrame}); preserve the source frames and fades on both sides.`;
      case "delete": return `Delete ${named(command.instanceId)}${command.ripple ? " and ripple this track" : " leaving a gap"}; remove a join whose outgoing partner is deleted.`;
      case "set-overlap": return `Set ${named(command.instanceId)} incoming pre-roll join to ${seconds(command.frames)} (${command.frames} output frames), ending on its existing cut.`;
      case "track-settings": return `Change ${old.tracks.find(row => row.id === command.trackId)!.label}: ${patchText(command.patch)}.`;
      case "rename": return `Rename the sequence to ${command.name}.`;
      /* The P5 trim and edit commands. The Director's drafts never compile to these; a review that holds one still reads exactly. */
      case "ripple-trim": return `Ripple-trim the ${command.edge === "in" ? "In" : "Out"} of ${named(command.instanceId)} by ${command.frames} native frames${command.linked ? " with its linked partners" : ""}; what follows on its track moves with it.`;
      case "roll": return `Roll the cut after ${named(command.instanceId)} by ${command.frames} native frames${command.linked ? " with its linked partners" : ""}.`;
      case "slip": return `Slip ${named(command.instanceId)} by ${command.frames} native frames${command.linked ? " with its linked partners" : ""}; its place and length stay.`;
      case "slide": return `Slide ${named(command.instanceId)} by ${seconds(command.frames)} (${command.frames} output frames)${command.linked ? " with its linked partners" : ""}; its neighbours give or take the frames.`;
      case "swap-source": return `Play ${old.sources.find(row => row.id === command.sourceId)?.label ?? command.sourceId} in place of ${named(command.instanceId)} (${command.fit === "ripple" ? "the cut ripples" : "the cut keeps its length"}).`;
      case "retime": return `Retime ${named(command.instanceId)} to ${Math.round(100 / command.repeat)} % by repeating frames (${command.fit === "ripple" ? "the cut ripples" : "the cut keeps its length"}).`;
      case "place": return `${command.mode === "insert" ? "Insert" : "Overwrite with"} ${command.instances.map(row => named(row.id, next)).join(" and ")}.`;
      case "rearrange": return `Move ${named(command.instanceId)} ${command.beforeId ? `before ${named(command.beforeId)}` : "to the end of its track"}; the track closes up and opens room.`;
      /* The P6 track and title commands: the Director's drafts never compile to these either. */
      case "add-track": return `Add the track ${command.track.label}.`;
      case "title": return `Put the ${command.title.kind.replace("-", " ")} “${command.title.text}” on ${next.tracks.find(row => row.id === command.title.trackId)?.label ?? command.title.trackId} at ${seconds(command.title.startFrame)} for ${seconds(command.title.durationFrames)}.`;
      case "title-delete": return `Remove the ${old.titles?.find(row => row.id === command.titleId)?.kind.replace("-", " ") ?? "title"} “${old.titles?.find(row => row.id === command.titleId)?.text ?? command.titleId}”.`;
    }
  });
}
/*
 * A DRAFT THE SHARED APPLY REFUSES, IN THE STUDIO'S WORDS (editor2, 2026-11-27). The live check on deploy 212 showed
 * "Instance bodies cannot overlap on one track. Use a separate track or an incoming pre-roll join." as the Director's
 * reply. The draft is applied through the same owner (`applyEditSequenceCommand`) one command at a time; the one it refuses
 * is named in the artist's words (the clip's take and track), with why, from the owner's error code, never its message.
 */
const APPLY_REASONS: Readonly<Record<EditSequenceErrorCode, string>> = Object.freeze({
  collision: "it would make {clip} overlap the clip beside it on {track}",
  "missing-handles": "the take has no more frames to give {clip} there",
  "invalid-range": "it asks {clip} for frames or a length that its take or the timeline does not have",
  "unaligned-split": "the cut would fall between two frames of {clip}'s take",
  "locked-track": "{track} is locked",
  "missing-instance": "it names a clip this sequence does not have",
  "missing-track": "it names a track this sequence does not have",
  "missing-source": "it uses a take this sequence has not imported",
  "incompatible-source": "that take cannot play on {track}",
  "not-adjacent": "no clip meets {clip} there",
  "duplicate-id": "it would give two clips the same identity",
  "invalid-command": "the Editor has no such change for {clip}",
  "invalid-sequence": "the sequence would no longer be valid",
  "source-immutable": "a take's own media cannot change",
});
const clipWords = (sequence: NonNullable<EditSequenceReading["sequence"]>, instanceId: string | null | undefined) => {
  const instance = instanceId ? sequence.instances.find(row => row.id === instanceId) : null;
  if (!instance) return null;
  return { clip: `${sequence.sources.find(row => row.id === instance.sourceId)?.label ?? "a clip"} on ${sequence.tracks.find(row => row.id === instance.trackId)?.label ?? "its track"}`,
    track: sequence.tracks.find(row => row.id === instance.trackId)?.label ?? "its track" };
};
/** What the shared apply refused and why, in plain words; null when every command applies (the refusal was elsewhere). */
function editApplyRefusal(base: NonNullable<EditSequenceReading["sequence"]>, commands: readonly EditSequenceCommand[]): { readonly words: string; readonly code: EditSequenceErrorCode } | null {
  let sequence = base;
  for (const [index, command] of commands.entries()) {
    try { sequence = applyEditSequenceCommand(sequence, command); continue; } catch (error) {
      if (!(error instanceof EditSequenceError)) throw error;
      const own = "instanceId" in command ? clipWords(sequence, command.instanceId) : null;
      const placed = command.kind === "insert" ? `${sequence.sources.find(row => row.id === command.instance.sourceId)?.label ?? "a take"} on ${sequence.tracks.find(row => row.id === command.instance.trackId)?.label ?? "a track"}` : null;
      const named = clipWords(sequence, error.instanceId) ?? own ?? (placed ? { clip: placed, track: placed.replace(/^.* on /, "") } : { clip: "the clip", track: "its track" });
      const trackLabel = command.kind === "track-settings" ? sequence.tracks.find(row => row.id === command.trackId)?.label ?? "a track" : named.track;
      const what = command.kind === "update" ? `changing ${own?.clip ?? named.clip}` : command.kind === "move" ? `moving ${own?.clip ?? named.clip}`
        : command.kind === "split" ? `splitting ${own?.clip ?? named.clip}` : command.kind === "delete" ? `removing ${own?.clip ?? named.clip}`
        : command.kind === "set-overlap" ? `joining ${own?.clip ?? named.clip} to the clip before it` : command.kind === "insert" ? `placing ${placed}`
        : command.kind === "track-settings" ? `changing ${trackLabel}` : command.kind === "rename" ? "renaming the sequence" : `the change to ${own?.clip ?? named.clip}`;
      const why = APPLY_REASONS[error.code].replaceAll("{clip}", named.clip).replaceAll("{track}", command.kind === "track-settings" ? trackLabel : named.track);
      const lead = commands.length > 1 ? `Its change ${index + 1} of ${commands.length}, ${what},` : what.replace(/^./, letter => letter.toUpperCase());
      return { words: `${lead} cannot be done: ${why}.`, code: error.code };
    }
  }
  return null;
}
/*
 * THE SEQUENCE'S OWN IDS IN A CLARIFICATION, IN ITS OWN WORDS (editor2, 2026-11-27). The editor model is given the
 * sequence as data, ids included; a question that names a clip by its id ("instance 516772ea-…") was withheld whole as
 * "an internal record number" (two of the live check's turns). Every id of this sequence the words carry, whole or by
 * its first eight or more characters, is put in the words the card uses (the take and its track), before the plain-names
 * reading; anything else that looks like a record is still withheld by that reading.
 */
export function directorEditSequencePlainIds(text: string, sequence: NonNullable<EditSequenceReading["sequence"]>): { readonly text: string; readonly renamed: readonly { readonly class: "record"; readonly name: string; readonly label: string; readonly count: number }[] } {
  const labels = new Map<string, string>();
  for (const row of sequence.instances) {
    const named = clipWords(sequence, row.id);
    if (named) labels.set(row.id.toLowerCase(), named.clip);
    if (row.linkedId) labels.set(row.linkedId.toLowerCase(), `the linked picture and sound of ${sequence.sources.find(source => source.id === row.sourceId)?.label ?? "a clip"}`);
  }
  for (const row of sequence.sources) labels.set(row.id.toLowerCase(), row.label);
  labels.set(sequence.id.toLowerCase(), "this edit sequence");
  const ids = [...labels.keys()].filter(id => /^[0-9a-f-]{8,}$/.test(id));
  const counts = new Map<string, number>();
  const out = text.replace(/`?\b[0-9a-f]{8,}(?:-[0-9a-f]+)*\b`?/gi, token => {
    const bare = token.replace(/`/g, "").toLowerCase(), hits = ids.filter(id => id === bare || id.startsWith(bare));
    if (hits.length !== 1) return token;
    counts.set(hits[0], (counts.get(hits[0]) ?? 0) + 1);
    return labels.get(hits[0])!;
  });
  return { text: out, renamed: [...counts].map(([name, count]) => ({ class: "record" as const, name, label: labels.get(name)!, count })) };
}

/*
 * THE EDITOR'S OWN SWAP, REORDER OR SPLIT (class 8 of the protocol-6 diagnosis, 2026-11-27). "Swap Shots 14 and 15 so 15
 * plays first" and "Split the selected shot right in the middle" were drafted by the model as moves or splits the shared
 * apply refuses (an overlap; frames outside the take), so the turn offered nothing. These three operations need no
 * judgement once the words name their Shots: the server builds them from the words with the Editor's own commands
 * (`rearrange` with linked partners, which closes and opens room on the track; `split` at an exact native-frame boundary
 * nearest the middle or at the playhead), and they go through the same apply, request check and review as any draft.
 * Null when the words ask for none of them or do not name their Shots exactly; a statement when they do but it cannot be built.
 */
type BuiltEdit = { readonly commands: readonly EditSequenceCommand[]; readonly what: string } | { readonly cannot: string };
function serverBuiltEdit(text: string, sequence: NonNullable<EditSequenceReading["sequence"]>, selected: DirectorEditSequenceContext | null, requestId: string): BuiltEdit | null {
  /*
   * ONLY WHOLE CLIPS, NO QUALIFIER (round-2 review HIGH-1, HIGH-2). The whole message must be exactly one of these forms,
   * naming the Shots as whole clips: no sound, music or track words, no part of the cut, duration or "only", nothing else.
   * Anything more ("swap the sound of shots 2 and 3", "…but only its picture", "…for a second", "…only in the first half")
   * is not built: the draft's plain refusal stands.
   */
  const words = text.toLowerCase().replace(/[’]/g, "'").replace(/^\s*(?:(?:please|ok(?:ay)?|now|can you|could you|would you)[\s,]+)+/, "").replace(/[\s.!]+$/, "").replace(/[\s,]+please$/, "").trim();
  const WHERE = String.raw`(?:\s+(?:on|in)\s+the\s+(?:timeline|cut|sequence|edit))?`;
  const swap = new RegExp(String.raw`^(?:swap|reverse)\s+(?:the\s+(?:order|positions?)\s+of\s+)?(?:the\s+)?shots?\s*#?\s*(\d+)\s*(?:and|&|with)\s*(?:shot\s*)?#?\s*(\d+)${WHERE}(?:\s*,?\s*so\s+(?:that\s+)?(?:shot\s*)?#?\s*\d+\s+(?:plays|comes|goes)\s+first)?$`).exec(words);
  const move = new RegExp(String.raw`^(?:move|put|place)\s+shot\s*#?\s*(\d+)${WHERE}\s+(before|after)\s+shot\s*#?\s*(\d+)${WHERE}$`).exec(words);
  const split = new RegExp(String.raw`^split\s+(?:the\s+selected\s+(?:shot|clip)|this\s+(?:shot|clip)|shot\s*#?\s*(\d+))${WHERE}\s+(?:right\s+|exactly\s+)?(in\s+the\s+middle|in\s+half|in\s+two|at\s+(?:its|the)\s+(?:middle|midpoint)|halfway(?:\s+through)?|at\s+the\s+playhead)$`).exec(words);
  if (!swap && !move && !split) return null;
  const plan = planEditSequence(sequence), spineId = editSpineTrackId(sequence), spine = plan.tracks.find(row => row.track.id === spineId)?.entries ?? [];
  const spineLabel = sequence.tracks.find(row => row.id === spineId)?.label ?? "the picture track";
  const shotOf = (sourceId: string) => { const match = /^Shot (\d+)\b/.exec(sequence.sources.find(row => row.id === sourceId)?.label ?? ""); return match ? Number(match[1]) : null; };
  const seconds = (frames: number) => (frames / sequence.fps).toFixed(3);
  const one = (shot: number): string | { cannot: string } => {
    const rows = spine.filter(entry => shotOf(entry.instance.sourceId) === shot);
    return rows.length === 1 ? rows[0].instance.id : { cannot: rows.length ? `Shot ${shot} plays in ${rows.length} pieces on ${spineLabel}, so which piece is meant is not settled by your words.` : `Shot ${shot} is not on ${spineLabel} of this sequence.` };
  };
  const partnersOf = (id: string) => { const row = sequence.instances.find(item => item.id === id)!; return row.linkedId ? sequence.instances.filter(item => item.linkedId === row.linkedId && item.id !== id) : []; };
  const carried = (...ids: string[]) => ids.every(id => partnersOf(id).length) ? "with its linked sound" : ids.some(id => partnersOf(id).length) ? "with the linked sound of those that have it" : "picture only; it has no linked sound";
  if (swap) {
    const [shotA, shotB] = [Number(swap[1]), Number(swap[2])], a = one(shotA), b = one(shotB);
    if (shotA === shotB) return null;
    if (typeof a !== "string") return a;
    if (typeof b !== "string") return b;
    const order = spine.map(entry => entry.instance.id), [first, second] = order.indexOf(a) < order.indexOf(b) ? [a, b] : [b, a];
    const after = order[order.indexOf(second) + 1] ?? null, adjacent = order.indexOf(second) === order.indexOf(first) + 1;
    const commands: EditSequenceCommand[] = [{ kind: "rearrange", instanceId: second, beforeId: first, linked: true }];
    if (!adjacent) commands.push({ kind: "rearrange", instanceId: first, beforeId: after, linked: true });
    return { commands, what: `swap of Shot ${shotA} and Shot ${shotB} as whole clips on ${spineLabel} (${carried(a, b)}), for the whole cut` };
  }
  if (move) {
    const shot = Number(move[1]), anchorShot = Number(move[3]), moving = one(shot), anchor = one(anchorShot);
    if (shot === anchorShot) return null;
    if (typeof moving !== "string") return moving;
    if (typeof anchor !== "string") return anchor;
    const order = spine.map(entry => entry.instance.id).filter(id => id !== moving), beforeId = move[2] === "before" ? anchor : order[order.indexOf(anchor) + 1] ?? null;
    return { commands: [{ kind: "rearrange", instanceId: moving, beforeId, linked: true }], what: `move of Shot ${shot} as a whole clip ${move[2]} Shot ${anchorShot} on ${spineLabel} (${carried(moving)})` };
  }
  /* A split: the named or selected clip with its linked partners, all at one frame. */
  const named = split![1] ? Number(split![1]) : null;
  const chosen = named === null ? selected?.selectedInstanceId ?? null : one(named);
  if (chosen === null) return { cannot: "No clip is selected, so which clip to split is not settled by your words." };
  if (typeof chosen !== "string") return chosen;
  const entry = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === chosen)!, shot = shotOf(entry.instance.sourceId);
  const name = shot !== null ? `Shot ${shot}` : entry.source.label, partners = partnersOf(chosen);
  const build = (at: number) => [chosen, ...partners.map(row => row.id)].map((instanceId, index) => ({ kind: "split" as const, instanceId, atFrame: at, newId: `director-edit-${digest([requestId, "split", index]).slice(0, 40)}` }));
  const fits = (at: number) => { try { build(at).reduce(applyEditSequenceCommand, sequence); return true; } catch (error) { if (error instanceof EditSequenceError) return false; throw error; } };
  const range = `${seconds(entry.startFrame)}–${seconds(entry.endFrame)} s`, withSound = partners.length ? " and its linked sound" : "";
  if (/playhead/.test(split![2])) {
    /* At the playhead means exactly there (HIGH-2): inside the named clip, on a frame its take can be cut at; never a nearby frame. */
    const at = selected?.frame ?? null;
    if (at === null) return { cannot: "There is no playhead in this request's Editor view, so where to split is not settled." };
    if (at <= entry.startFrame || at >= entry.endFrame) return { cannot: `The playhead is at ${seconds(at)} s (output frame ${at}), which is not inside ${name} (${range}), so it cannot be split there.` };
    if (!fits(at)) return { cannot: `${name} cannot be split at the playhead (${seconds(at)} s, output frame ${at}): that frame falls between two frames of its take${withSound}.` };
    return { commands: build(at), what: `split of ${name}${withSound} at the playhead, ${seconds(at)} s (output frame ${at})` };
  }
  const span = entry.endFrame - entry.startFrame, aim = entry.startFrame + Math.floor(span / 2);
  for (let step = 0; step <= span; step += 1) for (const at of step ? [aim - step, aim + step] : [aim]) {
    if (at <= entry.startFrame || at >= entry.endFrame || !fits(at)) continue;
    return { commands: build(at), what: `split of ${name}${withSound} at ${seconds(at)} s (output frame ${at}, ${at === aim ? "its middle" : `the frame of its take nearest its middle, ${seconds(entry.startFrame + span / 2)} s`})` };
  }
  return { cannot: `No frame of ${name}'s take near its middle can be cut${withSound}.` };
}

export function createDirectorEditSequenceReview(input: {
  projectId: string; requestId: string; userMessageId: string; messageId: string; text: string;
  reading: EditSequenceReading; commands: readonly unknown[]; selection?: Pick<DirectorEditSequenceContext, "selectedInstanceId"> | null;
  /** r16: the clip the words describe, settled from the Shot records before the model ran. */
  described?: { readonly words: string; readonly shot: number } | null;
}): DirectorEditSequenceReview {
  return proposedReview(input).review;
}
/**
 * THE REVIEW AND WHAT IT LEAVES OUT (E3, 2026-11-26), from the same before/after the review is built from: the request's
 * named effects the result does not have (`missing`: the proposal is not offered as doing what was asked), and what the
 * result changes that the request did not name or leaves out of step (`consequences`, shown with the review and bound
 * into its hash, so the artist confirms exactly what was said). A clause whose target the words do not resolve is said
 * FIRST (`unresolved`, E4b, 2026-11-27): it leads the consequences and the reply, before the proposal is offered.
 */
function proposedReview(input: Parameters<typeof createDirectorEditSequenceReview>[0]): { readonly review: DirectorEditSequenceReview; readonly missing: readonly DirectorEditRequestGap[]; readonly unresolved: readonly string[] } {
  if (!input.reading.sequence || !input.commands.length || input.commands.length > 100) return fail("The proposal needs an existing sequence and one to 100 explicit edit operations.");
  const sequence = parseEditSequence(input.reading.sequence);
  if (!sequence) return fail("The selected sequence could not be validated.");
  const commands = input.commands.map(value => {
    const command = parseEditSequenceCommand(value);
    if (!command || command.kind === "insert" && command.source) return fail("The model proposed an unsupported command or inline source. No edit was saved.");
    return command;
  });
  const proposed = applyCommands({ sequence }, commands), before = planEditSequence(sequence), after = planEditSequence(proposed);
  const check = directorEditRequestCheck({ text: directorConversationEntry(input.text).text, before: sequence, after: proposed, commands, selection: input.selection ?? null, described: input.described ?? null });
  const material = { version: 1 as const, projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId,
    messageId: input.messageId, requestText: input.text, expected: input.reading.expected, sequence, commands,
    proposedSequenceSha256: digest(proposed), before: { frames: before.durationFrames, instances: sequence.instances.length },
    after: { frames: after.durationFrames, instances: proposed.instances.length }, changes: changesFor(sequence, commands),
    ...(check.unresolved.length || check.consequences.length ? { consequences: [...check.unresolved, ...check.consequences] } : {}) };
  return { review: { ...material, sourceSha256: digest(material) }, missing: check.missing, unresolved: check.unresolved };
}
export function directorEditSequenceReviewFromMessages(messages: readonly unknown[], binding: DirectorEditSequenceBinding): DirectorEditSequenceReview | null {
  const row = messages.find(value => object(value) && value.role === "assistant" && value.id === binding.messageId);
  const value = object(row) && object(row.conversation) ? row.conversation.editSequenceReview : null;
  if (!object(value) || value.messageId !== binding.messageId || value.sourceSha256 !== binding.sourceSha256 || value.version !== 1
    || !id(value.projectId) || !id(value.requestId) || !id(value.userMessageId) || typeof value.requestText !== "string" || !hash(value.expected)
    || !Array.isArray(value.commands) || !parseEditSequence(value.sequence)) return null;
  const { sourceSha256, ...material } = value;
  try {
    if (digest(material) !== sourceSha256) return null;
    const proposed = applyCommands({ sequence: value.sequence as unknown as NonNullable<EditSequenceReading["sequence"]> }, value.commands as EditSequenceCommand[]);
    if (digest(proposed) !== value.proposedSequenceSha256) return null;
    return value as unknown as DirectorEditSequenceReview;
  } catch { return null; }
}

const SYSTEM_RULES = `You are the project's film editor. Return JSON {"reply":string,"commands":array|null}. Propose only; artist confirmation saves later. Emit a separate command for EACH requested change, including every requested track. Never claim saved, generate/import media, export, approve or change Shots. Ambiguous/unavailable source/target/timing: commands=null and ask one question.
The complete tables use their Columns; instanceGroups share sourceId. IDs are exact. Null/missing optional cells mean absent. Never copy internal split offsets, old instance IDs, links, joins or picture placement into an insert. New IDs are allocated by the server.
Every time is {value:number,unit:"seconds"|"frames"}. Preserve the artist's number AND unit; do NOT calculate frames. sourceIn/sourceOut frames are NATIVE source frames (audio-only: samples); all other frame quantities are OUTPUT frames. The server converts seconds exactly at output/source rates, refuses unaligned boundaries and never rounds. Insert duration is a LENGTH, not an absolute Out; never substitute sequence start for source Out. A source's second half starts halfway through its native frames; ask if the exact boundary is fractional.`;
/* The command schema: each command and its fields, an output format the plain-names guard reads as a directive whole
   (third check, b62e4938). The rules around it are read clause by clause, so a restated rule of the Editor stays a fact. */
const SYSTEM_COMMANDS = `Commands:
insert {sourceId,trackId,start,sourceIn,duration,fadeIn?,fadeOut?,hold?,gain?,opacity?,transform?}; start is sequence position, sourceIn is source position, duration is retained length. Optional values ONLY if requested: defaults hold/fades=0,gain/opacity=1,full-canvas picture. No implicit sound: insert audio separately only when asked.
update {instanceId,patch:{sourceIn?,sourceOut?,hold?,fadeIn?,fadeOut?,gain?,opacity?,transform?}}; move {instanceId,start,trackId?}; split {instanceId,at}; delete {instanceId,ripple:boolean}; set-overlap {instanceId,duration}; track-settings {trackId,patch:{label?,order?,muted?,solo?,locked?,gain?}}; rename {name}. Transform is {x,y,width,height} in output pixels. Update/move/split/delete/set-overlap target EXISTING instance IDs; track-settings targets a track ID. Never use a track ID as instanceId. Patches cannot be empty.`;
const SYSTEM_CHECKS = `A track gain change uses track-settings, not an instance update. Existing dissolves are incoming instances with overlapFrames>0: match BOTH source label and requested track. Emit set-overlap separately for each requested join. A join uses real source BEFORE In, ending at the existing cut with a contiguous predecessor; never shift that cut or replace it with ordinary fades. fadeIn/fadeOut are within the body. Locked tracks cannot change, same-track bodies cannot collide, overlays use another video track, audio hold=0.
Check every requested action has its own command. Emit literal quantities with explicit units; leave all unrequested optional values absent.`;
const SYSTEM = `${SYSTEM_RULES}\n${SYSTEM_COMMANDS}\n${SYSTEM_CHECKS}`;
/* r16: a clip the artist described in words, resolved by the Studio from the Shot records (`edit-described-clip.ts`). */
const DESCRIBED_RULE = "\ndescribedTarget is the clip the artist's words describe, resolved by the Studio from the Shot records: those words mean the instances of describedTarget.sourceIds (Shot describedTarget.shot) and no other clip.";
const SELECTION_RULE = "\nselection is the artist's frozen Editor view. 'This/selected clip' targets selection.instanceId; 'at the playhead' uses selection.frame in output frames. Source-bin selection is separate from the timeline instance. Ask if the needed selection is null.";

/** Decoder guidance for transient drafts, never a persisted command or execution authority. */
function replySchema(sequence: NonNullable<EditSequenceReading["sequence"]>) {
  const text = { type: "string", minLength: 1 };
  const frame = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const gain = { type: "number", minimum: 0 }, opacity = { ...gain, maximum: 1 };
  const identity = (ids: readonly string[]) => ids.length ? { ...text, enum: ids } : text;
  const sourceId = identity(sequence.sources.map(row => row.id)), trackId = identity(sequence.tracks.map(row => row.id));
  const instanceId = identity(sequence.instances.map(row => row.id));
  const closed = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
  // Required-key alternatives work in the installed grammar converter, unlike minProperties.
  const patch = (properties: Record<string, unknown>) => ({ anyOf: Object.keys(properties).map(key => closed(properties, [key])) });
  const time = { anyOf: [closed({ value: frame, unit: { const: "frames" } }), closed({ value: { type: "number", minimum: 0 }, unit: { const: "seconds" } })] };
  const transform = closed({ x: { type: "integer" }, y: { type: "integer" }, width: { ...frame, minimum: 1 }, height: { ...frame, minimum: 1 } });
  const editable = { sourceIn: time, sourceOut: time, hold: time, fadeIn: time, fadeOut: time, gain, opacity, transform };
  const command = (kind: string, properties: Record<string, unknown>, optional: readonly string[] = []) => closed({ kind: { const: kind }, ...properties }, ["kind", ...Object.keys(properties).filter(key => !optional.includes(key))]);
  return closed({ reply: text, commands: { anyOf: [{ type: "null" }, { type: "array", minItems: 1, maxItems: 100, items: { anyOf: [
    command("insert", { sourceId, trackId, start: time, sourceIn: time, duration: time, fadeIn: time, fadeOut: time, hold: time, gain, opacity, transform }, ["fadeIn", "fadeOut", "hold", "gain", "opacity", "transform"]),
    command("update", { instanceId, patch: patch(editable) }),
    command("move", { instanceId, start: time, trackId }, ["trackId"]),
    command("split", { instanceId, at: time }),
    command("delete", { instanceId, ripple: { type: "boolean" } }),
    command("set-overlap", { instanceId, duration: time }),
    command("track-settings", { trackId, patch: patch({ label: text, order: frame, muted: { type: "boolean" }, solo: { type: "boolean" }, locked: { type: "boolean" }, gain }) }),
    command("rename", { name: text }),
  ] } }] } });
}

function draftShape(value: unknown, required: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (!object(value) || !required.every(key => Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key)))
    return fail("The editor draft has unsupported or missing fields. No edit was saved.");
  return value;
}
function integralRatio(numerator: bigint, denominator: bigint): number {
  if (numerator < BigInt(0) || denominator <= BigInt(0) || numerator % denominator !== BigInt(0) || numerator / denominator > BigInt(Number.MAX_SAFE_INTEGER))
    return fail("That exact time is not an aligned, safely representable frame boundary. No rounding or edit was performed.");
  return Number(numerator / denominator);
}
/** Decimal JSON numbers become rationals before multiplication: 0.1s at 30fps is exactly 3f. */
function quantityFrames(value: unknown, rateNumerator: number, rateDenominator = 1): number {
  const row = draftShape(value, ["value", "unit"]), amount = row.value;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || (row.unit !== "seconds" && row.unit !== "frames"))
    return fail("Every edit time needs a nonnegative number and explicit seconds or frames unit.");
  if (row.unit === "frames") {
    if (!Number.isSafeInteger(amount)) return fail("A literal frame count must be an exact nonnegative integer; no rounding was performed.");
    return amount;
  }
  const [decimal, exponent = "0"] = amount.toString().split("e"), [whole, fraction = ""] = decimal.split(".");
  const power = Number(exponent) - fraction.length;
  const digits = BigInt(whole + fraction);
  return integralRatio(digits * (power > 0 ? BigInt(10) ** BigInt(power) : BigInt(1)) * BigInt(rateNumerator),
    (power < 0 ? BigInt(10) ** BigInt(-power) : BigInt(1)) * BigInt(rateDenominator));
}

/** Compile a transient model draft once; persisted v1 reviews remain canonical commands. */
export function compileDirectorEditSequenceDraft(sequence: NonNullable<EditSequenceReading["sequence"]>, requestId: string, drafts: readonly unknown[]): EditSequenceCommand[] {
  if (!id(requestId) || !Array.isArray(drafts) || drafts.length < 1 || drafts.length > 100) return fail("An edit proposal needs one to 100 explicit draft operations.");
  const checked = parseEditSequence(sequence);
  if (!checked) return fail("The selected sequence could not be validated.");
  const output = (value: unknown) => quantityFrames(value, checked.fps);
  return drafts.map((value, ordinal) => {
    if (!object(value)) return fail("The editor draft operation is invalid.");
    const generatedId = `director-edit-${digest([requestId, ordinal]).slice(0, 40)}`;
    const target = () => {
      const instance = checked.instances.find(row => row.id === value.instanceId);
      if (!instance) return fail("Choose an existing instance, not a track ID, for this edit.");
      return checked.sources.find(row => row.id === instance.sourceId)!;
    };
    let candidate: unknown;
    switch (value.kind) {
      case "insert": {
        const row = draftShape(value, ["kind", "sourceId", "trackId", "start", "sourceIn", "duration"], ["hold", "fadeIn", "fadeOut", "gain", "opacity", "transform"]);
        const source = checked.sources.find(item => item.id === row.sourceId);
        if (!source) return fail("Import the existing project source before proposing its use.");
        const inFrame = quantityFrames(row.sourceIn, source.fpsNumerator, source.fpsDenominator), retained = output(row.duration);
        const nativeDuration = integralRatio(BigInt(retained) * BigInt(source.fpsNumerator), BigInt(checked.fps) * BigInt(source.fpsDenominator));
        const outFrame = inFrame + nativeDuration;
        candidate = { kind: "insert", instance: { id: generatedId, sourceId: source.id, trackId: row.trackId, startFrame: output(row.start), inFrame, outFrame,
          holdFrames: Object.hasOwn(row, "hold") ? output(row.hold) : 0, fadeInFrames: Object.hasOwn(row, "fadeIn") ? output(row.fadeIn) : 0,
          fadeOutFrames: Object.hasOwn(row, "fadeOut") ? output(row.fadeOut) : 0, gain: Object.hasOwn(row, "gain") ? row.gain : 1, opacity: Object.hasOwn(row, "opacity") ? row.opacity : 1,
          ...(Object.hasOwn(row, "transform") ? { transform: row.transform } : {}) } };
        break;
      }
      case "update": {
        const row = draftShape(value, ["kind", "instanceId", "patch"]), source = target();
        const patch = draftShape(row.patch, [], ["sourceIn", "sourceOut", "hold", "fadeIn", "fadeOut", "gain", "opacity", "transform"]);
        const fields = { sourceIn: "inFrame", sourceOut: "outFrame", hold: "holdFrames", fadeIn: "fadeInFrames", fadeOut: "fadeOutFrames" } as const;
        const compiled: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(patch)) compiled[fields[key as keyof typeof fields] ?? key] = key === "sourceIn" || key === "sourceOut"
          ? quantityFrames(item, source.fpsNumerator, source.fpsDenominator) : ["hold", "fadeIn", "fadeOut"].includes(key) ? output(item) : item;
        candidate = { kind: "update", instanceId: row.instanceId, patch: compiled }; break;
      }
      case "move": {
        const row = draftShape(value, ["kind", "instanceId", "start"], ["trackId"]); target();
        candidate = { kind: "move", instanceId: row.instanceId, startFrame: output(row.start), ...(Object.hasOwn(row, "trackId") ? { trackId: row.trackId } : {}) }; break;
      }
      case "split": {
        const row = draftShape(value, ["kind", "instanceId", "at"]); target();
        candidate = { kind: "split", instanceId: row.instanceId, atFrame: output(row.at), newId: generatedId }; break;
      }
      case "set-overlap": {
        const row = draftShape(value, ["kind", "instanceId", "duration"]); target();
        candidate = { kind: "set-overlap", instanceId: row.instanceId, frames: output(row.duration) }; break;
      }
      case "delete": target(); candidate = value; break;
      case "track-settings": case "rename": candidate = value; break;
      default: return fail("The editor draft requested an unsupported operation. No edit was saved.");
    }
    const command = parseEditSequenceCommand(candidate);
    if (!command || command.kind === "insert" && command.source) return fail("The compiled edit did not satisfy the shared command parser. No edit was saved.");
    return command;
  });
}

export async function proposeDirectorEditSequence(input: {
  projectId: string; requestId: string; userMessageId: string; messageId: string; text: string;
  editorContext?: DirectorEditSequenceContext;
  onExecution?: (patch: Partial<DirectorConversationExecution>) => void;
}, overrides: Partial<DirectorEditSequenceDependencies> = {}) {
  const deps = { ...OWNERS, ...overrides }, started = performance.now(), reading = await deps.read(input.projectId);
  if (!reading.sequence) return fail("Start an edit sequence in the Editor first, then ask for the edit. Existing takes and the original master remain preserved.");
  const sequence = reading.sequence;
  const selected = validateDirectorEditSequenceContext(input.editorContext, reading);
  const unsupported = unsupportedEditRequest(directorConversationEntry(input.text).text);
  /* A fixed reply from the Editor's own capabilities, not a records answer (review decision, 2026-11-24): the artist's edit
     request stays in a model's window, and only this reply's text leaves the idea (`directorReplyAnsweredFrom`). */
  if (unsupported) return { text: `${unsupported}\n\nNo edit was saved.`, roomPassId: null, editSequenceReview: null,
    reading: { mode: "records" as const, answeredFrom: "fixed" as const, sources: [{ kind: "edit-sequence", id: sequence.id, label: "Current edit capabilities" }],
      timings: { contextBuildMs: performance.now() - started }, modelInvoked: false, status: "completed" as const, validation: [] } };
  /* WORDS THAT FIT MORE THAN ONE OF THE CUT'S SOUND TRACKS ("the rain" with Rain Bed and Rain Drops; round 5, I8) are asked
     about once, naming the tracks, before any model: a draft would have to pick one, and a pick is not the artist's. */
  const requestReading = directorEditRequestReading(directorConversationEntry(input.text).text, sequence, selected), ambiguous = requestReading.ambiguousTracks;
  /* r15: "THAT CLIP" WITH SEVERAL CLIPS AND NONE SELECTED is asked about once, naming the cut's clips, before any model: a
     draft would have to pick one, and a pick is not the artist's. (A cut of one clip settles it in the reading itself.) */
  const referents = requestReading.ambiguousReferents;
  if (!ambiguous.length && referents.length) {
    const clips = referents[0].clips, named = clips.length > 8 ? [...clips.slice(0, 8), `${clips.length - 8} more`] : clips;
    const which = named.length === 2 ? named.join(" or ") : `${named.slice(0, -1).join(", ")} or ${named.at(-1)}`;
    return { text: `${referents.map(row => `“${row.words}”`).join(" and ")} could be any clip in this cut, and none is selected: ${which}. Which clip do you mean? Name its Shot, or select it in the Editor and ask again.\n\nNo edit proposal was created and no change was saved.`,
      roomPassId: null, editSequenceReview: null,
      reading: { mode: "records" as const, answeredFrom: "fixed" as const, sources: [{ kind: "edit-sequence", id: sequence.id, label: "Exact current edit sequence" }],
        timings: { contextBuildMs: performance.now() - started }, modelInvoked: false, status: "completed" as const, validation: [] } };
  }
  if (ambiguous.length) {
    const asked = ambiguous.map(row => `“${row.words}” could be ${row.labels.length === 2 ? row.labels.join(" or ") : `${row.labels.slice(0, -1).join(", ")} or ${row.labels.at(-1)}`}`);
    return { text: `${asked.join("; ")}. Which ${ambiguous.length === 1 ? "track" : "tracks"} do you mean?\n\nNo edit proposal was created and no change was saved.`, roomPassId: null, editSequenceReview: null,
      reading: { mode: "records" as const, answeredFrom: "fixed" as const, sources: [{ kind: "edit-sequence", id: sequence.id, label: "Exact current edit sequence" }],
        timings: { contextBuildMs: performance.now() - started }, modelInvoked: false, status: "completed" as const, validation: [] } };
  }
  /*
   * r16 (SET15 s16): A CLIP DESCRIBED IN WORDS ("the wide of the lake"), with none selected and no Shot number, is resolved
   * against the Shot records of the clips on the picture spine before any model: several fitting are asked about by name;
   * one fitting is the target, given to the model as such and said in the reply with why. The model never picks it.
   */
  const spineId = editSpineTrackId(sequence), onSpine = new Set(sequence.instances.filter(row => row.trackId === spineId).map(row => row.sourceId));
  /* Review r16, finding 3: the Editor sends its context with no clip selected; only a SELECTED clip settles the target. */
  const describedShots = selected?.selectedInstanceId ? [] : await (async () => {
    const shots = await deps.shots(input.projectId), seen = new Set<number>();
    return sequence.sources.filter(source => onSpine.has(source.id) && source.shotId).flatMap(source => {
      const shot = shots.find(row => row.id === source.shotId);
      if (!shot || seen.has(shot.index)) return [];
      seen.add(shot.index);
      return [{ index: shot.index, label: shot.label, evidence: [shot.prompt ?? "", shot.motionPrompt ?? ""], sourceIds: sequence.sources.filter(row => row.shotId === shot.id).map(row => row.id) }];
    });
  })();
  const described = describedShots.length ? directorDescribedClip(directorConversationEntry(input.text).text, describedShots) : null;
  if (described?.kind === "ambiguous") {
    return { text: `${directorDescribedClipQuestion(described)}\n\nNo edit proposal was created and no change was saved.`, roomPassId: null, editSequenceReview: null,
      reading: { mode: "records" as const, answeredFrom: "fixed" as const, sources: [{ kind: "edit-sequence", id: sequence.id, label: "Exact current edit sequence" }, { kind: "shots", id: input.projectId, label: "The Shots' recorded titles and instructions" }],
        timings: { contextBuildMs: performance.now() - started }, modelInvoked: false, status: "completed" as const, validation: [] } };
  }
  const describedTarget = described?.kind === "resolved" ? { words: described.words, shot: described.shot, sourceIds: describedShots.find(row => row.index === described.shot)?.sourceIds ?? [] } : null;
  const sourceColumns = ["id", "label", "kind", "shotId", "hasAudio", "frameCount", "fpsNumerator", "fpsDenominator"] as const;
  const trackColumns = ["id", "kind", "label", "order", "muted", "solo", "locked", "gain"] as const;
  const instanceColumns = ["id", "trackId", "startFrame", "inFrame", "outFrame", "holdFrames", "fadeInFrames", "fadeOutFrames", "gain", "opacity", "overlapFrames", "transform", "linkedId", "fadeInOffsetFrames", "fadeOutOffsetFrames"] as const;
  const instanceGroups = sequence.sources.map(source => ({ sourceId: source.id, rows: sequence.instances.filter(instance => instance.sourceId === source.id).map(instance => {
    const row = instanceColumns.map(key => instance[key] ?? null);
    while (row.length && row[row.length-1] === null) row.pop();
    return row;
  }) })).filter(group => group.rows.length);
  const context = { id: sequence.id, name: sequence.name, fps: sequence.fps, width: sequence.width, height: sequence.height,
    sourceColumns, sources: sequence.sources.map(source => sourceColumns.map(key => source[key])),
    trackColumns, tracks: sequence.tracks.map(track => trackColumns.map(key => track[key])),
    instanceColumns, instanceGroups, ...(selected ? { selection: { instanceId: selected.selectedInstanceId, frame: selected.frame,
      sourceId: selected.sourceSelection?.startsWith("source:") ? selected.sourceSelection.slice(7) : null } } : {}),
    ...(describedTarget ? { describedTarget } : {}) };
  const messages = [{ role: "system" as const, content: SYSTEM + (selected ? SELECTION_RULE : "") + (describedTarget ? DESCRIBED_RULE : "") }, { role: "user" as const, content: `Current sequence:\n${JSON.stringify(context)}\n\nArtist request:\n${directorConversationEntry(input.text).text}` }];
  const answerTokens = 1400, [contextTokens, promptTokens] = await Promise.all([deps.contextTokens(), deps.countTokens(messages)]);
  if (promptTokens + answerTokens + BRAIN_RESERVE_MARGIN_TOKENS > contextTokens) return fail("This complete sequence does not fit the local editor's conversation context. Use the Editor controls for this edit; no source or instance was omitted.");
  const selection = await deps.selectModel();
  const pass = deps.pass({ pass: "director", projectId: input.projectId }, { brain: deps.brain });
  /* WHICH MODEL PROPOSES (wave 2 U6): the 4B in the 35B's place has what remains of the call's 180 s. Null proposes as before. */
  const routed = directorRoutedCalls({ selection, call: pass.chat, beforeFallback: spent => spent < EDIT_CALL_TIMEOUT_MS ? { timeoutMs: EDIT_CALL_TIMEOUT_MS - spent } : false });
  let heardModel: string | null = null;
  /* What the editor was given, as its owners say: its instructions, the sequence as data and the artist's own words. */
  const plainVocabulary = directorPackVocabulary({ messages: [messages[0], { role: "system", content: JSON.stringify(context) },
    { role: "user", content: directorConversationEntry(input.text).text }], instructions: [SYSTEM_RULES, { format: SYSTEM_COMMANDS }, SYSTEM_CHECKS, ...(selected ? [SELECTION_RULE] : []), ...(describedTarget ? [DESCRIBED_RULE] : [])],
    artistText: directorConversationEntry(input.text).text });
  input.onExecution?.({ phase: "model-processing", roomPassId: pass.id });
  const timings: Record<string, number | null> = { contextBuildMs: performance.now() - started, promptTokens };
  try {
    const at = performance.now();
    const options = (timeoutMs: number): BrainChatOptions => ({ role: "chat", jsonSchema: replySchema(sequence), maxTokens: answerTokens, temperature: 0.1, timeoutMs,
      onTiming: value => Object.assign(timings, value), onCapacityWait: () => input.onExecution?.({ phase: "waiting-capacity" }),
      ...(selection ? { onResult: (result: { readonly model: string | null }) => { heardModel = result.model ?? heardModel; } } : {}),
      /* Progress only (S1 delivery): the raw JSON, its reply included, is never previewed; counts show it forming. */
      onProgress: value => input.onExecution?.({ phase: value.pieces ? "generating" : "model-processing", answerPieces: value.pieces,
        answerChars: value.answerText?.length ?? 0, answerPreview: "", ...(value.model ? { model: value.model } : {}) }),
    });
    const raw = await routed.chat(messages, options(EDIT_CALL_TIMEOUT_MS));
    timings.inferenceMs = performance.now() - at;
    /* The answer read whole: a clarification, or a validated review and the request's named effects its result leaves out.
       A draft the compile or the whole-sequence validation refuses throws, in the validator's own words, as before. */
    type Read = { readonly reply: string; readonly review: DirectorEditSequenceReview | null; readonly missing: readonly DirectorEditRequestGap[]; readonly unresolved: readonly string[];
      /** The shared apply refused the draft (editor2): what and why, in plain words; nothing is offered. */
      readonly cannot?: { readonly words: string; readonly code: EditSequenceErrorCode } };
    const readAnswer = (text: string): Read => {
      const answer: unknown = JSON.parse(text.replace(/<think>[\s\S]*?<\/think>/g, "").trim());
      if (!object(answer) || !exact(answer, ["reply", "commands"]) || typeof answer.reply !== "string" || !answer.reply.trim() || (answer.commands !== null && !Array.isArray(answer.commands)))
        return fail("The editor reply did not contain a valid review. No edit was saved.");
      if (answer.commands === null) return { reply: answer.reply, review: null, missing: [], unresolved: [] };
      const commands = compileDirectorEditSequenceDraft(sequence, input.requestId, answer.commands as unknown[]);
      try { return { reply: answer.reply, ...proposedReview({ ...input, reading, selection: selected, commands, described: describedTarget }) }; } catch (error) {
        /* The shared apply refused it: said plainly by the server, never the owner's own message (editor2). */
        const refusal = error instanceof EditSequenceError ? editApplyRefusal(sequence, commands) : null;
        if (!refusal) throw error;
        /* What the refused draft also aimed at that the words keep (E4c, E4C-18 live): said beside why it cannot apply. */
        const keeps = directorEditRequestReading(directorConversationEntry(input.text).text, sequence, selected).protections.flatMap(keep => {
          const touched = commands.flatMap(command => "instanceId" in command && keep.instanceIds.includes(command.instanceId) ? [clipWords(sequence, command.instanceId)?.clip ?? "a kept clip"]
            : command.kind === "track-settings" && (keep.scope === "tracks" || keep.scope === "all-sound") && keep.trackIds.includes(command.trackId) ? [`the ${sequence.tracks.find(row => row.id === command.trackId)?.label ?? "kept"} track`] : []);
          return touched.length ? [`It would also have changed what “${keep.text}” keeps: ${[...new Set(touched)].join(", ")}.`] : [];
        });
        const cannot = { ...refusal, words: [refusal.words, ...keeps].join(" ") };
        return { reply: answer.reply, review: null, missing: [], unresolved: [], cannot };
      }
    };
    let outcome: Read & { readonly built?: string } = readAnswer(raw);
    /* A swap, reorder or split the draft could not do is built by the Editor from the words (class 8), and checked the same way. */
    if (outcome.cannot || outcome.missing.length) {
      const built = serverBuiltEdit(directorConversationEntry(input.text).text, sequence, selected, input.requestId);
      const why = outcome.cannot ? `the Editor cannot apply it: ${outcome.cannot.words}` : `it does not do what you asked: ${outcome.missing.map(gap => gap.said).join(" ")}`;
      if (built && "commands" in built) {
        let rebuilt: ReturnType<typeof proposedReview> | null = null;
        try { rebuilt = proposedReview({ ...input, reading, selection: selected, commands: built.commands, described: describedTarget }); } catch (error) { if (!(error instanceof EditSequenceError)) throw error; }
        if (rebuilt && !rebuilt.missing.length) outcome = { reply: outcome.reply, ...rebuilt, built: `The edit I drafted was not usable (${why.replace(/[.\s]+$/, "")}), so this proposal is the Editor's own ${built.what}, built from your words.` };
        else if (outcome.cannot) outcome = { ...outcome, cannot: { ...outcome.cannot, words: `${outcome.cannot.words} The Editor's own ${built.what} was not offered either: ${rebuilt ? rebuilt.missing.map(gap => gap.said).join(" ") : "the Editor cannot apply it."}` } };
      } else if (built && outcome.cannot) outcome = { ...outcome, cannot: { ...outcome.cannot, words: `${outcome.cannot.words} ${built.cannot}` } };
    }
    /*
     * THE PRECISE REFUSAL, NO REPAIR (E3; the lead, round 3, D1: in the round-2 live run six repairs offered nothing and the
     * p95 turn was a failed repair). A validated proposal whose result misses what the request certainly asks, or does what
     * it excluded (`edit-sequence-request.ts`), is never offered as doing what was asked: the turn says the artist's clause,
     * what the draft does instead, and that nothing was saved. The model, its lane, the single 4B fallback and the 180 s
     * bound are exactly C2E's: one proposal call.
     */
    const incomplete = outcome.review && outcome.missing.length ? outcome : null;
    const fresh = await deps.read(input.projectId);
    if (fresh.expected !== reading.expected) return fail("The sequence changed while the proposal was being prepared. Ask again against the current edit; no stale proposal was accepted.");
    /* Offered only when it does everything the request names; otherwise the last draft's missing effects are said. */
    const review = outcome.review && !outcome.missing.length ? outcome.review : null;
    const leftOut = incomplete ? incomplete.missing : [];
    const refused = !!incomplete;
    const said = leftOut.map(gap => gap.said).join(" ");
    /* The nearest valid edit is the draft itself, said in the review's own change lines and not offered for confirmation. */
    const nearest = incomplete?.review && stableJsonSha256(incomplete.review.sequence) !== incomplete.review.proposedSequenceSha256
      ? ` The nearest valid edit, which I did not offer: ${incomplete.review.changes.slice(0, 3).join(" ")}${incomplete.review.changes.length > 3 ? ` (and ${incomplete.review.changes.length - 3} more operations)` : ""} Ask again naming what you want, or make the change in the Editor.` : "";
    const notOffered = leftOut.length ? `I did not offer the edit I drafted, because it does not do what you asked. ${said}${nearest}` : "";
    /*
     * PLAIN NAMES (2026-11-24): a clarification is the model's own words, shown as they are; they are read against what it
     * was given (its instructions and the sequence as data). A name is put in its words and recorded; a copied instruction or
     * a record id withholds the clarification, saying why. A proposal's text is the Studio's own and is not read.
     */
    /* A clarification's own ids of this sequence are put in the card's words first (editor2), then read for plain names. */
    const sequenceIds = outcome.review || outcome.cannot ? null : directorEditSequencePlainIds(outcome.reply.trim(), sequence);
    const plainRead = sequenceIds ? directorPlainAnswer(sequenceIds.text, plainVocabulary) : null;
    const plain = plainRead && sequenceIds ? { ...plainRead, renamed: [...sequenceIds.renamed, ...plainRead.renamed] } : null;
    const cannot = outcome.cannot ?? null;
    const leaks = [...new Set(plain?.withheld.map(row => row.class) ?? [])];
    /*
     * CHECKER COVERAGE (S1, docs/DIRECTOR_FOUNDATION.md): a clarification is the model's own words, so the one claim checker
     * reads it against the full recorded-claims set before it is shown, as the general answer is read. A claim withholds it,
     * as a copied instruction does. No rule is added here.
     */
    const recorded = plain && !leaks.length ? await deps.recorded(input.projectId) : null;
    const claims = recorded ? validateDirectorFactClaims(outcome.reply.trim(), recorded, { creativeRequest: directorCreativeRequest(directorConversationEntry(input.text).text) }) : [];
    const claimKinds = [...new Set(claims.map(issue => issue.kind))];
    /* What the words leave unresolved is said before the proposal (E4b); the rest of what it changes follows it, as before. */
    const unresolvedLead = review ? outcome.unresolved : [], others = review?.consequences?.slice(unresolvedLead.length) ?? [];
    const text = review ? `${outcome.built ? `${outcome.built} ` : ""}${unresolvedLead.length ? `${unresolvedLead.join(" ")} ` : ""}Proposed edit: ${(review.before.frames / sequence.fps).toFixed(3)} → ${(review.after.frames / sequence.fps).toFixed(3)} seconds, ${review.commands.length} operations. ${others.length ? `${others.join(" ")} ` : ""}Review the exact changes below, then confirm to apply this version. No edit has been saved.`
      : refused ? `${notOffered} No edit proposal was created and no change was saved.`
      : cannot ? `I did not offer the edit I drafted, because the Editor cannot apply it. ${cannot.words} Ask again another way, or make the change in the Editor. No edit proposal was created and no change was saved.`
      : leaks.length ? `I withheld my own answer because it ${leaks.map(kind => DIRECTOR_PLAIN_WITHHELD[kind].lead).join(" and ")} instead of answering you plainly. No edit proposal was created and no change was saved.`
      : claims.length ? "I withheld my own answer because its factual claims could not be verified against the current records. No edit proposal was created and no change was saved."
      : `${plain!.text}\n\nNo edit proposal was created and no change was saved.`;
    const requestCheck = incomplete ? { missing: incomplete.missing.map(gap => gap.said) } : null;
    pass.finish({ status: leaks.length || refused || cannot || claims.length ? "thin" : "ok",
      summary: review ? `Proposed ${review.commands.length} sequence operations for review; no writes.` : refused ? "Editor proposal left out what the request names; not offered; no writes."
        : cannot ? `Editor proposal refused by the shared apply (${cannot.code}); not offered; no writes.`
        : leaks.length || claims.length ? "Editor clarification withheld; no commands." : "Editor clarification; no commands.",
      result: { expected: reading.expected, promptTokens, reviewSha256: review?.sourceSha256 ?? null, timings, ...(requestCheck ? { requestCheck } : {}),
        ...(plain?.renamed.length && !leaks.length && !claims.length ? { plainNames: plain.renamed } : {}) } });
    const validation = [...(review && outcome.built ? [`server-built: ${outcome.built}`] : []), ...(refused ? [`request-incomplete: ${said}`] : []), ...(cannot ? [`apply-refused: ${cannot.code}: ${cannot.words}`] : []), ...leaks.map(kind => `${DIRECTOR_PLAIN_WITHHELD[kind].kind}: ${DIRECTOR_PLAIN_WITHHELD[kind].reason}`),
      ...claims.map(issue => `${issue.kind}: ${issue.reason}`)];
    const record: DirectorConversationReading = { mode: "creative", sources: [{ kind: "edit-sequence", id: sequence.id, label: "Exact current edit sequence" }], timings,
      modelInvoked: true, status: "completed", validation,
      /* With the routing on, which model proposed and why (owner requirement 5); off, the reading is exactly as before. */
      ...(selection ? { provenance: directorAnswerProvenance({ path: "editor", why: "an edit request in the Editor: the editor model proposes commands from the exact current sequence",
        model: routed.model(heardModel), operation: { kind: "edit", maxTokens: answerTokens }, records: [{ kind: "edit-sequence", id: sequence.id }],
        timings, tokens: { prompt: promptTokens, answerPieces: null, reasoning: null }, delivered: !leaks.length && !refused && !cannot && !claims.length,
        withheldBy: [...(refused ? ["request-incomplete"] : []), ...(cannot ? ["apply-refused"] : []), ...leaks.map(kind => DIRECTOR_PLAIN_WITHHELD[kind].kind), ...claimKinds] }) } : {}) };
    return { text: described?.kind === "resolved" ? `${directorDescribedClipLead(described)}\n\n${text}` : text, roomPassId: pass.id, editSequenceReview: review, reading: record };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The edit proposal failed.";
    pass.finish({ status: "failed", summary: message, result: { expected: reading.expected, timings } });
    throw error;
  }
}

/**
 * THE LEDGER'S EVIDENCE FOR AN EDIT-PROPOSAL TURN (C2E review M1, 2026-11-25), read from the turn's own result, never
 * assumed: whether a model ran at all (an unsupported edit's fixed reply runs none), which model answered (the
 * provenance's answering role while the routing serves the Editor; the 4B otherwise), and whether it proposed commands
 * (a review exists), proposed commands that were not offered because they leave out what the request names (E3), or only
 * replied (a clarification, delivered or withheld).
 */
export function directorEditSequenceEvidence(result: {
  readonly editSequenceReview: DirectorEditSequenceReview | null;
  readonly reading: Pick<DirectorConversationReading, "modelInvoked" | "validation" | "provenance">;
}): string {
  if (!result.reading.modelInvoked) return "A fixed reply from the Editor's own capabilities: no model ran and no commands were proposed; no edit applied.";
  const model = result.reading.provenance?.model?.role === "planner" ? "The 35B planner" : "The conversational 4B";
  if (result.editSequenceReview && result.reading.validation?.some(line => line.startsWith("server-built:")))
    return `${model} drafted commands the Editor could not use; the Editor built the proposal from the artist's words (swap, reorder or split); shared pure parser/plan validated; no edit applied.`;
  if (result.editSequenceReview) return `${model} proposed closed source-bound sequence commands; shared pure parser/plan validated; no edit applied.`;
  /* E3: validated commands whose result leaves out an effect the request names are not offered; the reply says which. */
  if (result.reading.validation?.some(line => line.startsWith("apply-refused:")))
    return `${model} proposed sequence commands the shared apply refuses; not offered (apply refused); no edit applied.`;
  if (result.reading.validation?.some(line => line.startsWith("request-incomplete:")))
    return `${model} proposed sequence commands that leave out what the request names; not offered (request incomplete); no edit applied.`;
  return `${model} replied without proposing commands (${result.reading.validation?.length ? "its clarification was withheld" : "a clarification"}); no edit applied.`;
}

/**
 * WORDS THAT NAME AN EARLIER CARD (review MEDIUM, 2026-11-26): show the bound card again, exactly (its review and hash),
 * and ask; nothing is written. Read from the same stored messages and the same binding check as a confirmation.
 */
/*
 * THE OTHER OPEN CARDS (E4c, 2026-11-27): a re-presentation that showed only one card implied the other open proposal was
 * gone (E4C-04), and the apply reply did not say what was saved or what was not (E4C-06/-07/-08). Read from the stored
 * conversation by the same hash check every confirmation uses: cards not applied, drafted against the same version.
 */
function openEditCards(messages: readonly unknown[], shown: DirectorEditSequenceReview): DirectorEditSequenceReview[] {
  const conversation = (row: unknown) => object(row) && object(row.conversation) ? row.conversation : null;
  const applied = new Set(messages.flatMap(row => { const value = conversation(row)?.editSequenceApplied; return object(value) ? [`${value.messageId}:${value.sourceSha256}`] : []; }));
  const seen = new Set<string>(), cards: DirectorEditSequenceReview[] = [];
  for (const row of messages) {
    const value = object(row) && row.role === "assistant" ? conversation(row)?.editSequenceReview : null;
    if (!object(value) || !id(value.messageId) || !hash(value.sourceSha256)) continue;
    const key = `${value.messageId}:${value.sourceSha256}`;
    if (seen.has(key) || applied.has(key)) continue;
    seen.add(key);
    const card = directorEditSequenceReviewFromMessages(messages, { messageId: value.messageId, sourceSha256: value.sourceSha256 });
    if (card && card.projectId === shown.projectId && card.expected === shown.expected) cards.push(card);
  }
  return cards;
}
const cardName = (card: DirectorEditSequenceReview) => `the proposal for ${quoted(card.requestText)}`;
const othersOpen = (messages: readonly unknown[], shown: DirectorEditSequenceReview) => openEditCards(messages, shown).filter(card => card.messageId !== shown.messageId || card.sourceSha256 !== shown.sourceSha256);
const listed = (values: readonly string[]) => values.length < 2 ? values.join("") : `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;

export async function rePresentDirectorEditSequenceReview(input: { projectId: string; binding: DirectorEditSequenceBinding },
  overrides: Partial<DirectorEditSequenceDependencies> = {}) {
  const deps = { ...OWNERS, ...overrides };
  const messages = await deps.messages(input.projectId, 1000), review = directorEditSequenceReviewFromMessages(messages, input.binding);
  if (!review || review.projectId !== input.projectId) return fail("The proposal named is no longer shown in this conversation. Ask for the edit again; no edit was saved.");
  const others = othersOpen(messages, review);
  if (!others.length) return { text: "You named an earlier edit proposal, and words cannot tell me which card you mean, so I did not apply anything. This is the open proposal: if it is the one you mean, press Apply on it, or answer “yes” right after it; if you meant another edit, say which. No edit was saved.",
    rePresented: review };
  return { text: `You named an earlier edit proposal, and words cannot tell me which card you mean, so I did not apply anything: none of them is applied. ${others.length + 1} edit proposals are open in this conversation: ${listed([...others, review].map(cardName))}. `
    + `Shown again below is ${cardName(review)}; the other${others.length > 1 ? "s stay" : " stays"} open on ${others.length > 1 ? "their own cards" : "its own card"} above. Each is applied only by pressing Apply on its own card. No edit was saved.`,
    rePresented: review };
}

export async function executeDirectorEditSequenceReview(input: {
  projectId: string; requestId: string; userMessageId: string; command: DirectorEditSequenceCommand;
}, overrides: Partial<DirectorEditSequenceDependencies> = {}) {
  const deps = { ...OWNERS, ...overrides }, command = parseDirectorEditSequenceCommand(input.command);
  if (!command) return fail("Choose the exact displayed edit proposal.");
  const request = deps.request(input.projectId, input.requestId), raw: unknown = request?.input;
  const messages = await deps.messages(input.projectId, 1000), user = messages.find(row => row.role === "user" && row.id === input.userMessageId);
  const binding = { messageId: command.reviewMessageId, sourceSha256: command.sourceSha256 };
  const review = directorEditSequenceReviewFromMessages(messages, binding);
  if (!review || review.projectId !== input.projectId || !object(raw) || !user || typeof raw.text !== "string" || raw.text.trim() !== user.text)
    return fail("This edit requires its exact displayed proposal and actual recorded filmmaker confirmation.");
  const frozen = parseDirectorEditSequenceBinding(raw.editSequenceReview), supplied = parseDirectorEditSequenceCommand(raw.command);
  /* The artist's typed confirmation, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic = await directorSemanticBasisHolds({ projectId: input.projectId, requestId: input.requestId, userMessageId: input.userMessageId, command });
  if (!(frozen && digest(frozen) === digest(binding) || supplied && digest(supplied) === digest(command))
    || !semantic && !typedDirectorEditSequenceCommand(user.text, binding)) return fail("The recorded reply does not confirm this exact edit proposal. No edit was saved.");
  /*
   * A BARE "YES" NEVER SILENTLY CONFIRMS AN OLDER PROPOSAL (E4 (1), owner 2026-11-26). Pressing the card (its own command)
   * confirms exactly that review, as before; typed words that name a card never confirm (`directorEditSequenceNamesEarlier`).
   * A typed confirmation confirms it only when the card is the message right before it; after a refusal, an unresolved new
   * edit, a clarification or any other turn, the same review (its card and hash) is shown again with a question, and
   * nothing is written. The question advises only what does confirm: the press, or a "yes" right after the card shown again.
   */
  const pressed = !!supplied && digest(supplied) === digest(command);
  if (!pressed && !directorEditSequenceReviewIsLatest(messages, binding, user.id))
    return { text: `Your reply follows a later message, so I did not apply the earlier edit proposal. Here it is again, unchanged: if it is the one you mean, press Apply on it, or answer “yes” now that it is shown again; if you meant another edit, say which.${(() => { const others = othersOpen(messages, review); return others.length ? ` Also still open, none applied: ${listed(others.map(cardName))}, each on its own card; each is applied only by pressing Apply on that card.` : ""; })()} No edit was saved.`,
      rePresented: review };
  // The same shared server owns CAS, source bytes, atomic batches and request replay for UI and chat.
  const requestId = `director-edit-${digest([input.projectId, input.requestId]).slice(0, 40)}`;
  const result = await deps.execute(input.projectId, { action: "commands", expected: review.expected, requestId,
    label: `Director: ${review.requestText.slice(0, 120)}`, commands: review.commands });
  const savedRequest = result.editor?.requests.find(row => row.id === requestId);
  const savedSequence = result.replayed ? result.editor?.history.find(row => row.id === savedRequest?.entryId)?.sequence : result.sequence;
  if (!savedSequence || digest(savedSequence) !== review.proposedSequenceSha256) return fail("The saved sequence did not match the reviewed result. Its existing history is preserved.");
  const applied: DirectorEditSequenceApplied = { ...binding, ...(savedRequest?.entryId ? { entryId: savedRequest.entryId } : {}), sequenceSha256: review.proposedSequenceSha256, replayed: result.replayed === true };
  /* What was saved and what was not (E4c): the card's own request and change lines, and the other cards left unapplied. */
  const others = othersOpen(messages, review), shownChanges = review.changes.slice(0, 3).join(" ") + (review.changes.length > 3 ? ` (and ${review.changes.length - 3} more changes)` : "");
  const what = ` It is ${cardName(review)}: ${shownChanges}${review.consequences?.length ? ` ${review.consequences.join(" ")}` : ""} Nothing else in the sequence changed.`;
  const notApplied = others.length ? ` Not applied: ${listed(others.map(cardName))}; ${others.length > 1 ? "they were" : "it was"} drafted against the sequence before this edit, so ${others.length > 1 ? "they" : "it"} can no longer be applied as shown. Ask again if you want ${others.length > 1 ? "one of them" : "it"}.` : "";
  /* A request the Editor refused after the card was shown was not done, and a saved edit says so (E4D-07: "Stabilize shot 2."). */
  const reviewAt = messages.findIndex(row => row.id === review.messageId);
  const refused = reviewAt < 0 ? [] : messages.slice(reviewAt + 1).filter(row => row.role === "user" && row.id !== user.id && typeof row.text === "string" && directorEditorRefusal(row.text) !== null).map(row => `“${row.text.trim()}”`);
  const notDone = refused.length ? ` Not done: ${listed(refused)}; the Editor does not support ${refused.length > 1 ? "them" : "it"}, so no edit for ${refused.length > 1 ? "them was" : "it was"} proposed or saved.` : "";
  return { text: `${result.replayed ? "This reviewed edit was already saved; its original history entry is preserved. The Editor shows the current sequence, which may include later edits." : `The reviewed edit is saved: ${(review.after.frames / review.sequence.fps).toFixed(3)} seconds.${what}${notApplied}${notDone} Play it in the Editor and use Undo or saved versions to compare.`} The original Shots and saved master remain preserved.`, editSequenceApplied: applied, reading: result };
}
