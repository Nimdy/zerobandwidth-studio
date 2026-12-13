/**
 * THE FIRST CONVERSATION OF A NEW FILM (owner test, 2026-11-16).
 *
 * On an empty Film the general advisory pack answered an idea with a
 * requirements form in internal words ("Film Design stage", "presence",
 * "focused shot") and nothing to press. This module owns what is different
 * there, and nothing else:
 *
 *   - when it applies: a Film with no story yet. Its only writing may be the
 *     brief the artist typed when starting the piece, which is their idea;
 *     a treatment, an adopted story, planning work, a board or a Shot keeps
 *     the established reply path;
 *   - the schema-constrained reply: one sentence saying the idea back and at
 *     most three short questions, each with two to four tap-to-answer options;
 *   - the artist's own words that a "Draft the story" press sends as the
 *     existing `propose-story` note (`directorStartingIdea`): the brief, then
 *     their conversation turns. Model text never enters that note except the
 *     question a tapped answer was given to, so "Neon" keeps its meaning.
 *
 * Pure and client-safe: the server composes the reply, the conversation renders
 * it, and both read the same limits.
 */
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import type { Project } from "@/lib/projects/types";
import type { DirectorConversationMessage, DirectorStarterReply } from "./conversation-types";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticRequests } from "./semantic-shot-intent";
import type { DirectorStoryReading } from "./story-development-types";

/** The recorded artist turns a draft press and a fresh take write; they are actions, not idea text. */
export const DIRECTOR_DRAFT_STORY_TEXT = "Draft the story from my idea.";
export const DIRECTOR_DRAFT_BRIEF_TEXT = "Draft the story from my brief.";
export const DIRECTOR_FRESH_TAKE_TEXT = "Give me a fresh take on the story.";
/** The story owner's own bound on a proposal assignment (`parseDirectorStoryCommand`). */
export const DIRECTOR_STORY_NOTE_MAX_CHARS = 4000;
export const DIRECTOR_STARTER_LIMITS = Object.freeze({ reflection: 300, answer: 500, questions: 3, question: 160, minOptions: 2, maxOptions: 4, option: 60, actions: 3 });
/** The one stable request that opens an empty Film's conversation with its Start-page idea, so it is sent once. */
export function directorStartingIdeaRequestId(projectId: string): string { return `start-idea-${projectId}`; }
/** The workspace stages a user sees, in order. The starter prompt names only these, never planning ids. */
export const DIRECTOR_PLAIN_STAGES = Object.freeze(["Brief", "Look", "References", "Board", "Still", "Motion", "Edit"] as const);

/** The parts of a conversation snapshot's state that show a Film is already past its first idea. */
export interface DirectorFirstConversationState {
  readonly story?: Pick<DirectorStoryReading, "adoption"> | null;
  readonly artifacts?: readonly unknown[];
  readonly planningStages?: readonly { readonly keys: readonly { readonly jobs: readonly unknown[] }[] }[];
}
export type DirectorFirstConversationProject = Pick<Project, "kind" | "song" | "brief" | "treatment" | "shots" | "directorStoryAdoption" | "storyboardBoard">;

/**
 * A Film with no story yet: no treatment, no adopted story, no planning artifact or job, no board panel and no
 * Shot. A brief alone is allowed (it is the artist's idea from "Start a piece"). Anything more keeps the
 * established reply path exactly.
 */
export function directorFirstConversationApplies(project: DirectorFirstConversationProject, state?: DirectorFirstConversationState | null): boolean {
  return filmPlanningApplies(project) && !project.treatment?.trim() && !project.directorStoryAdoption
    && project.shots.length === 0 && !project.storyboardBoard?.panels?.length && !state?.story?.adoption
    && !state?.artifacts?.length && !state?.planningStages?.some(stage => stage.keys.some(key => key.jobs.length > 0));
}

/**
 * What a "Draft the story" press sends as its note, or null when the offer does not show: the brief alone
 * (`source: "brief"`) until the artist has said something in the conversation, then the brief followed by
 * their own turns (`source: "conversation"`). The UI and the tests read the offer from this one function.
 */
export function directorStartingIdea(project: DirectorFirstConversationProject, messages: readonly DirectorConversationMessage[] = [],
  state?: DirectorFirstConversationState | null): { readonly text: string; readonly source: "brief" | "conversation"; readonly omitted: number } | null {
  if (!directorFirstConversationApplies(project, state)) return null;
  const brief = project.brief?.trim() ?? "", turns = artistIdeaLines(messages);
  if (!turns.length) return brief && brief.length <= DIRECTOR_STORY_NOTE_MAX_CHARS ? { text: brief, source: "brief", omitted: 0 } : null;
  const note = boundedNote([...(brief ? [brief] : []), ...turns]);
  return note ? { text: note.note, source: "conversation", omitted: note.omitted } : null;
}

const L = DIRECTOR_STARTER_LIMITS;

/**
 * NEXT STEPS A REPLY MAY OFFER. Each id maps to a request this conversation or page already sends, and nothing
 * else: `draft-story` is the propose-story command (the reply's own Draft button), `run-film-notes` is the
 * Brief stage card's Run request for Film notes, and `open-*` opens that workspace stage tab. A model answer
 * names ids only; the button labels and the requests are fixed here and in the conversation.
 */
export const DIRECTOR_STARTER_ACTIONS = Object.freeze({
  "draft-story": { label: "✦ Draft the story from this", meaning: "write a first story draft from the artist's words for them to review" },
  "run-film-notes": { label: "Run Film notes from your brief", meaning: "read the artist's brief as it is, without drafting a new story, into scene notes for review" },
  "open-brief": { label: "Open Brief", meaning: "open the Brief step to edit the brief or the film's length" },
  "open-look": { label: "Open Look", meaning: "open the Look step" },
  "open-references": { label: "Open References", meaning: "open the References step, the artist's library of people and places" },
} as const);
export type DirectorStarterAction = keyof typeof DIRECTOR_STARTER_ACTIONS;
const ACTION_IDS = Object.keys(DIRECTOR_STARTER_ACTIONS) as DirectorStarterAction[];
/** What this Film can do next: Film notes need words, so they are offered only from a brief. */
export function directorStarterActions(project: Pick<Project, "brief">): readonly DirectorStarterAction[] {
  return ACTION_IDS.filter(id => id !== "run-film-notes" || !!project.brief?.trim());
}

