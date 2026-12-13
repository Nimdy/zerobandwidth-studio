/**
 * WHAT A MESSAGE ASKS FOR, RESOLVED BEFORE ITS OWNER IS CHOSEN (V1 closeout, Builder INTENT, 2026-11-27).
 *
 * Protocol 5 (docs/DIRECTOR_FOUNDATION.md, "Protocol 5 results") found that with an Editor sequence open, a message
 * reached the Editor's edit proposal whenever it held one of the Editor's words ANYWHERE (`directorEditSequenceRequested`:
 * "change", "move", "put", "hold", "edit", "sound" …): "Change its clip words so she doesn't look up", "How do I change
 * what she wears in the winter shots?", "Maybe Shot 14 could be wider? … don't change anything", "Move her so she's seen
 * from behind" and "Put more snow on the cabin roof in the … still" all became Editor proposals, and "Later … I'll want you
 * to draft the motion for Shot 18. Not now." became a motion draft. The words named the owner before anything asked WHAT
 * the artist wanted.
 *
 * This reads, per clause (the question route's own clauses and readers, `question-route.ts`, so there is one reading of
 * the words), three things, in this order, and only then lets an owner take the message:
 *   1. THE ACT: a question (a recall of a decision, how to change something, an explanation of the Director's advice, any
 *      other question), a request (an imperative, a polite "can you …", a wish), or a statement. A polite request is a
 *      request; "can you explain …" is a question.
 *   2. THE MOOD of a request: negated ("don't change anything"), deferred ("later", "not now", "I'll want you to"), hedged
 *      ("maybe", "I'm not sure"), conditional ("if …"), attributed ("my editor thinks …"). A request in any of these moods
 *      asks for nothing to start now. These are grammatical markers of modality, not sentences.
 *   3. THE TARGET of a request or statement, from its verb and the noun phrases it names: the Director's own guidance
 *      ("your advice", "what you said", a correcting verb on "your answer"); a Shot's still, its words or a person or thing
 *      in its picture ("the still", "its clip words", "move HER", "more snow"); a planning record ("the notes", "the cast");
 *      the cut (the Editor's own operation and topic vocabulary, `edit-sequence-request.ts`, or an explicit "in the cut");
 *      or open (nothing that says which).
 * The message is then: a recall, a how-to, an explanation request or another question; a guidance correction; a
 * considered request (every request in a mood); an edit (every request the cut's, or open); a change elsewhere (every
 * request another owner's); MIXED (the cut's and another owner's together); or a statement.
 *
 * AUTHORITY. Nothing here starts, accepts, parses or authorizes an operation. It is consulted only to DECLINE an entry
 * (the Editor's proposal, `directorEditorEntry`; a motion draft, `directorRequestMoodAt`): every owner it lets through keeps
 * its own validation, review and admission unchanged, and a declined message takes the path any other message takes (the
 * question route, the closed parsers, the model under its claim checks). No model is called: a deterministic reading costs
 * microseconds and runs before the records answer's p95 budget (the route's own measured choice, `question-route.ts`).
 *
 * Pure: no store, model, clock or tokenizer.
 */
import { directorEditTrackMentions, EDIT_OPERATION_WORDS, EDIT_TOPIC_PATTERN } from "./edit-sequence-request";
import type { EditTrack } from "@/lib/projects/edit-sequence";
import { directorEditorRefusal } from "./edit-refusals";
import { DIRECTOR_ROUTE_READERS as R, directorRouteClauses, directorRouteDecisionRecall, type DirectorQuestionRouteContext } from "./question-route";
import { directorRequestHead } from "./request-head";

export type DirectorRequestMood = "negated" | "deferred" | "hedged" | "conditional" | "attributed";
/** What a request or statement is about: the Director's guidance, a Shot's still/words/picture, a planning record, the cut, or open. */
/* "creative": the Director's own writing or ideas asked for ("write a quieter ending", "suggest a better title card"): the conversation's. */
/* "unsupported": a playback speed or direction change, which the Editor refuses and the unsupported path answers. */
export type DirectorRequestTarget = "guidance" | "shot-media" | "planning" | "creative" | "unsupported" | "cut" | "open";
export type DirectorPartAct = "request" | "question" | "statement";
export type DirectorQuestionKind = "recall" | "how-to" | "explain" | "ask";
export interface DirectorIntentPart {
  /** The clause as read (lower case, shorthand expanded: the route's words). */
  readonly text: string;
  readonly act: DirectorPartAct;
  readonly target: DirectorRequestTarget;
  readonly mood: DirectorRequestMood | null;
  /** For a question: what it asks. */
  readonly question: DirectorQuestionKind | null;
  /** A request made as a wish ("I want the ending slow"), not an imperative. */
  readonly wish?: boolean;
  /** A request led by one of the Editor's own operation verbs ("add", "trim", "fade", "move" …). */
  readonly editVerb?: boolean;
  /** A request of the cut said outright: an Editor effect verb ("trim", "lower", "turn … down") or the cut named ("in the cut", "the music", "two seconds"). */
  readonly explicitCut?: boolean;
}
export type DirectorMessageIntentKind = "recall" | "how-to" | "explain" | "question" | "guidance-correction" | "considered" | "edit" | "change-elsewhere" | "mixed"
  | "request" | "statement" | "none";
export interface DirectorMessageIntent {
  readonly kind: DirectorMessageIntentKind;
  /** The mood every request of a considered message is in (the first read); null otherwise. */
  readonly mood: DirectorRequestMood | null;
  readonly parts: readonly DirectorIntentPart[];
  /** Why, in words, for the turn's evidence. */
  readonly why: string;
  /** r16: a request taken back after it was made ("Trim shot 3. Actually, not now."): considered, never a correction. */
  readonly retracted?: boolean;
}