/**
 * Sent as the brain's response schema; the parser below still checks every bound and every action. `answer` is required
 * and may be empty (context fixes, 2026-11-24): the reply had no field to answer a direct question in, so "What can you
 * help me with on this film?" got the idea said back and the same questions again (L016, L058; C02, C03 in most cells).
 */
export function directorStarterSchema(allowed: readonly DirectorStarterAction[]): Readonly<Record<string, unknown>> {
  return {
    type: "object", additionalProperties: false, required: ["answer", "reflection", "questions", "actions"],
    properties: {
      answer: { type: "string", minLength: 0, maxLength: L.answer },
      reflection: { type: "string", minLength: 1, maxLength: L.reflection },
      questions: { type: "array", minItems: 0, maxItems: L.questions, items: {
        type: "object", additionalProperties: false, required: ["question", "options"],
        properties: {
          question: { type: "string", minLength: 1, maxLength: L.question },
          options: { type: "array", minItems: L.minOptions, maxItems: L.maxOptions, items: { type: "string", minLength: 1, maxLength: L.option } },
        },
      } },
      actions: { type: "array", minItems: 0, maxItems: L.actions, items: { type: "string", enum: [...allowed] } },
    },
  };
}

/**
 * Internal planning words a first reply must not put in front of a beginner, and Shots that do not exist yet
 * (owner live test, 2026-11-16: "Film Design Style", "focused shot", "Shot 01"). A question or answer using one
 * is dropped and recorded; a reflection using one withholds the reply.
 */
const JARGON = /film[\s-]*design|design[\s-]*style|focused[\s-]*shot|entry[\s-]*point|\bshot\s*#?\s*\d+|\bpresence[\s-]*stage|room[\s-]*pass|\bplanner\b/i;
export function directorStarterJargon(text: string): boolean { return JARGON.test(text); }

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
function line(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text && text.length <= max ? text : null;
}
function questions(value: unknown, dropped: string[] = []): DirectorStarterReply["questions"] | null {
  if (!Array.isArray(value) || value.length > L.questions) return null;
  const out: { question: string; options: string[] }[] = [];
  for (const row of value) {
    if (!record(row)) return null;
    const question = line(row.question, L.question);
    if (!question || !Array.isArray(row.options) || row.options.length > L.maxOptions) return null;
    const options: string[] = [];
    for (const raw of row.options) {
      const option = line(raw, L.option);
      if (!option) return null;
      if (!options.some(seen => seen.toLowerCase() === option.toLowerCase())) options.push(option);
    }
    if ([question, ...options].some(directorStarterJargon)) { dropped.push(question); continue; }
    // Two identical answers are not a choice; the question is dropped, never padded with an invented option.
    if (options.length >= L.minOptions) out.push({ question, options });
  }
  return out;
}
function nextSteps(value: unknown, allowed: readonly string[], dropped: string[]): DirectorStarterAction[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const out: DirectorStarterAction[] = [];
  for (const raw of value) {
    if (typeof raw === "string" && allowed.includes(raw) && (ACTION_IDS as readonly string[]).includes(raw)) {
      if (!out.includes(raw as DirectorStarterAction)) out.push(raw as DirectorStarterAction);
    } else dropped.push((typeof raw === "string" ? raw : JSON.stringify(raw) ?? String(raw)).slice(0, 80));
  }
  return out.slice(0, L.actions);
}

/**
 * The model's structured answer, or null when any part is outside the schema. Never reads prose. A proposed
 * next step that is not one of `allowed` is dropped and listed in `droppedActions`; it is never offered.
 */
export function parseDirectorStarterAnswer(value: unknown, allowed: readonly DirectorStarterAction[] = ACTION_IDS): DirectorStarterReply | null {
  if (!record(value) || Object.keys(value).some(key => !["answer", "reflection", "questions", "actions"].includes(key))) return null;
  const droppedQuestions: string[] = [], droppedActions: string[] = [];
  const reflection = line(value.reflection, L.reflection), asked = questions(value.questions, droppedQuestions), next = nextSteps(value.actions, allowed, droppedActions);
  const answer = starterAnswer(value.answer);
  if (!reflection || directorStarterJargon(reflection) || !asked || !next || answer === null) return null;
  /* An answer in internal planning words is dropped and recorded, like a question; the rest of the reply stands. */
  const shown = answer && !directorStarterJargon(answer) ? answer : "";
  return { version: 1, ...(shown ? { answer: shown } : {}), ...(answer && !shown ? { droppedAnswer: answer } : {}), reflection, questions: asked,
    ...(next.length ? { actions: next } : {}), ...(droppedActions.length ? { droppedActions } : {}), ...(droppedQuestions.length ? { droppedQuestions } : {}) };
}
/** The answer field: absent or empty is no answer (""); within its bound, its words; anything else is out of the schema (null). */
function starterAnswer(value: unknown): string | null {
  if (value === undefined) return "";
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= L.answer ? text : null;
}

/** A recorded reply as the conversation renders it; a malformed record renders as plain text instead. */
export function directorStarterRecord(value: unknown): DirectorStarterReply | null {
  if (!record(value) || value.version !== 1) return null;
  const reflection = value.reflection === null ? null : line(value.reflection, L.reflection);
  const asked = questions(value.questions), next = nextSteps(value.actions, ACTION_IDS, []);
  const draft = value.draftRevision === undefined ? null : draftRevisionRecord(value.draftRevision);
  /* A reply recorded before the answer field has none; one recorded with it shows it. */
  const answer = typeof value.answer === "string" ? starterAnswer(value.answer) : "";
  return (value.reflection === null || reflection) && asked && next ? { version: 1, ...(answer ? { answer } : {}), reflection, questions: asked,
    ...(next.length ? { actions: next } : {}), ...(draft ? { draftRevision: draft } : {}) } : null;
}

const CLOSING = "Tap an answer, tell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.";
/**
 * The recorded text of a starter reply: exactly what the structured reply shows, in reading order. `closing` replaces the
 * Draft closing, while a story draft is waiting (`directorDraftReviseClosing`).
 */
export function directorStarterText(reply: DirectorStarterReply, lead?: string, closing?: string): string {
  const asked = reply.questions.map((row, index) => `${index + 1}. ${row.question}\n   ${row.options.join(" · ")}`);
  const next = (reply.actions ?? []).filter(action => action !== "draft-story").map(action => DIRECTOR_STARTER_ACTIONS[action].label);
  /* A direct answer comes first: it is what the artist asked for (context fixes, 2026-11-24). */
  return [lead, reply.answer, reply.reflection, asked.join("\n"), next.length ? `Next: ${next.join(" · ")}` : "", closing ?? (reply.questions.length ? CLOSING
    : "Tell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.")]
    .filter((part): part is string => !!part?.trim()).join("\n\n");
}

/*
 * A REPLY WHILE A STORY DRAFT WAITS SAYS THE DRAFT IS UNCHANGED (wave 2 corr-8, 2026-11-24). The evaluation's C1 typed
 * "Change only the ending: …" in reply to draft 1; no parser took it, and the first conversation restated the new ending
 * as if it were done and closed on "press Draft the story from this", while draft 1 never changed. With a draft waiting
 * the reply now opens by saying it is unchanged and closes on the two ways to change it; its starter carries the draft's
 * binding (`draftRevision`), which the conversation shows as the press that revises it with the turn's exact words.
 */
export function directorDraftUnchangedLead(revision: number): string { return `Story draft ${revision} is unchanged.`; }
export function directorDraftRevisePress(revision: number): string { return `Revise draft ${revision} with these words`; }
export function directorDraftReviseClosing(revision: number): string {
  /* Only the press revises: a typed reply never rewrites the draft by itself (fix round part 2, finding 5). */
  return `To change it with these words, press “${directorDraftRevisePress(revision)}”.`;
}
const STORY_SHA = /^[a-f0-9]{64}$/;
function draftRevisionRecord(value: unknown): DirectorStarterReply["draftRevision"] | null {
  const binding = record(value) ? value.binding : null;
  return record(binding) && typeof binding.projectId === "string" && typeof binding.messageId === "string" && Number.isSafeInteger(binding.revision) && Number(binding.revision) >= 1
    && typeof binding.contentSha === "string" && STORY_SHA.test(binding.contentSha) && typeof binding.sourceSha === "string" && STORY_SHA.test(binding.sourceSha)
    ? { binding: { projectId: binding.projectId, messageId: binding.messageId, revision: Number(binding.revision), contentSha: binding.contentSha, sourceSha: binding.sourceSha } } : null;
}

/**
 * WHAT THIS CONVERSATION ALREADY SETTLED (owner, 2026-11-16: "i keep selecting it lights up the surroundings and it
 * acts like I didnt... i did it three times now"). A tapped answer was sent as the option's words alone, and the
 * small model asked the same question again. Each user turn that is one of the options of the reply before it
 * answers that reply's question; a later answer to the same question replaces the earlier one. `latest` is the
 * message being answered now, which is not yet in `turns`.
 */
export interface DirectorAnsweredQuestion { readonly question: string; readonly answer: string }
const plainKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function directorAnsweredQuestions(turns: readonly { readonly role: string; readonly text: string; readonly starter?: unknown }[], latest?: string): DirectorAnsweredQuestion[] {
  const out: DirectorAnsweredQuestion[] = [];
  let previous: DirectorStarterReply | null = null;
  const settle = (text: string) => {
    const asked = previous?.questions.find(row => row.options.some(option => plainKey(option) === plainKey(text)));
    if (!asked) return;
    const at = out.findIndex(row => plainKey(row.question) === plainKey(asked.question));
    const entry = { question: asked.question, answer: text.trim() };
    if (at >= 0) out[at] = entry; else out.push(entry);
  };
  for (const turn of turns) {
    if (turn.role === "assistant") { previous = directorStarterRecord(turn.starter); continue; }
    if (turn.role === "user") settle(turn.text);
  }
  if (latest !== undefined) settle(latest);
  return out;
}
/** The question a tapped answer belongs to, read from the reply just before it; null for words the artist typed. */
export function directorTappedQuestion(previousStarter: unknown, text: string): string | null {
  return directorStarterRecord(previousStarter)?.questions.find(row => row.options.some(option => plainKey(option) === plainKey(text)))?.question ?? null;
}
/** A reply without any question already answered: the same question again, or one offering an answer already chosen. */
export function directorStarterWithoutAnswered(reply: DirectorStarterReply, answered: readonly DirectorAnsweredQuestion[]): { readonly reply: DirectorStarterReply; readonly dropped: readonly string[] } {
  if (!answered.length) return { reply, dropped: [] };
  const questions = new Set(answered.map(row => plainKey(row.question))), answers = new Set(answered.map(row => plainKey(row.answer)));
  const kept = reply.questions.filter(row => !questions.has(plainKey(row.question)) && !row.options.some(option => answers.has(plainKey(option))));
  const dropped = reply.questions.filter(row => !kept.includes(row)).map(row => row.question);
  return { reply: dropped.length ? { ...reply, questions: kept } : reply, dropped };
}

/**
 * ANSWERED IN THEIR OWN WORDS (Four Seasons tests, 2026-11-19, twice). The artist answered all three questions in one
 * typed message ("Hopeful, a little wistful. The road stays the same… The cabin… is home") and the small model asked
 * the same three again, two of them reworded by a word ("What does Bandwidth actually feel…" → "What does Bandwidth
 * feel…"), so neither the tapped-answer rule (an exact option) nor the repeat rule (the exact question) caught it.
 * Typed words are not read as an answer to any one question, since they may be about something else. But after the
 * artist has replied, the questions just asked are never asked straight back: one with the same words as a question of
 * the reply before, filler words aside ("actually", "really"), is dropped. `latest` is the artist's reply; a tap is
 * handled by `directorAnsweredQuestions`, so this applies to typed words only.
 */
export function directorTypedReplyQuestions(previousStarter: unknown, latest: string): readonly DirectorStarterReply["questions"][number][] {
  const previous = directorStarterRecord(previousStarter);
  if (!previous?.questions.length || !latest.trim() || directorTappedQuestion(previousStarter, latest) !== null) return [];
  return previous.questions;
}
/*
 * A QUESTION IS THE SAME QUESTION BY ITS WORDS, NEVER BY ITS ANSWERS (review of f4be472a): "Is there music?" [Yes, No] was
 * dropped because "Does she speak?" [Yes, No] had been asked. Its words in lower case, without punctuation or the filler
 * words a rewording adds ("What does Bandwidth actually feel…" is "What does Bandwidth feel…").
 */