/* ── the act ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Interjections before a clause's verb that say nothing about what it asks: "hold on,", "no,", "sorry,". */
/* "No" and "wait" are interjections only before a pause ("No, I meant …"); "No need to trim" and "wait." are what the clause says. */
const INTERJECTION = /^(?:(?:(?:hold|hang)\s+on\b|(?:no|nope|wait)(?=\s*[,!.])|(?:sorry|actually|honestly|look|listen|hmm+|um+|uh+|ok(?:ay)?|right|well|so)\b)[,!.\s]*)+/;
/** The verbs that lead a request for an edit of the cut: the Editor's own operation words, their plain phrasal forms, and the ordering verbs. */
const EDIT_VERBS = [...Object.keys(EDIT_OPERATION_WORDS), "take", "cut", "knock", "shave", "turn", "bring", "close", "keep", "leave", "extend", "swap", "add", "set",
  "silence", "reorder", "drop", "trim", "tighten", "nudge", "slide", "shift", "crank", "dial"];
const EDIT_VERB_HEAD = new RegExp(String.raw`^(?:${EDIT_VERBS.join("|")})\b`);
/** The Editor's verbs that NAME an effect on the sequence (`EDIT_OPERATION_WORDS` with an effect, and their phrasal forms). */
const EFFECT_VERBS = new Set([...Object.entries(EDIT_OPERATION_WORDS).filter(([, effect]) => effect !== null).map(([word]) => word),
  "take", "cut", "knock", "shave", "bring", "close", "extend", "swap", "silence", "reorder", "drop", "trim", "tighten", "nudge", "slide", "shift"]);
/** Verbs asking the Studio or the Director to make something: a request, whatever it is about. */
const PRODUCTION_VERB = /^(?:reverse|brighten|darken|redraw|draft|write|render|re-?render|generate|create|prepare|preview|propose|plan|animate|reshoot|suggest|recommend|give\s+me|approve|accept|adopt|reject|save|apply|export|choose|pick|use)\b/;
/** Verbs asking the Director for writing or ideas. */
const CREATIVE_VERB = /^(?:write|draft|suggest|recommend|propose|plan|brainstorm|imagine|describe|pitch|come\s+up\s+with|think\s+of)\b/;
/** Verbs that correct something already said or written: on the Director's guidance they correct the guidance. */
const CORRECTING = /^(?:change|fix|correct|revise|update|rethink|reconsider|redo|re-do|rewrite|re-write|rework|amend|adjust|clarify|edit|walk\s+back|take\s+back)\b/;
/** A polite request: "can you trim …", "would you please fade …" (not "can you explain", which asks). */
const POLITE = /^(?:(?:can|could|would|will)\s+you\s+(?:(?:please|just|maybe|perhaps|possibly|kindly)\s+)*|please\s+|(?:can|could|shall)\s+we\s+|let's\s+|i\s+(?:want|need|would\s+like)\s+you\s+to\s+|i'd\s+like\s+you\s+to\s+|go\s+ahead\s+and\s+|just\s+)+/;
/** A question asking the Director to explain itself or its advice: "why did you", "what did you mean", "what makes you say", "explain". */
const EXPLAIN = /^(?:explain|clarify|walk\s+me\s+through)\b|\b(?:why|how\s+come)\b[^?]{0,40}\byou\b|\bwhat\s+(?:did|do)\s+you\s+mean\b|\bwhat\s+makes\s+you\b|\bwhy\s+would\b|\bwhat\s+was\s+(?:the|your)\s+(?:reasoning|reason|thinking|logic)\b/;

/* ── the mood ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

const NEGATED = /^(?:please\s+)?(?:don't|do\s+not|never|no\s+need\s+to|there's\s+no\s+need\s+to)\b|,?\s+or\s+(?:actually\s+|maybe\s+)?(?:don't|not|never\s*mind)\s*$|^(?:skip|forget|cancel|scrap|ditch|abandon|drop)\s+(?:the|that|this|those|these|my|your)\s+(?:[a-z]+\s+){0,2}?(?:trim|fade|cut|edit|change|move|split|dissolve|crossfade|idea|plan|request)s?\b|^i\s+(?:don't|do\s+not|didn't)\s+(?:want|need|like)\b|\b(?:never\s*mind|scratch\s+that|forget\s+(?:it|that)|leave\s+(?:it|that|them)(?:\s+(?:alone|be|as\s+(?:it|they)\s+(?:is|are)))?$)|\b(?:don't|do\s+not)\s+(?:\w+\s+)?(?:change|touch|edit|do|start|make|run|render|redraw|draft)\s+(?:anything|it|that|this|them|a\s+thing)\b/;
/* A deferral: "later" leading the clause or said of the request ("do it later", "later on"), "not now/yet", a future time, or
   the artist's own future want ("I'll want you to"). "Move shot 5 later in the cut" is a position, not a deferral. */