const FILLER_WORDS = new Set(["really", "actually", "exactly", "truly", "just", "quite", "very"]);
const questionKey = (text: string) => plainKey(text).split(" ").filter(word => !FILLER_WORDS.has(word)).join(" ");
/**
 * EVERY QUESTION THIS CONVERSATION ALREADY ASKED (context fixes, 2026-11-24). The live evaluation's P0 asked "Hello. What
 * can you help me with on this film?" after the opening reply and two records answers, and got the opening's three
 * questions back word for word (L016), then again after two story drafts (L058): the repeat rule above compares only the
 * reply just before, and a records answer stood between. Each stored starter reply's questions, oldest first, once each.
 * `latest` is the artist's message being answered: when it taps an answer to the reply just before, that reply's other
 * questions are still being answered one tap at a time and may be offered again (the tapped one never is,
 * `directorAnsweredQuestions`); every other question already asked is not asked again (`directorStarterWithoutAskedAgain`),
 * in the same words. Left for later (review of f4be472a): the opening's questions the artist left unanswered are not offered
 * again after a direct question either, so a question they meant to come back to has to be asked in their own words.
 */
export function directorStarterAskedQuestions(turns: readonly { readonly role: string; readonly starter?: unknown }[], latest?: string): readonly DirectorStarterReply["questions"][number][] {
  const last = turns.at(-1), previous = last?.role === "assistant" ? last.starter : undefined;
  const open = latest !== undefined && directorTappedQuestion(previous, latest) !== null ? directorStarterRecord(previous)?.questions ?? [] : [];
  const out: DirectorStarterReply["questions"][number][] = [];
  for (const turn of turns) {
    if (turn.role !== "assistant") continue;
    for (const row of directorStarterRecord(turn.starter)?.questions ?? []) {
      if (!out.some(seen => questionKey(seen.question) === questionKey(row.question)) && !open.some(kept => questionKey(kept.question) === questionKey(row.question))) out.push(row);
    }
  }
  return out;
}
export function directorStarterWithoutAskedAgain(reply: DirectorStarterReply, asked: readonly DirectorStarterReply["questions"][number][]): { readonly reply: DirectorStarterReply; readonly dropped: readonly string[] } {
  if (!asked.length) return { reply, dropped: [] };
  const questions = new Set(asked.map(row => questionKey(row.question)));
  const kept = reply.questions.filter(row => !questions.has(questionKey(row.question)));
  const dropped = reply.questions.filter(row => !kept.includes(row)).map(row => row.question);
  return { reply: dropped.length ? { ...reply, questions: kept } : reply, dropped };
}

/*
 * A RECORDS QUESTION IS NOT PART OF THE IDEA (wave 2 step 3, story-identity U5). The evaluation's "Draft the story" note
 * carried "What stage are we on…", "How long is this film going to run?" and four more record questions to the story
 * writer, and a records answer's wrong "next planning stage" reached the 4B as conversation. A turn the records answered
 * (a records question, the rundown, the Run-settings evidence) leaves with its answer. A turn a fixed reply answered (the
 * operation catalogue, a Film's camera or indoor rules) stays, because its words can be story material ("a scene inside
 * the Stone Farmhouse, in its kitchen"); only the fixed reply's text leaves. Everything else stays: starter replies
 * (offline, failed and withheld ones included), story drafts and revisions, and command replies.
 */
const FIXED_SOURCE_KINDS = new Set(["operation-catalogue", "film-composer", "rnd-finding", "film-planner-rule"]);
/** Which owner answered a reply without a model, or null for a model, starter, story or command reply. */
export function directorReplyAnsweredFrom(reply: DirectorConversationMessage): "records" | "fixed" | null {
  const reading = reply.conversation?.reading;
  /* A command's confirmation carries a reading only for its sources; it stays, as every command reply does. */
  if (reading?.answeredFrom === "command") return null;
  if (reading?.answeredFrom) return reading.answeredFrom;
  if (reply.report && reply.action === "reply" || reply.runSettingsEvidence) return "records";
  /* A row written before the marker: a records-mode reading is the records' unless it names a fixed reply's owner. */
  if (reading?.mode === "records") return reading.sources.some(source => FIXED_SOURCE_KINDS.has(source.kind)) ? "fixed" : "records";
  return null;
}
/** The conversation without records-answered turns and their answers, and without fixed replies' text. Order is kept. */
export function directorIdeaMessages<T extends DirectorConversationMessage>(messages: readonly T[]): T[] {
  return withoutRecordsAnswers(messages, true);
}
function withoutRecordsAnswers<T extends DirectorConversationMessage>(messages: readonly T[], dropFixedReplies: boolean): T[] {
  const dropped = new Set<string>();
  messages.forEach((message, index) => {
    if (message.role !== "user") return;
    /* Its reply: the next conversation reply before the next artist turn; a planning milestone between them is not it. */
    const reply = messages.slice(index + 1).find((row, at, rest) => row.role === "assistant" && (row.conversation?.kind ?? "reply") === "reply"
      && !rest.slice(0, at).some(earlier => earlier.role === "user"));
    const from = reply ? directorReplyAnsweredFrom(reply) : null;
    /* A pure operational reply is the records' own status words, like a records answer: the turn and its reply leave. */
    if (from === "records" || (reply && directorOperationalOnly(reply))) { dropped.add(message.id); dropped.add(reply!.id); }
    else if (from === "fixed" && dropFixedReplies) dropped.add(reply!.id);
  });
  return messages.filter(message => !dropped.has(message.id));
}
/*
 * THE SERVER'S OPERATIONAL LEAD IS NOT CONVERSATION (S1 boundary, live check 2026-11-27). A server-built operational
 * reply ("This message did not accept anything; nothing was changed. …") is the records' status, like a records answer;
 * left in a model's window, the 35B copied its voice ("This message did not change anything; nothing was saved.") on the
 * next creative turn. A pure one leaves with its turn (above); a mixed one keeps only the model's own words.
 */
/**
 * THE PREFIX OF THE PROVENANCE `why` OF EVERY SERVER-BUILT OPERATIONAL REPLY (`answerDirectorOperationalRequest`), written by
 * the server since deploy 209: metadata, never model text. Deploy 209's replies carry no `operationalLead`; a PURE one is
 * still identified without guessing from its words, by its reading alone: a fixed reply (`answeredFrom: "fixed"`, provenance
 * path `fixed`) that invoked no model and whose `why` the server opened with this prefix, and whose text ends with the
 * server's own closing sentence. A deploy-209 MIXED reply (the server's paragraph, then the model's answer) carries the
 * model's reading and nothing that marks where the paragraph ends, so it is not guessed at: it stays as stored (a
 * documented limit). Stored messages are never rewritten.
 */
export const DIRECTOR_OPERATIONAL_WHY_PREFIX = "an operational request (";
const DIRECTOR_OPERATIONAL_CLOSING = "No model was asked.";
function legacyOperationalOnly(message: DirectorConversationMessage): boolean {
  const reading = message.conversation?.reading;
  return message.role === "assistant" && !message.conversation?.operationalLead && reading?.answeredFrom === "fixed" && reading.modelInvoked === false
    && reading.provenance?.path === "fixed" && typeof reading.provenance.why === "string" && reading.provenance.why.startsWith(DIRECTOR_OPERATIONAL_WHY_PREFIX)
    && message.text.trimEnd().endsWith(DIRECTOR_OPERATIONAL_CLOSING);
}
function operationalRest(message: DirectorConversationMessage): string | null {
  if (legacyOperationalOnly(message)) return "";
  const lead = message.conversation?.operationalLead?.text;
  if (message.role !== "assistant" || !lead) return null;
  const at = message.text.indexOf(lead);
  return at < 0 ? null : `${message.text.slice(0, at)}${message.text.slice(at + lead.length)}`.replace(/\n*No model was asked\.\s*$/, "").trim();
}
function directorOperationalOnly(message: DirectorConversationMessage): boolean {
  return operationalRest(message) === "";
}
/*
 * A REPLY WHOSE MODEL WORDS WERE NEVER DELIVERED IS THE STUDIO'S, NOT THE MODEL'S (r9, live-225 trace eabc4449). When an
 * answer is withheld (the records changed while it was written, a check found nothing to deliver) or the call failed, the
 * stored text is a stand-in the SERVER wrote: its withholding or failure notice, often after its operational lead and before
 * scripted guidance. The model's own words stay in the Room Pass. The window used to keep that stand-in as the Director's
 * previous turn; on trace eabc4449 the 35B read "The project changed while I was answering, so I withheld that answer…" as
 * its own last reply and gave it back word for word to "What is she afraid of?".
 *
 * Who wrote it is read from what the server recorded, never from the words: `provenance.delivery.delivered === false` (every
 * withheld, failed, offline and editor-withheld stand-in since provenance v1), or, on a row written before delivery was
 * recorded, `status: "failed"` or the server's own source-changed validation note. A fixed reply (an owner's facts), a
 * records answer and a command's confirmation are not stand-ins. Stored rows are never rewritten.
 */
export interface DirectorUndeliveredReply {
  /** What became of the model's words: held back by a Studio check or by settling, or no answer from the model at all. */
  readonly cause: "withheld" | "failed";
  /** The owners that held it back, as recorded (`source-changed`, `records-unread`, `operational-statement`, …); may be empty. */
  readonly by: readonly string[];
}
const SOURCE_CHANGED_NOTE = "Current project identity changed during inference; outdated answer withheld.";
export function directorUndeliveredReply(message: DirectorConversationMessage): DirectorUndeliveredReply | null {
  const conversation = message.conversation, reading = conversation?.reading;
  if (message.role !== "assistant" || !reading || (conversation?.kind ?? "reply") !== "reply") return null;
  /* The delivery record decides first (review r9): a records answer withheld by settling keeps its `answeredFrom`, and its
     text is the server's withholding notice all the same. */
  const delivery = reading.provenance?.delivery;
  if (delivery) {
    if (delivery.delivered !== false) return null;
    return { cause: reading.status === "failed" ? "failed" : "withheld", by: [...delivery.withheldBy ?? []] };
  }
  /* No delivery record (a row written before it): a fixed reply, a records answer and a command's confirmation are the owners' words. */
  if (reading.answeredFrom === "fixed" || reading.answeredFrom === "records" || reading.answeredFrom === "command") return null;
  if (reading.status === "failed") return { cause: "failed", by: [] };
  return reading.validation?.includes(SOURCE_CHANGED_NOTE) ? { cause: "withheld", by: ["source-changed"] } : null;
}
/** Every message with a server operational lead's words left out; a reply that was only that lead leaves (with nothing
 *  else changed: no operational reply in the list ⇒ the same list), and so does a withheld or failed stand-in, whose words
 *  are the server's (`directorUndeliveredReply`). The header chat's brain reads its transcript through this. */
export function directorWithoutOperationalLeads<T extends DirectorConversationMessage>(messages: readonly T[]): T[] {
  return messages.flatMap(message => {
    if (directorUndeliveredReply(message)) return [];
    const rest = operationalRest(message); return rest === null ? [message] : rest ? [{ ...message, text: rest }] : [];
  });
}
/** The undelivered replies of a conversation, oldest first, with their saved time: the history a model sentence about an
 *  earlier withheld or failed answer is checked against (`DirectorRecordedClaims.deliveries`). */
export function directorRecordedDeliveries(messages: readonly DirectorConversationMessage[]): readonly (DirectorUndeliveredReply & { readonly ts: string | null })[] {
  return messages.flatMap(message => { const row = directorUndeliveredReply(message); return row ? [{ ...row, ts: typeof message.ts === "string" ? message.ts : null }] : []; });
}
/**
 * A MODEL'S CONVERSATION WINDOW (wave 2 step 3, the critic's gap 8): no records-answered turn, and no planning milestone,
 * decision or proof row either. Those are the records' own words about a state the pack reads current; on take 7 they
 * were 101 of 139 assistant rows and pushed the artist's own creative turns out of an 8-turn window. The artist's turns
 * stay, and so does a fixed reply: it is an owner's facts (a Film's measured camera facts, the indoor rules) that a
 * follow-up answer explains and may cite (cap-craft-facts), not idea text.
 */