const DEFERRED = /\b(?:once|after|as\s+soon\s+as)\s+(?:i|we)(?:'ve|\s+have)?\s+[a-z]+|^(?:when|once|after|as\s+soon\s+as)\b[^,]{1,80},|\b(?:let's\s+)?wait\s+(?:until|till|for)\b|\bhold\s+off\b|^wait$|^wait\s+(?:for\s+now|on\s+(?:it|that))\b|\bon\s+second\s+thought\b|\bnot\s+until\b|\blater\s+(?:today|tonight|this\s+\w+)\b|^later\b(?!\s+(?:in|than|on\s+in)\b)|\b(?:it|that|this|them|one)\s+later\b|\blater\s+on\b|,\s*later\s*$|\bnot\s+(?:now|yet|today|right\s+now|for\s+now)\b|\b(?:eventually|at\s+some\s+point|some\s*day|tomorrow|next\s+(?:time|session|week))\b|\bi(?:'ll|\s+will)\s+(?:want|need|ask|get\s+you)\b/;
const HEDGED = /^(?:maybe|perhaps|possibly)\b|\bi'm\s+not\s+sure\b|\bnot\s+(?:sure|convinced|certain)\b|\bi\s+(?:wonder|was\s+wondering)\b|\bi'm\s+(?:thinking|considering|wondering|toying)\b|\b(?:thinking|wondering)\s+(?:about|of|if|whether)\b|\bmight\s+(?:want\s+to\s+)?(?:be|look|work)\b/;
const CONDITIONAL = /^(?:if|unless|in\s+case|assuming|provided)\b/;
const ATTRIBUTED = /^(?:my|our|the|a)\s+(?:\w+\s+){0,2}?(?:editor|producer|friend|client|colleague|partner|boss|team|dp|mentor|teacher|wife|husband)\s+(?:thinks?|says?|said|suggests?|suggested|wants?|wanted|feels?|felt|reckons?|believes?)\b|^(?:someone|somebody|people|they|everyone)\s+(?:think|thinks|say|says|said|told\s+me|suggested|feel|feels)\b/;
function moodOf(text: string): DirectorRequestMood | null {
  if (CONDITIONAL.test(text)) return "conditional";
  if (ATTRIBUTED.test(text)) return "attributed";
  if (NEGATED.test(text)) return "negated";
  if (DEFERRED.test(text)) return "deferred";
  if (HEDGED.test(text)) return "hedged";
  return null;
}

/* ── the target ───────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Nouns of the Director's guidance. The owned ones ("your take", "your note") are guidance only with "your". */
const GUIDANCE_NOUN = String.raw`(?:advice|suggestions?|recommendations?|explanations?|feedback|tips?|reasoning|opinions?|assessments?|critiques?|answers?|repl(?:y|ies)|responses?)`;
const GUIDANCE_OWNED = String.raw`(?:take|read|note|point|comments?|thoughts?|view|logic|thinking)`;
/** A guidance reference as the object of a correcting verb: "your answer", "that recommendation", "the explanation". */
const GUIDANCE_OBJECT = new RegExp(String.raw`^(?:your|the\s+director's)\s+(?:\w+\s+){0,2}?(?:${GUIDANCE_NOUN}|${GUIDANCE_OWNED})\b|^(?:that|this|the|those|these)\s+(?:\w+\s+){0,2}?${GUIDANCE_NOUN}\b`);
/** The Director's guidance named or disputed anywhere in a statement or question. */
const GUIDANCE = new RegExp(String.raw`\b(?:your|the\s+director's)\s+(?:\w+\s+){0,2}?(?:${GUIDANCE_NOUN}|${GUIDANCE_OWNED})\b|\b(?:that|this|the|those|these)\s+(?:\w+\s+){0,2}?(?:advice|suggestions?|recommendations?|explanations?|feedback|tips?|reasoning)\b|\bwhat\s+you\s+(?:just\s+)?(?:said|told|wrote|meant|mean|suggested|recommended|proposed)\b|\byou\s+(?:just\s+)?(?:said|told\s+me|suggested|recommended|claimed|called|described|labell?ed|named|mentioned|wrote)\b|\byou(?:'re|\s+are|\s+were)\s+(?:wrong|mistaken|confused|off|incorrect)\b|\byou\s+(?:misunderstood|misread|misheard|got\s+(?:\w+\s+){0,3}?(?:wrong|backwards|mixed\s+up))\b|\bi\s+(?:disagree|don't\s+agree)\b|\bnot\s+what\s+i\s+(?:asked|meant|said|wanted)\b|\b(?:wasn't|was\s+not|isn't|is\s+not)\s+a\s+request\b|\bi\s+(?:was|am)\s+(?:just\s+|only\s+)?asking\b|\bi\s+(?:just\s+|only\s+)?(?:wanted|want)\s+to\s+(?:understand|know)\b`);
/** A Shot's still as a noun ("the still", "shot 23's still", "the Cabin at Summit still."), never the adverb ("is it still muted"). */
/* "Picture" is not one: in the Editor a Shot's picture is its video beside its sound ("take the hold off shot 2's picture"). */
const STILL_NOUN = /\bstills\b|\b[a-z0-9]+'s\s+(?:opening\s+)?still\b|\bstill\b(?=\s*(?:$|[.,;:!?)"]|\s+(?:of|for|from|so|and|but|with|where|that|which|instead)\b))|\b(?:keyframes?|opening\s+(?:image|frame|picture))\b/;
/** A Shot's written words: its still or motion instruction. */
const WORDS_FACET = /\b(?:words|wording|instructions?|prompts?)\b/;
/** What a Shot's picture or words hold, or what a person in the film wears: never the Editor's. */
const CONTENT_FACET = /\b(?:(?<!slow\s)motion(?!\s+blur)|camera|the\s+view|framing|pose|expression|lighting|light|gaze|eyeline|lens|angle)\b/;
const OUTFIT = /\b(?:outfit|wardrobe|clothes|clothing|costume|coat|jacket|dress|shirt|boots?|hair|wears?|wearing)\b/;
/* A place as a record ("the jetty place", "Shot 4's place", "version 2 of the bridge place"); "place" alone is also the Editor's verb. */
const PLANNING = /\b(?:notes|story|pitch(?:es)?|look\s+[abc]\b|the\s+look|cast|characters?|places|locations?|props|scenes|scene\s+timing|blocking|shot\s+list|angles)\b|\b(?:the|this|that|its|a|[a-z0-9]+'s)\s+(?:[a-z]+\s+){0,3}place\b|\bplace\s+versions?\b/;
/**
 * A CHANGE OF PLAYBACK SPEED OR DIRECTION (round 2, C4): "twice as fast", "in half the time", "slow motion", "backwards". The
 * Editor's own vocabulary marks these as operations it refuses (`EDIT_OPERATION_WORDS`: speed, reverse, retime with no
 * effect), so such a request is never an edit proposal: the unsupported path answers it.
 */
/** The playback changes the Editor's own fixed reply refuses before any model (its words, read as it reads them). */
/* The Editor's own refusals live in one reader both modules import (`edit-refusals.ts`). */
export { EDITOR_REFUSES, UNSUPPORTED_PLAYBACK } from "./edit-refusals";
/** The cut named outright: the Editor's topic words, its sound and transitions, a duration. */
const DURATION = /\b\d+(?:\.\d+)?\s*(?:s|secs?|seconds?|frames?)\b|\b(?:a|one|two|three|four|five|half\s+a|a\s+half|first|last|final|opening)\s+(?:(?:few|couple\s+of)\s+)?(?:seconds?|frames?)\b/;
/* A duration ("over the last 2 seconds") names no target: it measures a change of whatever the request names. */
const CUT_EXPLICIT = new RegExp(String.raw`${EDIT_TOPIC_PATTERN.source}|\b(?:the\s+cut|in\s+the\s+cut|sound|music|fades?|dissolves?|crossfades?|transitions?|gaps?|running\s+time|title\s+card)\b`, "i");
/** A person in the film as what a verb moves ("move her", "turn him"), not as what owns a clip ("her clip"). */
/** A person in the film in what a request acts on ("bring HER closer", "take HER HAND off the rail", "turn HIM"), not what owns a clip. */
const PERSON_OBJECT = /\b(?:her|him|them|she|he)\b(?!\s+(?:clips?|shots?|takes?|sound|audio|track|music|voice|dialogue|lines?))/;
/** A thing in the picture made more or less of something: "make the snow heavier", "the fog thicker". */
const PICTURE_QUALITY = /^(?:the|a|an|this|that)\s+(?:[a-z]+\s+){0,2}?(?:heavier|lighter|brighter|darker|thicker|thinner|bigger|smaller|warmer|colder|softer|harder|denser|stronger|weaker|closer|further|farther|wider|tighter)\b/;
/** What happens in the picture as the request's purpose: "so she turns back", "so that he doesn't look up". */
const PERSON_PURPOSE = /\bso\s+(?:that\s+)?(?:she|he|they)\b/;
/** More or less of a thing in the picture: "more snow", "less fog" (never more time, space, sound or a fade). */
const STUFF = /^(?:more|less|some|extra|a\s+(?:bit|little)\s+(?:more|less))\s+(?!(?:time|space|room|seconds?|frames?|silence|gaps?|fades?|music|sound|audio|volume|headroom|breathing)\b)/;
const MOVE_VERBS = /^(?:move|put|place|turn|bring|take|reposition|position|set)$/;

/**
 * WHETHER A CORRECTION'S OBJECT IS THE DIRECTOR'S OWN GUIDANCE ("your advice", "your last answer", "that recommendation"):
 * correcting it corrects what the Director said, never a record (correction targeting, `correction-target.ts`).
 */
export function directorGuidanceObject(head: string): boolean {
  return GUIDANCE_OBJECT.test(head.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim());
}
function guidanceTarget(verb: string | null, rest: string, text: string): boolean {
  return verb !== null ? CORRECTING.test(verb) && GUIDANCE_OBJECT.test(rest) || !EDIT_VERB_HEAD.test(verb) && !R.leadingChange.test(verb) && GUIDANCE.test(text)
    : GUIDANCE.test(text);
}
/** The target of a request (`verb` its head verb, `rest` what follows it) or of a statement (`verb` null). */
/** "Turn the horn down", "bring the music up": a level change on a sound in the cut, whatever the sound is called. */
/** The Shot or clip itself as what a request acts on ("shot 3", "shot 2's clip", "the opening clip"). */
const SHOT_OBJECT = /^(?:the\s+)?(?:(?:shot|clip)\s*#?\s*\d+|(?:[a-z]+\s+){0,2}(?:shot|clip)s?\b)/;
/** A length said with a measure ("a second shorter", "two seconds longer"). */
const LENGTH_CHANGE = /\b(?:shorter|longer|tighter)\b/;
const LEVEL_PHRASAL = (verb: string | null, rest: string) => verb !== null && /^(?:turn|bring|crank|dial)$/.test(verb) && /\b(?:down|up)\b/.test(rest) && !/\b(?:her|him|them|she|he)\b/.test(rest);
/*
 * AN EDITOR EFFECT SAID AS THE COMPLEMENT OF A CUT OBJECT (lead, E4c regression): "make the clip quieter", "get the dusk shots
 * louder", "make shot 2 fade out". The object is a cut noun or a deictic the Editor's selection resolves; the effect is one of
 * the Editor's own operation words with an effect, or a length. The Editor then resolves or states the target.
 */
const COMPLEMENT_EFFECT = new RegExp(String.raw`\b(?:${Object.entries(EDIT_OPERATION_WORDS).filter(([, effect]) => effect !== null).map(([word]) => word).join("|")}|shorter|longer|softer|lower|higher)\b`);
const CUT_NOUN_OBJECT = /^(?:(?:the|this|that|its|these|those|[a-z0-9]+'s)\s+)?(?:[a-z0-9]+\s+){0,3}?(?:clips?|shots?|tracks?|music|sound|audio|narration|voice-?over|ambien\w*|cut|edit|sequence|timeline)\b|^(?:it|them|this|that)\b/;
const effectOf = (verb: string | null, rest: string) => verb !== null && EFFECT_VERBS.has(verb) || LEVEL_PHRASAL(verb, rest)
  || verb !== null && /^(?:make|get|turn|set|keep|have)$/.test(verb) && COMPLEMENT_EFFECT.test(rest) && CUT_NOUN_OBJECT.test(rest)
  /* "Reverse the order of shots 2 and 3": a reorder, the Editor's move. */
  || verb === "reverse" && /^(?:the\s+)?(?:order|positions?)\b/.test(rest)
  || verb === "make" && LENGTH_CHANGE.test(rest) && DURATION.test(rest);
/** The cut's own material named: a Shot or clip, its picture or footage, the opening or ending of the cut, the cut itself. */
const CUT_MATERIAL = /\b(?:shots?\s*#?\s*\d+|shot|shots|clips?|picture|footage|takes?|opening|ending|the\s+cut|timeline|sequence|edit)\b/;
/**
 * A message the Editor's own refusal reader refuses ENTERS the Editor's path, so its fixed reply answers it (lead, E4B-05),
 * only when what the words act on is the cut, or an open target naming the cut's material ("add a title over shot 1",
 * "stabilise the shaky clip in shot 3"). A planning record, the story, a pitch, the notes or creative work keeps its owner
 * ("add a title to the story notes", "rotate the order of the scenes in the story").
 */
function targetOf(verb: string | null, rest: string, text: string): DirectorRequestTarget {
  const base = baseTargetOf(verb, rest, text);
  if (!directorEditorRefusal(text)) return base;
  /* What the words act on, without a purpose clause after it ("reverse shot 12's clip SO SHE WALKS BACK": the clip). */
  const purpose = /\s+so\s+(?:that\s+)?(?:she|he|they)\b.*$/;
  const acted = baseTargetOf(verb, rest.replace(purpose, ""), text.replace(purpose, ""));
  return acted === "cut" || acted === "open" && CUT_MATERIAL.test(text.replace(purpose, "")) ? "cut" : base;
}
function baseTargetOf(verb: string | null, rest: string, text: string): DirectorRequestTarget {
  if (guidanceTarget(verb, rest, text)) return "guidance";
  /* The Editor answers the refusals its own capabilities name with its fixed reply and no model (`unsupportedEditRequest`:
     reverse, a speed change said its way, rotation): those enter it. Any other playback change ("in half the time", "twice as
     fast") would reach its proposal model, so it never enters. */
  /* What the request ACTS ON: its object, without a time or reference clause after it ("… before the camera move starts"). */
  const object = (verb !== null ? rest : text).replace(/\b(?:before|after|when|while|until|once|as\s+soon\s+as|(?:right\s+|just\s+)?as|so(?:\s+that)?|because|since|where)\b.*$/, "");
  const effect = effectOf(verb, rest), cut = CUT_EXPLICIT.test(text);
  /* WHAT THE PICTURE SHOWS IS NEVER THE EDITOR'S (fix round, HIGH-2), durations or not: a still or a Shot's words, the
     camera, the framing or the motion, a person in the film, more or less of a thing in it. Only the cut named outright
     with an Editor effect keeps a still or words as a reference ("lower the music under shot 3's still"). */
  if ((STILL_NOUN.test(object) || WORDS_FACET.test(object)) && !(effect && cut)) return "shot-media";
  if (CONTENT_FACET.test(object) || PERSON_OBJECT.test(object) || PICTURE_QUALITY.test(object) && !cut) return "shot-media";
  if (verb !== null && /^(?:put|add|place|make)$/.test(verb) && STUFF.test(rest) && !cut) return "shot-media";
  /* A purpose said of a person with no Editor effect ("reverse shot 29's clip so she turns back") asks for a new picture; with an
     effect ("trim shot 3 so it ends as he turns") the clause is the edit's timing. */
  if (!effect && PERSON_PURPOSE.test(text)) return "shot-media";
  /* A planning record named with no cut named is the change's target, whatever the verb ("Put the harbour scene first in the notes"). */
  if (!cut && (OUTFIT.test(text) || PLANNING.test(text))) return "planning";
  if (effect || cut) return "cut";
  return "open";
}

/* ── the parts ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** "Trim shot 3 and change its still": a clause's requests joined by "and"/"then"/a comma before another request verb. */
const REQUEST_VERB = String.raw`(?:${EDIT_VERBS.join("|")}|change|make|fix|correct|revise|update|rewrite|redo|adjust|replace|remove|delete|move|reverse|brighten|darken|draft|write|render|redraw|approve|accept|adopt|reject|save|apply|export|choose|pick|use)`;
const REQUEST_JOIN = new RegExp(String.raw`,?\s+(?:and|then|but|plus|also)\s+(?:then\s+|also\s+|please\s+|just\s+)?(?=(?:don't\s+|do\s+not\s+)?${REQUEST_VERB}\b)|,\s+(?=(?:please\s+)?${REQUEST_VERB}\b)|,\s+(?:so\s+|but\s+)?(?=(?:i|i'm|i'll|we|we're|we'll|it's|that's|this\s+is)\s)|,?\s+(?:though|although)\s+`);

function readPart(raw: string, asking: boolean, context: DirectorQuestionRouteContext): DirectorIntentPart {
  const text = raw.replace(INTERJECTION, "").trim();
  const mood = moodOf(text);
  /* A polite request asks for an act: "can you trim …". "Can you explain …" and "can you tell me …" ask a question. */
  const polite = POLITE.exec(text)?.[0] ?? "";
  const lead = text.slice(polite.length).replace(/^(?:don't|do\s+not|never)\s+/, "");
  const verbMatch = /^[a-z'-]+(?:\s+(?:back|out|off|down|up))?/.exec(lead)?.[0] ?? "";
  const verb = verbMatch.split(/\s+/)[0] ?? "";
  const imperative = !!verb && (R.leadingChange.test(lead) || EDIT_VERB_HEAD.test(lead) || CORRECTING.test(lead) || PRODUCTION_VERB.test(lead))
    && !R.notAChangeLead.test(lead) && !R.info.test(lead) && !/^(?:explain|tell|show|remind|walk)\b/.test(lead);
  const rest = imperative ? lead.slice(verb.length).trim() : text;
  /* A clause led by its verb is a request, a question mark after it included ("Trim shot 3?"). */
  if (imperative) {
    /* Writing or ideas asked of the Director ("write a quieter ending", "suggest a better title card") is no edit, whatever it is about. */
    const target = CREATIVE_VERB.test(lead) ? "creative" : targetOf(verb, rest, text);
    /* Said outright: an effect the Editor's own vocabulary names (`EDIT_OPERATION_WORDS` with an effect), a level phrasal, or the cut named. */
    /* …or a trim said phrasally with what it takes off ("cut the last two seconds off shot 6"); an extension is a new picture, never this. */
    const explicitCut = target === "cut" && (EDIT_OPERATION_WORDS[verb] != null || LEVEL_PHRASAL(verb, rest) || CUT_EXPLICIT.test(text) || !!directorEditorRefusal(text)
      || /^(?:cut|knock|shave|take)$/.test(verb) && /\boff\b/.test(rest) && DURATION.test(rest)
      /* an Editor effect on a Shot named ("cut shot 3 entirely", "slide shot 2 later by 12 frames", "make shot 3 a second shorter"); an extension is a new picture */
      || verb !== "extend" && effectOf(verb, rest) && SHOT_OBJECT.test(rest));
    return { text, act: "request", target, mood, question: null, ...(explicitCut ? { explicitCut } : {}), ...(EDIT_VERB_HEAD.test(lead) ? { editVerb: true } : {}) };
  }
  if (asking) {
    const question: DirectorQuestionKind = directorRouteDecisionRecall(text, context) ? "recall" : R.howChange.test(text) || R.ifIWant.test(text) ? "how-to"
      : EXPLAIN.test(text) || GUIDANCE.test(text) ? "explain" : "ask";
    return { text, act: "question", target: GUIDANCE.test(text) ? "guidance" : targetOf(null, text, text), mood, question };
  }
  /* A wish ("I want shot 5 wider", "shot 2 should end sooner") is a request for a state; anything else is said. */
  const wish = R.wish.test(text) && !GUIDANCE.test(text);
  return { text, act: wish ? "request" : "statement", target: targetOf(null, text, text), mood, question: null, ...(wish ? { wish: true } : {}) };
}

/** A part that only takes back what came before it: "hold off for now", "wait", "on second thought", "leave it", "I'm not sure". */
const RETRACT_PART = /^(?:but\s+)?(?:no|nope|(?:ignore|disregard|cancel)\s+(?:that|it|this|me)|hold\s+off|wait|not\s+(?:now|yet|today)|not\s+until\b.*|on\s+second\s+thought|never\s*mind|scratch\s+that|forget\s+(?:it|that)|leave\s+(?:it|that|them)(?:\s+(?:alone|be))?|don't\s+(?:do|start)\s+(?:it|that|anything)|maybe\s+not|keep\s+(?:it|that|them)(?:\s+as\s+(?:it|they)\s+(?:is|are|was|were))?|(?:i'm\s+)?not\s+(?:sure|convinced|certain))(?:\s+(?:for\s+now|yet|then|now|about\s+(?:it|that|this)))?$/;
/**
 * THE MESSAGE'S INTENT. Its parts, each read for act, mood and target, then the message kind (see the module header). A
 * request in a mood does not count as asked; a guidance part beside a request is the request's context, never its target.
 */
export function directorMessageIntent(text: string, context: DirectorQuestionRouteContext = {}): DirectorMessageIntent {
  const parts: DirectorIntentPart[] = [];
  /* The clauses are the request clause's (`directorRouteClauses` reads the turn's request head); a scope naming a planning
     record or a draft ("In version 1 of the Film Notes", "For the second draft") is the target of a request whose own words
     name none, so the scope's record is never lost with its words. */
  const head = directorRequestHead(text), scope = head.target, scoped = scope?.kind === "stage" || scope?.kind === "draft" || !!head.conflict;
  for (const clause of directorRouteClauses(text)) {
    const pieces = clause.asking ? [clause.text] : clause.text.split(REQUEST_JOIN);
    /* A condition leading the sentence governs the request it leads to ("If the horn is too loud, lower it."). */
    let condition = false;
    pieces.forEach((piece, at) => {
      if (!piece.trim()) return;
      const read = readPart(piece, clause.asking && at === pieces.length - 1, context);
      const { explicitCut: _cut, ...unscoped } = read;
      const part: DirectorIntentPart = scoped && read.act !== "question" && (read.target === "open" || read.target === "cut") ? { ...unscoped, target: "planning" } : read;
      parts.push(condition && !part.mood ? { ...part, mood: "conditional" } : part);
      if (at === 0 && part.mood === "conditional") condition = true;
    });
  }
  if (!parts.length) return { kind: "none", mood: null, parts, why: "no words to read" };
  /* A wish beside a correction of the Director's guidance is that correction's content ("Revise your advice: I want the ending slow"). */
  const correctsGuidance = parts.some(part => part.act === "request" && part.target === "guidance");
  const requests = parts.filter(part => part.act === "request" && part.target !== "guidance" && !(correctsGuidance && part.wish));
  /* A part that only takes back what came before ("keep it", "leave it") is never itself a request. */
  const live = requests.filter(part => !part.mood && !RETRACT_PART.test(part.text));
  /* A request taken back after it is made ("Trim shot 3. Actually, not now.", "… so don't change anything") is not asked. */
  const lastLive = live.length ? Math.max(...live.map(part => parts.indexOf(part))) : -1;
  const retracted = parts.some((part, at) => at > lastLive && (RETRACT_PART.test(part.text) || part.act !== "request" && (part.mood === "negated" || part.mood === "deferred")));
  const performed = retracted ? [] : live;
  if (retracted && live.length) return { kind: "considered", mood: "negated", parts, why: "a request taken back after it was made: nothing asked to start now", retracted: true };
  if (performed.length) {
    const targets = new Set(performed.map(part => part.target));
    const elsewhere = [...targets].filter(target => target === "shot-media" || target === "planning" || target === "creative" || target === "unsupported");
    if (!elsewhere.length) return { kind: targets.has("cut") ? "edit" : "request", mood: null, parts, why: targets.has("cut") ? "a request for an edit of the cut" : "a request whose target is open" };
    if (targets.has("cut")) return { kind: "mixed", mood: null, parts, why: "an edit of the cut and a change another owner makes, in one message" };
    return { kind: "change-elsewhere", mood: null, parts, why: `a request for a change of ${elsewhere.map(target => target === "shot-media" ? "a Shot's still, words or picture" : target === "creative" ? "the Director's own writing or ideas" : target === "unsupported" ? "the playback speed or direction, which the Editor does not do" : "a planning record").join(" and ")}, not of the cut` };
  }
  if (parts.some(part => part.target === "guidance" && part.act !== "question")) return { kind: "guidance-correction", mood: null, parts, why: "a correction of the Director's guidance" };
  /* A hedged question ("Maybe the fade could be longer?") considers a change; a conditional one ("If I want …, what do I do?") asks how. */
  const mooded = parts.find(part => part.mood && (part.act !== "question" || part.mood === "hedged" || requests.length));
  if (mooded) {
    const mood = mooded.mood!;
    return { kind: "considered", mood, parts, why: `a request ${mood === "negated" ? "negated" : mood === "deferred" ? "deferred" : mood === "hedged" ? "hedged" : mood === "conditional" ? "made conditional" : "attributed to someone else"}: nothing asked to start now` };
  }
  const question = parts.find(part => part.act === "question");
  if (question) {
    const kinds = parts.map(part => part.question);
    const kind = kinds.includes("recall") ? "recall" : kinds.includes("how-to") ? "how-to" : kinds.includes("explain") ? "explain" : "question";
    return { kind, mood: null, parts, why: kind === "recall" ? "a decision asked about" : kind === "how-to" ? "how to change something, asked" : kind === "explain" ? "the Director's advice asked about" : "a question" };
  }
  return { kind: "statement", mood: null, parts, why: "a statement" };
}

/**
 * THE EDITOR'S ENTRY DECISION (V1 closeout, C3). Asked only once the Editor's words matched (`directorEditSequenceRequested`)
 * with a sequence open: whether the message is a request for an edit, so that it may enter the Editor's proposal path.
 *   - enter: an edit of the cut, a request whose target is open (the Editor's proposal asks when it cannot read the target,
 *     as it always did), or a statement about the cut ("the fade at the end is too abrupt");
 *   - mixed: an edit of the cut and a change another owner makes: nothing enters; the route says which part goes where;
 *   - decline: a question (a recall, a how-to, an explanation, any other), a correction of the Director's guidance, a
 *     request in a mood (negated, deferred, hedged, conditional, attributed), a change another owner makes (a Shot's still,
 *     its words, a person or thing in its picture, a planning record), or a statement about something other than the cut.
 * A declined message takes the path any other message takes. This never admits anything the Editor's own checks refuse.
 */
export interface DirectorEditorEntry {
  readonly decision: "enter" | "mixed" | "decline";
  /**
   * An edit asked outright (every request an edit of the cut said with an Editor effect or the cut named: "Turn the horn
   * down.", "Make shot 4 shorter in the cut."): it enters the Editor's proposal path even where the Editor's routing words
   * (`directorEditSequenceRequested`) did not match. Everything else enters only on those words, as before.
   */
  readonly explicit: boolean;
  readonly intent: DirectorMessageIntent;
  readonly why: string;
}
export function directorEditorEntry(text: string, context: DirectorQuestionRouteContext = {}, cut: { readonly tracks: readonly EditTrack[] } | null = null): DirectorEditorEntry {
  const intent = directorMessageIntent(text, context);
  /*
   * A REQUEST ON ONE OF THE CUT'S OWN SOUND TRACKS, TYPED IN THE EDITOR (round 5, I7; E4E-08 "Set the whole wave bed to
   * 25%."). `cut` is given only when the turn carries the Editor's context. A request whose every part has an open target
   * that names a sound track of this cut by its own name or its distinctive words is an edit of the cut, said outright:
   * its verb ("set") and its object ("the wave bed") are words the Editor's routing list cannot know, because they are the
   * cut's own. A question, a request in a mood or a scope naming another record never reaches here as a request.
   */
  if (cut && intent.kind === "request") {
    const asked = intent.parts.filter(part => part.act === "request" && !part.mood);
    if (asked.length && asked.every(part => part.target === "open" && directorEditTrackMentions(part.text, cut.tracks).some(row => row.trackIds.length === 1)))
      return { decision: "enter", explicit: true, intent, why: "a request on a sound track of the cut, typed in the Editor" };
  }
  const edits = intent.parts.filter(part => part.act === "request" && !part.mood && part.target === "cut");
  const explicit = intent.kind === "edit" && edits.length > 0 && edits.every(part => part.explicitCut);
  /* AMBIGUITY NEVER DEFAULTS INTO AN EDIT PROPOSAL BECAUSE A CUT IS OPEN (round 2, C4): only a request whose target is the cut
     enters; a request or a statement whose target is open takes the path any other message takes. */
  if (intent.kind === "edit") return { decision: "enter", explicit, intent, why: intent.why };
  if (intent.kind === "request") return { decision: "decline", explicit: false, intent, why: "a request whose target is not the cut, or not resolved: not an edit proposal" };
  if (intent.kind === "statement") {
    const targets = new Set(intent.parts.map(part => part.target));
    /* A statement the Editor's own reader refuses ("Play shot 5 in slow motion") enters outright: its fixed reply answers it. */
    return targets.has("cut") && [...targets].every(target => target === "cut" || target === "open") ? { decision: "enter", explicit: !!directorEditorRefusal(text), intent, why: "a statement about the cut" }
      : { decision: "decline", explicit: false, intent, why: "a statement about something other than the cut, or about nothing resolved" };
  }
  if (intent.kind === "mixed") return { decision: "mixed", explicit: false, intent, why: intent.why };
  return { decision: "decline", explicit: false, intent, why: `${intent.why}: not a request for an edit` };
}

/** A later sentence that takes a request back: "Not now.", "Not yet", "Hold off for now", "Later." */
const RETRACTION = /^(?:(?:but|and|actually|ok(?:ay)?)[,\s]+)?(?:not\s+(?:now|yet|today|right\s+now)|hold\s+off|later|wait(?:\s+for\s+now)?|(?:please\s+)?(?:don't|do\s+not)\s+(?:do|start|run|draft)\s+(?:it|that|this|anything)(?:\s+(?:yet|now|until\b.*))?)\b/;
/**
 * THE MOOD OF ONE REQUEST IN A MESSAGE (an entry that performs on a request alone: a motion draft). `at` is where the request's
 * words start. Its own sentence's mood (deferred, hedged, conditional, attributed; a negation is its caller's own check), or
 * a later sentence that takes it back: "Later, once the stills are settled, I'll want you to draft the motion for Shot 18.
 * Not now." is deferred. Null: the request is asked now.
 */
export function directorRequestMoodAt(message: string, at: number): DirectorRequestMood | null {
  const start = Math.max(message.lastIndexOf(".", at - 1), message.lastIndexOf("!", at - 1), message.lastIndexOf("?", at - 1), message.lastIndexOf("\n", at - 1), message.lastIndexOf(";", at - 1)) + 1;
  const after = message.slice(at), end = after.search(/[.!?;\n]/);
  let sentence = message.slice(start, end < 0 ? message.length : at + end);
  /* Only the request's own clause: a new subject after a comma is another clause ("Draft it, I'm not sure about the ending though"). */
  const breaks = [...sentence.matchAll(/,\s+(?:so\s+|but\s+)?(?=(?:i|i'm|i’m|i'll|i’ll|we|we're|we'll|it's|that's|this\s+is)\s)/gi)].map(row => row.index);
  const own = at - start, from = Math.max(0, ...breaks.filter(index => index < own)), to = Math.min(sentence.length, ...breaks.filter(index => index > own));
  sentence = sentence.slice(from, to);
  for (const clause of directorRouteClauses(sentence)) {
    const mood = moodOf(clause.text.replace(INTERJECTION, ""));
    if (mood && mood !== "negated") return mood;
  }
  const later = end < 0 ? "" : after.slice(end + 1);
  return directorRouteClauses(later).some(clause => RETRACTION.test(clause.text.replace(INTERJECTION, "").trim()) || clause.text.trim() === "later") ? "deferred" : null;
}

/** The server's reply to a mixed message with the Editor open: which part is an edit, which goes elsewhere; nothing was started. */
export function directorEditorMixedReply(intent: DirectorMessageIntent): string {
  const quote = (part: DirectorIntentPart) => `“${part.text.replace(/\s+/g, " ").trim().slice(0, 160)}”`;
  const edits = intent.parts.filter(part => part.act === "request" && !part.mood && part.target === "cut");
  const others = intent.parts.filter(part => part.act === "request" && !part.mood && (part.target === "shot-media" || part.target === "planning" || part.target === "creative" || part.target === "unsupported"));
  const where = (part: DirectorIntentPart) => part.target === "unsupported" ? "a change of playback speed or direction, which the Editor does not do" : part.target === "creative" ? "writing or ideas of mine, which the conversation answers on its own" : part.target === "shot-media" ? "a change to a Shot's still, its words or what its picture shows, which goes through that Shot's own still or motion path"
    : "a change to a planning record, which goes through its own planning card";
  return [`Your message asks for two kinds of change that are reviewed in different places, so I started neither.`,
    `- An edit of the cut: ${edits.map(quote).join("; ")}. Sent on its own, it gets an edit proposal you review before anything changes.`,
    ...others.map(part => `- ${quote(part)}: ${where(part)}.`),
    "Send them one at a time and each goes to its own review."].join("\n");
}

/**
 * THE SHOT THE EDITOR HAS SELECTED, for a message sent from the Editor's view ("in this shot …" with a clip selected): the
 * selected instance's source Shot in the current sequence, or null. Read-only; the Editor's context is the client's view,
 * resolved against the sequence the project holds.
 */
export function directorEditorSelectedShotId(sequence: { readonly instances: readonly { readonly id: string; readonly sourceId: string }[]; readonly sources: readonly { readonly id: string; readonly shotId?: string | null }[] } | null | undefined,
  context: unknown): string | null {
  const selected = context && typeof context === "object" ? (context as { selectedInstanceId?: unknown }).selectedInstanceId : null;
  if (!sequence || typeof selected !== "string") return null;
  const instance = sequence.instances.find(row => row.id === selected);
  return instance ? sequence.sources.find(row => row.id === instance.sourceId)?.shotId ?? null : null;
}