export function directorModelWindowMessages<T extends DirectorConversationMessage>(messages: readonly T[], options: DirectorModelWindowOptions = {}): T[] {
  const window = withoutRecordsAnswers(messages, false).filter(message => message.role === "user" || (message.conversation?.kind ?? "reply") === "reply")
    .map(message => { const rest = operationalRest(message); return rest === null ? message : { ...message, text: rest }; });
  const withoutStale = options.withoutStaleClaims;
  if (!withoutStale) return window;
  return window.map(message => {
    if (message.role !== "assistant" || !directorReplyRestatesState(message)) return message;
    const text = withoutStale(message.text);
    return text === message.text ? message : { ...message, text: text.trim() ? text : DIRECTOR_STALE_REPLY_MARKER };
  });
}

/*
 * AN EARLIER REPLY IS AN EARLIER SUGGESTION, NEVER THE FILM'S STATE (Director grounding B, P2, 2026-11-24). The window
 * above kept each earlier reply verbatim, so its claims came back to the model as conversation: on the model evaluation's
 * cell 017 the 4B's own "No images or verdicts have been generated or reviewed" stood in the window of a Film with 40
 * stills, and seven of eight answers repeated it; on take 7 the 35B read version 3's check as current. The rule: the
 * artist's turns stay as they are; an earlier reply stays for what it suggested, without any sentence the reply checks
 * would withhold today, against the records as they are now (`withoutStaleClaims`).
 * That covers a claim that went stale when the records changed and one that was wrong when it was said, which a rule on
 * the records' age (dropping replies older than the last records change) cannot: cell 017's records never changed. A
 * label on the reply ("earlier, may be out of date") was not used: the 4B copies the shape of its own earlier turns (it
 * opened 3 of 10 answers with the records' lead when that stood in its window, `directorTurnForModel`), and the pack
 * already says its records override earlier chat.
 *
 * REVIEW OF 85de668f: the first version removed a whole sentence for one stale clause in it ("No stills have been reviewed
 * and no clips have been rendered" lost its true half), read every check (the existing ones misread true sentences such as
 * "0 artist-accepted motion clips"), and dropped a reply left empty, so the artist's next turn lost what it answered. Now:
 * only this unit's three checks are read (a count of zero in words, a look nobody saw, a whole capability denied;
 * `directorStaleClaims`); a sentence goes only when every part of it is a stale claim, and is kept whole otherwise
 * (`directorReplyWithoutClaims`); and a reply left with nothing stands as a short marker, never removed.
 *
 * Which replies: a model's (a general answer or a first reply) and a reply that stood in for one (scripted, withheld or
 * failed guidance), whose words state the film as it was. Not a fixed reply (an owner's facts, which a follow-up cites),
 * a command's confirmation (what the command did then), or a story draft (the artist's material, not a claim).
 */
export interface DirectorModelWindowOptions {
  /** An earlier reply without its stale claims, read against the current records; empty when nothing true is left. */
  readonly withoutStaleClaims?: (reply: string) => string;
}
/** What stands in the window for an earlier reply with nothing left once its stale claims go: its place, never its words. */
export const DIRECTOR_STALE_REPLY_MARKER = "An earlier reply about the film, out of date now.";
export function directorReplyRestatesState(message: DirectorConversationMessage): boolean {
  const conversation = message.conversation, reading = conversation?.reading;
  if (conversation?.story || conversation?.storyDecision || reading?.provenance?.path === "story") return false;
  const from = directorReplyAnsweredFrom(message);
  return from !== "fixed" && reading?.answeredFrom !== "command";
}
/**
 * Every recorded artist turn in a conversation, oldest first, without the fixed action turns. A tapped answer
 * keeps the question it answered (read from the structured reply it follows, by exact option text) so a short
 * answer is not read out of context. A records question is not idea text (`directorIdeaMessages`). A bare typed story
 * request ("Propose a story for this film.") is the typed form of the Draft press, an action like the press's own words,
 * so it is left out too (review of 4b60f434, 2026-11-24); a request that carries words of its own stays.
 */
/**
 * Whether the semantic reading recorded on an artist turn's reply (the next reply before the next artist turn) marked the
 * turn as agreement to a waiting offer: `agreesToPending`, or a confirmation decision. The record decides, never the words.
 */
function directorAgreementTurn(all: readonly DirectorConversationMessage[], turn: DirectorConversationMessage): { readonly requests: readonly string[] } | null {
  const at = all.findIndex(row => row.id === turn.id);
  if (at < 0 || turn.role !== "user") return null;
  const reply = all.slice(at + 1).find((row, index, rest) => row.role === "assistant" && (row.conversation?.kind ?? "reply") === "reply"
    && !rest.slice(0, index).some(earlier => earlier.role === "user"));
  const semantic = reply?.conversation?.semantic;
  if (!semantic || !(semantic.agreesToPending === true || semantic.decision === "confirm")) return null;
  /* Review r15, finding 8: what the agreeing turn ALSO asked ("yes, and make her older") stays idea text: the reading's quoted
     requests, kept only where the quote occurs in the turn's own words (re-checked here; agreement itself is not a request). */
  return { requests: directorSemanticRequests({ requests: Array.isArray(semantic.requests) ? semantic.requests.filter((row): row is string => typeof row === "string") : [] }, turn.text) };
}
function artistIdeaLines(all: readonly DirectorConversationMessage[]): string[] {
  const fixed = new Set([DIRECTOR_DRAFT_STORY_TEXT, DIRECTOR_DRAFT_BRIEF_TEXT, DIRECTOR_FRESH_TAKE_TEXT]);
  const messages = directorIdeaMessages(all);
  const lines: string[] = [];
  let previous: DirectorConversationMessage | null = null;
  for (const message of messages) {
    if (message.role === "assistant") { previous = message; continue; }
    if (message.role !== "user") continue;
    const text = message.text.trim();
    // The Start-page idea turn repeats the brief, which already leads every note.
    if (!text || fixed.has(text) || message.conversation?.startingIdea || directorTypedStoryRequest(text)?.bare) continue;
    /* A press, or a turn its semantic reading recorded as agreement to a waiting offer, is not idea text (r15: "yes that's
       the one, use it" entered a story note on app-cand-965e2fe4, and "Yes, let's go with that story." another). */
    if (message.conversation?.semanticPress) continue;
    /* An agreement turn keeps only the requests it quoted from itself; a bare agreement (none) is dropped entirely. */
    const agreement = directorAgreementTurn(all, message);
    if (agreement) { lines.push(...agreement.requests); continue; }
    const asked = directorStarterRecord(previous?.conversation?.starter)?.questions.find(row => row.options.includes(text));
    lines.push(asked ? `${asked.question} ${text}` : text);
  }
  return lines;
}
/** Bounded to the story owner's note limit: the first line is kept and the most recent lines fill the rest. */
function boundedNote(lines: readonly string[]): { readonly note: string; readonly turns: number; readonly omitted: number } | null {
  if (!lines.length) return null;
  const join = (rows: readonly string[]) => rows.join("\n\n");
  if (join(lines).length <= DIRECTOR_STORY_NOTE_MAX_CHARS) return { note: join(lines), turns: lines.length, omitted: 0 };
  if (lines[0].length > DIRECTOR_STORY_NOTE_MAX_CHARS) return null;
  const kept: string[] = [];
  for (let index = lines.length - 1; index > 0; index--) {
    if (join([lines[0], lines[index], ...kept]).length > DIRECTOR_STORY_NOTE_MAX_CHARS) break;
    kept.unshift(lines[index]);
  }
  return { note: join([lines[0], ...kept]), turns: 1 + kept.length, omitted: lines.length - 1 - kept.length };
}
/** The artist's own conversation words for a story draft (no brief), bounded like every note. */
export function directorStoryIdeaNote(messages: readonly DirectorConversationMessage[]): { readonly note: string; readonly turns: number; readonly omitted: number } | null {
  return boundedNote(artistIdeaLines(messages));
}
/** A typed request for a story draft: a verb, any of the words a draft may be asked for with, then the noun. */
const STORY_REQUEST = /\b(?:propose|suggest|invent|write|create)\s+(?:(?:me|one|an?|the|this|new|original|short[- ]film|short|film|\d+[- ](?:second|minute)s?)\s+)*(?:story|storyline|outline)\b/i;
/**
 * The only words a BARE story request is made of: its verb and noun with an article ("a", "an", "the", "this"),
 * courtesy ("please", "can you", "could you", "would you", "will you", "me") and a reference to this film or its brief
 * ("for this film", "from my brief", "of the project", "based on my idea"). Any other word is the artist's own, a
 * qualifier included ("new", "original", "short", "short-film", "film", "20-second", "10 minute", "about the movie"),
 * so the message carries words of its own and goes to the story writer verbatim.
 */
const BARE_STORY_REQUEST_WORDS = /\b(?:propose|suggest|invent|write|create|story|storyline|outline|an?|the|this|me|please|(?:can|could|would|will)\s+you|(?:for|from|of|based\s+on)\s+(?:this|the|my|our)\s+(?:film|project|piece|brief|idea))\b/gi;
/**
 * A typed propose-story request as the story owner's typed parser reads it (`typedDirectorStoryCommand`), or null.
 * `bare` when it says nothing but the request. A prohibition on adoption or rendering does not negate a request; only a
 * negation before it in its own clause does, and a question about an earlier draft is not one.
 */
export function directorTypedStoryRequest(text: string): { readonly bare: boolean } | null {
  const clean = directorConversationEntry(text).text, request = STORY_REQUEST.exec(clean);
  if (!request || /\b(?:do not|don['’]t|never|not yet)\b[^.!?;]*$/i.test(clean.slice(0, request.index))
    || /\b(?:what|which)\b[\s\S]{0,40}\b(?:did|was|were)\b/i.test(clean)) return null;
  return { bare: !/[\p{L}\p{N}]/u.test(clean.replace(BARE_STORY_REQUEST_WORDS, " ")) };
}
/**
 * THE NOTE OF A TYPED STORY REQUEST (2026-11-24). Typed on a Film with a brief, "Propose a story for this film." reached
 * the story writer as the whole note, so the writer never read the brief and invented another film, while the Draft
 * press sent the brief. A typed request now sends what the press sends: the brief, then the artist's idea turns as
 * `directorStartingIdea` reads them (none once the first conversation is over), and, when the request carries an idea of
 * its own ("Propose a story about a lighthouse keeper."), its words verbatim as the latest turn. Nothing else enters the
 * note. Null on a Film with no brief, whose request keeps its own words as the note, as before. `note` is null when the
 * brief and the request's words cannot both fit the story owner's limit; older idea turns give way first, as in the press.
 */
export function directorTypedStoryNote(project: DirectorFirstConversationProject, messages: readonly DirectorConversationMessage[],
  state: DirectorFirstConversationState | null | undefined, idea: string | null): { readonly note: string | null } | null {
  const brief = project.brief?.trim() ?? "";
  if (!brief) return null;
  const turns = directorFirstConversationApplies(project, state) ? artistIdeaLines(messages) : [];
  const note = boundedNote([brief, ...turns, ...(idea ? [idea] : [])]);
  // The request's own words are the newest line, so they are kept whenever any line after the brief is.
  return { note: note && (!idea || note.turns > 1) ? note.note : null };
}
/** A brief plus newly typed words, as one bounded note; null when it cannot fit the story owner's limit. */
export function directorComposerNote(brief: string | null | undefined, typed: string): string | null {
  const note = boundedNote([brief?.trim() ?? "", typed.trim()].filter(Boolean));
  return note && note.omitted === 0 ? note.note : null;
}

/*
 * A LENGTH THE ARTIST'S WORDS STATE (wave 2 step 3, story-identity U4; the evaluation's A2b). Start a piece made a 3:00
 * Film from an idea saying "About 30 seconds", and the first reply called 30 s the film's length. Read here only from
 * unambiguous phrasings: "about/around/roughly/approximately/under N seconds|minutes" opening a clause, "an N-second/
 * N-minute film|video|piece|short", "N seconds|minutes long", "the film|it is|runs|lasts|should be|will run … N unit" and
 * "make it N unit". Nothing else: no length, two different lengths, a clock time, and a duration inside an action ("holds
 * her breath for 10 seconds", "waits about 10 seconds") read as none. A false negative is what happened before.
 * Also none (review, 2026-11-24): a point in the story's time ("About ten minutes later, the rain stops", "Around 5
 * minutes in", "five minutes to midnight", "about 10 seconds before she turns"), and something else's length ("The song
 * is about 3 minutes long"); and "3 minutes 30 seconds" is 210 seconds, not 30.
 */
const LENGTH_WORDS: Readonly<Record<string, number>> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, "forty five": 45, fifty: 50, sixty: 60, ninety: 90 };
const AMOUNT = String.raw`(\d+(?:\.\d+)?|forty[\s-]five|${Object.keys(LENGTH_WORDS).filter(word => !word.startsWith("forty ")).sort((a, b) => b.length - a.length).join("|")})`;
/* After a length, words that make it a point in the story's time, or a difference, rather than a length. */
const TIME_RELATION = String.raw`\s*(?:later|earlier|before|after|ago|in\b(?!\s+(?:total|all|length))|into|past\b|until|till|from\s+now|left\b|remaining|longer|shorter|more\b|less\b|to\s+(?:midnight|noon|dawn|dusk|\d|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)`;
const UNIT = String.raw`(seconds?|secs?|minutes?|mins?)\b(?!${TIME_RELATION})`;
/* "N minutes (and) M seconds" read as one length. */
const COMPOUND = new RegExp(String.raw`\b${AMOUNT}[\s-]+(?:minutes?|mins?),?\s+(?:and\s+)?(\d+)[\s-]+(?:seconds?|secs?)\b`, "gi");
/* "N seconds|minutes long" said of something that is not the film: a song, a scene, a walk. */
const OTHER_SUBJECT = /\b(?:song|track|music|tune|soundtrack|audio|voice-?over|narration|walk|scene|shot|clip|take|pause|silence|breath|wait|journey|trip|drive|ride|intro|outro|chorus|verse)s?\b/i;
const FILM_SUBJECT = /\b(?:film|video|piece|movie|short)\b/i;
const STATED_LENGTH = [
  String.raw`(?:^|[.!?;:,(]\s*|\n\s*)(?:about|around|roughly|approximately|under|just\s+under|up\s+to|no\s+more\s+than)\s+${AMOUNT}[\s-]+${UNIT}`,
  String.raw`\b${AMOUNT}[\s-]+(?:second|minute)s?[\s-]+(?:long\s+)?(?:film|video|piece|short|movie)\b`,
  String.raw`\b${AMOUNT}[\s-]+${UNIT}\s+long\b`,
  String.raw`\b(?:the\s+)?(?:film|movie|piece|video|it|this)\s+(?:is|runs|lasts|should\s+(?:be|run|last)|will\s+(?:be|run|last)|would\s+(?:be|run|last))\s+(?:[\w’']+\s+){0,3}?${AMOUNT}[\s-]+${UNIT}`,
  String.raw`\bmake\s+it\s+(?:about\s+|around\s+|roughly\s+)?${AMOUNT}[\s-]+${UNIT}`,
].map(pattern => new RegExp(pattern, "gi"));
const amountSeconds = (amount: string, unit: string) => {
  const value = LENGTH_WORDS[amount.toLowerCase().replace(/\s+|-/, "-")] ?? LENGTH_WORDS[amount.toLowerCase()] ?? Number(amount);
  return Number.isFinite(value) ? Math.round(value * (/^m/i.test(unit) ? 60 : 1)) : null;
};
/** The one film length a text states, in seconds, or null. Pure. */
export function directorStatedLengthSeconds(input: string): number | null {
  const found = new Set<number>();
  const text = input.replace(COMPOUND, (all, minutes: string, extra: string) => {
    const seconds = amountSeconds(minutes, "minute");
    return seconds === null ? all : `${seconds + Number(extra)} seconds`;
  });
  for (const [index, pattern] of STATED_LENGTH.entries()) for (const match of text.matchAll(pattern)) {
    if (index === 2) {
      const sentence = text.slice(Math.max(...[".", "!", "?", "\n"].map(mark => text.lastIndexOf(mark, match.index! - 1))) + 1, match.index);
      if (OTHER_SUBJECT.test(sentence) && !FILM_SUBJECT.test(sentence)) continue;
    }
    const unit = match[2] ?? (/\bminutes?\b/i.test(match[0]) ? "minute" : "second");
    const seconds = amountSeconds(match[1], unit);
    if (seconds !== null && seconds > 0) found.add(seconds);
  }
  return found.size === 1 ? [...found][0] : null;
}
/** A length as the Brief step shows it: m:ss. */
export function directorLengthClock(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
/**
 * The artist's words against the saved length: the newest line that states one length wins (a later "make it two minutes"
 * replaces the idea's "about 30 seconds"), and it differs from `projectTargetDurationSeconds` (a song's or voiceover's
 * measured length first) by more than 10%. Null otherwise, and null with no saved length. Nothing is written.
 */
export function directorIdeaLengthMismatch(project: Pick<Project, "song" | "voiceover" | "targetDurationSeconds">, lines: readonly string[]): { readonly stated: number; readonly saved: number } | null {
  const saved = projectTargetDurationSeconds(project);
  if (saved === null || saved <= 0) return null;
  const stated = [...lines].reverse().map(directorStatedLengthSeconds).find((value): value is number => value !== null) ?? null;
  return stated !== null && Math.abs(stated - saved) > saved * 0.1 ? { stated, saved } : null;
}
/** The words a first conversation's length is read from: the brief, then the artist's idea turns (U5's rule). */
export function directorIdeaLengthLines(project: Pick<Project, "brief">, messages: readonly DirectorConversationMessage[]): string[] {
  return [project.brief ?? "", ...directorIdeaMessages(messages).filter(message => message.role === "user").map(message => message.text)];
}

/** Library names that the artist's words mention as whole words, case-insensitively. A name shared by two records is ambiguous and never offered. */
export function directorLibraryNamesIn(words: string, names: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const name of names) { const key = name.trim().toLowerCase(); if (key) counts.set(key, (counts.get(key) ?? 0) + 1); }
  return names.filter(name => {
    const key = name.trim().toLowerCase();
    if (!key || counts.get(key) !== 1) return false;
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "iu").test(words);
  });
}
