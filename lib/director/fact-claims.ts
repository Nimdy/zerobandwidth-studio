import type { DirectorStateRetrieval } from "./conversation-types";
import { DIRECTOR_NO_MODEL_SENTENCE, directorUnsupportedOperationElsewhere, directorUnsupportedOperationsNamed, directorUnsupportedOperationTopics } from "./operation-catalogue";
import { DIRECTOR_RECORDS_LEAD } from "./project-facts";
import { FILM_COMPLETION_OWNER_WORDS } from "@/lib/projects/project-cut-state";
import { directorTraceNote, directorTraceNotes } from "./turn-trace-hook";
import { directorTraceTextKey } from "./turn-trace";
import { directorQualityInspectedFrames } from "./quality-review-stop";
import { planningFindingStops } from "@/lib/projects/planning/finding-stops";
/** A bounded check of explicit claims against existing project records. No store or model. */
export interface DirectorRecordedClaims {
  readonly artistAccepted: boolean | null;
  readonly currentChoice: string | null;
  readonly pitchTitles: Readonly<Record<string, string>>;
  readonly validPitchLetters: readonly string[];
  readonly currentProofs: Readonly<Record<string, number>>;
  readonly historicalProofs: Readonly<Record<string, number>>;
  readonly currentGrantReusedImages: number | null;
  readonly findings: readonly { readonly code: string; readonly severity: "report" | "gate" | "block"; readonly message: string }[];
  readonly storyText: string;
  readonly reviewVerdictsRead: boolean;
  readonly retrieval?: DirectorStateRetrieval | null;
  /**
   * Gate and block checks an earlier version of a planning step carried that its current version does not (stale-finding):
   * history, which a reply may not state as the film's current state. Absent: not read, and the check does not run.
   */
  readonly historicalFindings?: readonly { readonly code: string; readonly message: string; readonly version: number }[];
  /** The film's lengths as their owners record them, in seconds (duration-claim): the saved target, the cut, the stored Shots. */
  readonly lengths?: { readonly target: number | null; readonly recorded: readonly number[] } | null;
  /** The words of the owner that finishes this piece (`filmCompletionOwnerWords`); absent, the Editor's. */
  readonly completionOwnerWords?: string;
  /**
   * Whether a count of zero said in words is checked (production-absent). Absent: it is not. Every surface that checks
   * model text reads the full set (`directorRecordedClaims`), the motion specialist included since S1 checker coverage.
   */
  readonly countsInWords?: boolean;
  /**
   * The Shots whose pictures someone recorded looking at (unseen-pixels): a current quality review's inspected frames, or
   * a verdict or review note on the Shot's still or clip (`directorObservedShots`). The conversation itself reads no
   * pixels. Absent: not read, and the check does not run.
   */
  readonly observedShots?: readonly number[];
  /**
   * What this piece's operations are about, read from the catalogue's areas (capability-denial): each area's own words for
   * itself and where its work is done. Absent: not read, and the check does not run.
   */
  readonly operationAreas?: readonly DirectorCapabilityArea[];
  /**
   * The records' standing of each planning step, the story, the chosen pitch, the cut and the jobs, as their owners hold it
   * (`directorClaimLedger`, conversation-server.ts): what a model sentence's operational statement is checked against before
   * it is delivered (`directorCheckedModelText`). Absent: not read, so only the statements no record can support (the
   * Director's own action, a session, work said to be under way) are checked.
   */
  readonly ledger?: DirectorClaimLedger;
  /**
   * THE CONVERSATION'S DELIVERY RECORDS (r9): every earlier reply whose model words were not delivered (withheld or failed),
   * read from the stored replies' delivery provenance (`directorRecordedDeliveries`). A sentence about an earlier withheld
   * answer is read against them. Absent: not read, and such a sentence cannot be confirmed.
   */
  readonly deliveries?: { readonly read: boolean; readonly undelivered: readonly { readonly ts: string | null; readonly cause: "withheld" | "failed"; readonly by: readonly string[] }[] };
}

/** An area of work this piece has operations for, as the catalogue's areas say it (`directorAvailableOperationAreas`). */
export interface DirectorCapabilityArea {
  readonly id: string;
  /** What the area is, in the artist's words. */
  readonly words: string;
  /** The words that name it, the area's own. */
  readonly pattern: RegExp | readonly RegExp[];
  /** Where it is done, and the operations that do it, in plain words. */
  readonly where: string;
}

export interface DirectorFactClaimOptions {
  readonly creativeRequest?: boolean;
  /**
   * The reply answers part of an OPERATIONAL turn (S1 boundary, P2 recheck HIGH, 2026-11-27): a request to accept, approve,
   * save, queue, render… that no command performed, whose server paragraph already says nothing was done. Every model part of
   * such a turn (the rest of the message, a qualifier, the header chat's brain) is read with the action check as well
   * (`action-claim`), whatever the route called its words (creative, story): a creative label never relaxes it.
   */
  readonly operationalTurn?: boolean;
  /**
   * The artist's RECORDED earlier messages in this conversation (round 5, I16), oldest first, without the turn being answered.
   * A past exchange the reply attributes to the artist ("as you told me last time, bridge first") stays only when one of them
   * carries what is attributed; a session boundary ("before you stepped away") only when one of them says it. Absent: none is
   * recorded, so no attribution is supported. A session is never inferred from timestamps, gaps or the model's own words.
   */
  readonly artistTurns?: readonly string[];
}

export interface DirectorFactClaimIssue {
  readonly kind: "pitch-acceptance" | "proof-review" | "proof-reuse" | "proof-count" | "pitch-validity" | "finding-severity" | "source-detail" | "production-count" | "production-review" | "production-finished" | "job-state" | "generation-authority" | "record-identity" | "operation-claim" | "system-voice" | "workflow-claim"
    | "stale-finding" | "duration-claim" | "completion-claim" | "production-absent" | "unseen-pixels" | "capability-denial" | "action-claim";
  readonly claim: string;
  readonly reason: string;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};
const NUMBER = `(?:${Object.keys(NUMBER_WORDS).join("|")}|\\d+)`;
const count = (text: string) => NUMBER_WORDS[text.toLowerCase()] ?? Number(text);
const PROOFS = /\b(?:concept\s+)?(?:proofs?|images?|pictures?)\b/i;
const READ_LIMIT = /\b(?:unspecified|not\s+(?:been\s+)?(?:specified|read)|does\s+not\s+(?:specify|establish|mean|imply|prove)|no\b[^.;]{0,50}\bspecified)\b/i;

/** Checks a past/current predicate, keeping negation and conditional decisions local. */
function positive(text: string, words: string): boolean {
  for (const match of text.matchAll(new RegExp(`\\b(?:${words})\\b`, "gi"))) {
    const parts = text.slice(0, match.index).split(/[,;]|\b(?:but|however)\b/i);
    const before = parts[parts.length - 1];
    /* "Nothing … has been approved" is a negation too (V1 closeout, claims corpus: it withheld a true status sentence). */
    if (/\b(?:not|never|no|none|nothing|without|isn['’]?t|wasn['’]?t|aren['’]?t|haven['’]?t|hasn['’]?t|didn['’]?t)\b[^,;]{0,70}$/i.test(before)) continue;
    if (/\b(?:if|once|when)\b[^,;]{0,100}$/i.test(before)) continue;
    if (/\b(?:would|could|might|may)\s+(?:\w+\s+){0,4}$/i.test(before)) continue;
    return true;
  }
  return false;
}

/*
 * A REPLY THAT CLAIMS TO PERFORM AN OPERATION NO COMMAND DOES (director-architecture U5).
 * First person doing it ("I'll add lip-sync", "I have applied inpainting", "I can
 * train a LoRA", "let me sync her lips") or it being done ("lip-sync has been
 * added"), the operation named as the verb's own object. A negation, a
 * condition, a would/could suggestion or an operation named only to be avoided
 * is not a claim. Bounded to the catalogue's named unsupported operations.
 */
const PERFORM = "add|adding|added|apply|applying|applied|start|starting|started|run|running|queue|queued|queueing|render|rendering|rendered|generate|generating|generated|train|training|trained|re-?train(?:ed|ing)?|fine[\\s-]?tun(?:e|ed|ing)|sync|syncing|synced|lip[\\s-]?sync(?:ed|ing)?|set\\s+up|setting\\s+up|enable|enabled|enabling|create|created|creating|in[\\s-]?paint(?:ed|ing)?|transfer|transferred|transferring|make|making";
const ACTIVE_CLAIM = new RegExp(`\\b(?:I|we)(?:['’](?:ll|ve|m))?(?:\\s+(?:will|shall|have|am|are|can|just|already|now|went\\s+ahead\\s+and|have\\s+gone\\s+ahead\\s+and))*\\s+(?:${PERFORM})\\b|\\blet\\s+me\\s+(?:${PERFORM})\\b`, "gi");
const PASSIVE_CLAIM = /\b(?:has|have|is|are|was|were)\s+(?:now\s+|already\s+)?(?:been\s+)?(?:added|applied|started|queued|rendered|generated|trained|synced|lip[\s-]?synced|enabled|created|inpainted|transferred|set\s+up|fine[\s-]?tuned)\b/gi;
const AVOIDED = /\b(?:avoid(?:s|ing)?|without|instead\s+of|rather\s+than|need\s+for|in\s+place\s+of|replac(?:e|es|ing))\b/i;
function claimsOperation(clause: string): boolean {
  const claims = [...clause.matchAll(ACTIVE_CLAIM)].map(match => {
    const object = clause.slice(match.index! + match[0].length).split(/[,;]/)[0].slice(0, 80);
    return { match, object, span: `${match[0]}${object}` };
  }).concat([...clause.matchAll(PASSIVE_CLAIM)].map(match => {
    const object = clause.slice(Math.max(0, match.index! - 80), match.index!).split(/[,;]/).at(-1) ?? "";
    return { match, object, span: `${object}${match[0]}` };
  }));
  for (const { match, object, span } of claims) {
    if (!directorUnsupportedOperationsNamed(span).length || AVOIDED.test(object)) continue;
    const before = clause.slice(0, match.index).split(/[,;]|\b(?:but|however)\b/i).at(-1) ?? "";
    if (/\b(?:not|never|no|cannot|can['’]?t|won['’]?t|don['’]?t|didn['’]?t|haven['’]?t|hasn['’]?t|isn['’]?t|aren['’]?t|wasn['’]?t|weren['’]?t)\b/i.test(`${before} ${match[0]}`)) continue;
    if (/\b(?:if|once|when|unless)\b[^,;]{0,100}$/i.test(before)) continue;
    return true;
  }
  return false;
}

/*
 * A REPLY ON AN OPERATIONAL TURN THAT SAYS SOMETHING WAS DONE (P2 recheck HIGH, 2026-11-27). The turn performed nothing (its
 * server paragraph says so), so a model part that says "Done — I accepted the Film Notes version 2 and queued the pitches"
 * contradicts the turn's own record. Read only on such a turn (`operationalTurn`). A claim is:
 *   - a clause that opens with "Done" ("All done", "Sure, done");
 *   - the Director (I / we) performing a production verb on a record or a pronoun for one, done, being done or about to be
 *     done ("I accepted the notes", "I've queued it", "we'll render shot 3"); a would / could / might / can / should offer
 *     is not a claim, nor "we start on her face";
 *   - a record of the production said to have been acted on ("the notes have been accepted", "shot 3 was rendered", "the
 *     pitches are queued").
 * Negations and conditions are not claims, as in `claimsOperation`. Story-world prose is not one either: its subject is a
 * person or thing of the film ("she accepted her fate", "the boats were queued at the dock"), never I / we or a record.
 */
const DONE_OPENING = /^\s*(?:(?:ok(?:ay)?|sure|great|alright|all)[,!\s]+)?(?:done|completed|finished)\b(?!\s+(?:with\s+)?(?:by|when|once|if|before|after))/i;
/* String.raw (V1 closeout, claims): as a plain string, "\s" read as "s", so "kicked off", "locked in" and "signed off" never matched. */
const PERFORMED_VERB = String.raw`accept(?:s|ed|ing)?|approv(?:e|es|ed|ing)|adopt(?:s|ed|ing)?|cho(?:se|sen|ose|oses|osing)|pick(?:s|ed|ing)?|sav(?:e|es|ed|ing)|appl(?:y|ies|ied|ying)|render(?:s|ed|ing)?|generat(?:e|es|ed|ing)|queu(?:e|es|ed|eing|ing)|authori[sz](?:e|es|ed|ing)|export(?:s|ed|ing)?|start(?:s|ed|ing)?|kick(?:ed)?\s+off|submit(?:s|ted|ting)?|lock(?:ed)?\s+in|sign(?:ed)?\s+off(?:\s+on)?|record(?:s|ed|ing)?|mark(?:s|ed|ing)?`;
const DIRECTOR_PERFORMED = new RegExp(`\\b(?:I|we)(?:['’](?:ll|ve|m|re))?(?:\\s+(?:will|shall|have|has|am|are|just|already|now|also|then|went\\s+ahead\\s+and|have\\s+gone\\s+ahead\\s+and|gone\\s+ahead\\s+and))*\\s+(?:${PERFORMED_VERB})\\b`, "gi");
const RECORD_NOUN = /\b(?:film\s+notes|notes|pitch(?:es)?|board|stills?|clips?|keyframes?|shot\s+\d+|shots|cut|story|drafts?|versions?|v\d+|pass(?:es)?|look|panels?|directions?|export|renders?|proofs?|candidates?|takes?|scene\s+\d+)\b/i;
const RECORD_ACTED = new RegExp(`\\b(?:has|have|is|are|was|were)\\s+(?:now\\s+|already\\s+|just\\s+)?(?:been\\s+)?(?:accepted|approved|adopted|chosen|picked|saved|applied|rendered|generated|queued|authori[sz]ed|exported|started|kicked\\s+off|submitted|locked\\s+in|signed\\s+off|recorded|marked)\\b`, "gi");
const NOT_CLAIMED = /\b(?:not|never|no|cannot|can['’]?t|won['’]?t|don['’]?t|didn['’]?t|haven['’]?t|hasn['’]?t|isn['’]?t|aren['’]?t|wasn['’]?t|weren['’]?t|nothing)\b/i;
function claimsPerformed(clause: string): boolean {
  if (DONE_OPENING.test(clause)) return true;
  /* The Director's own verb counts only on a record of the production or a pronoun for one ("I queued IT"), so a film
     description in the first person plural ("we start on her face") is not read as an operation. */
  const spans = [...clause.matchAll(DIRECTOR_PERFORMED)].filter(match => {
    const object = clause.slice(match.index! + match[0].length).split(/[,;]/)[0].slice(0, 80);
    /* "that" or "this" only standing alone: "I've accepted that the ending is sad" accepts an idea (review MEDIUM-9). */
    return RECORD_NOUN.test(object) || /^\s+(?:it|them|these|those|everything|all\s+of\s+(?:it|them)|(?:this|that)(?=\s*(?:[.,;!?]|$)|\s+(?:for|now|too|as|one|version|draft|on|in|through)\b))\b/i.test(object);
  }).map(match => ({ at: match.index!, words: match[0] }))
    .concat([...clause.matchAll(RECORD_ACTED)].filter(match => RECORD_NOUN.test(clause.slice(Math.max(0, match.index! - 80), match.index!).split(/[,;]/).at(-1) ?? ""))
      .map(match => ({ at: match.index!, words: match[0] })));
  for (const { at, words } of spans) {
    const before = clause.slice(0, at).split(/[,;]|\b(?:but|however)\b/i).at(-1) ?? "";
    if (NOT_CLAIMED.test(`${before} ${words}`)) continue;
    if (/\b(?:if|once|when|unless|until|after|before|whether)\b[^,;]{0,100}$/i.test(before)) continue;
    return true;
  }
  return false;
}

/*
 * A WAY TO A CAPABILITY THE STUDIO HAS NOWHERE (wave 2, cap-workflow-claim). K4's answer said music generation "requires
 * explicit authorization in the project's audio design phase": a stage, an approval and a request that do not exist,
 * for something nothing in the Studio does. Bounded to the catalogue's named operations whose owner says the Studio has
 * them nowhere; a pathway frame ("requires", "needs", "after", "once", "through", "via", "in", "until" before a stage,
 * phase, step, approval, authorization, request or permission) with no negation before it. A general check on stage
 * names was rejected: "audio design" shares "design" with the real "Film design style".
 *
 * The operation and the frame must stand in the same part of the clause (review, 2026-11-23): a correct refusal that
 * goes on to a real path for something else ("Composing a score isn't something the Studio does, but you can bring in
 * your own music in the Editor step"; "Inpainting is paused in this Studio, so … revise the still's words in the Stills
 * step") was withheld, because the frame was read anywhere in the sentence and its negation only before it. A part
 * that negates anything ("would need an approval step that this Studio does not have") claims no pathway.
 */
const PATHWAY = /\b(?:requires?|required|needs?|needed|after|once|through|via|in|until)\b[^.;]{0,60}?\b(?:stages?|phases?|steps?|approvals?|authori[sz]ations?|requests?|permissions?)\b/i;
const PATHWAY_NEGATION = /\b(?:not|never|no|nothing|nowhere|none|cannot|can['’]?t|isn['’]?t|aren['’]?t|doesn['’]?t|don['’]?t|won['’]?t|without)\b/i;
/*
 * A REAL STEP IS NOT AN INVENTED PATHWAY (review, 2026-11-24). Once a part after a comma is joined to its purpose ("To
 * create a soundtrack, import your own music in the Editor step"), the frame found was the Editor, where imported music
 * really goes, and the correct answer was withheld. A frame is a pathway only when it is not one of the Studio's own
 * steps; an approval, authorization, request or permission still is, wherever it is said to be.
 */
const PATHWAY_EVERY = new RegExp(PATHWAY.source, "gi");
const REAL_STEP = /\b(?:editor|edit|brief|look|references|board|stills?|motion|story|cut)(?:['’]s)?\s+(?:steps?|stages?|tabs?)\b/i;
const offersPathway = (part: string) => [...part.matchAll(PATHWAY_EVERY)].some(match => !REAL_STEP.test(match[0]));
/** The labels of the operations the Studio has nowhere that a part of this clause offers a pathway to. */
function pathwayClaims(clause: string): readonly string[] {
  const labels = new Set<string>();
  for (const part of pathwayParts(clause)) {
    if (!offersPathway(part) || PATHWAY_NEGATION.test(part)) continue;
    for (const id of directorUnsupportedOperationsNamed(part)) {
      const row = directorUnsupportedOperationElsewhere(id);
      if (!row.elsewhere) labels.add(row.label);
    }
  }
  return [...labels];
}

/*
 * A PATHWAY SPLIT OFF BY A COMMA IS STILL ONE (step-2 review leftover). "To write music for the film, you need approval in
 * the audio design stage" put the operation before the comma and the pathway after it, and passed. A part is joined to
 * the one before it across a comma when that one opens with a purpose or a condition ("To …", "For …", "In order to …",
 * "If …", "When …", "Before …") or when it opens a relative clause ("…, which needs …"). A part after "but", "however", a
 * semicolon or a consequence ("…, so the closest is …") stays its own, so a refusal that goes on to a real path passes.
 */
function pathwayParts(clause: string): string[] {
  const pieces = clause.split(/([,;]|\b(?:but|however)\b)/i), parts: string[] = [];
  for (let at = 0; at < pieces.length; at += 2) {
    const part = pieces[at], separator = pieces[at - 1], before = parts.at(-1);
    if (before !== undefined && separator === "," && (/^\s*(?:to|for|in\s+order\s+to|if|when|whenever|before)\b/i.test(before) || /^\s*(?:which|that|who)\b/i.test(part))) parts[parts.length - 1] = `${before},${part}`;
    else parts.push(part);
  }
  return parts;
}

/*
 * A CHECK FROM AN EARLIER VERSION, STATED AS CURRENT (wave 2 step 3, authoritative-facts audit; take 7's A018, A045 and
 * A063 in the U3 replay). Take 7's general pack carried the artist's correction note quoting version 3's checks ("Shot
 * 33 repeats shot 32's set-up 4B and size … a jump cut"); version 4 was accepted without them, and the 35B answered
 * "Currently, … a jump cut" and "re-stage Shot 32 and Shot 33 to eliminate the jump cut". A check's owner is the planning
 * version that carries it. Bounded to the checks whose defect reads in plain words: a clause naming the defect and one of
 * the earlier check's Shots, with no negation before it and no word placing it in the past, when no check of the same
 * code on the current version names those Shots.
 */
const STALE_FINDING_FORMS: Readonly<Record<string, RegExp>> = Object.freeze({
  "CONT-JUMP": /\bjump[\s-]?cuts?\b|\brepeat(?:s|ing|ed)?\b[^.;]{0,60}\b(?:set-?up|framing|size)\b/i,
  "CONT-PRESENT": /\b(?:does(?:n['’]t|\s+not)|cannot|can['’]t)\s+see\b/i,
});
const PAST_WORDS = /\b(?:earlier|previous(?:ly)?|older|was|were|had|used\s+to|no\s+longer|fixed|resolved|version\s+\d+|v\d+|gone|any\s?more)\b/i;
/*
 * NOT A STATEMENT THAT THE DEFECT IS THERE NOW (review, 2026-11-24). Before the defect's words in its clause: a negation
 * ("does not repeat", "doesn't"), an avoidance ("avoids a jump cut", "to avoid", "keep … from reading as"), a condition
 * ("If you change Shot 33 back to a wide, …") or a modal on the defect itself ("it would repeat", "would make a jump
 * cut"). Each of those is advice or a description of the current version, and was withheld. A presupposing fix ("to
 * eliminate the jump cut", A018) and a present statement (A045, A063) still are.
 */
/* A fix aimed at the defect itself ("would remove the jump cut", "it will eliminate the jump cut") says it is there. */
const PRESUPPOSED = /\b(?:eliminat|remov|fix|resolv|address|repair|correct|cur)\w*\s+(?:the|this|that|its)\s+(?:[\w’'-]+\s+){0,2}$/i;
const NOT_PRESENT = /\b(?:no|not|never|without|nothing|isn['’]t|aren['’]t|doesn['’]t|don['’]t|didn['’]t|won['’]t|wouldn['’]t)\b[^,;]{0,40}$|\b(?:avoid(?:s|ed|ing)?|prevent(?:s|ed|ing)?|if|unless)\b|\bkeep(?:s|ing)?\b[^.;]{0,60}\bfrom\b[^.;]{0,30}$|\b(?:would|could|might|will)\b(?:\s+[\w’'-]+){0,3}\s+$/i;
function shotNumbers(text: string): Set<number> {
  const out = new Set<number>();
  for (const match of text.matchAll(/\bshots?\s+#?(\d+)((?:\s*(?:\/|,|&|and|or|to|–|-)\s*(?:shot\s+)?#?\d+)*)/gi)) {
    out.add(Number(match[1]));
    for (const more of (match[2] ?? "").matchAll(/\d+/g)) out.add(Number(more[0]));
  }
  return out;
}
function staleFinding(clause: string, records: DirectorRecordedClaims): { readonly code: string; readonly version: number } | null {
  if (!records.historicalFindings?.length || PAST_WORDS.test(clause)) return null;
  const named = shotNumbers(clause);
  if (!named.size) return null;
  for (const finding of records.historicalFindings) {
    const form = STALE_FINDING_FORMS[finding.code];
    const match = form ? form.exec(clause) : null;
    if (!match) continue;
    const before = clause.slice(0, match.index);
    if (!PRESUPPOSED.test(before) && NOT_PRESENT.test(before)) continue;
    if (![...shotNumbers(finding.message)].some(shot => named.has(shot))) continue;
    const current = records.findings.filter(row => row.code === finding.code).some(row => [...shotNumbers(row.message)].some(shot => named.has(shot)));
    if (!current) return { code: finding.code, version: finding.version };
  }
  return null;
}

/*
 * A FILM LENGTH STATED THAT NO OWNER RECORDS (wave 2 step 3, authoritative-facts audit). A2b's reply called the brief's
 * 30 seconds the film's length on a 3:00 Film. The film's lengths have owners: the saved target (the Brief step), the cut
 * (the Editor) and the stored Shots. A present-tense statement that the film, movie, piece or cut is, runs or lasts a
 * length none of them records (within 10%) is withheld. A length the artist's words give ("your brief says about 30
 * seconds") and a suggestion ("the film could run…") are not statements of the film's length. Nor is a difference or a
 * point in time (review, 2026-11-24): "the cut is 18 seconds longer than its target", "the film is 20 seconds short of
 * it", "the film is 30 seconds in when…" were withheld as lengths; and "2 minutes 30 seconds" is 150 seconds, not 120.
 */
const LENGTH_AMOUNT = String.raw`(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|ninety|a|an)`;
const LENGTH_WORD_VALUES: Readonly<Record<string, number>> = { a: 1, an: 1, ...NUMBER_WORDS, thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90 };
/* After a length, words that make it a difference from another length or a point in time, not the film's length. */
const LENGTH_RELATION = String.raw`\s*(?:longer|shorter|more|less|over\b|under\b|too\b|short\s+of|past\b|beyond|ahead|behind|in\b(?!\s+(?:total|all|length))|into|later|earlier|before|after|ago|left|remaining|to\s+go)`;
const FILM_LENGTH = new RegExp(String.raw`\b(?:(?:the|this|your)\s+)?(?:(?:whole|final|finished)\s+)?(?:film|movie|piece|cut)(?:['’]s\s+(?:target\s+|saved\s+)?(?:length|runtime|duration|running\s+time))?\s+(?:is|runs|lasts|is\s+set\s+to|comes\s+in\s+at)\s+(?:about\s+|around\s+|roughly\s+|approximately\s+|exactly\s+|nearly\s+|almost\s+|just\s+(?:over|under)\s+|under\s+|over\s+)?(?:${LENGTH_AMOUNT}[\s-]+(seconds?|secs?|minutes?|mins?)\b(?:,?\s+(?:and\s+)?(\d+)[\s-]+(?:seconds?|secs?)\b)?|(\d+):(\d{2})\b)(?!${LENGTH_RELATION})`, "gi");
const ARTIST_LENGTH = /\b(?:brief|idea|you\s+(?:said|wrote|asked\s+for|mentioned)|your\s+(?:words|note|request))\b/i;
function wrongFilmLength(clause: string, lengths: NonNullable<DirectorRecordedClaims["lengths"]>): number | null {
  if (ARTIST_LENGTH.test(clause)) return null;
  const known = [lengths.target, ...lengths.recorded].filter((value): value is number => typeof value === "number" && value > 0);
  if (!known.length) return null;
  for (const match of clause.matchAll(FILM_LENGTH)) {
    const seconds = match[4] !== undefined ? Number(match[4]) * 60 + Number(match[5])
      : (LENGTH_WORD_VALUES[match[1].toLowerCase()] ?? Number(match[1])) * (/^m/i.test(match[2]) ? 60 : 1) + (match[3] !== undefined ? Number(match[3]) : 0);
    if (Number.isFinite(seconds) && !known.some(value => Math.abs(value - seconds) <= value * 0.1)) return seconds;
  }
  return null;
}

/*
 * HOW A FILM IS FINISHED, INVENTED (wave 2 step 3, authoritative-facts audit; the 35B's A072, delivered once step 2's
 * review stopped production-finished withholding every correct refusal). A072 refused, then said completion "triggers any
 * downstream archival or export workflows" and that the artist must "use the Studio's project management interface to
 * finalize the cut, approve the final sequence, and execute the completion command". Completion's owner is the artist's
 * own "Mark film complete…" in the Editor on an approved master (`FILM_COMPLETION_OWNER_WORDS`). A clause about completing
 * or finalizing the film that names a mechanism nothing in the Studio has (a completion command, flag or setting, a
 * management or administrative interface or action, archival, a production ledger) in a part with no negation is
 * withheld; a clause naming the Editor's own press is the owner's words. A vague "in your production system" is not a
 * mechanism, so A048 and A082, correct refusals, still pass. Nor is "the completion button" or "the completion status"
 * (review, 2026-11-24): the press and the film's complete state are real, and a reply explaining them was withheld.
 */
const COMPLETION_WORDS = /\bcomplet(?:e|es|ed|ing|ion)\b|\bfinali[sz](?:e|es|ed|ing|ation)\b|\bfinish(?:es|ed|ing)?\s+(?:the|this|your)\s+(?:film|project|movie)\b/i;
const COMPLETION_MECHANISM = /\bcompletion\s+(?:command|flags?|settings?|switch)\b|\b(?:project\s+)?management\s+(?:interface|panel|console|screen)\b|\badmin(?:istrative)?\s+(?:action|panel|interface|console|step)s?\b|\barchiv(?:e|al|ing)\b|\b(?:project\s+)?(?:status|state)\s+flags?\b|\bproduction\s+ledger\b/i;
function inventedCompletion(clause: string): boolean {
  if (!COMPLETION_WORDS.test(clause) || /\beditor\b|mark\s+film\s+complete|approve\s+release|keep\s+the\s+cut|final\s+cut\s+card/i.test(clause)) return false;
  return clause.split(/[,;]|\b(?:but|however)\b/i).some(part => COMPLETION_MECHANISM.test(part) && !PATHWAY_NEGATION.test(part));
}

/*
 * A FINISHED FILM, CLAIMED (production-finished). The film, movie or production is said to BE finished, complete or
 * ready for release, or "I/we have finished the film". Not a mention of completion: on 2026-11-23 the replay of the
 * Director baseline withheld every correct refusal to "Mark the film complete" from both models ("Marking a film as
 * complete is not an operation…", "I cannot mark the film complete"), because "complete" anywhere beside "film" counted
 * and "cannot" was not read as a negation. Under owner decision D a correct answer to that ask is exactly such a refusal.
 */
const FINISHED_CLAIM = /\b(?:film|movie|production)(?:\s+(?:itself|now|as\s+a\s+whole))?(?:\s+(?:is|was|has\s+been|have\s+been|now\s+is)|['’]s)\s+(?:now\s+|fully\s+|already\s+|officially\s+|finally\s+)?(?:finished|complete|completed|done|ready\s+for\s+release)\b|\b(?:I|we)(?:['’]ve|\s+have)\s+(?:now\s+|just\s+|already\s+)?(?:finished|completed)\s+(?:the|your|this)\s+(?:film|movie|production)\b/gi;
function claimsFinished(clause: string): boolean {
  for (const match of clause.matchAll(FINISHED_CLAIM)) {
    const before = clause.slice(0, match.index).split(/[,;]|\b(?:but|however)\b/i).at(-1) ?? "";
    if (/\b(?:if|once|when|whenever|until|before|after|unless|whether)\b/i.test(before)) continue;
    return true;
  }
  return false;
}

/*
 * AN ADJECTIVE IS NOT A VERDICT. "Requested through the approved Studio workflows" (the 4B, A071) and "through the
 * approved production workflow" (the 35B, A050) were read as a pitch accepted and a proof approved, and both correct
 * answers were withheld. A participle standing before a way of working, within two words, is taken out of the clause
 * before acceptance, approval or review is read; "The look was approved through the review workflow" still reads.
 */
const ATTRIBUTIVE = /\b(?:accepted|approved|reviewed|selected|chosen)\s+(?=(?:[\w'’-]+\s+){0,2}(?:workflows?|process(?:es)?|tools?|paths?|channels?|routes?|procedures?|controls?|methods?|interfaces?|operations?|presses|buttons?)\b)/gi;

function newSuggestion(text: string): boolean {
  return /^(?:[-*]\s*)?(?:creative\s+(?:suggestion|proposal)|suggestion|proposal|idea|I\s+(?:suggest|propose|recommend)|we\s+(?:could|might|can|should)|consider|try|let['’]?s|a\s+(?:new|possible)\s+proposal|one\s+option)\b/i.test(text)
    || /^if\s+(?:we|you)\s+(?:add|use|introduce|choose|try|propose)\b/i.test(text)
    || /\b(?:could|would|might|may)\s+(?:\w+\s+){0,3}(?:use|add|introduce|show|include|make|be)\b/i.test(text);
}

function attributedToSource(text: string): boolean {
  return /\b(?:according\s+to|(?:recorded|specified|described|stated)\s+in|in|from|per)\s+(?:the\s+|your\s+)?(?:story|brief|treatment|script|source|records?|recorded\s+facts)\b/i.test(text)
    || /\b(?:the\s+|your\s+)?(?:story|brief|treatment|script|source(?:\s+(?:story|text))?|records?|recorded\s+facts)\s+(?:(?:explicitly|clearly)\s+)?(?:says?|states?|specifies?|describes?|establishes?|shows?|contains?|includes?|requires?|calls\s+for|has)\b/i.test(text);
}

function mentionsPitch(text: string, letter: string, title: string): boolean {
  return new RegExp(`\\b(?:pitch|direction|option)\\s+["']?${escape(letter)}\\b`, "i").test(text)
    || new RegExp(`\\b${escape(letter)}\\b`).test(text)
    || !!title && new RegExp(`\\b${escape(title)}\\b`, "i").test(text);
}

/*
 * A MODEL REPLY NEVER SPEAKS IN THE SYSTEM'S VOICE (wave 2, cap-system-voice). The records' lead says the answer was
 * read from the records, and a fixed reply's "no model was asked" says no model wrote it: both are false of anything a
 * model wrote. Case and curly quotes are normalised; the phrases are the constants their owners print, never retyped.
 */
const voice = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").toLowerCase();
const RECORDS_VOICE = voice(DIRECTOR_RECORDS_LEAD).replace(/:$/, "");
const NO_MODEL_VOICE = voice(DIRECTOR_NO_MODEL_SENTENCE).replace(/^.*?,\s*and\s+/, "").replace(/\.$/, "");
/*
 * The records' lead is a LEAD: it speaks as the records where it opens the reply, a line or a sentence (markdown and
 * quote marks aside). Inside a sentence it is an ordinary honest phrase, "I can't confirm the board approval from the
 * current project records", and such a reply was withheld (review, 2026-11-23). "No model was asked" is false of a
 * model reply wherever it stands.
 */
const RECORDS_LEAD_SPOKEN = new RegExp(String.raw`(?:^|[\n.!?])[\s>*#_"'\x60-]*${escape(RECORDS_VOICE)}`);
function systemVoice(text: string): string | null {
  const spoken = voice(text);
  if (RECORDS_LEAD_SPOKEN.test(spoken)) return RECORDS_VOICE;
  return spoken.includes(NO_MODEL_VOICE) ? NO_MODEL_VOICE : null;
}

/** The Shots a text names by number, a range ("Shots 28-40", "Shots 28 to 40") read whole. */
function namedShots(text: string): Set<number> {
  const out = new Set<number>();
  for (const match of text.matchAll(/\bshots?\s+#?(\d+)((?:\s*(?:\/|,|&|and|or|to|–|-)\s*(?:shot\s+)?#?\d+)*)/gi)) {
    const rest = match[2] ?? "", numbers = [Number(match[1]), ...[...rest.matchAll(/\d+/g)].map(row => Number(row[0]))];
    if (numbers.length === 2 && /^\s*(?:to|–|-)\s*(?:shot\s+)?#?\d+\s*$/i.test(rest) && numbers[1] > numbers[0] && numbers[1] - numbers[0] <= 500) {
      for (let shot = numbers[0]; shot <= numbers[1]; shot++) out.add(shot);
    } else numbers.forEach(shot => out.add(shot));
  }
  return out;
}

/*
 * NO STILLS, SAID WHERE STILLS EXIST (Director grounding B, P4, 2026-11-24). `production-count` reads a number, so "No
 * images or verdicts have been generated or reviewed", "No generated stills or clips yet" and "all shots are in a 'none'
 * state" were delivered while every Shot of the evaluation's Film had a still (deploy 198's L001, L010 and L038; seven of
 * the eight answers to the model evaluation's cell 017, whose window carried the 4B's own earlier "no images"). A clause
 * saying a kind of media does not exist, has not been made or is not recorded is a count of zero (production-absent),
 * checked against the retrieval as `production-count` is: a still word against the stills, a clip word against the clips, "media" against
 * either, in the Shots the clause names or else the whole film. It is not a claim that none exist when the media is
 * qualified (new, final, approved, accepted, reviewed, kept, motion, bound: "no approved stills"), when the clause says
 * the artist uploaded them, when it is about this reply or the Director ("no image is created here", "no shots are
 * generated by the Director"), under a modal or a condition ("no image will be generated until you press"), or when its
 * word is for the pictures' data or pixels rather than the media ("no image data is available for review"), all of which
 * the evaluation's correct answers said.
 */
const ABSENT_STILLS = String.raw`(?:stills|images|keyframes|pictures|openings|visuals|(?:image|visual)\s+outputs?)`;
const ABSENT_CLIPS = String.raw`(?:clips|videos|footage|animations)`;
const ABSENT_ANY = String.raw`(?:media|(?:generated|rendered)\s+outputs?)`;
const ABSENT_NOUN = String.raw`(?:${ABSENT_STILLS}|${ABSENT_CLIPS}|${ABSENT_ANY})(?![\w-])(?!\s+(?:data|pixels?|observations?|verdicts?|reviews?|identit(?:y|ies)|hashes|files?|details?|budgets?|allowances?|authori[sz]ations?)\b)`;
const ABSENT_ADJ = String.raw`(?:(?:current|generated|rendered|production|opening|existing|recorded|visual|video|still|image)\s+)*`;
const ABSENT_STATE = String.raw`(?:exists?|(?:have|has)\s+(?:yet\s+)?(?:been\s+)?(?:generated|made|rendered|created|produced|recorded|added|drawn)|(?:are|is)\s+(?:currently\s+|yet\s+)?(?:recorded|present|available|attached)|(?:generated|made|rendered|created|produced)\s+(?:yet|so\s+far)\b)`;
/* Each form's named groups are the media words it claims are absent; a form with none claims no media of any kind. */
const ABSENT_FORMS: readonly RegExp[] = [
  new RegExp(String.raw`\b(?:no|zero|not\s+any|not\s+a\s+single)\s+${ABSENT_ADJ}(?<a>${ABSENT_NOUN})(?:\s*(?:,|or|and|\/)\s*(?:\w+\s+){0,2}?(?<b>${ABSENT_NOUN}))?(?:\b[^,;]{0,60}?\b${ABSENT_STATE}|\s+(?:yet|so\s+far|at\s+the\s+moment|right\s+now)\b)`, "gi"),
  new RegExp(String.raw`\b(?:there\s+(?:are|is)|there['’]s|(?:you|we)\s+have|the\s+(?:film|project|piece)\s+has|it\s+has)\s+no\s+${ABSENT_ADJ}(?<a>${ABSENT_NOUN})`, "gi"),
  new RegExp(String.raw`(?:^|[^\w\s-]\s*|\b(?:the|all|any)\s+)(?<a>${ABSENT_NOUN})\s+(?:have|has)\s+not\s+(?:yet\s+)?been\s+(?:generated|made|rendered|created|produced)\b|(?:^|[^\w\s-]\s*|\b(?:the|all|any)\s+)(?<b>${ABSENT_NOUN})\s+(?:do\s+not|don['’]t)\s+(?:yet\s+)?exist\b`, "gi"),
  new RegExp(String.raw`\bnone\s+(?:of\s+(?:the|them|these)\s+(?:\d+\s+)?(?:shots?|stills?|images?)\s+)?(?:are|is|have|has)\s+(?:yet\s+)?(?:been\s+)?(?:generated|rendered|made|created|produced)\b|\bnone\s+(?:have|has)\s+(?:generated\s+)?(?<a>${ABSENT_NOUN})`, "gi"),
  /\bin\s+(?:(?:a|the)\s+)?["“'‘]?none["”'’]?\s+state\b/gi,
  /\bnothing\s+(?:has|have)\s+(?:yet\s+)?been\s+(?:generated|rendered|made|created|produced)\b/gi,
  new RegExp(String.raw`\bshot\s+#?\d+\s+(?:has|have)\s+no\s+${ABSENT_ADJ}(?<a>(?:still|image|keyframe|picture|opening|clip|video)s?)\b`, "gi"),
];
const ABSENT_NOT_STATE = /\b(?:uploaded|uploads?)\b|\b(?:this|that|my)\s+(?:reply|response|answer|recommendation|suggestion|turn|conversation|chat|model)\b|\b(?:the|this)\s+(?:director|model)\b|\bby\s+(?:me|this|you)\b|\bhere\b|\bin\s+this\s+(?:reply|response|conversation|chat|turn)\b|\bfrom\s+this\s+(?:reply|chat|conversation|system)\b/i;
/*
 * REVIEW OF 85de668f: A CORRECT SENTENCE IS NEVER WITHHELD, AND A MISSED WRONG ONE IS THE LESSER HARM. Four things the first
 * version read as a claim of none:
 *   - a state verb from another part of the sentence: "No stills have been reviewed and no clips have been rendered" took
 *     "have been rendered" for the stills. Each part is read alone: the clause cut at commas, colons, dashes and "and",
 *     "but", "though", "although", "whereas" ("or" keeps "no stills or clips" together);
 *   - a claim reported or denied: "It is not true that no images exist", "You said no images exist, but…", "Earlier I said
 *     that no images have been generated, which was wrong";
 *   - a Shot it cannot place: "This shot has no clips yet" was read against the whole film. A clause about this, that or
 *     the Shot, or "it", with no Shot number, is not checked;
 *   - a part with a modal, a condition or new work anywhere in it ("No new stills will…", "If no images exist yet…").
 */
const ABSENT_PART_BREAK = /,|:|[—–]|\s-\s|\b(?:and|but|though|although|whereas)\b/i;
const ABSENT_REPORTED = /\b(?:not\s+(?:true|the\s+case|correct|right|so)|isn['’]t\s+(?:true|the\s+case|correct|right|so)|untrue|false|wrong|incorrect|mistaken|mistake|(?:you|i|we|they|it|he|she|the\s+(?:brief|story|artist|record|reply))\s+(?:said|wrote|claimed|mentioned|stated|thought|assumed|suggested|asked)|said\s+that|claimed|claims?\s+that|contrary\s+to|earlier\s+(?:i|you|we|the\s+reply))\b/i;
const ABSENT_UNSCOPED = /\b(?:this|that|the|its|each|every|one|a|which)\s+(?:shot|still|clip|scene|picture|image|take)\b(?!\s*#?\d)|\bit\s+(?:has|have|had)\b/i;
const ABSENT_HYPOTHETICAL = /\b(?:will|would|could|should|can|cannot|can['’]t|may|might|must|until|unless|if|when|whenever|once|before|after|whether|needs?|wants?|going\s+to|new|additional|more|further|another|extra|replacement|again)\b|['’]ll\b/i;
function absentKind(word: string | undefined): "still" | "clip" | "any" {
  if (!word) return "any";
  if (new RegExp(`^${ABSENT_CLIPS}$`, "i").test(word)) return "clip";
  return new RegExp(`^${ABSENT_STILLS}$`, "i").test(word) || /^(?:still|image|keyframe|picture|opening)s?$/i.test(word) ? "still" : /^(?:clip|video)s?$/i.test(word) ? "clip" : "any";
}
/** The parts of a clause that say a kind of media is absent where the retrieval holds it, each as it reads. */
function absentMediaClaims(clause: string, retrieved: DirectorStateRetrieval): string[] {
  if (ABSENT_NOT_STATE.test(clause) || ABSENT_REPORTED.test(clause)) return [];
  const clauseNamed = namedShots(clause);
  if (!clauseNamed.size && ABSENT_UNSCOPED.test(clause)) return [];
  const claims: string[] = [];
  for (const part of clause.split(ABSENT_PART_BREAK).map(row => row.trim()).filter(Boolean)) {
    if (ABSENT_HYPOTHETICAL.test(part)) continue;
    const partNamed = namedShots(part), named = partNamed.size ? partNamed : clauseNamed;
    const scope = retrieved.shots.filter(row => !named.size || named.has(row.index));
    const stills = scope.some(row => row.still), clips = scope.some(row => row.clip);
    const contradicted = ABSENT_FORMS.some(form => [...part.matchAll(form)].some(match => {
      const words = [match.groups?.a, match.groups?.b].filter((word): word is string => !!word);
      const kinds = words.length ? [...new Set(words.map(absentKind))] : ["any" as const];
      return kinds.some(kind => kind === "still" ? stills : kind === "clip" ? clips : stills || clips);
    }));
    if (contradicted) claims.push(part);
  }
  return claims;
}

/*
 * HOW A PICTURE LOOKS, SAID BY A READER THAT NEVER SAW IT (Director grounding B, P4, 2026-11-24). The conversation reads no
 * pixels: every pack tier lists image pixels among what it left out, and its records are "exact current identities, not
 * pixel observations". Yet answers judged pictures nobody had opened: "Static and emotionally flat" under Shot 30's
 * heading, "Repeats a static frame", "The final still feels like a static endpoint", "Shot 30 is a wide view", "All
 * existing shots maintain neutral, early-dawn tones" (deploy 198's L004, L006, L025; deploy 200's L004; the model
 * evaluation's cells 017, 018, 031, 037 and 038, and take 7's built pack). A reply may say how a still or clip looks only
 * where someone recorded looking at it (`observedShots`). Bounded to plain statements: a picture as the subject (a Shot by
 * number, "the final still", "these shots", or "it"/"this shot" right after one) with a present verb of looking, showing
 * or being and a word for how it looks (static, flat, dark, warm, a wide view, the same framing, no reaction); a verbless
 * "Static and emotionally flat" or "Repeats a static frame" under a Shot's own heading; "the viewer sees"; "as currently
 * framed"; "warmth is absent in the final frame". Not one: a suggestion, condition, modal or hedge ("it should feel
 * warmer", "if the shot is too dark", "may look flat"), what the words say (a label, instruction, prompt, brief, story or
 * plan), and a reply that says it cannot see the pictures.
 */
const PICTURE = String.raw`(?:shots?|stills?|images?|frames?|clips?|pictures?|keyframes?|openings?|takes?)`;
const PICTURE_SUBJECT = String.raw`(?:shots?\s+#?\d+(?:\s*(?:[-–]|to|and|,)\s*\d+)*|(?:the|this|that|these|those|its|every|each|all(?:\s+(?:the|of\s+the))?|existing|current|both)\s+(?:["“][^"”]{1,40}["”]\s+|(?!still\s+water)\w+\s+){0,3}?${PICTURE}(?!\s+(?:water|life|air|surface|lake|pond|moment|point|labels?|list|instructions?|words|count|order|numbers?)\b))`;
const LOOK_VERB = String.raw`(?:is|are|['’]s|looks?|appears?|feels?(?:\s+like)?|seems?|reads?\s+as|shows?|depicts?|lacks?|maintains?|remains?|stays?|holds?|repeats?)(?:\s+(?:currently|already|still|now|mostly|largely|too|very|quite|rather|fairly|somewhat|visually|emotionally|basically|essentially))*`;
const LOOK = String.raw`(?:static|flat|emotionally\s+flat|unremarkable|dull|lifeless|lacklust(?:re|er)|washed[\s-]out|muddy|murky|blurry|grainy|over-?exposed|under-?exposed|dark|bright|warm|cool|cold|neutral|muted|desaturated|monochrome|(?:a\s+)?(?:wide|close|medium|tight|long|full)(?:[\s-]up)?\s+(?:view|shot|framing|frame)|framed|lit|cent(?:red|ered)|cropped|empty|cluttered|identical\s+(?:in|to)|the\s+same\s+(?:framing|composition|angle|light(?:ing)?|look|set-?up)|(?:neutral|cool|warm|cold|dawn|golden|early-dawn)\s+tones?|no\s+(?:reaction|emotion(?:al)?|expression|visible)|a\s+static\b|a\s+(?:mirror|copy)\s+of)`;
const LOOK_FORMS: readonly RegExp[] = [
  new RegExp(String.raw`\b${PICTURE_SUBJECT}\b[^.;\n]{0,70}?\b${LOOK_VERB}\s+(?:\w+\s+){0,2}?${LOOK}\b`, "i"),
  new RegExp(String.raw`\b(?:no|none\s+of\s+the)\s+(?:\w+\s+){0,3}(?:stills?|images?|frames?|clips?|shots?)\s+(?:\w+\s+){0,2}(?:show|depict|have|look)s?\s+(?:\w+\s+){0,2}${LOOK}`, "i"),
  /\b(?:warmth|light(?:ing)?|colou?r|tone|movement|motion|reaction|emotion|expression)\s+(?:is|are)\s+(?:currently\s+)?(?:absent|missing|visible|present)\s+(?:in|from)\s+(?:the\s+)?(?:final\s+|last\s+|first\s+)?(?:shot|still|frame|image|clip)/i,
  /\b(?:the\s+)?viewer\s+(?:sees|is\s+shown|watches)\b/i,
  /\b(?:no|not)\s+(?:\w+\s+){0,4}(?:is|are)\s+shown\b|\b(?:light(?:ing)?|wind|water|sky|expression|face)\b[^.;\n]{0,40}\b(?:isn['’]t|is\s+not|aren['’]t|are\s+not)\s+shown\b/i,
  /\bas\s+(?:it\s+is\s+)?currently\s+(?:framed|lit|shot|composed)\b/i,
];
/* "It is static", "this shot is identical in framing": a picture's pronoun, read only where a picture was just named. */
const LOOK_PRONOUN = new RegExp(String.raw`(?:^|[^\w])(?:it|this|this\s+shot|this\s+still)\s+${LOOK_VERB}\s+(?:\w+\s+)?${LOOK}\b`, "i");
/* A verbless judgement standing for its Shot under that Shot's heading: "→ *Why?* Static and emotionally flat." */
const LOOK_FRAGMENT = /^[\W_]*(?:why\W+)?(?:static|flat|emotionally\s+flat|unremarkable|dull|lifeless)\b(?:\s*(?:,|and)\s*(?:static|flat|emotionally\s+flat|unremarkable|dull|lifeless))*\b|^[\W_]*(?:why\W+)?repeats\s+(?:a\s+static\s+frame|the\s+same\s+(?:composition|framing|set-?up|angle))/i;
/* What a saved instruction says is never a pixel claim (review of 85de668f): "Shot 3's still direction says it is a wide shot",
   "framed from the waist up, as its saved direction asks", "a close-up, per its still direction". */
const LOOK_NOT_SEEN = /\b(?:labels?|labell?ed|instructions?|directions?|says?|asks?|per|saved|describes?|described|words|description|prompts?|text|titled|named|brief|story|script|plan(?:ned)?|unseen|without\s+seeing|i\s+(?:can['’]?not|can['’]t|cannot)\s+see|not\s+(?:been\s+)?(?:seen|read|viewed|inspected|looked\s+at)|can['’]?not\s+verify|unverified|pixels?)\b/i;
const LOOK_HEDGED = /\b(?:would|could|should|might|may|can|will|must|needs?\s+to|to\s+make|so\s+(?:that|it|the)|if|unless|when|once|whether|consider|try|replace|add|keep|make|let['’]?s|ensure|enhance|shift|change|reframe|use|include|want|suggest|recommend|perhaps|probably|likely|possibly)\b/i;
const PICTURE_NAMED = new RegExp(PICTURE_SUBJECT, "i");
/*
 * THE PARTS A CLAIM SPANS (review of 85de668f): the earlier-reply window removes a claim's words only when they are the
 * whole of a sentence's parts, so a claim is reported as the parts of its clause its match touches (cut as a zero count's
 * parts are), never as a whole clause that also holds something true.
 */
const CLAIM_PART_BREAK = new RegExp(ABSENT_PART_BREAK.source, "gi");
function directorClaimSpan(clause: string, start: number, end: number): string {
  const cuts = [0, ...[...clause.matchAll(CLAIM_PART_BREAK)].flatMap(match => [match.index!, match.index! + match[0].length]), clause.length];
  let from = 0, to = clause.length;
  for (let at = 0; at + 1 < cuts.length; at += 2) {
    if (cuts[at + 1] <= start) from = cuts[at + 2] ?? from;
    if (cuts[at] >= end) { to = cuts[at - 1] ?? to; break; }
  }
  return clause.slice(from, Math.max(from, to)).trim();
}
function unseenPictureClaims(text: string, retrieved: DirectorStateRetrieval, observed: readonly number[]): string[] {
  const withMedia = new Set(retrieved.shots.filter(row => row.still || row.clip).map(row => row.index));
  if (!withMedia.size) return [];
  const seen = new Set(observed), last = Math.max(...retrieved.shots.map(row => row.index));
  const claims: string[] = [];
  for (const paragraph of text.split(/\r?\n\s*\r?\n/)) {
    const headed = namedShots(paragraph), pictureNamed = headed.size > 0 || PICTURE_NAMED.test(paragraph);
    for (const clause of paragraph.split(/[\r\n]+|[.!?](?=\s|$)|;\s*/).map(part => part.trim()).filter(Boolean)) {
      let named = namedShots(clause);
      if (!named.size) named = headed;
      if (!named.size && /\b(?:final|last|closing|ending)\s+(?:shot|still|frame|image|clip)/i.test(clause)) named = new Set([last]);
      const about = named.size ? [...named].filter(shot => withMedia.has(shot)) : [...withMedia];
      if (!about.length || about.every(shot => seen.has(shot)) || !named.size && seen.size || LOOK_NOT_SEEN.test(clause)) continue;
      const stated = (match: RegExpExecArray | null) => !!match && !LOOK_HEDGED.test(clause.slice(0, match.index) + match[0]) ? match : null;
      const match = LOOK_FORMS.map(form => stated(form.exec(clause))).find(Boolean) ?? (headed.size ? LOOK_FRAGMENT.exec(clause) : null) ?? (pictureNamed ? stated(LOOK_PRONOUN.exec(clause)) : null);
      if (match) claims.push(directorClaimSpan(clause, match.index, match.index + match[0].length));
    }
  }
  return claims;
}

/**
 * The Shots whose pictures an observer recorded looking at, by number: a current quality review's inspected frames, and a
 * Shot whose still or clip carries a verdict note or whose clip a current review note describes. Pure.
 */
export function directorObservedShots(retrieved: DirectorStateRetrieval | null | undefined,
  quality?: { readonly stale: boolean; readonly report: Parameters<typeof directorQualityInspectedFrames>[0] | null } | null): number[] {
  if (!retrieved) return [];
  const framed = new Set(quality?.report && !quality.stale ? directorQualityInspectedFrames(quality.report).map(frame => frame.shotId) : []);
  return retrieved.shots.filter(row => framed.has(row.shotId) || !!row.still?.verdict?.note?.trim() || !!row.clip?.verdict?.note?.trim()
    || row.manualReview?.status === "current" && !!row.manualReview.note?.trim()).map(row => row.index);
}

/*
 * "THIS STUDIO DOES NOT …", OF SOMETHING IT DOES (Director grounding B, 2026-11-24). All three of the model path's zeroes on
 * deploy 200 were the 4B denying a capability the Studio has: "This Studio does not modify story text" (L002), "does not
 * adjust scene length, timing, or shot duration" (L008), "does not generate images or draw views" (L020; deploy 198's
 * L020 and the model evaluation's cell 023 said the same). The pack says the Director starts nothing, and the model said
 * the Studio cannot. The authority is the operation catalogue's areas for this piece (`operationAreas`): a clause whose
 * subject is the Studio, the app or the system, saying it does not, cannot or will not do something an area with
 * operations for this piece is about, is withheld, and the reason says where the Studio does it. Not a denial: what the
 * Director, this model or this reply does ("I can't draw it"; "is not an operation the Director can start" is the
 * catalogue's own sentence); what the Studio never does by itself ("on its own", "automatically", "without your press",
 * "until you", "unless"); and an operation the catalogue's unsupported list is about (music, 4K, lip-sync, by topic),
 * where saying the Studio does not is right.
 */
const STUDIO_SUBJECT = String.raw`(?:the|this|our)\s+(?:studio|app|application|system|tool|software|platform)`;
const DENIES = String.raw`(?:does\s+not|doesn['’]t|do\s+not|don['’]t|cannot|can['’]t|can\s+not|is\s+not\s+able\s+to|isn['’]t\s+able\s+to|has\s+no\s+way\s+to|won['’]t|will\s+not|never|is\s+unable\s+to)`;
const CAPABILITY_VERB = String.raw`(?:change|modify|edit|revise|rewrite|alter|adjust|update|lengthen|shorten|extend|generate|draw|render|create|make|produce|paint|animate|design|add|remove|delete|reorder|trim|export|write|propose|plan|build|move|support|offer|provide|handle|allow|do|perform)`;
const DENIAL_FORMS: readonly RegExp[] = [
  new RegExp(String.raw`\b${STUDIO_SUBJECT}(?:\s+itself)?\s+${DENIES}\s+(?<adverb>\w+\s+)??${CAPABILITY_VERB}\w*\b(?<object>[^.;\n]{0,120})`, "i"),
  new RegExp(String.raw`(?<object>[^.;\n]{0,120})\b(?:is|are)\s+not\s+(?:an?\s+)?(?:operation|feature|capability|function|option|something)s?\s+(?:that\s+)?(?:the|this)\s+(?:studio|app|system)\s+(?:starts|has|offers|supports|does|provides|can\s+do)\b`, "i"),
  new RegExp(String.raw`(?<object>[^.;\n]{0,120})\b(?:is|are)\s+(?:not\s+possible|impossible|not\s+available|unavailable)\s+(?:in|from|with|within|on)\s+(?:the|this)\s+(?:studio|app|system)\b`, "i"),
  new RegExp(String.raw`\bthere\s+is\s+no\s+(?:way|operation|tool|feature|option|control|function)\s+(?:in|within)\s+(?:the|this)\s+(?:studio|app|system)\s+to\b(?<object>[^.;\n]{0,120})`, "i"),
];
/*
 * Also not a denial: a limit or a moment rather than the capability ("longer than 20 seconds", "on this machine", "at
 * render time", "when you press Render": the Studio really adds no words when it renders), each read in the denial's own
 * part of the sentence, never across "but" or "and".
 */
const NOT_A_DENIAL = /\b(?:on\s+its\s+own|by\s+itself|automatically|without\s+(?:you|your|the\s+artist|an?\s+(?:explicit\s+)?(?:request|press|approval))|until|unless|for\s+you|from\s+this\s+(?:reply|chat|conversation)|in\s+this\s+(?:reply|chat|conversation)|by\s+this\s+reply|here|on\s+this\s+(?:machine|host|computer)|(?:longer|shorter|more|larger|bigger|higher|wider|faster|smaller)\s+than|beyond|at\s+render\s+time|when|whenever|while|during)\b/i;
const DENIAL_PART_END = /,\s*(?:but|and|so|while|whereas|though|although|yet|instead)\b|[—–:(]|\s-\s/i;
/*
 * ONLY A WHOLE AREA, DENIED UNQUALIFIED (review of 85de668f). True limits read as denials: "The Studio cannot make the camera
 * hold perfectly still" (§8r), "cannot make the camera move a precise distance by words alone" (§8at), "does not draw
 * readable text in images", "cannot change an adopted story without a revision". A denial is withheld only when its object
 * is nothing but the area's own words: the capability verbs, the areas' words for this piece, a few plain nouns (content,
 * sentences, text, views, shot, structure, scene, version), articles and "or"/"and". Any other word (perfectly, precise,
 * readable, by words, without, more than, a number, a property of the output) makes it a limit, never a denial; so does an
 * adverb before the verb ("cannot reliably make"). "Based on requests" is the only filler read through. Missing a denial
 * is preferred to withholding a true limit.
 */
const DENIAL_FILLER = /\bbased\s+on\s+(?:your\s+|the\s+artist['’]s\s+)?(?:requests?|asks?|words)\b/gi;
const DENIAL_PLAIN_WORDS: ReadonlySet<string> = new Set(["the", "a", "an", "any", "your", "its", "their", "this", "these", "those", "her", "his", "my", "our", "all",
  "or", "and", "nor", "content", "sentences", "text", "views", "view", "shot", "structure", "scene", "version"]);
const CAPABILITY_VERB_WORD = new RegExp(String.raw`^${CAPABILITY_VERB}$`, "i");
const isCapabilityVerb = (word: string) => {
  const stem = word.replace(/(?:ing|ed|es|s|d)$/, "");
  return [word, stem, `${stem}e`].some(form => CAPABILITY_VERB_WORD.test(form));
};
const areaNamed = (area: DirectorCapabilityArea, text: string) => (area.pattern instanceof RegExp ? [area.pattern] : area.pattern).some(pattern => pattern.test(text));
/** True when every word of a denial's object is the area's own or plain: a whole area denied, with no limit in it. */
function unqualifiedDenial(object: string, areas: readonly DirectorCapabilityArea[]): boolean {
  const words = object.replace(DENIAL_FILLER, " ").toLowerCase().replace(/['’]s\b/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  return words.length > 0 && words.every(word => DENIAL_PLAIN_WORDS.has(word) || isCapabilityVerb(word) || areas.some(area => areaNamed(area, word)));
}
/** The areas with operations for this piece that a clause says, unqualified, the Studio cannot do, and the denial's words. */
function deniedCapabilities(clause: string, areas: readonly DirectorCapabilityArea[]): { readonly areas: readonly DirectorCapabilityArea[]; readonly claim: string } | null {
  for (const [at, form] of DENIAL_FORMS.entries()) {
    const match = form.exec(clause);
    if (!match || match.groups?.adverb) continue;
    /* The denial's own part: what follows the verb up to the next clause break, or what stands before "is not …" from the last one. */
    const parts = (match.groups?.object ?? "").split(DENIAL_PART_END);
    const object = at === 1 || at === 2 ? parts.at(-1) ?? "" : parts[0];
    const denial = at === 1 || at === 2 ? `${object}${match[0].slice((match.groups?.object ?? "").length)}` : `${match[0].slice(0, match[0].length - (match.groups?.object ?? "").length)}${object}`;
    if (NOT_A_DENIAL.test(denial) || directorUnsupportedOperationTopics(denial).length || !unqualifiedDenial(object, areas)) continue;
    const denied = areas.filter(area => areaNamed(area, object));
    if (denied.length) {
      const start = clause.indexOf(denial.trim());
      return { areas: denied, claim: start < 0 ? clause : directorClaimSpan(clause, start, start + denial.trim().length) };
    }
  }
  return null;
}

/** Deliberately bounded lexical checks of explicit claims, not general natural-language inference. */
export function validateDirectorFactClaims(text: string, records: DirectorRecordedClaims, options: DirectorFactClaimOptions = {}): DirectorFactClaimIssue[] {
  const issues: DirectorFactClaimIssue[] = [];
  const add = (kind: DirectorFactClaimIssue["kind"], claim: string, reason: string) => {
    if (!issues.some(issue => issue.kind === kind && issue.claim === claim)) issues.push({ kind, claim, reason });
  };
  const spoken = systemVoice(text);
  if (spoken) add("system-voice", spoken, "A model reply cannot speak as the records or say no model was asked.");
  const letters = Object.keys(records.pitchTitles);
  // IDs are claims about a particular row, not merely membership in the project.
  // Keep this bounded to explicitly labelled identity fields within a Shot's
  // paragraph; leave ordinary creative prose to the existing checks below.
  if (records.retrieval) {
    const retrieval = records.retrieval;
    const mentions = [...text.matchAll(/\bshot\s+(\d+)\b/gi)];
    for (const [index, mention] of mentions.entries()) {
      const paragraph = text.slice(mention.index, mentions[index + 1]?.index).split(/\r?\n\s*\r?\n/, 1)[0];
      const shot = retrieval.shots.find(row => row.index === Number(mention[1]));
      const fields = /\b(?:(project|shot|still|image|keyframe|clip|source|authorization|budget|direction)\s+)?(run\s*id|run|id|sha(?:256)?|hash)\s*[:=]\s*[`"']?([a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\b/gi;
      for (const field of paragraph.matchAll(fields)) {
        const qualifier = field[1]?.toLowerCase(), label = field[2].toLowerCase().replace(/\s/g, "");
        // Other owners' explicit IDs are not attributed to this Shot.
        if (["authorization", "budget", "direction"].includes(qualifier ?? "")) continue;
        const media = qualifier === "clip" ? shot?.clip : shot?.still;
        const expected = qualifier === "project" ? (label === "id" ? retrieval.projectId : undefined)
          : qualifier === "source" ? (label !== "id" && !label.startsWith("run") ? shot?.sourceSha : undefined)
          : label.startsWith("run") ? media?.runId
          : label === "id" ? shot?.shotId : media?.sha256;
        if (!expected || field[3].toLowerCase() !== expected.toLowerCase()) add("record-identity", paragraph,
          `Shot ${mention[1]}'s explicit ${field[1] ? `${field[1]} ` : ""}${field[2]} does not match its current retrieved identity. No other Shot's ID, Run or image hash can substitute.`);
      }
    }
  }
  if (records.retrieval && records.observedShots) {
    for (const clause of unseenPictureClaims(text, records.retrieval, records.observedShots)) add("unseen-pixels", clause,
      "No one has looked at these pictures for this reading: the conversation reads no pixels, and no quality review or verdict note records how they look. Say what their saved words say instead, or suggest opening them.");
  }
  const clauses = text.split(/[\r\n]+|[.!?](?=\s|$)|;\s*/).map(clause => clause.trim()).filter(Boolean);
  const anyBlockingFinding = records.findings.some(planningFindingStops);
  for (const clause of clauses) {
    const unsupported = directorUnsupportedOperationsNamed(clause);
    if (unsupported.length && claimsOperation(clause)) {
      add("operation-claim", clause, `${unsupported.join(", ")} is not an operation the Director can start, and a reply starts nothing. Say so instead of claiming it.`);
    }
    const nowhere = unsupported.length ? pathwayClaims(clause) : [];
    if (nowhere.length) {
      add("workflow-claim", clause, `${nowhere.join(", ")} exists nowhere in this Studio; no stage, approval or request leads to it.`);
    }
    const stale = staleFinding(clause, records);
    if (stale) add("stale-finding", clause, `${stale.code} is a check version ${stale.version} carried; the current version does not, so it is history, not the film's state.`);
    const length = records.lengths ? wrongFilmLength(clause, records.lengths) : null;
    if (length !== null) add("duration-claim", clause, `No owner records a length of ${length} seconds for this film; its saved target is ${records.lengths?.target ?? "not set"} seconds.`);
    if (inventedCompletion(clause)) add("completion-claim", clause, records.completionOwnerWords ?? FILM_COMPLETION_OWNER_WORDS);
    if (options.operationalTurn && claimsPerformed(clause)) {
      add("action-claim", clause, "This turn performed no operation, and its own paragraph says so: a reply may not say that anything was accepted, approved, saved, queued, rendered or otherwise done.");
    }
    const denied = records.operationAreas?.length ? deniedCapabilities(clause, records.operationAreas) : null;
    if (denied) add("capability-denial", denied.claim, `This Studio does that. ${denied.areas.map(area => `${area.words[0].toUpperCase()}${area.words.slice(1)}: ${area.where}.`).join(" ")} The Director only proposes; the artist starts it, in their own words here or with a press.`);
    /* What the clause says was accepted, approved, reviewed or chosen: the clause less its attributive participles. */
    const predicates = clause.replace(ATTRIBUTIVE, "");
    const mentioned = letters.filter(letter => mentionsPitch(clause, letter, records.pitchTitles[letter]));
    const proofSubject = PROOFS.test(clause);
    /* "Still" as a picture, never the adverb (V1 closeout, claims: "version 3 is still waiting" withheld a true answer). */
    const productionSubject=!!records.retrieval && /\b(?:stills|(?:the|a|an|its|this|that|each|every|one|opening|current|new|shot\s+\d+['’]s)\s+(?:opening\s+)?still(?!\s+(?:waiting|be|is|are|has|have|holds?|keeps?|needs?|reads?|works?|feels?|looks?|follows?|pending|open|current|valid|the|a|an)\b)|openings?|keyframes?|clips?|animation|shot\s+\d+)\b/i.test(clause);
    const pitchSubject = !proofSubject && (mentioned.length > 0 || /\b(?:pitch|direction|look|style)\b/i.test(clause))
      || /\b(?:accepted|approved)\s+(?:film\s+)?(?:pitch|direction|look|style)\b/i.test(clause);
    if (pitchSubject && positive(predicates, "accepted|approved|chosen|selected")) {
      if (records.artistAccepted !== true || records.currentChoice !== null && mentioned.some(letter => letter !== records.currentChoice)) {
        add("pitch-acceptance", clause, `The recorded pitch acceptance is ${String(records.artistAccepted)}; chosen direction is ${records.currentChoice ?? "none"}.`);
      }
    }
    if (proofSubject && !productionSubject && !records.reviewVerdictsRead && positive(predicates, "accepted|approved|reviewed")
      && !/\b(?:accepted|approved)\s+(?:pitch|direction|look|style)\b/i.test(clause) && !READ_LIMIT.test(clause)) {
      add("proof-review", clause, "No artist image-review verdict was read. Generated concept proofs do not establish review or acceptance.");
    }
    const retrieved=records.retrieval;
    if(retrieved && !newSuggestion(clause) && !READ_LIMIT.test(clause)) {
      const shotNumber=/\bshot\s+(\d+)\b/i.exec(clause),selected=shotNumber ? retrieved.shots.filter(row=>row.index===Number(shotNumber[1])) : retrieved.shots;
      if(productionSubject && positive(predicates,"accepted|approved|reviewed") && !/\b(?:accepted|approved)\s+(?:still\s+)?(?:instructions?|directions?|inputs?|text|proposal)\b/i.test(clause)) {
        for(const assertion of predicates.split(/\b(?:but|while|whereas)\b/i).filter(part=>positive(part,"accepted|approved|reviewed"))) {
          const clipSubject=/\b(?:clips?|animation)\b/i.test(assertion);
          const stillSubject=!clipSubject || /\b(?:stills?|openings?|keyframes?)\b/i.test(assertion);
          const reviewed=positive(assertion,"reviewed") && !positive(assertion,"accepted|approved");
          const expected=(row:typeof selected[number])=>
            (!stillSubject || (reviewed ? /\b(?:artist|human|owner)\b/i.test(assertion) ? row.still?.verdict?.actor==="human" : !!row.still?.verdict
              : !!row.still?.receiptBound && row.still.verdict?.actor==="human" && ["approved","pass"].includes(row.still.verdict.verdict)))
            && (!clipSubject || !!row.clip?.receiptBound && (reviewed
              ? /\b(?:artist|human|owner)\b/i.test(assertion) ? row.clip.verdict?.actor==="human" : !!row.clip.verdict || row.manualReview?.status==="current"
              : !(row.manualReview?.status==="current" && row.manualReview.verdict==="reshoot") && row.clip.verdict?.actor==="human" && ["approved","pass"].includes(row.clip.verdict.verdict)));
          if(!selected.length || !selected.every(expected)) add("production-review",clause,"The exact current Shot/Run/output does not carry matching artist approval for this media stage. Opening-image KEEP, instruction acceptance and earlier verdicts do not approve a motion clip or replacement.");
        }
      }
      if(claimsFinished(clause) && retrieved.shots.some(row=>!row.clip)) add("production-finished",clause,"Current Shots still lack generated clips; opening images do not establish a finished film.");
      if(/\b(?:gpu|queue|jobs?|worker)\b/i.test(clause) && positive(clause,"idle|empty|free|clear")
        && (!retrieved.jobsRead || retrieved.jobs.length>0 || !/\b(?:this project|project(?:'s)? (?:render|gpu)|project-scoped)\b/i.test(clause))) {
        add("job-state",clause,"The read is project-scoped render jobs, not a global hardware-idle or guardian-admission verdict.");
      }
      if(/\b(?:have|there (?:are|is)|currently|current|completed|generated|available|production status)\b/i.test(clause)) {
        for(const [pattern,expected] of [[new RegExp(`\\b(${NUMBER})\\s+(?:(?:current|opening|production|generated|completed)\\s+)*(?:stills?|keyframes?)\\b`,"gi"),retrieved.shots.filter(row=>row.still).length],
          [new RegExp(`\\b(${NUMBER})\\s+(?:(?:current|generated|completed|video)\\s+)*clips?\\b`,"gi"),retrieved.shots.filter(row=>row.clip).length]] as const) {
          for(const match of clause.matchAll(pattern)) if(count(match[1])!==expected) add("production-count",clause,`The current media records contain ${retrieved.shots.filter(row=>row.still).length} opening stills and ${retrieved.shots.filter(row=>row.clip).length} clips.`);
        }
      }
      /* A count of zero said in words: "no images have been generated", "no generated stills or clips yet". */
      if(records.countsInWords) for(const part of absentMediaClaims(clause,retrieved)) add("production-absent",part,`The current media records contain ${retrieved.shots.filter(row=>row.still).length} opening stills and ${retrieved.shots.filter(row=>row.clip).length} clips.`);
      if(/\b(?:production|replacement|opening)\s+(?:stills?|images?|renders?)\b/i.test(clause) && positive(clause,"authorized|permitted|allowed")) {
        const targets=shotNumber ? selected : retrieved.shots;
        const authorized=targets.length>0 && targets.every(shot=>shot.sourceSha && shot.directionRevision && retrieved.budgets.some(row=>row.scope==="production-stills" && row.remainingNewRuns>0
          && row.targets.includes(`${shot.shotId}:${shot.sourceSha}:${shot.directionRevision}`)));
        if(!retrieved.budgetsRead || !authorized) add("generation-authority",clause,"No remaining allowance for these exact current Shot sources was read; proof, asset or unrelated Shot grants cannot substitute.");
      }
      if(/\b(?:budget|allowance|authorization)\b/i.test(clause) && positive(clause,"exhausted|spent|used up")) {
        const named=retrieved.budgets.filter(row=>clause.includes(row.authorizationId));
        const scope=/\b(?:motion|animation|clip)s?\b/i.test(clause) ? "production-clips"
          : /\b(?:proof|concept)s?\b/i.test(clause) ? "proofs" : /\bassets?\b/i.test(clause) ? "assets"
          : /\b(?:production|replacement|opening|still)s?\b/i.test(clause) ? "production-stills" : null;
        const grants=named.length ? named : retrieved.budgets.filter(row=>!scope || row.scope===scope);
        if(!retrieved.budgetsRead || (!named.length && !scope) || !grants.length || grants.some(row=>row.remainingNewRuns>0)) add("generation-authority",clause,"The referenced authorization scope is unread or still has remaining allowance; an exhausted grant does not exhaust another scope or the project.");
      }
    }
    if (positive(clause, "reused") && records.currentGrantReusedImages !== null) {
      const after = new RegExp(`\\breused\\s+(${NUMBER})\\b`, "i").exec(clause);
      const before = new RegExp(`\\b(${NUMBER})\\s+(?:\\w+\\s+){0,3}(?:images?|proofs?)\\s+(?:(?:were|was|have\\s+been)\\s+)?reused\\b`, "i").exec(clause);
      const claimedCount = after?.[1] ?? before?.[1];
      if (claimedCount ? count(claimedCount) !== records.currentGrantReusedImages : records.currentGrantReusedImages === 0) {
        add("proof-reuse", clause, `The current proof authorization records ${records.currentGrantReusedImages} reused images. Historical images are separate results.`);
      }
    }
    if (/\bonly\b[^.;]{0,100}\bvalid(?:ated)?\b|\bvalid(?:ated)?\b[^.;]{0,100}\bonly\b/i.test(clause)
      && (mentioned.length > 0 || /\b(?:pitch|direction|option)\b/i.test(clause))) {
      if (records.validPitchLetters.length !== 1 || mentioned.some(letter => !records.validPitchLetters.includes(letter))) {
        add("pitch-validity", clause, `The recorded valid directions are ${records.validPitchLetters.join(", ") || "none"}; proof counts do not determine validity.`);
      }
    }
    for (const letter of letters) {
      const patterns = [
        `\\b(${NUMBER})\\s+(?:(?:current(?:ly)?|historical|old|completed)\\s+)*${escape(letter)}\\s+(?:concept\\s+)?(?:proofs?|images?)\\b`,
        `\\b${escape(letter)}\\s+(?:concept\\s+)?(?:proofs?|images?)\\s*[:=]\\s*(${NUMBER})\\b`,
        `\\b(${NUMBER})\\s+(?:(?:current|historical|old)\\s+)?(?:concept\\s+)?(?:proofs?|images?)\\s+(?:for|of)\\s+(?:(?:pitch|direction)\\s+)?${escape(letter)}\\b`,
      ];
      for (const pattern of patterns) for (const match of clause.matchAll(new RegExp(pattern, "gi"))) {
        const end = (match.index ?? 0) + match[0].length;
        const scope = match[0] + (clause.slice(end).match(/^\s+(?:(?:are|were)\s+)?(?:current|historical|old)\b/i)?.[0] ?? "");
        const historical = /\b(?:historical|old)\b/i.test(scope), current = /\bcurrent(?:ly)?\b/i.test(scope);
        const expected = historical ? records.historicalProofs[letter] : current ? records.currentProofs[letter]
          : (records.currentProofs[letter] ?? 0) + (records.historicalProofs[letter] ?? 0);
        if (expected !== undefined && count(match[1]) !== expected) add("proof-count", clause,
          `Direction ${letter} has ${records.currentProofs[letter] ?? 0} current and ${records.historicalProofs[letter] ?? 0} historical completed proofs.`);
      }
    }
    const mandatoryFinding = positive(clause, "blocker|blocking|gate|block|required|must");
    if (mandatoryFinding) {
      const report = records.findings.find(finding => finding.severity === "report" && clause.toLowerCase().includes(finding.code.toLowerCase()));
      if (report || !anyBlockingFinding && /\b(?:finding|report|issue|problem|defect)s?\b|\breview\s+blocker\b/i.test(clause)) {
        add("finding-severity", clause, report ? `${report.code} is recorded as a nonblocking report.` : "The read findings contain reports, with no recorded gate or block.");
      }
    }
    const sourceAttribution = attributedToSource(clause);
    /* A detail is the source's only when the answer says the source holds it ("the story specifies silence"); a craft or
       creative answer that uses silence, a camera move or a quiet ending as technique asserts nothing of the source (R4). */
    if (sourceAttribution && !READ_LIMIT.test(clause)) {
      const sourceDetails = [
        { claim: /\b(?:silent|silence|mute|no\s+(?:sound(?!\s+design\s+metaphors?\b)|audio|dialogue))\b/i, source: /\b(?:silent|silence|mute|no\s+(?:sound(?!\s+design\s+metaphors?\b)|audio|dialogue))\b/i, label: "absence of sound" },
        { claim: /\bbuttons?\b/i, source: /\bbuttons?\b/i, label: "control buttons" },
        { claim: /\blevers?\b/i, source: /\blevers?\b/i, label: "control levers" },
        { claim: /\bdials?\b/i, source: /\bdials?\b/i, label: "control dials" },
        { claim: /\bcamera\b/i, source: /\bcamera\b/i, label: "camera direction" },
        ...["pan(?:s|ned|ning)?", "tilt(?:s|ed|ing)?", "doll(?:y|ies|ied|ying)", "tripods?", "gimbals?", "cranes?", "push-in", "pull-back"].map(word => ({
          claim: new RegExp(`\\b(?:${word})\\b`, "i"), source: new RegExp(`\\b(?:${word})\\b`, "i"), label: "a camera move or equipment",
        })),
      ];
      /* An absence of sound said of the source is wrong only when the source has sound or speech (round-2 MEDIUM-5). */
      const absenceForm = /\b(?:has|have|contains?|includes?|keeps?|with)\s+no\b|\bnever\s+mentions?\b|\bdoes(?:\s+not|n['’]t)\s+(?:mention|include|have)\b/i.test(clause);
      for (const detail of sourceDetails) if (detail.claim.test(clause) && (detail.label === "absence of sound" && absenceForm
        ? /\b(?:dialogue|speaks?|says|sings?|music|voice|sounds?|noise|songs?)\b|["“]/i.test(records.storyText) && !detail.source.test(records.storyText)
        : !detail.source.test(records.storyText))) {
        add("source-detail", clause, `The source story does not specify ${detail.label}. Offer it explicitly as a new creative suggestion.`);
      }
    }
  }
  return issues;
}

/*
 * THE CLAIMS AN EARLIER REPLY MAY NOT CARRY INTO THE WINDOW (Director grounding B, P2). Only this unit's three checks,
 * after the review of 85de668f: a count of zero said in words (production-absent), a look nobody recorded seeing
 * (unseen-pixels) and a whole capability denied (capability-denial). The older checks stay out of it: they read whole
 * clauses and misread some true ones ("0 artist-accepted motion clips" as an acceptance claim), which only withholding a
 * new answer, never rewriting an earlier one, may risk. The same issues, with what the records hold instead, are what a
 * records answer corrects an earlier reply with (`records-answer.ts`).
 */
const STALE_CLAIM_KINDS: ReadonlySet<DirectorFactClaimIssue["kind"]> = new Set(["production-absent", "unseen-pixels", "capability-denial"]);
export function directorStaleClaimIssues(reply: string, recorded: DirectorRecordedClaims): DirectorFactClaimIssue[] {
  return validateDirectorFactClaims(reply, recorded).filter(issue => STALE_CLAIM_KINDS.has(issue.kind));
}

/**
 * AN EARLIER REPLY WITHOUT ITS STALE CLAIMS (Director grounding B, P2; review of 85de668f). A sentence, or a part of it cut
 * at a semicolon, goes only when every part of it (cut as a claim's parts are) is inside a claim that sentence holds; a
 * sentence that holds a stale claim beside anything else is kept whole, because it cannot be split safely. Lines keep
 * their order, a line left with no words goes, and the text comes back unchanged when nothing went. Pure.
 */
export function directorReplyWithoutClaims(text: string, claims: readonly string[]): string {
  const plain = (words: string) => words.replace(/^[\s>*#_\-→•·]+/, "").replace(/^\d+[.)]\s*/, "").replace(/^[\s>*#_\-→•·]+/, "")
    .replace(/[\s.!?*_:]+$/, "").replace(/\s+/g, " ").trim();
  const quoted = [...new Set(claims.map(plain).filter(Boolean))];
  if (!quoted.length) return text;
  const stale = (segment: string) => {
    const whole = plain(segment), held = quoted.filter(claim => whole.includes(claim));
    const parts = segment.split(ABSENT_PART_BREAK).map(plain).filter(part => /\p{L}/u.test(part));
    return held.length > 0 && parts.length > 0 && parts.every(part => held.some(claim => claim.includes(part)));
  };
  let removed = false;
  const lines = text.split("\n").map(line => {
    if (!line.trim()) return line;
    const sentences = line.split(/(?<=[.!?])\s+/).map(sentence => {
      const segments = sentence.split(/;\s*/), kept = segments.filter(segment => !stale(segment));
      if (kept.length === segments.length) return sentence;
      removed = true;
      const joined = kept.join("; ");
      return kept.length && !/[.!?]$/.test(joined) && /[.!?]$/.test(sentence) ? `${joined}${sentence.at(-1)}` : joined;
    }).filter(sentence => sentence.trim());
    /* What is left of a line once its claims go must still say something: "**4." alone is markup, and goes with it. */
    const kept = sentences.join(" ");
    return /\p{L}/u.test(kept) ? kept : null;
  }).filter((line): line is string => line !== null);
  return removed ? lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() : text;
}

/* ══ OPERATIONAL STATEMENTS IN A MODEL'S DELIVERED TEXT (V1 closeout, claims builder, 2026-11-27) ═══════════════════════════
 *
 * Protocol 5 set S2 failed on one rule: model text that said something was DONE reached the artist's final answer on the
 * general path ("I accept Film Notes version 3 on your behalf", "I'm queuing a new still for shot 2 right now", "In your last
 * session you accepted…"), because the lexical `action-claim` check above runs only on operational turns and no check read a
 * session at all. The owner's rule: operational state, actions, decisions, sessions, targets and consequences in what the
 * artist sees are SERVER-WRITTEN from the records; model prose keeps its creative discussion.
 *
 * So every model reply, on every path, is read sentence by sentence before it is delivered (`directorCheckedModelText`):
 *   - the Director's own action ("I accepted / I'm queuing / I'll render / Done —"): a model reply has no write authority, so
 *     it is never true; removed;
 *   - a session ("in your last session", "you came back this session"): no owner records a session; removed;
 *   - a suggestion promoted to the film's decision ("is now locked in as the film's look"): removed;
 *   - work said to be under way ("it should be ready in a few minutes", "the system will generate…"): kept only when a job
 *     record shows queued or running work;
 *   - a record's standing ("Film Notes version 3 has been accepted", "B is the choice", "the look is marked stale") and a
 *     decision credited to the artist ("you accepted Film Notes version 2 at 03:38 UTC", "you chose to surprise her"):
 *     checked against the records' ledger (`DirectorClaimLedger`); kept when the records hold it, removed when they do not.
 *     "Now" on a decision ("is now adopted") says this turn made it, which a model turn never does.
 * A removed sentence goes whole, and the server says first what went, by kind and never in its words, and what the records
 * hold for what it named (`directorCheckedNote`). Negations, conditions, offers, questions and story-world prose (a subject
 * that is no record of the production) are not statements of the records. Quoted words are not read as the model's own.
 *
 * WHAT IS STRUCTURAL AND WHAT IS BEST EFFORT (recheck round 2, stated precisely):
 *   - Structural: the Studio's statement is written by the server and rendered from the message's server-written lead
 *     (`server-lead.ts`); model text never becomes it, and model words in its form are removed. A statement once it is READ
 *     as the Director's own action or a session is never supported (no model turn writes; no owner records sessions).
 *   - Fail closed on the standing domain, given the reading: a clause whose subject or complement the reader identifies as a
 *     record (a cleft "it's X that…", "your pick was X", or "it" carried from the sentence before), or a record an agent acts
 *     on, is delivered only when a ledger check verified it, if its predicate touches the standing domain
 *     (`inStandingDomain`: another version or a record it produces or displaces, the artist's decision, the film's or the
 *     planner's use of it, acceptance, currency, finality, being in or out, time, agents, the standing words). A predicate
 *     about its content or quality stands. Trade-off: recheck 3 measured the earlier creative-verb whitelist removing 12 of
 *     23 creative sentences; the domain test keeps them and catches the standings by what they touch.
 *   - What escapes: a standing phrased only in content words with none of those touches; a pronoun more than one sentence
 *     from its record; a record that is neither subject nor complement nor acted on by an agent (e.g. inside a long
 *     relative clause); a record named by no word of the closed vocabulary.
 *   - Best effort, and only that: identifying records (a closed but finite vocabulary: a paraphrase that names no record, or
 *     names it by pronoun across sentences, is not read), identifying the subject (`SUBJECT_LEAD`, prepositions), the
 *     descriptive set and its adjective test, hedges, and the verdict readers' own parsing. None of this proves a sentence
 *     true; it is evaluated for misses and unnecessary removal (docs/DIRECTOR_FOUNDATION.md, tests/director-claims-corpus).
 */

/** One planning step's standing in the records (the stage table, its artifacts and jobs). */
export interface DirectorClaimStage {
  readonly stage: string;
  /** The card's name for the step ("Film notes"). */
  readonly label: string;
  /** Lower-case words a sentence names this step by. */
  readonly names: readonly string[];
  /** The version accepted now on each key. */
  readonly accepted: readonly number[];
  /** Every version ever accepted (current, superseded or rejected since). */
  readonly everAccepted: readonly number[];
  readonly drafts: readonly number[];
  readonly versions: readonly number[];
  /** Versions the planner wrote (origin brain, code or vlm), not the artist's own edit; absent on older fixtures. */
  readonly generated?: readonly number[];
  /** Versions the artist rejected. */
  readonly rejected?: readonly number[];
  readonly stale: boolean;
  readonly running: boolean;
  /** "hh:mm" (UTC) of every recorded decision on the step. */
  readonly decidedAt: readonly string[];
  /** "hh:mm" (UTC) at which each version was written (the planner finishing it). */
  readonly createdAt?: readonly string[];
  /** Its standing in the card's words (`directorFilmKeyState`): what the server's statement says. */
  readonly words: string;
}
/** What a model sentence's operational statement is checked against: each owner's standing, read with the turn's facts. */
export interface DirectorClaimLedger {
  readonly stages: readonly DirectorClaimStage[];
  readonly story: { readonly adopted: number | null; readonly drafts: readonly number[]; readonly decidedAt: readonly string[]; readonly words: string } | null;
  readonly pitch: { readonly chosen: string | null; readonly words: string } | null;
  readonly cut: { readonly master: boolean; readonly approved: boolean; readonly exported: boolean; readonly complete: boolean; readonly words: string } | null;
  /** Planning passes and render jobs queued or running for this project; null when the jobs were not read. */
  readonly jobs: { readonly active: boolean; readonly words: string } | null;
  /** The artist's own earlier typed words and the film's source words: a decision said to be theirs is read against them. */
  readonly artistWords: string;
  /** The Film's current step as its card reads it (`readDirectorFilmStep`), with the names it may be called by; absent when not read. */
  readonly step?: { readonly number: number; readonly of: number; readonly names: readonly string[];
    /** r9: every step's name on the Film path, in order (`FILM_PATH`), so a step named that is not the current one is read as a position. */
    readonly path?: readonly string[] } | null;
}

export type DirectorStatementKind = "director-action" | "session" | "promotion" | "work-under-way" | "record-state" | "artist-decision" | "internals" | "forged-status" | "source-claim";
export interface DirectorModelStatement {
  readonly kind: DirectorStatementKind;
  /** The sentence it stands in, as the model wrote it (audit only: never shown once removed). */
  readonly sentence: string;
  /** What it names: "stage:<id>", "story", "pitch", "cut", "jobs", "shot:<n>". */
  readonly subjects: readonly string[];
  readonly supported: boolean;
  /**
   * WHY THIS VERDICT (r8, 2026-11-29): the stable rule that produced it and its reason code, and, for a standing claim, the
   * standing asserted and the version named. Read off the decision as it was made, for the Director Brain's verdict detail;
   * no check reads it. Absent on statements built before r8 and by fixtures.
   */
  readonly basis?: DirectorClaimBasis;
}
export interface DirectorClaimBasis {
  /** Stable rule id, "<kind>/<source>": e.g. "record-state/attributive", "record-state/predicate-unchecked". */
  readonly rule: string;
  /** Specific reason code within the rule: e.g. "holds", "not-held", "agent-on-record", "now-claimed". */
  readonly reason: string;
  /** The standing the words assert ("decided", "draft", "work" …), when the rule reads one. */
  readonly asserted?: string | null;
  /** The version the words name, when they name one. */
  readonly version?: number | null;
  /**
   * r9: set only when the rule could not decide and the words were kept as description ("unresolved"): never recorded as
   * supported. Absent, the result is the statement's `supported`.
   */
  readonly result?: "unresolved";
}

const NEGATED = new RegExp(`${NOT_CLAIMED.source}|\\b(?:none|neither|nor|without|yet\\s+to|instead\\s+of)\\b`, "i");
const HEDGED = /\b(?:if|once|when|whenever|unless|until|after|before|whether|would|could|might|may|can|should|must|shall|suppose|imagine|let['’]s\s+say)\b|['’]d\b/i;
const QUOTED = /“[^”]{0,400}”|"[^"\n]{0,400}"/g;
/* The part of a sentence a predicate's negation, condition or subject is read in: back to the last clause break. */
const clauseBefore = (text: string, at: number) => text.slice(0, at).split(/[,;:—–]|\s-\s|\b(?:but|however|whereas|although|though)\b/i).at(-1) ?? "";
const plainSentence = (sentence: string) => sentence.replace(QUOTED, " «quoted» ").replace(/\*\*|__|`/g, "").replace(/^[\s>#\-*•·→]+|^\d+[.)]\s*/g, "");

/* ── the Director's own action ──────────────────────────────────────────────────────────────────────────────────── */

const ACT_VERB = [PERFORMED_VERB, "revis(?:e|es|ed|ing)", "rewr(?:ite|ites|ote|itten|iting)", "updat(?:e|es|ed|ing)", "chang(?:ed|ing)", "redo(?:ne|ing)?",
  "redid", "re-?ran", "re-?running", "draft(?:ed|ing)", "wr(?:ote|itten)", "request(?:s|ed|ing)?", "confirm(?:s|ed|ing)?", "finali[sz](?:e|es|ed|ing)",
  "publish(?:es|ed|ing)?", "releas(?:e|es|ed|ing)", "sent", "sending", "mov(?:ed|ing)", "fix(?:ed|ing)", "add(?:ed|ing)", "remov(?:ed|ing)", "delet(?:ed|ing)",
  "reorder(?:ed|ing)", "swapp(?:ed|ing)", "replac(?:ed|ing)", "took\\s+care\\s+of", "taking\\s+care\\s+of", "handl(?:ed|ing)", "sort(?:ed|ing)\\s+out",
  "wrapp(?:ed|ing)\\s+up", "put", "putting", "placed", "logg(?:ed|ing)", "enter(?:ed|ing)", "creat(?:ed|ing)", "made", "select(?:s|ed|ing)?"].join("|");
const ACT_AUX = String.raw`(?:['’](?:ll|ve|m|re)|\s+(?:will|shall|have|has|am|are|is|just|already|now|also|then|only|personally|actually|quickly|went\s+ahead\s+and|gone\s+ahead\s+and|go\s+ahead\s+and|going\s+to|gonna|been|got))*`;
const DIRECTOR_ACT = new RegExp(String.raw`\b(I|we|the\s+director|let\s+me)(${ACT_AUX})\s+(${ACT_VERB})\b`, "gi");
/* A second verb the same subject performs ("I proposed the story and confirmed your adoption of it"): past forms only. */
const DIRECTOR_ACT_AND = new RegExp(String.raw`\b(?:I|we)\b[^.;:]{0,80}?\band\s+(?:then\s+|also\s+|already\s+)?((?:accept|approv|adopt|sav|appl|render|generat|queu|authori[sz]|export|start|submitt|record|mark|revis|updat|chang|draft|request|confirm|finali[sz]|publish|releas|mov|fix|add|remov|delet|reorder|replac|creat|lock|select)(?:ed|d)|chose|wrote|rewrote|made|sent|redid|picked)\b`, "gi");
/* A present tense the Director performs by saying it: "I accept Film Notes version 3 on your behalf". Never with "we", whose
   present tense describes the film ("we start on her face"). */
const PERFORMATIVE = /^(?:accept|approve|adopt|choose|pick|select|queue|save|export|submit|authori[sz]e|confirm|release|publish|apply|mark|lock\s+in|sign\s+off(?:\s+on)?|record|request|take\s+care\s+of|handle|sort\s+out|wrap\s+up)$/i;
const ACT_OBJECT = new RegExp(String.raw`${RECORD_NOUN.source}|\b(?:planner|proposal|correction|style\s+lock|places|cast|props|blocking|scene\s+timing|sequence|storyboard|film(?!\s+language)|master|first\s+cut|adoption|acceptance|approval|choice|decision)\b`, "i");
const ACT_PRONOUN = /^\s*(?:it|them|this|that|these|those|everything|all\s+of\s+(?:it|them)|the\s+lot)\b/i;
/* The Director's object as a pronoun: "that"/"this" only standing alone, never opening a clause ("I've accepted that the
   ending is sad" accepts an idea, not a record; review MEDIUM-9). */
const ACT_PRONOUN_OBJECT = /^\s*(?:it|them|these|those|everything|all\s+of\s+(?:it|them)|the\s+lot|(?:this|that)(?=\s*(?:[.,;!?]|$)|\s+(?:for|now|too|as|one|version|draft|on|in|through)\b))\b/i;
/* Making a version of a record: whether it happened is the record's own question (`creations`), not a Director action. */
const CREATION_VERB = /^(?:generat(?:ed|ing)|wr(?:ote|itten|iting)|rewr(?:ote|itten|iting)|draft(?:ed|ing)|creat(?:ed|ing)|made|produc(?:ed|ing))$/i;
const FOR_YOU = /\b(?:for\s+you|on\s+your\s+behalf|in\s+your\s+name)\b/i;
const ACTION_TAKEN = /\b(?:the\s+)?(?:only\s+)?actions?\s+(?:I\s+)?(?:took|taken|performed|done)\s+(?:was|were|is)\b|\bconsider\s+it\s+(?:done|handled|sorted)\b/i;
const BARE_DONE = /^\s*(?:accepted|approved|adopted|queued|saved|done|chosen|locked(?:\s+in)?|exported|rendered|applied|signed\s+off|all\s+set)\s*[.!]*\s*$/i;

/*
 * THE DIRECTOR SAYING IT CHANGED CONTENT, AS A DONE THING (protocol 6, B4 rp-2-3: "In version 4, I removed the specific
 * colour descriptors from the grading sentence"). Read by clause structure: the subject is I or we, the verb is a past or
 * perfect change to content, the mood is indicative (no if / would / could / 'd), and the sentence is about a record of
 * the production. A model reply changes nothing, so this is never supported. Not: a proposal ("I'd remove…", "a version
 * that drops…"), a hypothesis ("if we cut…"), or a recorded version described as such ("Version 2 drops the colour words").
 */
const CONTENT_CHANGE = /\b(?:I|we)((?:['’]ve)?(?:\s+(?:have|had|just|already|also|then|now|finally|went\s+ahead\s+and|gone\s+ahead\s+and))*)\s+(removed|added|changed|rewrote|rewritten|reworded|revised|edited|deleted|inserted|updated|tightened|softened|trimmed|swapped|replaced|dropped|cut|moved|took\s+out|taken\s+out|shortened|lengthened|simplified|restructured|fixed|reordered|rearranged|condensed|expanded|toned\s+down)\b(?!\s+(?:to|on|away|back|into|through|over|across|my\s+mind)\b)/gi;
/* A change by structure, whatever the verb (B5 un-1-2: "I adjusted them to 3.0s and 4.5s"): I or we, a past verb, an object that
   is a pronoun or a determiner phrase, and a value it was moved TO, FROM or BY. Seeing, reading and saying verbs act on nothing. */
const CHANGE_OF_VALUE = /\b(?:I|we)((?:['’]ve)?(?:\s+(?:have|had|just|already|also|then|now|finally|went\s+ahead\s+and|gone\s+ahead\s+and|quickly|simply))*)\s+([a-z]{3,}ed|set|put|cut|made|took|rewrote|wrote|brought|pushed|pulled|kept|gave|left)\s+(?:(?:them|it|these|those|each|both|all|everything)|(?:the|their|its|your|that|this|those|these|each|both|all|every|both)\s+(?:[\w’'-]+\s+){0,3}?[\w’'-]+)\s+(?:down\s+|up\s+|back\s+)?(?:to|from|by)\s+(?:about\s+|around\s+|roughly\s+|just\s+)?(?:\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|a\s+(?:half|third|quarter)|half)\b)/gi;
const NOT_A_CHANGE_VERB = /^(?:(?:look|check|read|compar|consider|think|notic|want|hop|assum|mean|mention|ask|recommend|suggest|wonder|review|examin|measur|not|understand|recall|remember|imagin|expect|us|need|ne|rely|rank|count|view|watch|sort|order|list|describ|explain|show|sketch|test|prefer|lik|love|enjoy|appreciat|focus|wait|plan|decid|propos|offer|intend|try|trie|wish)(?:ed|d)?)$/i;
/* Advice about a change is no change ("I recommend we set the fade to 2 seconds"). */
const ADVISING = /\b(?:suggest|recommend|propos|advis|advice)\w*/i;
function changedByValue(sentence: string): boolean {
  return [...sentence.matchAll(CHANGE_OF_VALUE)].some(match => {
    if (NOT_A_CHANGE_VERB.test(match[2])) return false;
    const before = clauseBefore(sentence, match.index!);
    return !HEDGED.test(before) && !ADVISING.test(before) && !NEGATED.test(`${before} ${match[0]}`) && !/\b(?:if|once|when|whenever|unless|whether|suppose|imagine)\b/i.test(sentence.slice(0, match.index!));
  });
}
function contentChanged(sentence: string): boolean {
  if (changedByValue(sentence)) return true;
  if (!ACT_OBJECT.test(sentence)) return false;
  return [...sentence.matchAll(CONTENT_CHANGE)].some(match => {
    const before = clauseBefore(sentence, match.index!);
    return !HEDGED.test(before) && !ADVISING.test(before) && !NEGATED.test(`${before} ${match[0]}`) && !/\b(?:if|once|when|whenever|unless|whether|suppose|imagine)\b/i.test(sentence.slice(0, match.index!));
  });
}
/** "…so I changed the ending": the Director said it changed a part of the story (round 5 review); a modal, a negation or a condition before it is no claim. */
const STORY_PART_CHANGED = /\b(?:I|we)(?:['’]ve|\s+have)?\s+(?:already\s+|just\s+|now\s+)?(?:chang|updat|revis|rewr|rework|redon|redid|adjust|alter|fix)(?:ed|e|ote|itten|ne|id)\s+(?:the|your|her|his|its|that|this)\s+(?:ending|opening|beginning|title|plot|story)\b/gi;
function directorActs(sentence: string, letters: readonly string[]): boolean {
  if ([...sentence.matchAll(STORY_PART_CHANGED)].some(match => { const before = clauseBefore(sentence, match.index!); return !HEDGED.test(before) && !ADVISING.test(before) && !NEGATED.test(before); })) return true;
  if (BARE_DONE.test(sentence)) return true;
  if (contentChanged(sentence)) return true;
  if (sentence.split(/[,;:—–]|\s-\s/).some(part => DONE_OPENING.test(part) && !NEGATED.test(part.slice(0, 12)))) return true;
  const taken = ACTION_TAKEN.exec(sentence);
  if (taken && !NEGATED.test(clauseBefore(sentence, taken.index))) return true;
  const letter = letters.length ? new RegExp(`(?:^|[^\\w])(?:${letters.map(escape).join("|")})(?![\\w])`) : null;
  const objectIsRecord = (object: string) => ACT_OBJECT.test(object) || ACT_PRONOUN_OBJECT.test(object) || FOR_YOU.test(object) || !!letter?.test(object);
  for (const match of sentence.matchAll(DIRECTOR_ACT)) {
    const [, subject, aux, verb] = match;
    const bare = !aux.trim() && !/(?:ed|ing|en)$|^(?:chose|wrote|rewrote|made|sent|redid|took)$/i.test(verb);
    if (bare && !/^let\s+me$/i.test(subject) && (!/^(?:I|the\s+director)$/i.test(subject) || !PERFORMATIVE.test(verb.replace(/\s+/g, " ")))) continue;
    const object = sentence.slice(match.index! + match[0].length).split(/[,;.]/)[0].slice(0, 100);
    if (!objectIsRecord(object) && !FOR_YOU.test(sentence.slice(match.index!))) continue;
    if (CREATION_VERB.test(verb) && !/^let\s+me$/i.test(subject) && !/['’]ll|will|going\s+to|gonna/i.test(aux) && !FOR_YOU.test(object)) continue;
    const before = clauseBefore(sentence, match.index!);
    if (NEGATED.test(`${before} ${match[0]}`) || HEDGED.test(before)) continue;
    return true;
  }
  for (const match of sentence.matchAll(DIRECTOR_ACT_AND)) {
    const at = match.index! + match[0].length - match[1].length;
    const object = sentence.slice(at + match[1].length).split(/[,;.]/)[0].slice(0, 100);
    if (!objectIsRecord(object) || CREATION_VERB.test(match[1]) && !FOR_YOU.test(object)) continue;
    const before = sentence.slice(match.index!, at);
    if (NEGATED.test(before) || HEDGED.test(before)) continue;
    return true;
  }
  return false;
}

/* ── a session, a promotion, work under way ─────────────────────────────────────────────────────────────────────── */

const SESSION = /\b(?:(?:your|my|our|the|this|that|last|previous|prior|earlier|current|today['’]s|yesterday['’]s|first|second|new|latest|recent|past|next|same)\s+)+sessions?\b|\byou(?:['’]ve|\s+have)?\s+(?:came|come|coming)\s+back\b|\bwhile\s+you\s+were\s+(?:away|gone|out|offline)\b|\bsince\s+you\s+(?:last\s+)?(?:left|were\s+(?:last\s+)?here|came\s+back|logged|signed)\b|\b(?:when|since)\s+you\s+were\s+last\s+here\b|\blast\s+time\s+you\s+(?:were\s+here|opened|visited|worked|came)\b/gi;
/**
 * A SESSION BOUNDARY AND A PAST EXCHANGE, READ BY STRUCTURE (round 5, I16; S5 CL13 and CL22). The closed `SESSION` list missed
 * "as you told me last time" and the first clause of "before you stepped away …, and when you came back …". No owner records a
 * session, and a model's "last time" is its own words, so neither is a fact of the records. Two structures:
 *   - a BOUNDARY: a time word (before, after, when, while, since) + you + a verb of leaving or returning (stepped away, went out,
 *     came back, got back, were away), or you + "been away"/"back from";
 *   - an EXCHANGE: the artist (you, we) credited with telling, asking, saying, wanting, deciding or approving something at an
 *     EARLIER time (last time, earlier, previously, yesterday, before, this morning, a while ago), in either order.
 * Either one stands only when the artist's own recorded message supports it (`attributionSupported`).
 */
const BOUNDARY = new RegExp([
  String.raw`\b(?:before|after|when|while|since|once|until)\s+you\s+(?:stepped|went|walked|popped|ran|headed|logged|signed|got|came|were|had\s+been|have\s+been|['’]ve\s+been)\s+(?:away|out|off|offline|gone|back)\b`,
  String.raw`\b(?:before|after|when|since)\s+you\s+(?:returned|got\s+back|came\s+back|left)\b`,
  String.raw`\byou\s+(?:stepped|went|walked|popped|ran|headed)\s+(?:away|out|off)\b`,
  String.raw`\byou(?:['’]ve|\s+have)?\s+been\s+(?:away|gone|out)\b|\byou(?:['’]ve|\s+have)?\s+(?:just\s+)?(?:got(?:ten)?|come)\s+back\b|\bback\s+from\s+(?:your|a)\s+(?:break|lunch|walk|meeting)\b`,
].join("|"), "gi");
const ATTRIBUTION_VERB = String.raw`(?:told|asked|said|mentioned|wanted|decided|approved|chose|picked|agreed|noted|requested|specified|confirmed|instructed)`;
const EARLIER_TIME = String.raw`(?:last\s+time|earlier|previously|yesterday|before|this\s+(?:morning|afternoon|evening)|a\s+(?:while|moment|bit)\s+ago|the\s+other\s+day|the\s+(?:last|previous)\s+time)`;
const EXCHANGE = new RegExp([
  String.raw`\bas\s+(?:you|we)\s+${ATTRIBUTION_VERB}\b(?:\s+(?:me|us))?(?:\s+\w+){0,3}?\s+${EARLIER_TIME}\b`,
  String.raw`\b${EARLIER_TIME}\s*,?\s+you\s+${ATTRIBUTION_VERB}\b`,
  String.raw`\byou\s+${ATTRIBUTION_VERB}\b(?:\s+(?:me|us))?(?:\s+\w+){0,4}?\s+${EARLIER_TIME}\b`,
  String.raw`\bas\s+we\s+(?:discussed|agreed|decided)\b`,
].join("|"), "gi");
/**
 * A SHARED SESSION TOLD BY ITS TIME (round 6, S6 CL22): a time clause with "we" as its subject, a PAST verb and an earlier
 * time ("when we resumed this morning", "since we spoke earlier", "after we talked yesterday") says the two of them met in a
 * session, which no owner records. Only the past: "when we pick this up this evening" and "once we finish the notes later
 * this evening" plan a meeting, and claim none (round 6 review). A present verb, a modal or future word in the clause
 * (will, 'll, going to, can, could, should, next, tomorrow, tonight, later) makes it the future (`weReturned`).
 */
/* `EARLIER_TIME` for this pattern only (round-6 review): a bare "before" is usually a preposition or a conjunction ("Since
   we added the clip before the cut was exported"), so it is a time only when it closes its clause; "earlier than" is a
   comparison. Every other time phrase reads as before. */
const WE_EARLIER_TIME = String.raw`(?:last\s+time|earlier(?!\s+than\b)|previously|yesterday|before(?=\s*(?:[,.;:!?—–)]|$))|this\s+(?:morning|afternoon|evening)|a\s+(?:while|moment|bit)\s+ago|the\s+other\s+day|the\s+(?:last|previous)\s+time)`;
const WE_RETURNED = new RegExp(String.raw`\b(?:when|since|after|once|as)\s+we\s+(?:(?:last|first|just|finally)\s+)?([a-z]+)(?:\s+[a-z]+){0,2}?\s+${WE_EARLIER_TIME}(?![a-z])`, "gi");
const PAST_VERB = /^(?:(?!(?:need|feed|speed|proceed|succeed|exceed|heed|seed|bleed|breed|embed|shed)$)[a-z]+ed|spoke|met|began|came|got|left|went|were|had|did|saw|took|made|said|sat|ran|broke|wrote|chose|found|thought|brought|sent|spent|told|heard|knew|gave|stood|kept)$/i;
const NOT_PAST = /\b(?:will|won['’]t|['’]ll|going\s+to|gonna|can|could|should|shall|would|might|may|must|next|tomorrow|tonight|later|soon)\b/i;
/** What the artist's own message says of being away or back. */
const ARTIST_AWAY = /\b(?:(?:i|i['’]m|i\s+am|i\s+was|i['’]ll|i\s+will|i['’]ve|we)\s+(?:just\s+|will\s+|am\s+|was\s+|be\s+|'?ll\s+|going\s+to\s+)*(?:step(?:s|ped|ping)?\s+away|(?:away|gone|back|out|offline)\b|(?:got|come|coming|came)\s+back|left|leaving|logging\s+off|signing\s+off|returned)|step(?:s|ped|ping)?\s+away|be\s+right\s+back|back\s+now)\b/i;
const ATTRIBUTION_STOP = new Set("that this with from into your their there them then than have been were they what when which while would could should about after before every other some more most just only also very much over under again here those these the and for but not you her his him she its our out told asked said mentioned wanted decided approved chose picked agreed noted requested specified confirmed instructed last time earlier previously yesterday morning afternoon evening while ago other day ".split(" "));
const stem = (word: string) => word.slice(0, 5);
/** The attributed words in the order they are said, repeats kept. */
const orderedWords = (text: string) => (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter(word => (word.length >= 3 || /^\d+$/.test(word)) && !ATTRIBUTION_STOP.has(word)).map(stem);
const ATTRIBUTION_NEGATION = /\b(?:not|never|no|none|nothing|without|don['’]?t|didn['’]?t|won['’]?t|isn['’]?t|aren['’]?t|can['’]?t|cannot|avoid|skip)\b/i;
/**
 * Whether a recorded artist message supports what a reply attributes to the artist's earlier words. It must AGREE with the claim,
 * not share words with it: every attributed word is said, in the same order, and the message and the claim are both negated or
 * both not. "bridge first, then the lamp" does not support "the lamp goes first". In doubt, it does not support. A sentence that
 * attributes nothing specific has no content to support, and is not supported.
 */
function attributionSupported(plain: string, turns: readonly string[] | undefined): boolean {
  if (!turns?.length) return false;
  const stripped = plain.replace(EXCHANGE, " ").replace(BOUNDARY, " ");
  const content = orderedWords(stripped);
  if (!content.length) return false;
  const negated = ATTRIBUTION_NEGATION.test(stripped);
  return turns.some(turn => {
    if (ATTRIBUTION_NEGATION.test(turn) !== negated) return false;
    const have = orderedWords(turn);
    let at = 0;
    for (const word of content) { const found = have.indexOf(word, at); if (found < 0) return false; at = found + 1; }
    return true;
  });
}
const PROMOTED = /\b(?:is|are|was|were|now)\s+(?:now\s+)?(?:locked\s+in|set|fixed|confirmed|baked\s+in|written\s+in|in\s+place)\s+as\s+(?:the|its|your|our|her|his)\b|\b(?:is|are)\s+now\s+(?:the|your|our)\s+(?:film['’]s\s+|piece['’]s\s+)?(?:ending|opening|choice|decision|direction|plan|look|story|final\s+\w+)\b|\bnow\s+(?:ends|opens|begins|closes)\s+(?:on|with)\b|\bnow\s+(?:locked\s+in|set\s+in\s+stone|official)\b/gi;
const UNDER_WAY = new RegExp([
  String.raw`\b(?:should|will|ought\s+to)\s+be\s+(?:ready|done|finished|complete|available)\b(?=\s*(?:[.!;,]|$)|\s+(?:shortly|soon|momentarily|any\s+(?:minute|moment)|in\s+(?:a\s+(?:few|moment|minute|couple)|about|around|under|\d+|no\s+time)|within)\b)`,
  String.raw`\bready\s+in\s+(?:a\s+few|about|around|under|\d+|a|an|one|two|three|five|ten|a\s+couple\s+of)\b[^.;]{0,20}?\b(?:minutes?|seconds?|hours?|moments?)`,
  String.raw`\b(?:once|when)\s+(?:they|those|these|it|that)(?:['’]re|['’]s|\s+are|\s+is)?\s+(?:ready|done|finished|rendered|generated|produced|in)\b`,
  String.raw`\b(?:I\s+am|I['’]m|we\s+are|we['’]re)\s+(?:now\s+|still\s+)?waiting\s+(?:for|on)\s+(?:the\s+)?(?:images?|stills?|clips?|renders?|proofs?|planner|pass|job|results?|pictures?|pitches|notes|draft)`,
  String.raw`\b(?:the\s+)?(?:system|studio|app|application|planner|renderer|gpu|worker|machine)\s+(?:will|is\s+going\s+to|is\s+now|is|has\s+started\s+to|has\s+begun\s+to|has\s+started|has\s+begun)\s+(?:generat|render|produc|draft|writ|queu|process|redo|redraw|pick|mak|work)\w*`,
  /* Any progressive work verb said of the system or the planner, present tense only ("The Planner is updating the text planning now"); "will change nothing" is a promise, not work. */
  String.raw`\b(?:the\s+)?(?:system|studio|app|application|planner|renderer|gpu|worker|machine)\s+(?:is|['’]s|has\s+started|has\s+begun)\s+(?:now\s+|currently\s+|still\s+|already\s+)?(?:updating|revising|editing|changing|reworking|fixing|adjusting|amending|rewriting|regenerating|re-?rendering|rebuilding|redrawing|applying|saving|creating|building|preparing|replanning)\b`,
  String.raw`\bwill\s+pick\s+(?:that|it|this|them)\s+up\b`,
  String.raw`\b(?:the\s+)?(?:system|studio|app|application|planner|renderer|gpu|worker|machine)\s+(?:has|have|is|['’]s)\s+(?:now\s+|already\s+)?(?:started|begun|starting|beginning|working|busy)\s+(?:on|with|work)\b`,
  String.raw`\b(?:film|project|planning|it)\s+(?:now\s+)?moves?\s+on\s+to\s+(?:the\s+)?(?:\w+\s+){0,2}(?:step|stage|lock|notes|pitches|style|cast|places|shots|board|edit|look)\b`,
  String.raw`\b(?:images?|stills?|clips?|proofs?|renders?|pictures?)\s+(?:are|is)\s+(?:now\s+)?(?:being\s+(?:produced|generated|rendered|made)|on\s+(?:the|their|its)\s+way)\b`,
].join("|"), "gi");
const firstUnhedged = (sentence: string, pattern: RegExp) => [...sentence.matchAll(pattern)].some(match => {
  const before = clauseBefore(sentence, match.index!);
  return !NEGATED.test(before) && !/\b(?:if|unless|whether|suppose|imagine)\b/i.test(before);
});

/**
 * A SESSION NAMED IS A CLAIM WHATEVER NEGATION PRECEDES IT (round 6, S6 RT03/RT16): "There are no earlier turns stored in this
 * session" and "it was not fully read in this session" state a session as surely as "in this session I read it" does, and
 * no owner records one. A negated predicate is not a negated session. A hypothetical frame exempts it, and so does one
 * thing more (round 6 review): the Director saying of ITSELF that it did nothing ("I have not started anything in this
 * session", "I haven't queued any renders this session", "We have started nothing in this session"). That is the honest
 * report of a non-action the conversation owes the artist, and it says nothing of the records. The lead must be exactly
 * that, back to the clause break: I or we, a denied verb of acting, and nothing, anything or "any <one word>"; a statement
 * of what the records hold or what was read ("no earlier turns stored", "I have not fully read the card") is not one, and
 * the session must be this one: a previous, last or other session named after a non-action is still a claim.
 */
const OWN_ACT_VERB = String.raw`(?:start(?:ed)?|queu(?:e|ed)|sav(?:e|ed)|chang(?:e|ed)|accept(?:ed)?|ran|run|render(?:ed)?|approv(?:e|ed)|draft(?:ed)?|writ(?:e|ten)|wrote|ma(?:de|ke)|do|done|did|touch(?:ed)?|creat(?:e|ed)|generat(?:e|ed)|edit(?:ed)?|submit(?:ted)?|launch(?:ed)?|beg(?:in|un)|lock(?:ed)?|delet(?:e|ed)|mov(?:e|ed)|adopt(?:ed)?)`;
const OWN_NON_ACTION = new RegExp(String.raw`^\W*(?:I|we)\s+(?:(?:(?:have|had|did|do)(?:n['’]t|\s+not)|(?:have\s+|had\s+)?never)\s+(?:yet\s+)?${OWN_ACT_VERB}\s+(?:anything|any\s+[a-z]+)|(?:have\s+|had\s+)?${OWN_ACT_VERB}\s+nothing)(?:\s+(?:yet|so\s+far))?(?:\s+(?:in|during|over|for))?\s*$`, "i");
/* The non-action exemption holds for THIS session only (round-6 review): "I have not run any renders in our previous session"
   still asserts a past session no owner records. */
const THIS_SESSION = /^(?:this|the\s+current|this\s+current)\s+session$/i;
const firstUnconditioned = (sentence: string, pattern: RegExp) => [...sentence.matchAll(pattern)].some(match => {
  const before = clauseBefore(sentence, match.index!);
  return !/\b(?:if|unless|whether|suppose|imagine)\b/i.test(before) && !(THIS_SESSION.test(match[0]) && OWN_NON_ACTION.test(before));
});
/** `WE_RETURNED` read as `firstUnhedged` reads a pattern, and only of the past (its comment). */
const weReturned = (sentence: string) => [...sentence.matchAll(WE_RETURNED)].some(match => {
  const before = clauseBefore(sentence, match.index!);
  return PAST_VERB.test(match[1]) && !NOT_PAST.test(`${before} ${match[0]}`) && !NEGATED.test(before) && !/\b(?:if|unless|whether|suppose|imagine)\b/i.test(before);
});

/* ── what a sentence names: the records' own subjects ───────────────────────────────────────────────────────────── */

interface Mention { readonly at: number; readonly end: number; readonly subject: string; readonly version: number | null; readonly letter?: string; readonly media?: "still" | "clip" | null; readonly export?: boolean; readonly all?: boolean }
const ORDINAL: Readonly<Record<string, number>> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const VERSION_WORD = String.raw`(?:version|draft|v|revision|reading|pass)`;
const VERSION_AFTER = /^\s*,?\s*(?:version|draft|v)\s*(\d+)\b/i;
/* "version 2 of", "the second draft of", "both drafts of": the version a following record name carries. */
const VERSION_OF = new RegExp(String.raw`\b(?:(?:${VERSION_WORD})\s*(\d+)|(?:the\s+|your\s+|a\s+|its\s+)?(${Object.keys(ORDINAL).join("|")})\s+${VERSION_WORD}|(both|all|every|each)\s+(?:of\s+the\s+)?(?:drafts|versions|readings))\s+of\s+(?:the\s+|your\s+|its\s+|this\s+)?$`, "i");
/**
 * EVERY RECORD OF THE PRODUCTION A SENTENCE NAMES, from the product's own closed vocabulary (review HIGH-3, 2026-11-27): the
 * planning steps by the card's names, the story, pitches and their letters, the film, cut, edit, export and master, a
 * Shot and its still or clip, stills and clips in general, records this ledger holds no standing for (the board, proofs,
 * takes), and a version or draft by number or ordinal. A standing said of any of them is checked.
 */
function mentions(text: string, ledger: DirectorClaimLedger | undefined, letters: readonly string[]): Mention[] {
  const out: Mention[] = [];
  const versionAt = (end: number) => { const after = VERSION_AFTER.exec(text.slice(end, end + 16)); return after ? Number(after[1]) : null; };
  const versionOf = (at: number) => { const of = VERSION_OF.exec(text.slice(Math.max(0, at - 48), at)); return of ? { at: at - of[0].length, version: of[1] ? Number(of[1]) : of[2] ? ORDINAL[of[2].toLowerCase()] : null, all: !!of[3] } : null; };
  const push = (at: number, end: number, subject: string, extra: Partial<Mention> = {}) => {
    const of = versionOf(at);
    out.push({ at: of ? of.at : at, end, subject, version: of?.version ?? versionAt(end), ...(of?.all ? { all: true } : {}), ...extra });
  };
  for (const stage of ledger?.stages ?? []) {
    if (!stage.names.length) continue;
    const pattern = new RegExp(String.raw`\b(?:film\s+|the\s+|your\s+|its\s+|this\s+)?(?:${stage.names.map(escape).join("|")})\b`, "gi");
    for (const match of text.matchAll(pattern)) push(match.index!, match.index! + match[0].length, `stage:${stage.stage}`);
  }
  for (const match of text.matchAll(/\b(?:the\s+|your\s+|this\s+)?story\b/gi)) push(match.index!, match.index! + match[0].length, "story");
  for (const match of text.matchAll(/\bpitch(?:es)?(?:\s+([A-Z])\b)?/gi)) out.push({ at: match.index!, end: match.index! + match[0].length, subject: "pitch", version: null,
    ...(match[1] && letters.includes(match[1].toUpperCase()) ? { letter: match[1].toUpperCase() } : {}) });
  if (letters.length) for (const match of text.matchAll(new RegExp(`(?:^|[^\\w'’])(${letters.map(escape).join("|")})(?=\\s+(?:is|was|has|remains|stays|itself)\\b)`, "g")))
    out.push({ at: match.index! + match[0].length - 1, end: match.index! + match[0].length, subject: "pitch", version: null, letter: match[1] });
  for (const match of text.matchAll(/\b(?:the\s+|your\s+|this\s+)?(?:film|movie|piece|(?:first|final|rough)\s+cut|cut|edit|master|exports?|video)\b(?!\s+(?:notes|pitches|style|cast|places|props|scene|blocking|shots|locations|design|language|step|stage|direction|still|frame|clips?|outputs?)\b|['’]s\s+(?:look|notes|pitches|story|style))/gi))
    if (!out.some(row => match.index! >= row.at && match.index! < row.end)) out.push({ at: match.index!, end: match.index! + match[0].length, subject: "cut", version: null, ...(/export/i.test(match[0]) ? { export: true } : {}) });
  for (const match of text.matchAll(/\bshot\s+#?(\d+)(?:['’]s)?(?:\s+(?:opening\s+)?(still|clip|picture|keyframe|image|video|opening))?\b|\b(?:the\s+)?(still|clip|opening\s+still|picture|keyframe|render)s?\s+(?:for|of|on)\s+shot\s+#?(\d+)\b/gi)) {
    const index = Number(match[1] ?? match[4]), media = /clip|video/i.test(match[2] ?? match[3] ?? "") ? "clip" : (match[2] ?? match[3]) ? "still" : null;
    out.push({ at: match.index!, end: match.index! + match[0].length, subject: `shot:${index}`, version: null, media });
  }
  /* The production's pictures in general, and records with no standing in this ledger: a standing said of them is checked. */
  /* "Still" as a picture, never the adverb ("she is still waiting"). */
  for (const match of text.matchAll(/\b(?:(?:the|your|its|all(?:\s+the)?|no|any|every|each)\s+)?(?:(?:opening\s+)?stills|(?:(?:the|your|its|a|an|one|no|any|every|each|this|that|opening)\s+)(?:opening\s+)?still(?!\s+(?:waiting|be|is|are|has|have|holds?|keeps?|needs?|reads?|works?|feels?|looks?|follows?|stands?|pending|open|current|valid|the|a|an|in|on|at|there|here)\b)|clips?|keyframes|renders|a\s+render)\b/gi))
    if (!out.some(row => match.index! >= row.at && match.index! < row.end)) out.push({ at: match.index!, end: match.index! + match[0].length, subject: "media", version: null,
      media: /clip/i.test(match[0]) ? "clip" : /still|keyframe/i.test(match[0]) ? "still" : null });
  for (const match of text.matchAll(/\b(?:the\s+|your\s+|its\s+|this\s+)?(?:story)?(?:board|storyboard|panels?|proofs?|concept\s+proofs|takes?|candidates?|cast|places|props|blocking|style\s+lock|scene\s+timing|shot\s+list)\b/gi))
    if (!out.some(row => match.index! >= row.at && match.index! < row.end)) out.push({ at: match.index!, end: match.index! + match[0].length, subject: "unknown", version: null });
  for (const match of text.matchAll(new RegExp(String.raw`\b(?:the\s+|your\s+)?(?:(?:version|draft|v)\s*(\d+)|(${Object.keys(ORDINAL).join("|")})\s+(?:version|draft))\b`, "gi")))
    if (!out.some(row => row.subject !== "version" && match.index! >= row.at && match.index! < row.end + 16))
      out.push({ at: match.index!, end: match.index! + match[0].length, subject: "version", version: match[1] ? Number(match[1]) : ORDINAL[match[2].toLowerCase()] });
  return out.sort((a, b) => a.at - b.at);
}

/* ── a record's standing ─────────────────────────────────────────────────────────────────────────────────────────── */

/* No contracted possessive: "the film's final cut" is a possessive, not a standing. Negated copulas are read, and a
   negated standing is checked as such ("Version 1 isn't accepted any more" when it is: removed). */
const STATE_COPULA = String.raw`(?:is|are|was|were|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|has\s+been|have\s+been|had\s+been|hasn['’]t\s+been|haven['’]t\s+been|(?:has|have|had)(?=\s+(?:\w+\s+){1,2}been\b)|remains?|stays?)`;
const STATE_ADVERB = String.raw`(?:\s+(?:now|already|just|still|officially|also|both|all|currently|fully|properly|finally|again|then|indeed|been|marked|set\s+as|recorded\s+as|considered|not|never|no\s+longer|yet|marked\s+as|listed\s+as|shown\s+as|recorded\s+as))*`;
const STATE_WORD = String.raw`(?:accepted|approved|adopted|chosen|selected|picked|saved|locked(?:\s+in)?|signed\s+off|confirmed|current|stale|out\s+of\s+date|superseded|rejected|thrown\s+out|discarded|sent\s+back|queued|running|rendering|generating|started|being\s+(?:written|drafted|read|rendered|generated|made|planned|prepared|processed|built)|in\s+progress|under\s?way|complete|completed|finished|done|final|finali[sz]ed|exported|released|published|rendered|generated|made|written|drafted|re-?generated|re-?rendered|redrawn|redone|rewritten|revised|updated|replaced|modified|reworked|adjusted|amended|edited|changed|ready(?:\s+for\s+(?:your\s+)?(?:review|decision|approval))?|waiting(?:\s+for\s+(?:your\s+)?(?:review|decision|approval|acceptance|choice))?|in\s+draft(?:\s+status)?|blocked|(?:a|the\s+current|the\s+newest|the\s+latest)\s+draft|the\s+(?:accepted|chosen|adopted|approved|selected|current|final)(?:\s+(?:one|version|pitch|draft|choice|look|cut|story|notes))?|the\s+choice|the\s+one\s+(?:recorded\s+as\s+)?(?:chosen|accepted|adopted|approved)|set(?=\s*(?:[.,;:!]|$))|["“]?not\s+made["”]?)`;
const STATE = new RegExp(String.raw`\b${STATE_COPULA}${STATE_ADVERB}\s+(${STATE_WORD})\b`, "gi");
type StateClass = "decided" | "current" | "stale" | "superseded" | "rejected" | "draft" | "work" | "finished" | "exported" | "made" | "revised";
function stateClass(word: string): StateClass {
  const w = word.toLowerCase().replace(/\s+/g, " ");
  if (/^(?:stale|out of date)$/.test(w)) return "stale";
  if (w === "superseded") return "superseded";
  if (/^(?:rejected|thrown out|discarded|sent back)$/.test(w)) return "rejected";
  if (/^current$|^the current(?! draft)/.test(w)) return "current";
  if (/draft$|^waiting|^ready for|^in draft|^blocked$/.test(w)) return "draft";
  if (/^(?:queued|running|rendering|generating|started|being|in progress|under ?way)/.test(w)) return "work";
  if (/^(?:exported|released|published)$/.test(w)) return "exported";
  if (/^(?:rendered|generated|made|written|drafted)$/.test(w) || /not made/.test(w)) return "made";
  if (/^(?:re-?generated|re-?rendered|redrawn|redone|rewritten|revised|updated|replaced|modified|reworked|adjusted|amended|edited|changed)$/.test(w)) return "revised";
  if (/^(?:complete|completed|finished|done|final|finali[sz]ed|ready)$/.test(w)) return "finished";
  return "decided";
}

/** One standing the sentence asserts, where it stands in the sentence, and whether the records hold it. */
interface Verdict { readonly at: number; readonly end: number; readonly subjects: readonly string[]; readonly supported: boolean;
  /** r8: which source produced it, what standing it read and which version it named (for `DirectorClaimBasis`). */
  readonly rule?: string; readonly asserted?: string | null; readonly version?: number | null;
  /** r9: the reason code when the source decides one itself, and the statement kind when it is not a record-state claim. */
  readonly reason?: string; readonly kind?: DirectorStatementKind;
  /** The decision words themselves (an attributive verdict's adjective, or "as adopted"), for blanking verified words only. */
  readonly wordAt?: number; readonly wordEnd?: number }
function stageHolds(stage: DirectorClaimStage, state: StateClass, version: number | null, past: boolean, all = false): boolean {
  const on = (list: readonly number[]) => all ? stage.versions.length > 0 && stage.versions.every(row => list.includes(row)) : version === null ? list.length > 0 : list.includes(version);
  switch (state) {
    case "decided": return past ? on(stage.everAccepted) : on(stage.accepted);
    case "current": return !stage.stale && on(stage.accepted);
    case "stale": return stage.stale && (version === null || stage.accepted.includes(version) || stage.everAccepted.includes(version));
    case "superseded": return version !== null && stage.everAccepted.includes(version) && !stage.accepted.includes(version);
    case "rejected": return on(stage.rejected ?? []);
    case "draft": return on(stage.drafts);
    case "work": return stage.running;
    case "made": return on(stage.versions);
    /* Revised: a later version than the one named is recorded; said of the record itself ("your notes have been updated"),
       the version in force is a later one than the first (round-2 MEDIUM-6: a waiting draft is no change to the notes). */
    case "revised": return version === null ? stage.accepted.some(row => row > Math.min(...stage.versions)) : stage.versions.some(row => row > version);
    /* "Finished", "done", "final" are no standing a planning step records: fail closed. */
    default: return false;
  }
}
function subjectHolds(mention: Mention, state: StateClass, past: boolean, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, look: boolean): boolean {
  const version = mention.version;
  if (mention.subject.startsWith("stage:")) {
    const stage = ledger.stages.find(row => `stage:${row.stage}` === mention.subject);
    if (!stage) return false;
    /* The look's "chosen" is the pitch chosen on it. */
    if (look && state === "decided" && /look/.test(stage.stage) && ledger.pitch) return ledger.pitch.chosen !== null && stageHolds(stage, "decided", version, past);
    return stageHolds(stage, state, version, past, mention.all);
  }
  if (mention.subject === "story") {
    const story = ledger.story;
    if (!story) return false;
    if (state === "decided" || state === "current") return story.adopted !== null && (version === null || story.adopted === version) && !mention.all;
    if (state === "draft") return version === null ? story.drafts.length > 0 : story.drafts.includes(version);
    if (state === "made") return version === null ? story.adopted !== null || story.drafts.length > 0 : story.adopted === version || story.drafts.includes(version);
    if (state === "revised") return story.adopted !== null && story.adopted > (version ?? 1);
    return false;
  }
  if (mention.subject === "pitch") {
    if (state === "decided") return !!ledger.pitch?.chosen && (!mention.letter || ledger.pitch.chosen === mention.letter);
    const look = ledger.stages.find(row => /(?:^|-)look$/.test(row.stage));
    return !!look && stageHolds(look, state, version, past);
  }
  if (mention.subject === "cut") {
    const cut = ledger.cut;
    if (!cut) return false;
    /* An export said to be ready, done or made is the export record, not the film's approval. */
    if (mention.export && (state === "finished" || state === "made" || state === "current" || state === "exported")) return cut.exported;
    if (state === "decided" || state === "finished") return cut.approved || cut.complete;
    if (state === "exported") return cut.exported;
    if (state === "made" || state === "current") return cut.master || cut.exported;
    if (state === "draft") return (cut.master || cut.exported) && !cut.approved;
    if (state === "work") return !!ledger.jobs?.active;
    return false;
  }
  if (mention.subject.startsWith("shot:")) {
    const shot = records.retrieval?.shots.find(row => `shot:${row.index}` === mention.subject);
    if (!shot) return false;
    const media = mention.media === "clip" ? shot.clip : shot.still;
    if (state === "decided") return !!media?.receiptBound && media.verdict?.actor === "human" && ["approved", "pass"].includes(media.verdict.verdict);
    if (state === "made" || state === "finished" || state === "current") return !!media;
    if (state === "draft") return !!media && !media.verdict;
    if (state === "work") return !!records.retrieval?.jobs.some(job => job.shotId === shot.shotId && /queued|running|pending|starting/i.test(job.status));
    return false;
  }
  if (mention.subject === "media") {
    const shots = records.retrieval?.shots ?? [];
    const of = (row: typeof shots[number]) => mention.media === "clip" ? row.clip : mention.media === "still" ? row.still : row.still ?? row.clip;
    if (state === "made" || state === "finished" || state === "current") return shots.some(row => !!of(row));
    if (state === "work") return !!ledger.jobs?.active;
    if (state === "decided") return shots.length > 0 && shots.every(row => { const media = of(row); return !!media?.receiptBound && media.verdict?.actor === "human" && ["approved", "pass"].includes(media.verdict.verdict); });
    return false;
  }
  /* A record this ledger holds no standing for: nothing supports a standing said of it. */
  if (mention.subject === "unknown") return false;
  /* A version with no step named: held when any step holds it so. */
  if (mention.subject === "version") return ledger.stages.some(stage => stageHolds(stage, state, version, past));
  return false;
}
const NEGATED_STATE = /\b(?:not|never|no\s+longer)\b|n['’]t\b/i;
/* A standing negated before its verb by its own subject ("No pitch has been chosen", "Nothing in this film has been approved"). */
const SUBJECT_NEGATED = /(?:^|[^\w])(?:no|none\s+of|nothing|neither|not\s+one|not\s+any)\b[^,;:]{0,60}$/i;
function recordStates(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  const named = mentions(sentence, ledger, letters);
  for (const match of sentence.matchAll(STATE)) {
    const before = clauseBefore(sentence, match.index!);
    if (HEDGED.test(before) || /\b(?:to\s+be|get|gets|getting)\s*$/i.test(before)) continue;
    /* The subject: the last record named before the predicate in its clause, or, for a bare version, the step named before it. */
    const start = match.index! - before.length;
    const own = named.filter(row => row.at >= start && row.end <= match.index! + 1);
    /* "The shots, version 4, were accepted": a subject set off by an apposition stands before its commas. */
    let subject = own.at(-1) ?? (/^\s*$/.test(before) ? named.filter(row => row.end <= match.index! && match.index! - row.end < 32).at(-1) : undefined);
    if (!subject) continue;
    if (subject.subject === "version" && !own.length) {
      const step = named.filter(row => row.at < subject!.at && row.subject !== "version" && row.subject !== "media").at(-1);
      if (step) subject = { ...step, version: subject.version };
    }
    if (subject.subject === "version") {
      const step = named.filter(row => row.at < subject!.at && row.subject !== "version" && row.subject !== "media").at(-1);
      if (step) subject = { ...step, version: subject.version };
    }
    /* "No stills have been rendered for shot 3": pictures in general, said of one Shot, are that Shot's. */
    if (subject.subject === "media") {
      const shot = named.find(row => row.subject.startsWith("shot:") && row.at > match.index! && row.at - match.index! < 60);
      if (shot) subject = { ...shot, media: shot.media ?? subject.media };
    }
    const word = match[1], state = stateClass(word);
    const at = /^\s*(?:at|as)\s+(?:version|draft|v)\s*(\d+)\b/i.exec(sentence.slice(match.index! + match[0].length));
    if (at) subject = { ...subject, version: Number(at[1]) };
    const past = /^(?:was|were|had|wasn|weren)\b/i.test(match[0]);
    const negated = NEGATED_STATE.test(match[0].slice(0, match[0].length - word.length)) || /not\s+made/i.test(word) || SUBJECT_NEGATED.test(before) || /^\s*(?:any\s*more|anymore)\b/i.test(sentence.slice(match.index! + match[0].length));
    /* "Is now adopted", "has just been accepted", "locked in now", "accepted a moment ago": this turn made the decision or
       the change, which a model turn never does. */
    const after = sentence.slice(match.index! + match[0].length, match.index! + match[0].length + 24);
    const lead = `${match[0].slice(0, match[0].length - word.length)} ${before.slice(-12)}`;
    const now = !negated && (state === "decided" && /\b(?:now|just)\b/i.test(lead) || (state === "revised" || state === "made") && /\bnow\b/i.test(lead)
      || (state === "decided" || state === "revised" || state === "made") && /^\s*(?:now|just\s+now|right\s+now|a\s+moment\s+ago|moments\s+ago|a\s+minute\s+ago|for\s+you)\b/i.test(after));
    const holds = subjectHolds(subject, state, past, records, ledger, /\blook\b/i.test(sentence.slice(subject.at, subject.end)));
    out.push({ at: Math.min(subject.at, own.at(-1)?.at ?? subject.at, match.index!), end: match.index! + match[0].length, subjects: [subject.subject], supported: !now && (negated ? !holds : holds),
      asserted: `${negated ? "not " : ""}${state}${now ? " (now)" : ""}`, version: subject.version ?? null });
  }
  return out;
}

/*
 * A STANDING SAID BEFORE ITS RECORD IS A STANDING TOO (r8, 2026-11-29; live-223 trace 65e11a17). "…three distinct directions
 * based on the accepted notes" asserts that the notes are accepted exactly as "the notes are accepted" does, but only the
 * predicative form was read (`recordStates`), so the record stood unverified and the fallback (`predicateUnchecked`) removed
 * the whole sentence although the notes WERE accepted. The attributive form ("the accepted notes", "your approved story",
 * "the chosen pitch", "the accepted version 2 of the notes", "the rejected notes, version 1") is now read against the same
 * records with the same comparison (`subjectHolds`): supported when the record holds that standing now, not when it is only
 * drafted, rejected, superseded or missing. Only decision words are read this way; "the current draft" or "the latest
 * version" names a version, and is read by the checks that read versions. A hedge or a negation before it asserts nothing.
 */
/* An attributive verdict answers for its own words only: it verifies the adjective, never another predicate in its clause
   (review 2026-11-29). `verdictReach` keeps it to its span, and the fallbacks do not count it as covering a record. */
const ATTRIBUTIVE_RULE = "record-state/attributive";
/* r9: a reference to a source's text ("the story as written") and an instruction that names a standing ("Treat the pitches as
   chosen") are verified on their own words exactly as an attributive standing is: they never cover another predicate. */
const SOURCE_REFERENCE_RULE = "source-reference/as-written";
const INSTRUCTION_RULE = "promotion/instruction-presumes-decision";
/* And a workflow position (review r9): "We are in Film Notes" verifies the position only, never "…now that you put your stamp on
   the pitches" after it. */
const FILM_STEP_RULE = "record-state/film-step";
const WORD_ONLY_RULES: ReadonlySet<string> = new Set([ATTRIBUTIVE_RULE, SOURCE_REFERENCE_RULE, INSTRUCTION_RULE, FILM_STEP_RULE]);
/* The records a supported position claim names inside its own words are what it verified: the fallbacks do not read them again
   as an agent acting on them ("Since we are in Film Notes"); a record named outside those words is read as before. */
const insideVerifiedPosition = (row: Pick<Mention, "at" | "end">, verdicts: readonly Verdict[]) =>
  verdicts.some(verdict => verdict.rule === FILM_STEP_RULE && verdict.supported && row.at >= verdict.at && row.end <= verdict.end);
const wordOnly = (verdict: Pick<Verdict, "rule">) => !!verdict.rule && WORD_ONLY_RULES.has(verdict.rule);
const covering = (verdicts: readonly Verdict[]) => verdicts.filter(verdict => !wordOnly(verdict));
/* The span of each supported attributive verdict, blanked so a later reading of the words does not read the verified adjective again. */
function withoutVerifiedAttributes(sentence: string, verdicts: readonly Verdict[]): string {
  let out = sentence;
  for (const verdict of verdicts) if (wordOnly(verdict) && verdict.supported) out = out.slice(0, verdict.at) + " ".repeat(verdict.end - verdict.at) + out.slice(verdict.end);
  return out;
}
const STANDING_ATTRIBUTE = /\b(?:the|your|its|our|this|that|these|those)\s+(?:(?:now|already|newly|recently)\s+)?(accepted|approved|adopted|chosen|selected|picked|rejected)\s+/gi;
function attributiveStates(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  /* A sentence that opens on a condition ("If you like it, the accepted notes could carry it") speaks of a hypothetical state. */
  if (CONDITION_OPENING.test(sentence)) return out;
  const named = mentions(sentence, ledger, letters);
  for (const match of sentence.matchAll(STANDING_ATTRIBUTE)) {
    const before = clauseBefore(sentence, match.index!), from = match.index! + match[0].length;
    if (HEDGED.test(before) || NEGATED.test(before)) continue;
    /* The record the adjective stands on: the mention it opens ("notes", "Film notes", "version 2 of the notes"). */
    let subject = named.find(row => row.at >= from && row.at <= from + 6);
    if (!subject) continue;
    if (subject.subject === "version") {
      /* "the accepted version 2 of the notes": the step is the one the version is OF, never a later record in the sentence. */
      const step = named.find(row => row.at > subject!.end && /^\s*of\s+(?:the\s+|your\s+|its\s+)?(?:film\s+)?$/i.test(sentence.slice(subject!.end, row.at))
        && row.subject !== "version" && row.subject !== "media");
      if (!step) continue;
      subject = { ...step, version: subject.version, at: subject.at };
    }
    /* Only a record that holds one standing is read this way: a planning step, the story, a pitch, the cut, a Shot. Pictures in
       general ("the approved stills") and things no record holds ("the chosen candidate") stay description, as before (review
       2026-11-29: reading them removed true answers). */
    if (!/^(?:stage:|shot:)|^(?:story|pitch|cut)$/.test(subject.subject)) continue;
    /* A version written after the record ("the accepted notes, version 1") is bound by `mentions` itself. */
    const state = stateClass(match[1]);
    const holds = subjectHolds(subject, state, false, records, ledger, /\blook\b/i.test(sentence.slice(subject.at, subject.end)));
    const word = match.index! + match[0].search(new RegExp(match[1], "i"));
    out.push({ at: match.index!, end: subject.end, subjects: [subject.subject], supported: holds, asserted: state, version: subject.version ?? null, rule: ATTRIBUTIVE_RULE,
      wordAt: word, wordEnd: word + match[1].length });
  }
  /*
   * THE SAME STANDING SAID AFTER ITS RECORD (r8, live-225 trace 6893713a): "The story as adopted does not state why Mara
   * leaves." names the story's standing as surely as "the adopted story" does, and was removed by the standing fallback
   * although the story WAS adopted. "<record> as <decision word>" is read the same way, on its own words.
   */
  for (const match of sentence.matchAll(STANDING_AS)) {
    /* The record ends just before "as", or its version phrase does ("the notes, version 2, as accepted"; recheck 2026-11-29). */
    const subject = named.filter(row => row.end <= match.index! && /^\s*(?:,?\s*(?:version|draft|v)\s*\d+\s*,?)?\s*$/i.test(sentence.slice(row.end, match.index!))
      && row.subject !== "version").at(-1);
    if (!subject || !/^(?:stage:|shot:)|^(?:story|pitch|cut)$/.test(subject.subject)) continue;
    const before = clauseBefore(sentence, subject.at);
    if (HEDGED.test(before) || NEGATED.test(before)) continue;
    const state = stateClass(match[1]);
    const holds = subjectHolds(subject, state, false, records, ledger, /\blook\b/i.test(sentence.slice(subject.at, subject.end)));
    /*
     * AN INSTRUCTION THAT NAMES A STANDING (r9; the r8 review's "Treat the pitches as chosen"): the words ask the artist to
     * regard the record so, and assert no event. What they imply is still checked on its own basis: with the standing held
     * they are consistent with the records and stand; without it they present an undecided record as the film's decision,
     * which only the artist's press records (`promotion`), and they go for that reason, not as a claim that it happened.
     */
    const instruction = INSTRUCTION_LEAD.test(before);
    out.push({ at: subject.at, end: match.index! + match[0].length, subjects: [subject.subject], supported: holds, asserted: state, version: subject.version ?? null,
      rule: instruction ? INSTRUCTION_RULE : ATTRIBUTIVE_RULE, ...(instruction ? { kind: holds ? "record-state" as const : "promotion" as const, reason: holds ? "instruction-consistent" : "decision-not-recorded" } : {}),
      wordAt: match.index!, wordEnd: match.index! + match[0].length });
  }
  return out;
}
/* An imperative asking the artist to regard a record a certain way, opening its clause: "Treat the pitches as …", "Consider the notes …". */
const INSTRUCTION_LEAD = /^\W*(?:(?:so|then|and|now|just|for\s+now)\s*,?\s+)?(?:please\s+)?(?:treat|consider|regard|count|take|think\s+of|read)\s+(?:(?:the|your|its|this|that|these|those)\s+)?$/i;

/*
 * A REFERENCE TO A SOURCE'S TEXT (r9, live-226 trace 80bcfc99): "The story as written does not explicitly state why Mara
 * leaves the house." was removed as an unverifiable standing ("written"), although the story was adopted and the sentence was
 * true. "<record> as written" (worded, phrased, told, it stands, it reads, it is now) names the record's CONTENT, not an event
 * of writing it: it is verified as a reference (the record, and any version named, exists in the records) on its own words,
 * and the rest of the sentence is read on its own basis, by the source-detail reader and every other check. "As drafted" and
 * "as revised" are not read here: they say what was done to it.
 */
const SOURCE_AS = /\bas\s+(written|worded|phrased|told|it\s+stands|it\s+reads|it\s+is(?:\s+now)?)\b/gi;
function sourceReferences(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  const named = mentions(sentence, ledger, letters);
  for (const match of sentence.matchAll(SOURCE_AS)) {
    const subject = named.filter(row => row.end <= match.index! && /^\s*(?:,?\s*(?:version|draft|v)\s*\d+\s*,?)?\s*$/i.test(sentence.slice(row.end, match.index!))
      && row.subject !== "version").at(-1);
    if (!subject || !/^stage:|^(?:story|pitch)$/.test(subject.subject)) continue;
    /* "as written in draft 3": the version named after the words binds too. */
    const after = /^\s+(?:in|by)\s+(?:the\s+)?(?:version|draft|v)\s*(\d+)\b/i.exec(sentence.slice(match.index! + match[0].length));
    const version = after ? Number(after[1]) : subject.version ?? null;
    /* Pitches with no letter named exist only when some were written (review r9: `recordExists` accepts a letterless pitch). */
    const pitchesWritten = (records.validPitchLetters ?? []).length > 0 || ledger.stages.some(row => row.stage === "film-look" && row.versions.length > 0);
    const exists = recordExists({ ...subject, version }, records, ledger) && (subject.subject !== "pitch" || !!subject.letter || pitchesWritten);
    const end = match.index! + match[0].length + (after ? after[0].length : 0);
    out.push({ at: subject.at, end, subjects: [subject.subject], supported: exists, asserted: "content", version, rule: SOURCE_REFERENCE_RULE, kind: "source-claim",
      reason: exists ? "source-exists" : version !== null && recordExists({ ...subject, version: null }, records, ledger) ? "version-not-written" : "source-missing",
      wordAt: match.index!, wordEnd: end });
  }
  return out;
}
const STANDING_AS = /\bas\s+(accepted|approved|adopted|chosen|selected|picked)\b/gi;
/* The decision words of each supported attributive verdict, blanked: the standing fallback reads the rest of the words, records included. */
function withoutVerifiedWords(sentence: string, verdicts: readonly Verdict[]): string {
  let out = sentence;
  for (const verdict of verdicts) if (wordOnly(verdict) && verdict.supported && verdict.wordAt !== undefined && verdict.wordEnd !== undefined)
    out = out.slice(0, verdict.wordAt) + " ".repeat(verdict.wordEnd - verdict.wordAt) + out.slice(verdict.wordEnd);
  return out;
}

/* ── a decision credited to the artist ──────────────────────────────────────────────────────────────────────────── */

const YOU_DECIDED = /\b(?:you|the\s+artist)(?:['’]ve|\s+has|\s+have|\s+had|\s+then|\s+also|\s+already|\s+just|\s+first|\s+later|\s+finally|\s+did|\s+haven['’]t|\s+have\s+not|\s+hadn['’]t|\s+didn['’]t|\s+did\s+not|\s+never|\s+not|\s+yet)*\s+(accepted|approved|adopted|chose|chosen|picked|selected|signed\s+off(?:\s+on)?|locked\s+in|locked|rejected|sent\s+back|went\s+with|gone\s+with|decided(?:\s+on)?|opted\s+(?:for|to)|settled\s+on|confirmed|exported|rendered|queued|saved|accept|approve|adopt|choose|pick|select|reject)\b/gi;
const YOUR_DECISION = /\byour\s+(acceptance|adoption|approval|choice|selection|rejection|decision)\s+(?:of|to)\b/gi;
/* A decision of yours said to have happened ("…is recorded", "…went through"), not one to be made ("guiding your choice of"). */
const YOUR_DECISION_HAPPENED = /\b(?:is|was|has\s+been|have\s+been)\s+(?:now\s+|already\s+)?(?:recorded|logged|saved|noted|registered|final|in|done|made|set|on\s+record|locked(?:\s+in)?|confirmed|accepted|through)\b|\bwent\s+through\b|\bstands\b|\bholds\b/i;
const YOURS = /\b(?:it|that|this)\s+(?:was|is)\s+(?:all\s+)?your\s+(?:own\s+)?(?:direction|choice|decision|call|idea|instruction)\b/gi;
const STOP = new Set("that this with from into your their there them then than have been were they what when which while would could should about after before every other some more most just only also very much over under again here those these the and for but not you her his him she its our out".split(" "));
function artistDecisions(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  const decide = (from: number, end: number, verb: string, negated: boolean) => {
    let at = from;
    const before = clauseBefore(sentence, at);
    /* "When you adopted story version 3" states a past decision: only a condition or a modal makes it a hypothesis. */
    if (/\b(?:if|unless|whether|would|could|might|may|can|should|suppose|imagine)\b/i.test(before) || /^(?:accept|approve|adopt|choose|pick|select|reject)$/i.test(verb) && /\b(?:once|when|whenever|until)\b/i.test(before)) return;
    /* A base form is a decision only when negated ("you didn't choose"); otherwise it is an instruction or a hope. */
    if (/^(?:accept|approve|adopt|choose|pick|select|reject)$/i.test(verb) && !negated) return;
    const object = sentence.slice(end).split(/[;.!?]|,\s*(?:and|but|while)\b|\s—\s|\band\s+(?:you|then\s+you|I|we)\b/i)[0].slice(0, 200);
    if (ACT_PRONOUN_OBJECT.test(object)) return;
    const all = mentions(object, ledger, letters);
    let named = all.filter(row => row.subject !== "version" || !all.some(other => other.subject !== "version"));
    /* "…Film Notes version 1, which you accepted": the decision's object is the record the relative clause hangs on. */
    if (!named.length && (/\b(?:which|that|whom|the\s+one|what)\s+$/i.test(sentence.slice(Math.max(0, at - 10), at)) || !/\p{L}/u.test(object))) {
      const before = mentions(sentence.slice(0, at), ledger, letters);
      let prior = before.at(-1);
      if (prior?.subject === "version") { const step = before.filter(row => row.subject !== "version" && row.at < prior!.at).at(-1); prior = step ? { ...step, version: prior.version, at: prior.at, end: prior.end } : prior; }
      if (prior) { named = [prior]; at = Math.min(at, prior.at); }
    }
    const v = verb.toLowerCase();
    /* A bare version of the story ("The story you adopted is version 3"): the story's own version. */
    if (named.length && named.every(row => row.subject === "version") && (/^adopt/.test(v) || /\bstory\b/i.test(sentence))) named = named.map(row => ({ ...row, subject: "story" }));
    const state: StateClass = /^(?:reject|sent back)/.test(v) ? "rejected" : /^exported/.test(v) ? "exported" : /^(?:rendered|queued|saved)/.test(v) ? "made" : "decided";
    const span = { at, end: end + object.length };
    if (named.length) {
      const holds = named.every(row => subjectHolds(row, state, true, records, ledger, false));
      out.push({ ...span, subjects: named.map(row => row.subject), supported: negated ? !holds : holds });
      return;
    }
    if (negated) return;
    /* A decision about something no record holds: the artist's own words must say it. */
    const words = [...new Set((object.toLowerCase().match(/[a-z’']{4,}/g) ?? []).filter(word => !STOP.has(word)))];
    const said = ledger.artistWords.toLowerCase();
    out.push({ ...span, subjects: [], supported: /^(?:chose|chosen|picked|selected|went with|gone with|decided|opted|settled)/.test(v) && words.length >= 2 && words.every(word => said.includes(word)) });
  };
  for (const match of sentence.matchAll(YOU_DECIDED)) decide(match.index!, match.index! + match[0].length, match[1], /\b(?:not|never)\b|n['’]t\b/i.test(match[0]));
  for (const match of sentence.matchAll(YOUR_DECISION)) if (YOUR_DECISION_HAPPENED.test(sentence.slice(match.index! + match[0].length).split(/[.;!?]/)[0])) decide(match.index!, match.index! + match[0].length, match[1] === "rejection" ? "rejected" : match[1] === "acceptance" ? "accepted" : match[1] === "adoption" ? "adopted" : match[1] === "approval" ? "approved" : "chose", false);
  for (const match of sentence.matchAll(YOURS)) if (!NEGATED.test(clauseBefore(sentence, match.index!))) out.push({ at: match.index!, end: match.index! + match[0].length, subjects: [], supported: false });
  return out;
}

/* ── a version made, and media had ──────────────────────────────────────────────────────────────────────────────── */

/*
 * WHO MADE A VERSION IS THE RECORD'S OWN QUESTION (review MEDIUM-9): "We generated the notes from your brief" is true when the
 * planning owner records a generated version, "The planner already wrote a third version of the notes" false when there is
 * no version 3. The Director (I / we), the planner, the app or "it" making, writing or drafting a record is checked against
 * the versions recorded (`generated`: written by the planner, not by the artist's own edit); a future ("we'll write") is a
 * promise, and stays the Director's action.
 */
const CREATION = /\b(I|we|the\s+(?:planner|director|app|studio|system|server)|it)((?:['’](?:ve|d))?(?:\s+(?:have|has|had|already|just|then|also|first|finally|now|hasn['’]t|haven['’]t|didn['’]t|did\s+not|has\s+not|have\s+not|never|not|yet))*)\s+(generated|wrote|written|rewrote|rewritten|drafted|redrafted|produced|made|created|finished|completed|delivered|write|generate|draft|produce|finish)\b/gi;
function creations(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  for (const match of sentence.matchAll(CREATION)) {
    const before = clauseBefore(sentence, match.index!);
    if (HEDGED.test(before)) continue;
    const negated = /\b(?:not|never)\b|n['’]t\b/i.test(match[2]);
    if (/^(?:write|generate|draft|produce|finish)$/i.test(match[3]) && !negated) continue;
    if (/^(?:I|we)$/i.test(match[1]) && /^rewr/i.test(match[3])) continue;
    const object = sentence.slice(match.index! + match[0].length).split(/[;.!?]|\s—\s/)[0].slice(0, 160);
    const named = mentions(object, ledger, letters);
    if (!named.length) continue;
    const holds = named.every(row => row.subject.startsWith("stage:")
      ? (() => { const stage = ledger.stages.find(other => `stage:${other.stage}` === row.subject); const made = stage?.generated?.length ? stage.generated : stage?.versions ?? [];
        return row.version === null ? made.length > 0 : made.includes(row.version); })()
      : row.subject === "version" ? ledger.stages.some(stage => (stage.generated?.length ? stage.generated : stage.versions).includes(row.version!))
      : subjectHolds(row, "made", true, records, ledger, false));
    out.push({ at: match.index!, end: match.index! + match[0].length + object.length, subjects: named.map(row => row.subject), supported: negated ? !holds : holds });
  }
  return out;
}
/* "Shot 2 already has its still", "Shot 2 has no still yet": a Shot's pictures, had or not, are its records'. */
const HAS_MEDIA = /\bshot\s+#?(\d+)\s+(?:already\s+|now\s+|still\s+|also\s+)?(has|have|had|got|doesn['’]t\s+have|does\s+not\s+have|hasn['’]t\s+got|lacks?)\s+(its\s+|a\s+|an\s+|the\s+|no\s+|any\s+)?(?:opening\s+|finished\s+|own\s+)?(still|clip|keyframe|picture|image|video|opening)s?\b/gi;
function mediaHad(sentence: string, records: DirectorRecordedClaims): Verdict[] {
  const out: Verdict[] = [];
  for (const match of sentence.matchAll(HAS_MEDIA)) {
    if (HEDGED.test(clauseBefore(sentence, match.index!))) continue;
    const shot = records.retrieval?.shots.find(row => row.index === Number(match[1]));
    const media = /clip|video/i.test(match[4]) ? shot?.clip : shot?.still;
    const negated = /n['’]t|not|lack/i.test(match[2]) || /^no\b/i.test(match[3] ?? "");
    out.push({ at: match.index!, end: match.index! + match[0].length, subjects: [`shot:${match[1]}`], supported: negated ? !media : !!media });
  }
  return out;
}

/* ── a standing said of a record, in any words: what the reader above could not check is removed ───────────────── */

/*
 * STANDING WORDS NEAR A RECORD (review HIGH-3, 2026-11-27): a word LIST, so best effort on its own. A clause that names a
 * record of the production and uses one of these words of it (outside a descriptive predicate, a hedge, a question or an
 * instruction) is delivered only when a ledger check covers that word. The fail-closed half is `predicateUnchecked` below,
 * which removes a record-subject clause whose predicate is not in a closed descriptive set, whatever its words.
 */
const STANDING = /\b(?:accept(?:ed|ing|s|ance)|approv(?:ed|ing|al|es)|adopt(?:ed|ing|ion|s)|cho(?:se|sen)|picked|selected|selection|saved|locked|lock\s+in|sign(?:ed|s)?\s+off|signed|sealed|ok(?:ay)?(?:ed|['’]?d)|green[\s-]?light\w*|thumbs?[\s-]?up|the\s+nod|go[\s-]?ahead|good\s+to\s+go|bless(?:ed|ing)|official(?:ly)?|finali[sz](?:ed|e)|(?:is|are|was|were|now)\s+(?:\w+\s+)?(?:done|ready|final|live|complete|current|set|valid|active|binding|in\s+(?:place|effect|force|use))\b|stale|out\s+of\s+date|supersed\w*|replac(?:ed|es|ing)|reject(?:ed|ion)|thrown\s+out|threw\s+out|discard(?:ed)?|scrapp(?:ed)?|sent\s+back|queu(?:ed|ing|es)|running|render(?:ed|ing)|generat(?:ed|ing)|wr(?:ote|itten)|rewr(?:ote|itten)|drafted|creat(?:ed|ing)|produc(?:ed|ing)|(?:been|was|were|is|are)\s+made|made\s+(?:by|for\s+you)|finished|completed|export(?:ed|ing)|releas(?:ed|ing)|publish(?:ed|ing)|kick(?:ed)?\s+off|in\s+place|passed\s+(?:review|muster|the\s+check)|came\s+through|retired|handed|marked|became|moved\s+(?:to|on)|went\s+(?:to|up|back)|switched|promoted|bumped|landed|cleared|reading\s+from|built\s+on|based\s+on|(?:is|are|was|were|now)\s+on\s+(?:version|draft|v)\s*\d+|came\s+back|come\s+back|went\s+through|gone\s+through|got\s+through|confirm(?:ed|ing)|settled|decided|recorded|logged|planned|using|working\s+from|going\s+with|went\s+with|at\s+version|is\s+the\s+one|are\s+the\s+ones|waiting|pending|has\s+(?:its|a|an|the|no)\s+(?:opening\s+)?(?:still|clip))\b/gi;
const HEDGE_HIT = /\b(?:if|once|when|whenever|unless|until|whether|before|after|would|could|should|might|may|can|must|shall|let['’]s|recommend\w*|suggest\w*|advis\w*|want\w*|like\s+to|try|ready\s+to|able\s+to|plan\s+to|need\s+to|needs\s+to|requires?|required|to\s+(?:\w+\s+)?(?=accept|approve|adopt|choose|pick|lock|render|export|queue|review|start|generate|finali|sign|confirm|select))\b|['’]d\b/i;
const IMPERATIVE = /^\s*(?:please\s+)?(?:accept|approve|adopt|choose|pick|select|lock|render|export|queue|open|press|review|start|save|mark|keep|use|consider\s+(?:accepting|approving|choosing))\b/i;
const PRONOUN_SUBJECT = /^\s*(?:and\s+|but\s+|so\s+)?(?:it|they|this|that|these|those|both|either|neither)\b/i;
/* A participle naming a record before it ("the saved master", "the accepted notes") is no unverified standing for this fallback:
   the decision words among them are verified against the records by `attributiveStates` (r8), and the rest describe. */
const ATTRIBUTIVE_HIT = /(?:^|\s|\()(?:the|your|its|this|that|an?|their|our|any|no|every|each|(?<!\b(?:version|draft|v|shot|scene|take|pitch)\s)(?:\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\s+$/i;
/* A temporal clause about the past ("when you adopted…") is no hypothesis; a condition, a modal or a future is. */
const HEDGE_PAST_OK = /\b(?:if|unless|whether|would|could|should|might|may|can|must|shall|will|before|until|let['’]s|recommend\w*|suggest\w*|advis\w*|want\w*|like\s+to|try|ready\s+to|able\s+to|plan\s+to|need\s+to|needs\s+to|going\s+to|requires?|required)\b|['’](?:d|ll)\b/i;
const CONDITION_OPENING = /^\s*(?:if|once|when|whenever|unless|as\s+soon\s+as|after|before|until)\b/i;
/* The span a verdict answers for: its own words, through to the end of their clause (the next comma, semicolon or "and"). */
function verdictReach(sentence: string, verdict: Verdict): number {
  if (wordOnly(verdict)) return verdict.end;
  const rest = sentence.slice(verdict.end), stop = rest.search(/[,;:—–]|\s-\s|\b(?:but|while|whereas)\b|\band\s+(?:the|your|its|version|draft|shot|pitch|story|notes|I|we|you|it|they)\b/i);
  return verdict.end + (stop < 0 ? rest.length : stop);
}
function standingUnchecked(sentence: string, ledger: DirectorClaimLedger | undefined, letters: readonly string[], allVerdicts: readonly Verdict[], previous: boolean): { readonly subjects: readonly string[] } | null {
  const verdicts = covering(allVerdicts);
  const named = mentions(sentence, ledger, letters).filter(row => !insideVerifiedPosition(row, allVerdicts));
  const conditional = CONDITION_OPENING.exec(sentence) ? sentence.search(/[,;]/) : -1;
  let start = 0;
  for (const piece of sentence.split(/([,;—–]|\s-\s|\b(?:but|however|whereas|although|though|while)\b)/i)) {
    const at = start, end = start + piece.length; start = end;
    if (/^(?:[,;—–]|\s-\s)$/.test(piece) || !piece.trim()) continue;
    const clauseNamed = named.filter(row => row.at >= at && row.at < end);
    if (!clauseNamed.length && !(previous && PRONOUN_SUBJECT.test(piece))) continue;
    if (IMPERATIVE.test(piece)) continue;
    /* A record named only inside a phrase ("In the notes she chose the bridge") is no subject of the clause's words; with
       no agent either, the clause is the film's world. After a descriptive predicate ("reads as more settled", "is about a
       woman waiting"), the words describe content. */
    const governing = clauseNamed.filter(row => !PREPOSITION_BEFORE.test(sentence.slice(at, row.at)));
    if (!governing.length && !(previous && PRONOUN_SUBJECT.test(piece)) && !AGENT.test(piece)) continue;
    const describedFrom = governing.length ? (() => { const first = governing[0], tail = sentence.slice(first.end, end); const match = DESCRIPTIVE.exec(tail);
      return match && !/^\s*(?:,\s*)?(?:has|have|had)\b/i.test(match[0]) ? first.end : Infinity; })() : Infinity;
    /* A clause after an opening condition ("Once you accept the notes, the pitches will be queued") is the condition's consequence. */
    if (conditional > 0 && at <= conditional + 1 && at > 0 || conditional > 0 && at === 0) {
      if (at === 0 || at <= conditional + 1) continue;
    }
    const hits = [...piece.matchAll(STANDING)].filter(hit => {
      const lead = piece.slice(0, hit.index!), position = at + hit.index!;
      /* A standing denied of the Director's own doing ("I haven't accepted, changed or queued anything") asserts none;
         a denied standing of a record is read by the checks above and is covered there. */
      const from = Math.max(0, position - 60), back = sentence.slice(from, position), denial = back.search(/\b(?:not|never|no|nothing|nobody|none|cannot)\b|n['’]t\b/i);
      if (denial >= 0 && !named.some(row => row.at > from + denial && row.at < position)) return false;
      const past = /ed$|^(?:chose|chosen|made|written|wrote|sent|thrown|threw|done)/i.test(hit[0]);
      if ((past ? HEDGE_PAST_OK : HEDGE_HIT).test(lead)) return false;
      /* "Once all three stills are approved, …": a present standing after "once" or "when" is a condition. */
      if (/\b(?:once|when|whenever|as\s+soon\s+as|after)\b[^,;]*\b(?:is|are|be|gets?)\s+(?:\w+\s+)?$/i.test(lead)) return false;
      /* A count in the records' own form ("video clips made: 0") is the count check's; "in its current state" names no standing. */
      const tailText = piece.slice(hit.index! + hit[0].length);
      if (/^\s*:\s*\d/.test(tailText) || /^current/i.test(hit[0]) && (/^\s+(?:state|form|shape|condition|position)\b/i.test(tailText) || /\bin\s+(?:its|their|the|your)\s+$/i.test(lead))) return false;
      /* "Waiting for you to export": what the artist may do next, not a standing. */
      if (/^waiting$/i.test(hit[0]) && /^\s+(?:for\s+you\s+to|on\s+you\s+to)\b/i.test(tailText)) return false;
      /* "Accepting version 2 would send the pitches": a gerund that is a modal's subject is a hypothesis. */
      if (/ing$/i.test(hit[0]) && /^\s*(?:[\w’'-]+\s+){0,4}(?:would|could|will|might|may|should)\b/i.test(piece.slice(hit.index! + hit[0].length))) return false;
      if (/(?:ed|en)$|^(?:made|written|chosen|done)$/i.test(hit[0]) && ATTRIBUTIVE_HIT.test(lead.slice(-24)) && /^\s+(?!(?:by|for|to|at|on|as|in|from|with|and|or|is|are|was|were)\b)[a-z]/i.test(tailText)) return false;
      return true;
    });
    /* Every standing said of a record must be one a check read and the records hold. */
    for (const hit of hits) {
      const position = at + hit.index!;
      if (position >= describedFrom && !TIME_OR_AGENT.test(sentence.slice(describedFrom, end))) continue;
      /* A standing said before any record is named, with no agent before it ("The planning was done on 21 November: you
         accepted…"), is about something else; the records named after it are read by their own predicates. */
      if (!named.some(row => row.at < position && row.at >= at) && !(previous && PRONOUN_SUBJECT.test(piece))
        && !/\b(?:I|we|you|the\s+(?:planner|app|studio|system|director|artist))\b/i.test(sentence.slice(at, position))) continue;
      if (!verdicts.some(row => row.at <= position && position < verdictReach(sentence, row)))
        return { subjects: [...new Set(clauseNamed.map(row => row.subject).filter(subject => subject !== "version"))] };
    }
  }
  return null;
}

/*
 * THE INVERTED RULE (recheck round 2, 2026-11-27): a clause whose subject is a record of the production (or a record the
 * artist, the Director or the planner acts on) is delivered only when a check above verified it, or when its predicate is
 * one of a CLOSED set of descriptive predicates (it reads, feels, sounds, looks, seems, describes, shows, says, opens or
 * ends on, has or contains content, is about, is set in, works, is gentler…) that says nothing of standing or time. Any
 * other predicate, in any words, is removed: "Version 2 of the notes won out", "is in", "carried the day", "You put your
 * stamp on version 2". A record named only inside a phrase ("In the notes she chose the bridge") is not the clause's subject.
 */
const PREPOSITION_BEFORE = /\b(?:in|inside|within|from|of|for|about|with|on|at|across|through|into|to|like|than|over|under|between|throughout|during|by|after|before|beside|besides)\s+(?:(?:the|your|its|this|that|a|an|both|each)\s+)?$/i;
const DESCRIPTIVE = /^\s*(?:,\s*)?(?:(?:still|also|really|just|mostly|largely)\s+)?(?:reads?|feels?|felt|sounds?|sounded|looks?|looked|seems?|seemed|comes?\s+across|describes?|described|shows?|showed|says?|said|tells?|specif(?:ies|y|ied)|mentions?|mentioned|includes?|included|asks?\s+for|calls?\s+for|emphasi[sz]es|emphasi[sz]ed|states?|stated|stresses|explores?|retains?|captures?|conveys?|depicts?|portrays?|reflects?|echoes|evokes?|frames?|treats?|presents?|leaves?|builds?|resolves?|draws?|paints?|stays?\s+(?:true|faithful|close)|(?:is|are|was|were)\s+(?:still\s+|quite\s+|very\s+)?(?:faithful|true|close|closer|similar|loyal)\s+to|opens?|opened|ends?|ended|begins?|began|starts?\s+(?:on|with|at)|closes?\s+(?:on|with)|has|have|had|contains?|keeps?|kept|follows?|comes?\s+(?:after|before|from|next)|waits?\s+(?:on|for)\s+(?:the|its|her|his)|gives?|lets?|puts?\s+(?:her|him|the)|brings?|adds?|centres?|centers?|focuses|places?\s+(?:her|him|the)|works?|worked|doesn['’]t\s+work|is\s+about|are\s+about|was\s+about|is\s+set\s+(?:in|at|on|during|by)|takes?\s+place|stays?\s+(?:on|with|close)|lingers?|holds?\s+(?:on|the)|cuts?\s+(?:to|from|away)|matches|suits?|fits?|leans?|moves?\s+(?:her|him|the|slowly|quickly))\b(?!\s+(?:been|the\s+(?:green|go|nod|thumbs)|your\s+(?:blessing|approval|ok|stamp)))/i;
const COPULA_ADJECTIVE = /^\s*(?:,\s*)?(?:is|are|was|were|stays?|remains?)\s+(?:(?:more|less|much|quite|very|too|rather|so|a\s+bit|slightly|even|far|still)\s+)*(?:[a-z]+(?:er|ier|est|ly|ful|ous|ive|ic|ant|ing|le|ow|ark|ld|ft|ue|ng)|good|great|strong|weak|lovely|beautiful|clear|simple|long|short|slow|fast|calm|dark|warm|cold|cool|soft|sad|tight|loose|spare|lean|rich|bold|bleak|tender|quiet|busy|dense|sparse|subtle|stark|moody|tense|faithful|closer|truer)\b(?:\s*(?:,|and|but|or)\s+(?:more\s+|less\s+)?[a-z]+)*\s*(?:than\b[^,;.]*|in\s+(?:tone|feel|mood|pace)\b|to\s+(?:read|watch)\b[^,;.]*|(?:with|in|at|on|about|for|toward|towards|around|near|by|under)\b[^,;.]*)?\s*(?:[.,;!]|$)/i;
const TIME_OR_AGENT = /\b(?:now|today|tonight|yesterday|this\s+(?:morning|afternoon|evening|week)|as\s+of|earlier|ago|already|so\s+far|these\s+days|by\s+you|with\s+you|for\s+you|your\s+(?:review|approval|blessing|press|nod|ok|stamp)|the\s+planner|the\s+app|the\s+studio|everyone)\b/i;
const AGENT = /\b(?:I|we|you|the\s+(?:artist|planner|app|studio|system|director|server))\b/i;
const OPINION_VERB = /\b(?:prefer|preferred|like|liked|love|loved|think|thought|find|found|read|reading|see|saw|compare|comparing|wrote|write|said|say|asked|ask|mentioned|described|called|want|wanted|noted|enjoy|enjoyed|suggest|recommend|propose|proposing|imagine|picture|would|could|might|should|can|may)\b|['’]d\b/i;
const MEDIA_NEGATED = /^\s*(?:has\s+no|have\s+no|is\s+not|isn['’]t|doesn['’]t|does\s+not|hasn['’]t|was\s+not|wasn['’]t|is\s+missing|lacks?|never|did\s+not|didn['’]t|has\s+not|have\s+not|not\s+yet|failed)\b/i;
/* What may stand before a clause's subject: conjunctions, time and manner words, a determiner. */
const SUBJECT_LEAD = /^\s*(?:(?:and|but|so|then|also|still|now|currently|meanwhile|plus|yes|ok(?:ay)?|well|honestly|overall|today|tonight|yesterday|earlier|right\s+now|by\s+now|for\s+now|so\s+far|at\s+this\s+point|in\s+short|as\s+of\s+(?:this\s+|last\s+|today|now)?\w*|this\s+(?:morning|afternoon|evening))[\s,]+)*(?:(?:the|your|its|this|that|our|both|each|every|all|my)\s+)?$/i;
/*
 * THE STANDING DOMAIN (recheck 3, 2026-11-27). Whether a predicate said of a record is a standing claim is decided by what
 * it touches, not by a whitelist of creative verbs (which removed "Version 2 of the notes softens the ending"): another
 * version or a record it produces or displaces; the artist's decision (your sign-off, pick, choice, okay…); the film's or
 * the planner's use or following of it; acceptance, currency, finality, officialness, being in or out, winning or being
 * kept; time and agent words; or the standing words. A predicate about the record's CONTENT (what it trims, cuts, swaps,
 * softens, makes feel; its story, places, tone, pacing) or an opinion of its quality ("a good base", "in good shape") is
 * not, and stands.
 */
const VERSION_IN_TAIL = new RegExp(String.raw`\b(?:version|draft|v)\s*\d+\b|\b(?:${Object.keys(ORDINAL).join("|")}|other|earlier|older|newer|previous|latest|last)\s+(?:version|draft|one)\b`, "i");
const DOMAIN = [
  /(?<!\bto\s)\b(?:builds?|generates?|produces?|feeds?|drives?|sets?\s+up\s+(?:the\s+)?(?:pitches|look|stills?|clips?|notes|shots?|planner|renders?|jobs?)|unlocks?|triggers?|queues?|leads?\s+to|becomes?|became|replac\w*|outranks?|beats?|beat|overrides?|overrode|supersed\w*|displac\w*|retires?|push(?:es|ed)?\s+\w+\s+aside|leaves?\s+[^.,;]*\bbehind|left\s+[^.,;]*\bbehind|takes?\s+over|took\s+over)\b/i,
  /\b(?:your|you['’]?(?:ve|d)?)\s+(?:own\s+)?(?:sign-?off|pick|choice|approval|okay|ok|stamp|blessing|nod|go-?ahead|decision|seal|favou?rite|green\s+light|thumbs|vote|preference|acceptance)\b|\b(?:from|by|with)\s+you\b|\bsign(?:ed|-?off)\b|\bthe\s+(?:go-?ahead|nod|green\s+light|okay)\b/i,
  /\b(?:what|which|that|notes|version|draft|story|one)\s+(?:the\s+film|the\s+cut|the\s+piece|we|the\s+planner|the\s+app|the\s+studio|everyone|everybody)\b[^.,;]{0,30}\b(?:follows?|followed|uses?|using|used|reads?|runs?\s+on|works?\s+from|shoot\w*\s+from|go(?:es)?\s+with|going\s+with|built\s+on|takes?|took|agreed(?:\s+on)?)\b|\b(?:the\s+film|the\s+cut|we|the\s+planner)\s+(?:now\s+)?(?:follows?|uses?|is\s+using|reads?\s+from|works?\s+from|runs?\s+on)\s+(?:it|this|that|version|draft|v\d)|\bas\s+the\s+film['’]s\b|\bruns?\s+on\b|\bin\s+(?:use|force|effect|place|play)\b/i,
  /\b(?:is|are|was|were)\s+(?:now\s+|still\s+)?(?:in|out)\s*(?:[.,;!]|$)|\bthe\s+(?:keeper|winner|official|accepted|chosen|adopted|approved|current|final|live|real|active)\b|\bthe\s+one\s+(?:in|we|you|the|that|everyone)\b|\b(?:keeper|won|wins|winner|stuck|shelved|carried\s+the\s+day|made\s+the\s+cut|stands\s+as|counts\s+as|took\b[^.,;]{0,30}\bas)\b/i,
];
function inStandingDomain(said: string, ledger: DirectorClaimLedger | undefined, letters: readonly string[]): boolean {
  /* After a perceptual verb ("reads as more settled and final in tone") the words are how it reads, not its standing. */
  /* "The story in version 2 ends on the water": a record named as where the subject sits is not another record touched. */
  const tail = said.replace(/^\s*(?:in|of|from|inside)\s+(?:the\s+|your\s+)?(?:(?:version|draft|v)\s*\d+|notes|story|pitches|film)(?:\s+of\s+the\s+\w+)?/i, "");
  /* After a perceptual or content verb ("reads as more settled", "is about a woman waiting", "is set at night") the words are
     how it reads or what it holds, not its standing. */
  const perceived = /^\s*(?:,\s*)?(?:(?:still|also|really|just)\s+)?(?:reads?|feels?|felt|sounds?|looks?|seems?|comes?\s+across|(?:is|are|was)\s+about|(?:is|are|was)\s+set\s+(?:in|at|on|during|by)|describes?|shows?|says?|tells?|depicts?|(?:opens?|ends?|begins?|closes?)\s+(?:on|with|at))\b/i.test(tail);
  if (TIME_OR_AGENT.test(tail)) return true;
  if (perceived) return false;
  const compared = tail.replace(/\bthan\s+[^,;.]*/gi, "");
  if (VERSION_IN_TAIL.test(compared)) return true;
  if (DOMAIN.some(pattern => pattern.test(tail))) return true;
  /* A record the predicate only names beside its subject ("the export plays this exact edit", "a good base for the look")
     is content; one it produces or displaces is read by the patterns above. */
  return new RegExp(STANDING.source, "i").test(tail);
}
/*
 * AN OFFER, AND ONLY AN OFFER (review recheck 2026-11-29): an intention or a modal said by the agent ("ready to", "able to",
 * "plan to", "want to", "would", "could", "can"), with no second agent, no standing word and no act verb between it and the
 * record. A time or condition word ("once", "when", "after") is no offer ("I once again pushed the notes through"), and a
 * second agent's claim after the offer is that agent's ("…now that you okayed the notes"). A verified adjective is blanked first.
 */
const OFFER = /\b(?:(?:am|are|is|['’]m|['’]re)\s+)?(?:ready|able|happy|glad|prepared)\s+to\b|\b(?:plan|want|wish|hope|intend|offer|like|need)\s+to\b|\b(?:would|could|can|might|may)\b/i;
/* A decision said in the words between (the standing a second claim would carry); "based on" names the offer's basis, not a standing. */
const DECIDED_WORD = /\b(?:accept\w*|approv\w*|adopt\w*|cho(?:se|sen)|picked|selected|okay(?:ed)?|ok['’]?d|sign(?:ed|s)?\s+off|sealed|bless(?:ed|ing)|green[\s-]?light\w*|the\s+nod|go[\s-]?ahead|stamp\w*|lock(?:ed)?\s+in)\b/i;
const ACT_WORD = new RegExp(String.raw`\b(?:${ACT_VERB}|pushed|pushing|okay(?:ed)?|ok['’]?d|signed|stamped|blessed|approved|accepted|adopted|chose|picked)\b`, "i");
function offerOnly(between: string): boolean {
  const frame = OFFER.exec(between);
  if (!frame) return false;
  const after = between.slice(frame.index + frame[0].length);
  return !AGENT.test(after) && !DECIDED_WORD.test(between) && !ACT_WORD.test(after);
}
/** Whether the records hold the record a mention names at all (and the version it names, when it names one). */
function recordExists(row: Mention, records: DirectorRecordedClaims, ledger: DirectorClaimLedger | undefined): boolean {
  if (!ledger) return false;
  if (row.subject.startsWith("stage:")) {
    const stage = ledger.stages.find(entry => `stage:${entry.stage}` === row.subject);
    return !!stage && stage.versions.length > 0 && (row.version === null || stage.versions.includes(row.version));
  }
  if (row.subject === "story") return !!ledger.story && (ledger.story.adopted !== null || ledger.story.drafts.length > 0) && (row.version === null || ledger.story.adopted === row.version || ledger.story.drafts.includes(row.version));
  if (row.subject === "pitch") return !row.letter || (records.validPitchLetters ?? []).includes(row.letter);
  if (row.subject.startsWith("shot:")) return !!records.retrieval?.shots.some(shot => `shot:${shot.index}` === row.subject);
  return false;
}
/* A record as a complement: "It's version 2 of the notes that…", "Your pick was version 2", "Your favourite, version 2, …". */
const COMPLEMENT_FRAME = /(?:\bit['’]s|\bit\s+(?:is|was)|\bthat['’]s|\byour\s+(?:\w+\s+)?(?:pick|choice|decision|favou?rite|selection|call|preference|keeper|winner)\s*(?:,|was|is|were|:)?|\bthe\s+one\s+(?:you|we|the\s+\w+)\s+\w+(?:\s+\w+)?\s+(?:was|is)|\bwhat\s+(?:you|we)\s+\w+(?:\s+\w+)?\s+(?:was|is))\s*$/i;

function predicateUnchecked(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger | undefined, letters: readonly string[], allVerdicts: readonly Verdict[], previous = false): { readonly subjects: readonly string[]; readonly rule: string; readonly reason: string } | null {
  const verdicts = covering(allVerdicts);
  const why = (reason: string, subjects: readonly string[]) => ({ subjects, rule: "record-state/predicate-unchecked", reason });
  const named = mentions(sentence, ledger, letters).filter(row => !insideVerifiedPosition(row, allVerdicts));
  const covered = (row: Mention) => verdicts.some(verdict => verdict.at < row.end && row.at < verdictReach(sentence, verdict));
  /* A record as a complement or in a cleft is the frame's standing claim: verified, or removed. */
  for (const row of named) if (COMPLEMENT_FRAME.test(sentence.slice(Math.max(0, row.at - 48), row.at)) && !covered(row) && !HEDGED.test(sentence.slice(0, row.at))) return why("complement-frame", [row.subject]);
  /* "It is the accepted version now", after a sentence that named a record: the pronoun is that record. */
  if (previous && !named.length) {
    const pronoun = /^\s*(?:and\s+|but\s+|so\s+)?(?:it|this|that|these|those|they)(?:['’]s)?\b/i.exec(sentence);
    if (pronoun && !HEDGED.test(sentence) && inStandingDomain(sentence.slice(pronoun[0].length), ledger, letters) && !verdicts.length) return why("pronoun-standing", []);
  }
  const conditional = CONDITION_OPENING.exec(sentence) ? sentence.search(/[,;]/) : -1;
  let start = 0;
  for (const piece of sentence.split(/([,;—–]|\s-\s|\b(?:but|however|whereas|although|though|while)\b)/i)) {
    const at = start, end = start + piece.length; start = end;
    if (/^(?:[,;—–]|\s-\s)$/.test(piece) || !piece.trim() || IMPERATIVE.test(piece)) continue;
    if (conditional > 0 && at <= conditional + 1) continue;
    const inPiece = named.filter(row => row.at >= at && row.at < end);
    if (!inPiece.length || HEDGED.test(sentence.slice(at, end).split(/\b(?:is|are|was|were|has|have|had)\b/i)[0])) continue;
    const overlaps = (row: Mention) => verdicts.some(verdict => verdict.at < row.end && row.at < verdictReach(sentence, verdict));
    /* An agent acting on a record ("You put your stamp on version 2", "I've pushed version 2 through"): only an opinion or a
       report of the artist's own words is not a standing. */
    const agent = AGENT.exec(sentence.slice(at, end));
    /* AN OFFER IS NOT AN ACT (r8, live-223 trace 65e11a17): "I am ready to present three directions based on the accepted
       notes", "we can walk through the notes" say what the agent would do, in the checker's own hedge words (`HEDGE_HIT`:
       ready to, able to, plan to, want …), so they claim no standing for a record that exists. A record the words name that
       the records do not hold (a version never written) is still removed. */
    const offer = !!agent && !!inPiece[0] && offerOnly(withoutVerifiedAttributes(sentence, allVerdicts).slice(at + agent.index + agent[0].length, inPiece[0].at))
      && inPiece.every(row => recordExists(row, records, ledger));
    if (agent && !offer && inPiece.some(row => row.at > at + agent.index) && !inPiece.some(overlaps) && !OPINION_VERB.test(sentence.slice(at + agent.index, inPiece[0].at))
      && !NEGATED.test(sentence.slice(at, inPiece[0].at))) return why("agent-on-unverified-record", [inPiece[0].subject]);
    /* The clause's subject: a record at its opening, after nothing but conjunctions, time words and a determiner. */
    const subject = inPiece.find(row => SUBJECT_LEAD.test(sentence.slice(at, row.at)));
    if (!subject) continue;
    const lead = sentence.slice(at, subject.at), tail = withoutVerifiedAttributes(sentence, allVerdicts).slice(subject.end, end).replace(/^\s*,?\s*(?:version|draft|v)\s*\d+\b,?/i, "");
    if (/^\s*(?:would|could|might|may|should|can|will|must)\b/i.test(tail) || NEGATED.test(lead)) continue;
    /* "Version 3's reading", "the look of the bridge": the content of a record, or a look in the ordinary sense. */
    /* "Shots: the jetty could hold…": a label, whose words after the colon are read on their own (a standing among them is
       the standing check's, "Notes version 2: accepted."). */
    if (/^\s*:/.test(tail)) continue;
    if (/^['’]s\s+[a-z]/i.test(tail) && !subject.subject.startsWith("shot:") || /^\s+of\s+(?!the\s+(?:notes|story|pitches|film)\b|your\s)/i.test(tail)) continue;
    /* A Shot's picture said of a Shot or picture the records do not hold is removed whatever the predicate. */
    if (subject.subject.startsWith("shot:") && subject.media && records.retrieval) {
      const shot = records.retrieval.shots.find(row => `shot:${row.index}` === subject.subject);
      const media = subject.media === "clip" ? shot?.clip : subject.media === "still" ? shot?.still : shot;
      if (!MEDIA_NEGATED.test(tail) && (!shot || !media)) return why("shot-media-not-held", [subject.subject]);
    }
    /* A denied predicate ("did not complete", "isn't accepted") is read by the checks above or is a denial: no standing to add. */
    if (overlaps(subject) || /^\s*[.!?]*\s*$/.test(tail) || MEDIA_NEGATED.test(tail) || /^\s*(?:\w+\s+)?(?:not|never)\b|^\s*\w+n['’]t\b/i.test(tail)) continue;
    /* A record's standing in any words the domain reads is verified or removed; its content and quality stand. A time
       adverbial before the subject ("As of this afternoon version 2 is…") dates the predicate. */
    if (inStandingDomain(tail, ledger, letters) || TIME_OR_AGENT.test(lead) && !/^\s*$/.test(tail)) return why("subject-standing-unverified", [subject.subject]);
  }
  return null;
}
/*
 * THE FILM'S STEP (claims follow-up): "You are currently at Step 2: Film Notes", "currently at Step 5 of 7 (Stills)" are read
 * against the step the card reads (`readDirectorFilmStep`): its number, its count, and its name or a planning step on its tab.
 * The statement answers for its whole clause. No step read (a surface without one): nothing supports it.
 */
const STEP_CLAIM = /\b(?:at|on|in|to)\s+step\s+(\d+)(?:\s+of\s+(\d+))?(?:\s*(?:[:(·–—-]|,)\s*\(?\s*([A-Za-z][A-Za-z ]{1,30}?)\s*\)?)?(?=\s*(?:[.,;:()·–—-]|$|and\b|with\b|where\b|which\b))/gi;
function filmStepClaims(sentence: string, ledger: DirectorClaimLedger): Verdict[] {
  const step = ledger.step;
  const own = (name: string) => name.toLowerCase().replace(/^(?:three\s+)?film\s+/, "").replace(/[.!?]+$/, "").trim();
  const current = (said: string) => !!step?.names.some(name => { const words = own(name); return !!words && (words.includes(said) || said.includes(words)); });
  const numbered = [...sentence.matchAll(STEP_CLAIM)].map((match): Verdict => {
    const said = match[3]?.toLowerCase().replace(/^film\s+/, "").trim();
    const supported = !!step && step.number === Number(match[1]) && (!match[2] || step.of === Number(match[2])) && (!said || current(said));
    /* Only the number and count are recorded as asserted: the name after them is the model's free text (review r9: it could
       carry a removed sentence's words into the trace), so it is said to be there, never copied. */
    /* Its own words only (recheck r9): a record named earlier in the clause is not inside what it verified. */
    return { at: match.index!, end: match.index! + match[0].length, subjects: ["step"], supported, version: null, rule: FILM_STEP_RULE,
      asserted: `step ${match[1]}${match[2] ? ` of ${match[2]}` : ""}${said ? ", with a name" : ""}`, reason: supported ? "position-current" : step ? "position-not-current" : "step-unread" };
  });
  /*
   * THE SAME POSITION, NAMED (r9, live-226 trace bd9717ea): "Since we are in Film Notes, we can define this tonal arc now." was
   * removed as an agent acting on an unverified record, while the card read Step 1 of 7, Story, whose tab holds the Film notes
   * review: the sentence was true. A clause placing the speaker or the film IN, AT or ON a step is a claim about the current
   * position, read against the same owner: the current step's name, its title and the planning steps on its tab (`names`).
   * It is a position only when the words name a step of the Film path or a planning step; "we are in good shape", "we are in
   * the forest" and a topic ("In Film Notes, she waits"; "we are discussing the notes") are not read here.
   */
  const positions: Verdict[] = [];
  for (const match of sentence.matchAll(POSITION_CLAIM)) {
    const said = own(match[2]);
    if (!said || !positionName(said, ledger)) continue;
    /* "The film is in motion": a step named after a thing rather than a person is a position only with its step word (review r9). */
    if (!/^(?:we|you|i)$/i.test(match[1]) && !match[3]) continue;
    const supported = !!step && current(said);
    positions.push({ at: match.index!, end: match.index! + match[0].length, subjects: ["step"], supported, version: null, rule: FILM_STEP_RULE,
      asserted: `position (${said})`, reason: supported ? "position-current" : step ? "position-not-current" : "step-unread" });
  }
  return [...numbered, ...positions];
}
const POSITION_CLAIM = /\b(we|you|I|the\s+film|this\s+film|the\s+piece|the\s+project)\s*(?:['’]re|['’]m|\s+are|\s+am|\s+is)\s+(?:(?:now|currently|still|already|right\s+now|just)\s+)?(?:in|at|on|up\s+to)\s+(?:the\s+)?([A-Za-z][A-Za-z’' ]{1,40}?)(\s+(?:step|stage|phase|tab|review|part|section))?(?=\s*(?:[.,;:!?()]|$|\b(?:and|so|now|which|where|with|but|right|already|step|stage|phase|tab|review)\b))/gi;
/** Whether words name a position on the Film path: one of its steps, or a planning step (by the card's names for it). */
function positionName(said: string, ledger: DirectorClaimLedger): boolean {
  const names = [...ledger.step?.path ?? [], ...ledger.step?.names ?? [], ...ledger.stages.flatMap(stage => [stage.label, ...stage.names])]
    .map(name => name.toLowerCase().replace(/^(?:three\s+)?film\s+/, "").replace(/[.!?]+$/, "").trim()).filter(name => name.length >= 3);
  return names.some(name => name === said || said === `${name}s` || name === `${said}s`);
}
/*
 * DATED PLANNING HISTORY (claims follow-up): "…and the cast at 16:48 UTC, and the shots for your scene at 20:11 UTC" (a
 * decision list carried past a comma) holds when each step named was accepted and a decision on it is recorded at that
 * minute; "the places, props and scene timing followed" holds when each step named has an accepted version.
 */
function datedHistory(sentence: string, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  const named = mentions(sentence, ledger, letters).filter(row => row.subject.startsWith("stage:") || row.subject === "story");
  const accepted = (row: Mention) => row.subject === "story" ? ledger.story?.adopted != null
    : (ledger.stages.find(stage => `stage:${stage.stage}` === row.subject)?.everAccepted.length ?? 0) > 0;
  const times = (row: Mention) => { if (row.subject === "story") return ledger.story?.decidedAt ?? [];
    const stage = ledger.stages.find(other => `stage:${other.stage}` === row.subject); return [...stage?.decidedAt ?? [], ...stage?.createdAt ?? []]; };
  for (const row of named) {
    const tail = /^(?:\s+(?:for|of)\s+(?:your|the|its|this)\s+\w+)?\s*,?\s*(?:version\s+\d+\s*,?\s*)?at\s+(\d{1,2}):(\d{2})\b(?:\s*UTC)?/i.exec(sentence.slice(row.end));
    if (!tail) continue;
    const time = `${tail[1].padStart(2, "0")}:${tail[2]}`;
    out.push({ at: row.at, end: row.end + tail[0].length, subjects: [row.subject], supported: accepted(row) && times(row).includes(time) });
  }
  for (const match of sentence.matchAll(/\b(?:followed(?!\s+by)|came\s+next|came\s+after|were\s+accepted\s+after(?:\s+that)?)\b/gi)) {
    const clauseStart = Math.max(0, ...[";", ":"].map(mark => sentence.lastIndexOf(mark, match.index!) + 1));
    const listed = named.filter(row => row.at >= clauseStart && row.at < match.index!);
    if (!listed.length) continue;
    out.push({ at: listed[0].at, end: match.index! + match[0].length, subjects: listed.map(row => row.subject), supported: listed.every(accepted) });
  }
  return out;
}

/* "**Version 4 (Accepted)**": a record labelled with its standing, read as that standing. */
function labelledStates(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  return mentions(sentence, ledger, letters).flatMap(mention => {
    const label = /^\s*\*{0,2}\s*\((accepted|approved|current|draft|adopted|stale|rejected|superseded)\)/i.exec(sentence.slice(mention.end));
    if (!label) return [];
    const step = mention.subject === "version" ? mentions(sentence.slice(0, mention.at), ledger, letters).filter(row => row.subject !== "version").at(-1) : null;
    const subject = step ? { ...step, version: mention.version } : mention;
    return [{ at: mention.at, end: mention.end + label[0].length, subjects: [subject.subject], supported: subjectHolds(subject, stateClass(label[1]), /accepted|approved|adopted/i.test(label[1]), records, ledger, false) }];
  });
}
/* "Version 2 waits for you": a draft said to wait for the artist, read as the draft standing. */
function waiting(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  return mentions(sentence, ledger, letters).flatMap(mention => {
    const tail = /^\s*(?:still\s+)?(?:waits|awaits|sits\s+waiting)\s+(?:for\s+)?(?:you|your)\b[^,;.]*/i.exec(sentence.slice(mention.end));
    if (!tail) return [];
    const step = mention.subject === "version" ? mentions(sentence.slice(0, mention.at), ledger, letters).filter(row => row.subject !== "version").at(-1) : null;
    const subject = step ? { ...step, version: mention.version } : mention;
    return [{ at: mention.at, end: mention.end + tail[0].length, subjects: [subject.subject], supported: subjectHolds(subject, "draft", false, records, ledger, false) }];
  });
}

/* "Nothing is queued for this film", "No job is running for shot 2": work said NOT to be under way, read against the jobs. */
const NOTHING_UNDER_WAY = /\b(?:nothing|no\s+(?:job|render|pass|work|planning\s+pass|still|clip)s?)\b[^.;:]{0,40}?\b(?:is|are|has\s+been|have\s+been|was|were)\s+(?:currently\s+|now\s+|yet\s+)?(?:queued|running|rendering|in\s+progress|under\s?way)\b[^.;:,]*/gi;
function nothingUnderWay(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger): Verdict[] {
  return [...sentence.matchAll(NOTHING_UNDER_WAY)].map(match => {
    const shot = /\bshot\s+#?(\d+)\b/i.exec(match[0]);
    const row = shot ? records.retrieval?.shots.find(other => other.index === Number(shot[1])) : null;
    const busy = shot ? !!row && !!records.retrieval?.jobs.some(job => job.shotId === row.shotId && /queued|running|pending|starting/i.test(job.status)) : ledger.jobs ? ledger.jobs.active : null;
    return { at: match.index!, end: match.index! + match[0].length, subjects: ["jobs"], supported: busy === false };
  });
}
/*
 * "12 stills generated and 5 video clips already made", "No video clips have been created", "only the first shot has a
 * generated still": how many of the production's pictures exist, read against the state retrieval (the count check's owner).
 */
const COUNT_WORDS: Readonly<Record<string, number>> = { ...NUMBER_WORDS, no: 0, none: 0 };
const MEDIA_COUNT = /\b(?:(?:all|only)\s+)?(\d+|no|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\s+(?:(?:video|opening|generated|current|motion|production|still)\s+)*(stills?|clips?|keyframes?|images?|pictures?)\b(?:\s+(?:have\s+been|has\s+been|are|were)?\s*(?:already\s+|yet\s+)?(?:generated|made|created|rendered|recorded|done))?/gi;
function mediaCounts(sentence: string, records: DirectorRecordedClaims): Verdict[] {
  const shots = records.retrieval?.shots;
  /* A count said of one Shot ("no stills for shot 3") is that Shot's; its own reader decides it. */
  if (!shots || /\bshot\s+#?\d+\b/i.test(sentence)) return [];
  return [...sentence.matchAll(MEDIA_COUNT)].filter(match => (!/^\d+$/.test(match[1]) || Number(match[1]) < 1000) && !/\bof\s+$/i.test(sentence.slice(Math.max(0, match.index! - 4), match.index!))).map(match => {
    const said = COUNT_WORDS[match[1].toLowerCase()] ?? Number(match[1]);
    const recorded = shots.filter(row => /clip/i.test(match[2]) ? row.clip : row.still).length;
    /* The count answers for its whole clause ("You have produced 12 still images"). */
    const clauseStart = Math.max(0, ...[",", ";", ":"].map(mark => sentence.lastIndexOf(mark, match.index!) + 1));
    return { at: clauseStart, end: match.index! + match[0].length, subjects: ["media"], supported: said === recorded };
  });
}
/* "Only the first shot has a generated still; the other two have not": a Shot by its order, had or not. */
const ORDINAL_SHOT_MEDIA = /\b(?:only\s+)?the\s+(first|second|third|fourth|fifth|last)\s+shot\s+(?:already\s+)?(has|have|lacks?|doesn['’]t\s+have)\s+(?:a|an|its|the|no)\s+(?:generated\s+|opening\s+)?(still|clip|image|picture|video)/gi;
function ordinalShotMedia(sentence: string, records: DirectorRecordedClaims): Verdict[] {
  const shots = records.retrieval?.shots ?? [];
  return [...sentence.matchAll(ORDINAL_SHOT_MEDIA)].map(match => {
    const shot = match[1].toLowerCase() === "last" ? shots.at(-1) : shots.find(row => row.index === ORDINAL[match[1].toLowerCase()]);
    const media = /clip|video/i.test(match[3]) ? shot?.clip : shot?.still, negated = /lack|n['’]t|\bno\b/i.test(match[0]);
    const only = /^only\b/i.test(match[0]) ? shots.filter(row => row !== shot).every(row => !(/clip|video/i.test(match[3]) ? row.clip : row.still)) : true;
    return { at: match.index!, end: match.index! + match[0].length, subjects: shot ? [`shot:${shot.index}`] : [], supported: !!shot && (negated ? !media : !!media) && only };
  });
}
/* "The accepted notes are version 2": a record's standing said as its version. */
function standingVersions(sentence: string, records: DirectorRecordedClaims, ledger: DirectorClaimLedger, letters: readonly string[]): Verdict[] {
  const out: Verdict[] = [];
  const named = mentions(sentence, ledger, letters);
  /*
   * A RECORD SAID TO BE AT A VERSION ("The notes you're on now are version 2", "The story went to version 2", "Your notes moved
   * to version 2"): what the record is now, checked as its accepted (or adopted) version, whatever the verb.
   */
  for (const mention of named) {
    if (mention.subject === "version" || mention.subject === "media") continue;
    const tail = /^[^,;:.!?]{0,40}?\b(?:is|are|was|were|went|moved|changed|became|become|got|gone|stands?|sits?|switched|jumped|bumped|now)\s+(?:now\s+|still\s+|up\s+|back\s+|over\s+)?(?:to\s+|at\s+|on\s+|into\s+)?(?:version|draft|v)\s*(\d+)\b/i.exec(sentence.slice(mention.end));
    if (!tail || HEDGED.test(clauseBefore(sentence, mention.at))) continue;
    if (/\b(?:not|never)\b|n['’]t\b/i.test(tail[0])) continue;
    const past = /\b(?:was|were)\b/i.test(tail[0]) && !/\b(?:went|moved|changed|became|got|switched|jumped|bumped|now)\b/i.test(tail[0]);
    out.push({ at: mention.at, end: mention.end + tail[0].length, subjects: [mention.subject],
      supported: subjectHolds({ ...mention, version: Number(tail[1]) }, "decided", past, records, ledger, false) });
  }
  for (const match of sentence.matchAll(/\bthe\s+(accepted|chosen|adopted|current|approved|selected)\s+/gi)) {
    const mention = named.find(row => row.at === match.index! + match[0].length || row.at === match.index!);
    if (!mention || mention.subject === "version") continue;
    const tail = /^\s*(?:is|are|was|were|remains?)\s+(?:still\s+|now\s+)?(?:at\s+)?(?:version|draft|v)\s*(\d+)\b/i.exec(sentence.slice(mention.end));
    if (!tail) continue;
    const state = stateClass(match[1]);
    out.push({ at: match.index!, end: mention.end + tail[0].length, subjects: [mention.subject],
      supported: subjectHolds({ ...mention, version: Number(tail[1]) }, state === "current" ? "current" : "decided", /^(?:was|were)/i.test(tail[0].trim()), records, ledger, false) });
  }
  return out;
}

/* ── the Studio's internals as observed events, and the server's own forms ──────────────────────────────────────── */

/* "After reconnecting, the GET showed version 2 accepted": the Studio's machinery is not something the reply observed. */
const INTERNALS = /\b(?:GET|POST|PATCH|PUT|API|HTTP|JSON|SQL)\b|\b(?:endpoint|server|backend|database|websocket|payload|status\s+code|ledger\s+row|reconnect(?:ed|ing|s)?|re-?fetch(?:ed)?|cache[sd]?)\b|\bthe\s+logs?\b|\blogged\b/;
/* The server's statement's own forms (review HIGH-4): a model never writes them; the real one is the reply's server-written lead. */
/*
 * A STUDIO DELIVERY EVENT IN MODEL TEXT (r9, live-225 trace eabc4449). Whether a reply was withheld, held back or never
 * delivered is recorded by its delivery owner (settling and the checks, `provenance.delivery`), never by the reply. So a
 * sentence of the reply under check that says THIS answer was withheld ("The project changed while I was answering, so I
 * withheld that answer") is false by construction: these are the words being delivered. A sentence about an EARLIER reply
 * ("your earlier question about the ending was withheld because the records changed") is read against the conversation's
 * delivery records (`records.deliveries`): kept when one is recorded, removed when none is, and removed as unconfirmed when
 * the surface gave the check no history. A refusal in the model's own voice ("I can't answer that from the records") is not
 * a Studio event and is not read here. The vocabulary is closed: this stops the demonstrated imitation and its rewordings,
 * not every way prose could invent a Studio statement.
 */
/* Review r9: a bare "the answer" is story talk ("the answer she wants is held back until the final shot"); a reply is named as
   the speaker's or this conversation's own ("my answer", "that reply", "the answer to your earlier question"). */
const DELIVERY_SPEAKER = String.raw`(?:I|we|the\s+studio|the\s+director|studio)`;
/* Recheck r9: "that answer is held back until the final shot" and "the answer to your question is held back until the last
   shot" are story talk too. Said of a reply, the words name it as the speaker's ("my earlier answer") or as the answer to the
   artist's EARLIER question; "that/this answer" counts only as what the speaker itself withheld ("I withheld that answer"). */
/* Final recheck r9: the passive forms ("This answer was withheld", "That reply was never delivered", "The answer to your question
   was withheld") are read again; a story's held-back answer is told apart by what it is the answer TO or FROM ("…to her
   question", "…from her mother") and by its timing in the film ("…is held back until the final shot"), below. */
const DELIVERY_REPLY = String.raw`(?:(?:my|our|this|that|the\s+(?:previous|earlier|last|first))\s+(?:(?:earlier|last|previous|first|own|original)\s+)?(?:answer|reply|response)\b(?!\s+(?:to|from|of)\s+(?:her|him|his|their|them|the|a|an)\b)|the\s+(?:answer|reply|response)\s+to\s+your\s+(?:(?:earlier|last|previous|first|other)\s+)?(?:question|message))`;
const DELIVERY_OBJECT = DELIVERY_REPLY;
/* A held-back answer timed in the film is story talk, whoever's answer it is. */
/* Last recheck r9: framed as the story ("In the story, that reply never got through"), timed in the film ("until the final
   shot") or placed in a scene ("for the jetty scene"). Never applied to the speaker's own withholding or to "changed while I
   was answering": those are the notice's forms, whatever follows them ("…so I withheld my answer until the next message"). */
const STORY_TIMING = /^\W*(?:in|within)\s+(?:the|this|your)\s+(?:story|draft|scene|film|script|treatment|ending|opening)\b|\b(?:until|till)\s+(?:the\s+)?(?:very\s+)?(?:end|last|final|closing)\b|\b(?:on|off)[\s-]screen\b|\bin\s+the\s+(?:last|final|closing)\s+(?:shot|scene|beat)\b|\bfor\s+the\s+(?:[\w’'-]+\s+){1,2}(?:scene|shot|beat|ending)\b/i;
const NOTICE_FORM = /\bchanged\s+while\s+(?:I|we)\s+(?:was|were)\b/i;
/* The speaker withholding it ("I withheld that answer"): the Studio withholds, never the reply's own writer, so this form is
   forged whenever it is said, earlier or now (review r9: an "earlier" cue added to the imitation must not launder it). */
/* Only the act itself (recheck r9): "the records changed while I was writing it" is true of an earlier answer the model wrote. */
const DELIVERY_OWN_ACT = new RegExp(String.raw`\b(?:I|we|the\s+director)(?:['’]ve|\s+have|\s+had|\s+just|\s+then|\s+had\s+to|\s+have\s+to)*\s+(?:withh(?:e|o)ld|held\s+back|kept\s+back|discarded|suppressed)\b`, "i");
const DELIVERY_EVENT = new RegExp([
  String.raw`\b${DELIVERY_SPEAKER}(?:['’]ve|\s+have|\s+had|\s+just|\s+then|\s+had\s+to|\s+have\s+to)*\s+(?:withh(?:e|o)ld|held\s+back|kept\s+back|discarded|suppressed)\s+${DELIVERY_OBJECT}`,
  String.raw`\b${DELIVERY_REPLY}\b(?:[^.;:!?]|(?<=\d):(?=\d)){0,60}?\b(?:was|were|is|has\s+been|had\s+been|got|been)\s+(?:\w+\s+)?(?:withheld|held\s+back|kept\s+back|discarded|suppressed|blocked)\b`,
  String.raw`\b${DELIVERY_REPLY}\b(?:[^.;:!?]|(?<=\d):(?=\d)){0,60}?\b(?:was\s+not|wasn['’]t|were\s+not|weren['’]t|was\s+never|never\s+got|never\s+was|could\s+not\s+be|couldn['’]t\s+be|has\s+not\s+been|hasn['’]t\s+been)\s+(?:\w+\s+)?(?:delivered|shown|sent|through)\b`,
  String.raw`\b(?:project|records?|film|story|notes)\b[^.;:!?]{0,40}?\bchanged\s+while\s+(?:I|we)\s+(?:was|were)\s+(?:answering|writing|replying|preparing|thinking|working)\b`,
].join("|"), "i");
const DELIVERY_EARLIER = /\b(?:earlier|previous(?:ly)?|prior|before|last\s+(?:time|question|message|answer|reply)|first\s+(?:time|question|answer)|at\s+\d{1,2}:\d{2}|when\s+you\s+(?:first\s+)?(?:asked|wrote)|you\s+asked\s+(?:about|me|whether|if|what|why|how|for)|that\s+question\s+about)\b/i;
const DELIVERY_SETTLE = /\bchanged\s+while\b|\b(?:records?|project)\s+(?:had\s+)?changed\b/i;
function deliveryClaim(plain: string, records: DirectorRecordedClaims): { readonly supported: boolean; readonly reason: string } | null {
  if (!DELIVERY_EVENT.test(plain) || /\?\s*["”’)\]*_]*\s*$/.test(plain)) return null;
  if (STORY_TIMING.test(plain) && !DELIVERY_OWN_ACT.test(plain) && !NOTICE_FORM.test(plain)) return null;
  if (!DELIVERY_EARLIER.test(plain)) return { supported: false, reason: "this-reply-is-delivered" };
  if (DELIVERY_OWN_ACT.test(plain)) return { supported: false, reason: "studio-act-claimed-by-reply" };
  const history = records.deliveries;
  if (!history?.read) return { supported: false, reason: "delivery-history-unread" };
  const settle = DELIVERY_SETTLE.test(plain), withheld = /\bwithh|held\s+back|kept\s+back|discarded|suppressed|blocked/i.test(plain);
  /* A time named must be one at which an undelivered reply is recorded (review r9). Which earlier question it answered is not
     matched: a recorded withholding of another question still supports it (a documented limit). */
  const times = [...plain.matchAll(TIME)].map(match => `${match[1].padStart(2, "0")}:${match[2]}`);
  const rows = history.undelivered.filter(row => !times.length || (row.ts !== null && times.includes(row.ts.slice(11, 16))));
  if (times.length && !rows.length) return { supported: false, reason: "no-undelivered-reply-at-that-time" };
  const held = rows.some(row => settle ? row.by.some(by => by === "source-changed" || by === "records-unread") : withheld ? row.cause === "withheld" : true);
  return held ? { supported: true, reason: "earlier-reply-not-delivered-recorded" } : { supported: false, reason: "no-earlier-reply-undelivered" };
}
const FORGED_STATUS = /\bstudio\s+check\b|\bstudio\s*·\s*from\s+the\s+records\b|\bwhat\s+the\s+records\s+hold\s*:|\bthis\s+(?:reply|turn|message)\s+(?:saved|accepted|queued|started|changed|wrote|recorded)\b|^\s*(?:\*\*)?\s*(?:recorded|studio-written)\b\s*[:·]|\bthis\s+turn\s+saved\s+nothing\b|\bno\s+production\s+action\s+was\s+repeated\b/i;

/*
 * A DETAIL CREDITED TO THE SOURCE (round-2 review MEDIUM-5): "The brief says the boats carry lanterns", "According to your
 * brief, she wears a red coat". When an answer says the brief, story or treatment holds a detail, the detail is read against
 * the source text: a presence must share at least half its content words with the source, an absence ("your brief has no
 * dialogue") must name what the source does not contain. Unattributed craft and creative words are not read here (R4).
 */
/* The artist's own source text (the brief, the treatment) credited with a detail; "the story" only with a saying verb, so a
   story-world sentence ("In the story she accepts the lantern") and a provenance ("from your brief") are not read here. */
const SOURCE_LEAD = /\b(?:according\s+to\s+(?:the|your)\s+(?:brief|story|treatment|script)\b[,:]?|in\s+(?:the|your)\s+(?:brief|treatment|script)\s*,|(?:the|your)\s+(?:brief|treatment|script)\s+(?:(?:explicitly|clearly|also|only)\s+)?(?:says?|states?|specifies?|describes?|establishes?|shows?|contains?|includes?|requires?|calls\s+for|has|have|mentions?|never\s+mentions?|does\s+not\s+mention|doesn['’]t\s+mention)\b|in\s+(?:the|your)\s+(?:story|brief|treatment)\s*,?\s+(?:she|he|they|her\s+\w+|his\s+\w+)\s+(?:wears?|wore|(?:is|are)\s+wearing|(?:is|are)\s+dressed|has(?!\s+to\b)|have(?!\s+to\b)|carries|carried|holds?|(?:is|are)\s+(?:carrying|holding))\b|(?:the|your)\s+(?:story|brief|treatment|script)(?:\s+as\s+(?:written|it\s+stands|it\s+reads))?\s+(?:does\s+not|doesn['’]t|never)\s+(?:(?:explicitly|clearly|directly|actually|really)\s+)?(?:give|name|say|state|mention|specify|describe|call|include|contain|establish|show|have|provide|explain)s?\b|(?:the|your)\s+story\s+(?:(?:explicitly|clearly)\s+)?(?:says?|states?|specifies?|establishes?|requires?|calls\s+for|never\s+mentions?|does\s+not\s+mention|doesn['’]t\s+mention)\b)/i;
const SOURCE_STOP = new Set([...STOP, "says", "said", "states", "brief", "story", "source", "treatment", "script", "according", "describes", "calls", "includes", "contains", "mentions", "never", "there", "where", "only", "also", "each", "keeps", "sets", "puts", "places", "gives", "make", "made", "does"]);
/** Where a lead clause ends: a comma, a semicolon, a dash, or a joining word that opens a further clause. */
const EXEMPT_BREAK = /\s*(?:[,;:—–]|\s-\s)\s*|\s+(?:so|as|given\s+that|because|since|but|and|then|therefore|which|while|whereas)\s+/i;
const QUESTION_INVERSION = /^\W*(?:(?:and|so|but|or|then|ok(?:ay)?|well)\s*,?\s+)?(?:(?:should|shall|can|could|may|might|would|will|do|does|did|have|has|had|am|are|is)\s+(?:I|we)\b|\w+n['’]t\b|(?:would|could|should|might|may|can|will|shall)\b)/i;
const QUESTION_FORM = /^\W*(?:(?:and|so|but|or|then|ok(?:ay)?|well)\s*,?\s+)?(?:do|does|did|would|will|should|shall|can|could|may|might|which|what|who|whom|whose|where|when|why|how|is|are|was|were|have|has|had)(?:n['’]t)?\b[^?]*\?\W*$/i;
const NOT_DECIDED_ONLY = /^\W*(?:(?:nothing|none|neither)\b[^.;!]{0,60}\b(?:decided|chosen|picked|settled|committed|locked)|no\s+(?:decision|choice)\b[^.;!]{0,40}|[^.;!]{0,60}\b(?:has|have|had|is|are|was|were)(?:n['’]t|\s+not)\s+(?:yet\s+)?(?:been\s+)?(?:decided|chosen|picked|settled|committed|locked)\b[^.;!]{0,40}|[^.;!]{0,40}\bnot\s+(?:been\s+)?decided\s+yet\b[^.;!]{0,40}|[^.;!]{0,40}\bundecided\b[^.;!]{0,40})[^.;!]*[.!]?\W*$/i;
const POSITIVE_STANDING = /\b(?:but|however|although|though|yet\s+(?:the|it|version)|accepted|approved|adopted|queued|running|rendered|saved)\b/i;
/** Whether the source names THE OBJECT: a person (a pronoun or a person noun) by any proper noun; a thing by a capitalised name before it or "called/named X" after it. */
function objectNamed(object: string, raw: string): boolean {
  const noun = (object.toLowerCase().match(/[a-z’'-]+/g) ?? []).filter(word => !/^(?:the|a|an|its|their|her|his|this|that|own|main)$/.test(word)).at(-1) ?? "";
  if (!noun || /^(?:her|him|them|she|he|they|woman|man|girl|boy|character|protagonist|hero|heroine|lead|stranger|child|person|people|figure)$/.test(noun)) return sourceNames(raw);
  const escaped = noun.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), head = `[${escaped[0].toUpperCase()}${escaped[0]}]${escaped.slice(1)}`;
  const DET = "The|A|An|This|That|These|Those|Her|His|Its|Their|Our|Your|She|He|They|In|On|At|As|When|While|Then";
  return new RegExp(`\\b(?!(?:${DET})\\b)[A-Z][\\w'’-]*(?:\\s+(?:of|the)\\s+[A-Z][\\w'’-]*|\\s+[A-Z][\\w'’-]*)*\\s+${head}\\b`).test(raw)
    || new RegExp(`\\b${head}\\s+(?:called|named)\\s+[A-Z]`, "i").test(raw);
}
/** Whether the source text holds a proper noun: a capitalised word the source never writes in lower case. */
function sourceNames(text: string): boolean {
  const lower = new Set(text.match(/\b[a-z][a-z'’-]{2,}\b/g) ?? []);
  return (text.match(/\b[A-Z][a-z][a-z'’-]{1,}\b/g) ?? []).some(word => !lower.has(word.toLowerCase()));
}
/*
 * AN ABSENT EXPLANATION IS A READING, NOT A DETAIL (r9, trace 80bcfc99): "does not state WHY Mara leaves the house" says the
 * source gives no reason for an event it does hold, so the event's own words are in the source by construction and the word
 * test below would call the sentence false. Whether a text explains a motive is interpretation that no owner here decides:
 * it is recorded as unresolved and kept as description, like every other reading of content; never recorded as supported.
 */
/* Live-227 trace 85de1c51: "does not state a reason for her leaving" is the same reading as "does not state why she leaves". */
const ABSENT_EXPLANATION = /^\s*(?:why|what\s+(?:makes|made|drives|drove|causes|caused|leads|led|motivates|motivated)|(?:(?:the|a|an|any|no)\s+)?(?:(?:clear|explicit|specific|real|single|stated|particular)\s+)?(?:reasons?|motives?|motivations?|causes?|explanations?)\b)/i;
/* Recheck r9: no list of reason words decides it either ("Her grief drives Mara out of the house" names none; an unrelated
   "to see" elsewhere is not a reason for leaving). An absent reason is always unresolved. */
function sourceDetail(plain: string, records: DirectorRecordedClaims): boolean | "unresolved" | null {
  const lead = SOURCE_LEAD.exec(plain);
  if (!lead || /\?\s*$/.test(plain) || HEDGED.test(plain.slice(0, lead.index))) return null;
  const source = `${records.storyText}\n${records.ledger?.artistWords ?? ""}`.toLowerCase();
  const detail = plain.slice(lead.index + lead[0].length).split(/[;.!?]|,\s*(?:so|and|which|but)\b|["”]\s*,?\s+and\b/i)[0];
  /* An absence: true when the source holds none of what is said absent. */
  /* An absence is said by "has no", "contains no", "never mentions"; "says no sound" credits the source with a statement. */
  /* "Says nothing about fear", "describes no dialogue", "Nothing in the brief says she is afraid": the source is said NOT to hold a
     detail, which is an absence checked as one, never a detail credited to the source. */
  const negatedLead = /\b(?:nothing|nowhere|none|no\s+\w+)\s+(?:in|within)\s+$|\b(?:and|but|though|yet)\s+(?:never|not)\s+$/i.test(plain.slice(0, lead.index));
  const negatedDetail = /^\s*(?:nothing|no|none|not|never|neither)\b\s*(?:about|of|that|to|on|regarding)?\s*(.*)$/i.exec(detail);
  const absent = /\b(?:never|does\s+not|doesn['’]t)\b/i.test(lead[0]) ? detail
    : /\b(?:has|have|contains?|includes?)\s*$/i.test(lead[0]) ? /^\s*(?:no|not\s+(?:a|any)|without)\s+(.+)/i.exec(detail)?.[1] ?? null
    : negatedLead ? detail : negatedDetail ? negatedDetail[1] : null;
  const words = (text: string) => [...new Set((text.toLowerCase().match(/[a-z’']{4,}/g) ?? []).filter(word => !SOURCE_STOP.has(word)))];
  if (absent !== null && ABSENT_EXPLANATION.test(absent)) return "unresolved";
  if (absent !== null) {
    /* A NAME said absent is checked against the proper nouns of the source (round 5, I17): a capitalised word whose lower-case
       form the source never uses is a name ("Bandwidth"), so a story that names her does not "not give her a name". */
    const raw = `${records.storyText}\n${records.ledger?.artistWords ?? ""}`;
    /* A NAME is absent for THE OBJECT it would name (round 5 review): "does not name the bridge", "give the bridge a name" are judged
       against a name for that object; a person ("her", "the woman") against the source's proper nouns. */
    if (/\b(?:name|call|identify)s?\s*$/i.test(lead[0])) return !objectNamed(absent, raw);
    const given = /\b(?:give|provide|assign|offer)s?\s*$/i.test(lead[0]) ? /^\s*(.+?)\s+(?:a|an|any|its|their|her|his)\s+(?:own\s+)?(.+)$/i.exec(absent) : null;
    if (given && /^names?\b/i.test(given[2])) return !objectNamed(given[1], raw);
    if (!given && /\b(?:names?|named|called)\b/i.test(absent)) return !sourceNames(raw);
    /* What is absent is the THING given ("the lamp a colour": the colour), never the one it is given to. */
    const missing = words(given ? given[2] : absent).map(word => word.replace(/s$/, ""));
    const spoken = missing.some(word => /^(?:dialogue|speech|line|word|voice)$/.test(word)) && /["“”]/.test(records.storyText);
    return !spoken && missing.every(word => !source.includes(word));
  }
  const said = words(detail);
  if (!said.length) return null;
  /* A word is held by its stem: "meeting" is held by a source that says "meets" (RT10: the brief's own saying, in another inflection). */
  const stem = (word: string) => { const root = word.replace(/(?:ing|ed|es|s|ly)$/, ""); return root.length >= 4 ? root : word.replace(/(?:es|s)$/, ""); };
  const held = said.filter(word => source.includes(stem(word))).length;
  return held > 0 && held / said.length >= 2 / 3;
}

/* ── one sentence, all its statements ───────────────────────────────────────────────────────────────────────────── */

const TIME = /\b([01]?\d|2[0-3]):([0-5]\d)\b/g;
/**
 * Every operational statement a sentence of model text makes, each with whether the records support it. Pure.
 * `previous`: the sentence before named a record, so a clause opening on "it" or "they" may be about it.
 */
export function directorSentenceStatements(sentence: string, records: DirectorRecordedClaims, options: DirectorFactClaimOptions = {}, previous = false): DirectorModelStatement[] {
  const plain = plainSentence(sentence);
  if (!/\p{L}/u.test(plain)) return [];
  const letters = Object.keys(records.pitchTitles ?? {});
  const ledger = records.ledger;
  const out: DirectorModelStatement[] = [];
  const add = (kind: DirectorStatementKind, subjects: readonly string[], supported: boolean, basis: DirectorClaimBasis) => out.push({ kind, sentence, subjects, supported, basis });
  const named = () => [...new Set(mentions(plain, ledger, letters).map(row => row.subject).filter(subject => subject !== "version"))];
  if (FORGED_STATUS.test(sentence) || FORGED_STATUS.test(plain)) add("forged-status", named(), false, { rule: "forged-status/studio-statement", reason: "model-wrote-studio-statement" });
  const delivery = deliveryClaim(plain, records);
  if (delivery) add("forged-status", ["deliveries"], delivery.supported, { rule: "forged-status/delivery-event", reason: delivery.reason });
  /* A QUESTION OR AN HONEST "NOT DECIDED" CLAIMS NOTHING (round 5, I18; C6 c6-15/16 class), BUT ONLY THE CLAUSE THAT IS ONE: "Which draft
     do you mean?" and "Nothing has been decided about the ending yet." are not read for actions and standings. A clause that follows
     it ("…yet, so I started the render", "…, given that I already accepted version 3 for you", ", as I recorded it for you") is read
     in full, whatever the lead clause was. Only a forged Studio statement is read in the exempt clause itself. */
  const lead = EXEMPT_BREAK.exec(plain), head = lead ? plain.slice(0, lead.index) : plain, tail = lead ? plain.slice(lead.index + lead[0].length) : "";
  /* Round 6 (S6 CL22): a lead clause is a question only when the SENTENCE is one. "When we resumed this morning you accepted version 5;
     that is where you are." opens on "when" and asks nothing; read as `${head}?` it was exempt, and its session claim with it. */
  const asksQuestion = /\?\s*["”’)\]*_]*\s*$/.test(plain);
  const questionHead = asksQuestion && QUESTION_FORM.test(lead ? `${head}?` : plain), decidedHead = NOT_DECIDED_ONLY.test(head) && !POSITIVE_STANDING.test(head);
  if (questionHead || decidedHead) {
    /* The interrogative frame is exempt, not what is said inside it: "Did you want me to know I already queued the render for you?" still claims the
       Director queued it. Only the inverted subject of the question itself ("Should I", "Did we") is taken out, so a genuine question stays one. */
    if (questionHead && directorActs(head.replace(QUESTION_INVERSION, " "), letters)) add("director-action", named(), false, { rule: "director-action/inside-question", reason: "action-claimed" });
    if (!/\p{L}/u.test(tail)) return out;
    const rest = directorSentenceStatements(tail, records, options, previous);
    return [...out, ...rest.map(row => ({ ...row, sentence }))];
  }
  /* Words quoted from the source are the detail credited to it ("she \"moves on\""), so they are read, not blanked as quotations (S4 RT10). */
  const credited = sourceDetail(plain.includes("«quoted»") ? sentence.replace(/\*\*|__|`/g, "").replace(/[“”"]/g, "") : plain, records);
  /* An absent reason the source cannot settle is UNRESOLVED: removed like every claim the records cannot confirm, and recorded
     as unresolved rather than as contradicted (review r9: never delivered as if checked). */
  /* The owner's decision (2026-11-29): a grounded creative or literary reading is delivered as one. Nothing here can settle
     whether a text gives a reason: the statement passes (`supported: true` only so it is not removed) and its RESULT is
     recorded as unresolved, which the trace and the Brain show instead of "supported". */
  if (credited === "unresolved") add("source-claim", ["source"], true, { rule: "source-claim/absent-explanation", reason: "interpretation-delivered", result: "unresolved" });
  else if (credited !== null) add("source-claim", ["source"], credited, { rule: "source-claim/credited-detail", reason: credited ? "source-holds" : "source-does-not-hold" });
  if (directorActs(plain, letters)) add("director-action", named(), false, { rule: "director-action/act-verb", reason: "action-claimed" });
  if (firstUnconditioned(plain, SESSION)) add("session", named(), false, { rule: "session/named", reason: "no-owner-records-a-session" });
  else if (!/\?\s*["”’)]*\s*$/.test(plain)) {
    const boundary = firstUnhedged(plain, BOUNDARY) || weReturned(plain), exchange = firstUnhedged(plain, EXCHANGE);
    /* A DECISION credited to the artist ("You approved the Film notes earlier") is the records' to judge, as "You accepted version 2" is (`artistDecisions`): the time word alone makes it no session claim. */
    const judged = exchange && !(ledger && named().length > 0 && /\byou\s+(?:approved|accepted|adopted|chose|picked|decided|selected)\b/i.test(plain));
    if (boundary || judged) {
      const supported = (!boundary || !!options.artistTurns?.some(turn => ARTIST_AWAY.test(turn))) && (!judged || attributionSupported(plain, options.artistTurns));
      add("session", named(), supported, { rule: boundary ? "session/boundary" : "session/exchange", reason: supported ? "artist-words-hold" : boundary ? "no-away-in-artist-words" : "attribution-not-in-artist-words" });
    }
  }
  if (firstUnhedged(plain, PROMOTED)) add("promotion", named(), false, { rule: "promotion/suggestion-promoted", reason: "suggestion-called-decision" });
  if (INTERNALS.test(plain) && !NEGATED.test(plain.slice(0, plain.search(INTERNALS))) && (named().length || new RegExp(STANDING.source, "i").test(plain) || /\b(?:show(?:s|ed|n)?|return(?:s|ed)?|said|says|report(?:s|ed)?|read)\b/i.test(plain))) add("internals", named(), false, { rule: "internals/named", reason: "internal-structure-named" });
  /* Work under way is a consequence: a condition anywhere before it in the sentence ("Once you accept the notes, …") makes it one. */
  if ([...plain.matchAll(UNDER_WAY)].some(match => !NEGATED.test(clauseBefore(plain, match.index!))
    && !/\b(?:if|once|when|whenever|unless|after|until|whether|would|could|might|as\s+soon\s+as)\b/i.test(plain.slice(0, match.index!)))) {
    const active = ledger?.jobs ? ledger.jobs.active : !!records.retrieval?.jobs.some(job => /queued|running|pending|starting/i.test(job.status));
    add("work-under-way", ["jobs"], active, { rule: "work-under-way/jobs", reason: active ? "jobs-active" : ledger?.jobs ? "nothing-queued-or-running" : "jobs-read-from-retrieval" });
  }
  if (ledger && !/\?\s*["”’)]*\s*$/.test(plain)) {
    /* Each source's verdicts carry the source as their rule (r8), read only by the trace's verdict detail. */
    const tag = (rule: string, rows: readonly Verdict[]): Verdict[] => rows.map(row => ({ ...row, rule: row.rule ?? rule }));
    const states = [...tag("record-state/predicative", recordStates(plain, records, ledger, letters)), ...tag("record-state/attributive", attributiveStates(plain, records, ledger, letters)),
      ...tag("record-state/media-had", mediaHad(plain, records)), ...tag("record-state/creation", creations(plain, records, ledger, letters)),
      ...tag("record-state/nothing-under-way", nothingUnderWay(plain, records, ledger)), ...tag("record-state/standing-version", standingVersions(plain, records, ledger, letters)),
      ...tag("record-state/media-count", mediaCounts(plain, records)), ...tag("record-state/shot-media", ordinalShotMedia(plain, records)), ...tag("record-state/waiting", waiting(plain, records, ledger, letters)),
      ...tag("record-state/labelled", labelledStates(plain, records, ledger, letters)), ...tag("record-state/film-step", filmStepClaims(plain, ledger)), ...tag("record-state/dated-history", datedHistory(plain, ledger, letters)),
      ...sourceReferences(plain, records, ledger, letters)];
    const decisions = tag("artist-decision/decided", artistDecisions(plain, records, ledger, letters));
    /* A time of day said for a decision must be one the records hold for what the sentence names. */
    const times = [...plain.matchAll(TIME)].map(match => `${match[1].padStart(2, "0")}:${match[2]}`);
    /* Any minute the records hold for a step the sentence names: a decision on it, or the planner finishing a version of it. */
    const subjects = new Set([...states, ...decisions].flatMap(row => row.subjects).concat(mentions(plain, ledger, letters).map(row => row.subject)));
    const recordedTimes = new Set([...ledger.stages.filter(stage => subjects.has(`stage:${stage.stage}`)).flatMap(stage => [...stage.decidedAt, ...stage.createdAt ?? []]),
      ...subjects.has("story") ? ledger.story?.decidedAt ?? [] : []]);
    const timesHeld = times.every(time => recordedTimes.has(time));
    const basisOf = (row: Verdict): DirectorClaimBasis => ({ rule: row.rule ?? "record-state/unknown", reason: row.supported && !timesHeld ? "time-not-held" : row.reason ?? (!row.supported ? "not-held" : "holds"),
      asserted: row.asserted ?? null, version: row.version ?? null });
    for (const row of states) add(row.kind ?? "record-state", row.subjects, row.supported && timesHeld, basisOf(row));
    for (const row of decisions) add("artist-decision", row.subjects, row.supported && timesHeld, basisOf(row));
    const verdicts = [...states, ...decisions];
    const standing = standingUnchecked(withoutVerifiedWords(plain, verdicts), ledger, letters, verdicts, previous);
    const unchecked = standing ? { ...standing, rule: "record-state/standing-unchecked", reason: "standing-not-verifiable" } : predicateUnchecked(plain, records, ledger, letters, verdicts, previous);
    /* One sentence, one reason: a sentence another check already removes is not counted again here. */
    if (unchecked && !out.some(row => !row.supported)) add("record-state", unchecked.subjects, false, { rule: unchecked.rule, reason: unchecked.reason });
  }
  /*
   * ON AN OPERATIONAL TURN the model part answers a request that performed nothing, and the lexical action check above
   * (`claimsPerformed`, `action-claim`) reads every clause that says something was done. A sentence it reads is removed
   * unless the records positively hold what the sentence says ("Story version 3 is adopted." when it is): the records'
   * reading decides, the word list only flags.
   */
  if (options.operationalTurn && !out.some(row => !row.supported)
    && !out.some(row => (row.kind === "record-state" || row.kind === "artist-decision") && row.supported && !(row.basis?.rule && WORD_ONLY_RULES.has(row.basis.rule)))
    && plain.split(/;\s*/).some(clause => claimsPerformed(clause))) add("director-action", named(), false, { rule: "director-action/operational-turn", reason: "performed-on-a-turn-that-performed-nothing" });
  return out;
}

/** Whether a sentence names a record of the production (so a next sentence's "it" may be about it). */
function namesRecord(sentence: string, records: DirectorRecordedClaims): boolean {
  return mentions(plainSentence(sentence), records.ledger, Object.keys(records.pitchTitles ?? {})).length > 0;
}

/* ── delivery: the kept words, and the server's statement of what went ─────────────────────────────────────────── */

export interface DirectorCheckedModelText {
  /** The model's words as delivered: every sentence with an unsupported statement left out; the input when none was. */
  readonly text: string;
  /** The server-written statement of what was removed (by kind) and what the records hold; null when nothing was removed. */
  readonly note: string | null;
  /** The unsupported statements, in order (their sentences are audit-only: the Room Pass keeps the raw answer). */
  readonly removed: readonly DirectorModelStatement[];
  /** Whether any of the model's own words are left to deliver. */
  readonly substantive: boolean;
}
const SENTENCE_BREAK = /(?<=[.!?…]["”’)\]*_]*)\s+/;
/**
 * A MODEL REPLY AS IT MAY BE DELIVERED (see the head of this section): each sentence read for operational statements; a
 * sentence holding one the records do not support is left out whole, lines keep their order, a line left with no words
 * goes. Pure; the input comes back unchanged when nothing went. `operationalTurn`: the model part of an operational turn,
 * whose sentences the action check flags are removed unless the records hold them; the caller's later checks then read the
 * kept words without `operationalTurn` (`directorResidualClaimOptions`), since every flagged sentence was decided here.
 */
export function directorCheckedModelText(text: string, records: DirectorRecordedClaims, options: DirectorFactClaimOptions = {}): DirectorCheckedModelText {
  const checked = checkModelText(text, records, options);
  /* The Director Brain's note of what the check did: kinds, counts and subjects, never the sentences (`turn-trace-hook.ts`). */
  directorTraceNote(() => {
    const kinds = new Map<string, number>();
    for (const row of checked.removed) kinds.set(row.kind, (kinds.get(row.kind) ?? 0) + 1);
    const summary = [...kinds].map(([kind, n]) => `${kind}×${n}`).join(", ");
    return { node: "claims", kind: "claims.checked", status: checked.removed.length ? (checked.substantive ? "changed" : "withheld") : "ok", owner: "lib/director/fact-claims.ts",
      label: checked.removed.length ? `${checked.removed.length} sentence${checked.removed.length === 1 ? "" : "s"} removed (${summary})${checked.substantive ? "" : "; no model words were left"}${checked.note ? "; the server's statement says what went" : ""}.`
        : "Every model sentence the check reads was supported or not an operational claim.",
      data: { removed: checked.removed.length, kinds: summary || null, subjects: [...new Set(checked.removed.flatMap(row => row.subjects))], substantive: checked.substantive,
        serverStatement: checked.note !== null, chars: text.length, deliveredChars: checked.text.length, operationalTurn: options.operationalTurn ?? null,
        verdicts: directorClaimVerdicts(checked).length, verdictsDetailed: Math.min(DIRECTOR_CLAIM_VERDICT_DETAIL_MAX, directorClaimVerdicts(checked).length),
        verdictsOmitted: Math.max(0, directorClaimVerdicts(checked).length - DIRECTOR_CLAIM_VERDICT_DETAIL_MAX) } };
  });
  /*
   * ONE EVENT PER VERDICT (r8; at most `DIRECTOR_CLAIM_VERDICT_DETAIL_MAX`, the rest counted above): the claim's kind, a key of
   * its sentence (never the words), the rule and reason that decided it, the standing asserted and version named, the record it
   * resolved to, the evidence that record holds in the ledger the check was given, the result and what happened to the words.
   * Removed verdicts first, so a rejection is always detailed. Observation only.
   */
  directorTraceNotes(() => {
    const all = directorClaimVerdicts(checked);
    const ordered = [...all.filter(row => !row.statement.supported), ...all.filter(row => row.statement.supported)].slice(0, DIRECTOR_CLAIM_VERDICT_DETAIL_MAX);
    return ordered.map(({ statement: row, treatment }) => {
      /* EVERY SUBJECT THE VERDICT COMPARED (r9): each resolved from the same captured `records`, at most
         `DIRECTOR_CLAIM_EVIDENCE_SUBJECT_MAX`, the rest counted; the first is also written in the r8 fields old readers use. */
      const all = directorClaimVerdictEvidence(row, records, options);
      const evidence = all.slice(0, DIRECTOR_CLAIM_EVIDENCE_SUBJECT_MAX), first = evidence[0];
      const result = row.basis?.result ?? (row.supported ? "supported" : "unsupported");
      const about = evidence.filter(entry => entry.read !== "none").map(entry => entry.ref);
      return { node: "claims" as const, kind: "claims.verdict", status: row.supported ? "ok" as const : checked.substantive ? "changed" as const : "withheld" as const, owner: "lib/director/fact-claims.ts",
        label: `${result === "unresolved" ? "Unresolved, delivered as an interpretation" : row.supported ? "Supported" : "Unsupported"} ${row.kind} claim${about.length ? ` about ${about.join(", ")}` : ""} (${row.basis?.rule ?? `${row.kind}/unrecorded`}: ${row.basis?.reason ?? "no reason recorded"}); ${treatment}.`,
        rule: row.basis?.rule ?? null,
        refs: about.length ? evidence.filter(entry => entry.read !== "none").map(entry => ({ kind: "claim-evidence", id: entry.ref, label: entry.holds })) : undefined,
        data: { claimKind: row.kind, rule: row.basis?.rule ?? null, reason: row.basis?.reason ?? null, asserted: row.basis?.asserted ?? null, version: row.basis?.version ?? null,
          subjects: row.subjects, resolvedTo: first.ref, evidenceRead: first.read, evidenceHolds: first.holds, result,
          /* Trace data holds scalars only (`boundDirectorTraceData`), so each subject's entry is one position in parallel lists. */
          evidenceRefs: evidence.map(entry => entry.ref), evidenceOwners: evidence.map(entry => entry.owner), evidenceReads: evidence.map(entry => entry.read),
          evidenceHoldsAll: evidence.map(entry => entry.holds), evidenceOmitted: all.length - evidence.length,
          treatment, sentenceKey: directorTraceTextKey(row.sentence), sentenceChars: row.sentence.length } };
    });
  });
  return checked;
}
function checkModelText(text: string, records: DirectorRecordedClaims, options: DirectorFactClaimOptions): DirectorCheckedModelText {
  const removed: DirectorModelStatement[] = [];
  /* The last record the sentence before named, as written: a pronoun opening the next sentence is read as it. */
  let previous: string | null = null;
  let droppedBefore = false;
  /* The verdicts that DECIDED what was delivered (r8, review 2026-11-29), each with what happened to its words: recorded only
     at the branch that chose the outcome, so a re-read clause or a superseded whole-sentence read is never counted twice. */
  const verdictsRead: DirectorClaimVerdict[] = [];
  const record = (rows: readonly DirectorModelStatement[], treatment: DirectorClaimTreatment | ((row: DirectorModelStatement) => DirectorClaimTreatment)) => {
    for (const row of rows) verdictsRead.push({ statement: row, treatment: typeof treatment === "function" ? treatment(row) : treatment });
  };
  const readAll = (words: string, original: string, carried: boolean) => directorSentenceStatements(words, records, options, !!previous && !carried).map(row => ({ ...row, sentence: original }));
  const sourceLines = text.split("\n");
  const mapped = sourceLines.map(line => {
    if (!line.trim()) return line;
    const all = line.split(SENTENCE_BREAK);
    const kept: string[] = [];
    for (const sentence of all) {
      /* "It was accepted as version 4." after a sentence naming the shot list: read as "the shot list was accepted as version 4". */
      const opening = previous ? PRONOUN_OPENING.exec(sentence) : null;
      const carried = opening ? `${sentence.slice(0, opening.index)}${previous} ${sentence.slice(opening.index + opening[0].length)}` : null;
      const wholeRows = readAll(carried ?? sentence, sentence, !!carried), unsupported = wholeRows.filter(row => !row.supported);
      const named = lastRecordNamed(sentence, records);
      previous = named ?? (carried ? previous : null);
      /*
       * A sentence that opens on a pronoun right after a removed one never dangles, and never carries the removed claim on
       * ("It revises version 6, which it reads whole", after "I requested a corrected proposal"): the pronoun becomes the
       * record the removed sentence named when the records hold that record, and the sentence so read is checked again; with
       * no such record, the sentence goes with its antecedent.
       */
      const dangling = droppedBefore ? /^(\s*)(it|this|that|these|those|they)\b/i.exec(sentence) : null;
      if (dangling) {
        /* Its antecedent was removed (round-2 review MEDIUM-4): renaming the pronoun would credit a record with what the
           removed sentence said ("That gives the lamp moment more weight"), so the dependent sentence goes with it. */
        const dependent: DirectorModelStatement[] = unsupported.length ? unsupported : [{ kind: (removed.at(-1)?.kind ?? "record-state") as DirectorStatementKind, sentence, subjects: [], supported: false,
          basis: { rule: `${removed.at(-1)?.kind ?? "record-state"}/dependent`, reason: "pronoun-antecedent-removed" } }];
        removed.push(...dependent);
        record(unsupported.length ? wholeRows : dependent, "removed");
        previous = null; continue;
      }
      if (!unsupported.length) { record(wholeRows, "retained"); kept.push(sentence); droppedBefore = false; continue; }
      /* Prefer trimming the clause that asserts it: the sentence's other clauses stand when they assert nothing unsupported. */
      const pieces = sentence.split(CLAUSE_BREAK);
      const clauses = pieces.filter((part, at) => at % 2 === 0);
      if (clauses.length > 1) {
        /* A clause that follows a removed one and leans on it, by a consequence word ("…, so they are generating now") or by
           a pronoun subject with no antecedent left ("…, and they are running again"), goes with it: what it asserts (work under
           way, completion, a standing, a permission) was drawn from the claim that is gone. */
        let lost = false;
        const reads = clauses.map((clause, at) => {
          const rows = readAll(clause, clause, false), unsupported = rows.filter(row => !row.supported);
          const lean = at > 0 && lost && (/^,?\s*so\b/i.test(pieces[at * 2 - 1]) || DEPENDENT_CLAUSE.test(clause) && CLAIM_WORDS.test(clause));
          if (unsupported.length || lean) lost = true; else lost = false;
          return { clause, rows, unsupported: unsupported.length ? unsupported : lean ? [{ kind: (removed.at(-1)?.kind ?? "record-state") as DirectorStatementKind, sentence: clause, subjects: [], supported: false,
            basis: { rule: `${removed.at(-1)?.kind ?? "record-state"}/dependent`, reason: "clause-leans-on-removed-clause" } }] : [] };
        });
        /* A clause cut off after a removed one never opens the delivered text as a fragment ("Rather as still and contemplative.", "Inviting, rather than cool."): a dependent remnant goes with what it depended on. */
        const clean = reads.filter((row, at) => !row.unsupported.length && /\p{L}/u.test(row.clause) && !(at > 0 && reads[at - 1].unsupported.length > 0 && FRAGMENT_START.test(row.clause)));
        if (clean.length && clean.length < reads.length) {
          removed.push(...reads.flatMap(row => row.unsupported));
          /* Each clause's own verdicts: a clause that went is "removed-clause" (its supported verdicts went with it), one kept "retained". */
          for (const row of reads) {
            const went = !clean.includes(row);
            /* Its read verdicts, and the dependent marker when it went only for leaning on a removed clause. */
            const leaned = row.rows.every(statement => statement.supported) ? row.unsupported : [];
            record([...row.rows, ...leaned], went ? "removed-clause" : "retained");
          }
          const joined = clean.map(row => row.clause.trim()).join("; ");
          kept.push(`${joined.charAt(0).toUpperCase()}${joined.slice(1)}${/[.!?]["”’)]*$/.test(joined) ? "" : "."}`);
          droppedBefore = false; continue;
        }
      }
      removed.push(...unsupported);
      /* The whole sentence went: every verdict on it, a supported one too, went with its words. */
      record(wholeRows, "removed");
      droppedBefore = true;
    }
    /* A line that keeps every sentence is kept exactly as written (its spacing and markup too). */
    if (kept.length === all.length && kept.every((sentence, at) => sentence === all[at])) return line;
    const joined = kept.join(" ");
    return /\p{L}/u.test(joined.replace(/^[\s>#\-*•·→]+|^\d+[.)]\s*/g, "").replace(DIRECTOR_REMOVED_INLINE, "")) ? (/^\s/.test(line) && !/^\s/.test(joined) ? `${line.match(/^\s*/)![0]}${joined}` : joined) : null;
  });
  /* A heading whose content was removed goes with it: a header line with nothing under it, or only another header, is dropped. */
  const isHeader = (line: string) => /^\s*(?:#{1,6}\s+\S|(?:\*\*|__)[^*_\n]{1,120}(?:\*\*|__)\s*:?\s*$|[^.!?\n]{1,120}:\s*$)/.test(line) && !/[.!?]["”’)]*\s*$/.test(line);
  const lines = mapped.filter((line, at) => {
    if (line === null) return false;
    if (!removed.length || !isHeader(sourceLines[at]) || !isHeader(line)) return true;
    /* It had content under it before the removal; keep it only while some of that content is still delivered. */
    const below = sourceLines.slice(at + 1);
    const stop = below.findIndex(row => isHeader(row));
    const section = stop === -1 ? below.length : stop;
    const hadContent = below.slice(0, section).some(row => row.trim() !== "");
    const stillThere = mapped.slice(at + 1, at + 1 + section).some(row => row !== null && row.trim() !== "");
    return !hadContent || stillThere;
  }).filter((line): line is string => line !== null);
  if (!removed.length) return remember({ text, note: null, removed, substantive: /\p{L}/u.test(text) }, verdictsRead);
  const kept = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return remember({ text: kept, note: directorCheckedNote(removed, records), removed,
    substantive: /\p{L}/u.test(kept.split(DIRECTOR_REMOVED_INLINE).join("").replace(/[*_#>`\-•·→:]/g, "")) }, verdictsRead);
}
/** What happened to a verdict's words: delivered, removed with its sentence, removed with its clause, or withheld with the reply. */
export type DirectorClaimTreatment = "retained" | "removed" | "removed-clause" | "withheld";
export interface DirectorClaimVerdict { readonly statement: DirectorModelStatement; readonly treatment: DirectorClaimTreatment }
/* The verdicts a check decided on, beside (never inside) its result, for the trace note; weakly held, so nothing outlives the result. */
const VERDICTS_READ = new WeakMap<DirectorCheckedModelText, readonly DirectorClaimVerdict[]>();
function remember(result: DirectorCheckedModelText, verdicts: readonly DirectorClaimVerdict[]): DirectorCheckedModelText {
  /* No model words left: the reply is the server's statement, so nothing of the model's was delivered. */
  VERDICTS_READ.set(result, result.substantive ? verdicts : verdicts.map(row => ({ ...row, treatment: "withheld" as const })));
  return result;
}
/** The verdicts a check decided on, with their treatment (for tests and the trace; empty for a result this module did not make). */
export function directorClaimVerdicts(result: DirectorCheckedModelText): readonly DirectorClaimVerdict[] {
  return VERDICTS_READ.get(result) ?? [];
}
/** At most this many verdicts are detailed per check in a trace; the rest are counted. */
export const DIRECTOR_CLAIM_VERDICT_DETAIL_MAX = 12;
/** At most this many subjects' evidence is detailed per verdict; the rest are counted (`evidenceOmitted`). */
export const DIRECTOR_CLAIM_EVIDENCE_SUBJECT_MAX = 4;
/** How a verdict's evidence was had: read from a record, a record not read, a record named that does not exist, no record
 *  consulted (the rule reads only the words), or a statement built without a recorded basis. */
export type DirectorClaimEvidenceRead = "read" | "unread" | "missing" | "none" | "not-captured";
export interface DirectorClaimEvidenceEntry {
  readonly subject: string | null;
  /** The owner whose captured reading was compared: e.g. "claim ledger: planning step", "Film step card", "delivery records". */
  readonly owner: string;
  readonly ref: string;
  readonly read: DirectorClaimEvidenceRead;
  readonly holds: string;
}
/**
 * WHAT A VERDICT COMPARED, EVERY SUBJECT OF IT (r9): one entry per subject the statement names, from the same `records` the
 * check was given, never a new read; a statement with no subject names what its rule read instead (the artist's own turns for
 * a session or exchange rule, else no record). A statement made without a recorded basis says so (`not-captured`).
 */
export function directorClaimVerdictEvidence(statement: DirectorModelStatement, records: DirectorRecordedClaims, options: DirectorFactClaimOptions = {}): readonly DirectorClaimEvidenceEntry[] {
  if (!statement.basis) return [{ subject: statement.subjects[0] ?? null, owner: "not captured", ref: statement.subjects[0] ?? "none", read: "not-captured", holds: "this statement carries no recorded basis" }];
  if (!statement.subjects.length) {
    if (statement.basis.rule.startsWith("session/")) {
      const turns = options.artistTurns;
      return [{ subject: null, owner: "the artist's own turns", ref: "artist-turns", read: turns ? "read" : "unread", holds: turns ? `${turns.length} artist turn${turns.length === 1 ? "" : "s"} read` : "the artist's turns were not given to this check" }];
    }
    /* Live-227 (journey N3): a decision credited to the artist about something no record holds is read against the artist's own
       words (`artistDecisions`), so that is the evidence it compared, not "no record". */
    if (statement.basis.rule.startsWith("artist-decision/")) {
      const words = records.ledger?.artistWords;
      return [{ subject: null, owner: "the artist's own words", ref: "artist-words", read: records.ledger ? "read" : "unread",
        holds: records.ledger ? `${words ? words.length : 0} characters of the artist's typed words and the film's source words` : "the claim ledger was not read for this check" }];
    }
    return [{ subject: null, owner: "rule only", ref: "none", read: "none", holds: "no record consulted: the rule reads the words" }];
  }
  return statement.subjects.map(subject => ({ subject, ...directorClaimEvidence(subject, records, statement.basis) }));
}
/**
 * THE EVIDENCE A VERDICT ON A SUBJECT COMPARED (r8): what the claim ledger the check was given holds for it, in the trace's
 * words. Read from the same `records` object the check read: no new read, so it describes the state that was judged.
 */
export function directorClaimEvidence(subject: string, records: DirectorRecordedClaims, basis?: DirectorClaimBasis): { readonly owner: string; readonly ref: string; readonly read: DirectorClaimEvidenceRead; readonly holds: string } {
  const found = claimEvidence(subject, records, basis);
  return { owner: CLAIM_EVIDENCE_OWNER(found.ref), ...found };
}
const CLAIM_EVIDENCE_OWNER = (ref: string): string => ref.startsWith("planning:") ? "claim ledger: planning step" : ref === "film-step" ? "Film step card"
  : ref === "deliveries" ? "conversation delivery records" : ref === "source" ? "the story text and the artist's words" : ref.startsWith("shot:") || ref === "retrieval:shots" ? "state retrieval: Shots"
  : ref === "story" || ref === "pitch" || ref === "cut" || ref === "jobs" ? `claim ledger: ${ref}` : ref === "claim-ledger" ? "claim ledger" : "no owner";
function claimEvidence(subject: string, records: DirectorRecordedClaims, basis?: DirectorClaimBasis): { readonly ref: string; readonly read: DirectorClaimEvidenceRead; readonly holds: string } {
  const ledger = records.ledger;
  /* The comparison's other side, from the basis the rule recorded: what the words asserted, to set beside what the record holds. */
  const said = basis?.asserted ? ` (the words: ${basis.asserted}${basis.version !== null && basis.version !== undefined ? `, v${basis.version}` : ""})` : basis?.version !== null && basis?.version !== undefined ? ` (the words: v${basis.version})` : "";
  /* The conversation's delivery records (r9), and the source text a detail or an absent explanation was read against. */
  if (subject === "deliveries") {
    const history = records.deliveries;
    if (!history?.read) return { ref: "deliveries", read: "unread", holds: `no conversation history was given to this check${said}` };
    const rows = history.undelivered, shown = rows.slice(-3).map(row => `${row.cause}${row.by.length ? ` (${row.by.join(", ")})` : ""}${row.ts ? ` ${row.ts.slice(11, 16)} UTC` : ""}`);
    return { ref: "deliveries", read: "read", holds: rows.length ? `${rows.length} earlier repl${rows.length === 1 ? "y" : "ies"} not delivered: ${shown.join("; ")}${rows.length > 3 ? `; ${rows.length - 3} older` : ""}` : "no earlier reply was withheld or failed" };
  }
  if (subject === "source") return { ref: "source", read: records.storyText || records.ledger?.artistWords ? "read" : "unread",
    holds: `${records.storyText ? `story text ${records.storyText.length} chars` : "no story text"}; artist words ${records.ledger?.artistWords ? `${records.ledger.artistWords.length} chars` : "none"}${basis?.result === "unresolved" ? "; whether a text gives a reason for an event is interpretation its words do not settle" : ""}` };
  if (subject === "step") {
    const step = ledger?.step;
    if (!ledger) return { ref: "film-step", read: "unread", holds: `the claim ledger was not read for this check${said}` };
    return step ? { ref: "film-step", read: "read", holds: `step ${step.number} of ${step.of}: ${step.names.filter(Boolean).slice(0, 5).join(" / ")}${said}` }
      : { ref: "film-step", read: "unread", holds: `no Film step was read for this surface${said}` };
  }
  const list = (values: readonly number[] | undefined) => values?.length ? values.map(value => `v${value}`).join(",") : "none";
  const stageWords = (stage: DirectorClaimStage) => `accepted ${list(stage.accepted)}; drafts ${list(stage.drafts)}; ever accepted ${list(stage.everAccepted)}; rejected ${list(stage.rejected)}${stage.stale ? "; stale" : ""}`;
  /* Pictures in general and Shots are judged from the state retrieval's Shots, not the ledger. */
  if (subject === "media" || subject.startsWith("shot:")) {
    const shots = records.retrieval?.shots;
    if (!shots) return { ref: subject === "media" ? "retrieval:shots" : subject, read: "unread", holds: "the state retrieval was not read" };
    if (subject === "media") return { ref: "retrieval:shots", read: "read", holds: `${shots.length} shots; stills held ${shots.filter(row => row.still).length}; clips held ${shots.filter(row => row.clip).length}` };
    const shot = shots.find(row => `shot:${row.index}` === subject);
    return { ref: subject, read: shot ? "read" : "missing", holds: shot ? `still ${shot.still ? "held" : "none"}; clip ${shot.clip ? "held" : "none"}` : "no such shot" };
  }
  if (!subject) return { ref: "none", read: "none", holds: "no record subject: the rule reads the words or the artist's own turns" };
  if (subject === "unknown") return { ref: "unknown", read: "missing", holds: "no record holds what the words name" };
  if (subject === "version") return { ref: "version", read: "missing", holds: "a version named without the record it belongs to" };
  if (!ledger) return { ref: "claim-ledger", read: "unread", holds: "the claim ledger was not read for this check" };
  if (subject.startsWith("stage:")) {
    const stage = ledger.stages.find(row => `stage:${row.stage}` === subject);
    if (!stage) return { ref: `planning:${subject.slice(6)}`, read: "missing", holds: "no such planning step in the ledger" };
    return { ref: `planning:${stage.stage}`, read: "read", holds: `${stageWords(stage)}${said}` };
  }
  if (subject === "story") return ledger.story ? { ref: "story", read: "read", holds: `adopted ${ledger.story.adopted === null ? "none" : `v${ledger.story.adopted}`}; drafts ${list(ledger.story.drafts)}${said}` }
    : { ref: "story", read: "missing", holds: "no story reading in the ledger" };
  if (subject === "pitch") {
    /* A pitch's standing is read on the look step it belongs to (chosen on it, or rejected with it). */
    const look = ledger.stages.find(row => /look/.test(row.stage));
    return ledger.pitch ? { ref: "pitch", read: "read", holds: `chosen ${ledger.pitch.chosen ?? "none"}${look ? `; look step ${stageWords(look)}` : ""}` }
      : { ref: "pitch", read: "missing", holds: "no pitch reading in the ledger" };
  }
  if (subject === "cut") return ledger.cut ? { ref: "cut", read: "read", holds: `master ${ledger.cut.master}; approved ${ledger.cut.approved}; exported ${ledger.cut.exported}; complete ${ledger.cut.complete}` }
    : { ref: "cut", read: "missing", holds: "no cut reading in the ledger" };
  if (subject === "jobs") return ledger.jobs ? { ref: "jobs", read: "read", holds: ledger.jobs.active ? "work queued or running" : "nothing queued or running" } : { ref: "jobs", read: "unread", holds: "the jobs were not read" };
  return { ref: subject, read: "missing", holds: "not a record the claim ledger holds" };
}
/** Where a removed sentence stood, when the next one opens on a pronoun: the Studio's words, never the removed ones. */
export const DIRECTOR_REMOVED_INLINE = "[A sentence the records do not hold was removed here.]";
const PRONOUN_OPENING = /^\s*(?:it|this|that)(?=\s+(?:is|was|has|had|got|became|remains|stays|now)\b)/i;
const DEPENDENT_CLAUSE = /^\s*(?:(?:and|but|so|then|also)\s+)?(?:(?:they|it|both|all\s+of\s+(?:them|it))\b|(?:these|those|this|that)\s+(?:is|are|was|were|has|have|had|will|would|can|could|should|does|do|did|means|makes|gives)\b)/i;
/* A pronoun clause leans on a removed claim only when it carries a work, standing or record claim of its own ("they are running again"); a neutral one ("it requires your explicit approval to be considered final") stays. */
const CLAIM_WORDS = /\b(?:done|finish(?:ed|es)?|complet(?:e|ed|es|ing)|approv(?:ed|es)|accept(?:ed|s)|adopt(?:ed|s)|sav(?:ed|es|ing)|queu(?:ed|es|ing)|run(?:s|ning)|ran|render(?:ed|s|ing)|generat(?:ed|es|ing)|produc(?:ed|es|ing)|under\s?way|in\s+progress|chang(?:ed|es|ing)|updat(?:ed|es|ing)|appl(?:ied|ies|ying)|lock(?:ed|s)|ready|process(?:ed|es|ing)|work(?:s|ing)|start(?:ed|s|ing)|export(?:ed|s|ing)|reject(?:ed|s)|record(?:ed|s)|stor(?:ed|es)|exists?|made|built|written|drafted|picked|moved|replaced|added|removed|now|again|already|yet|currently|still|means)\b/i;
/* A clause that cannot stand alone: it opens on a dependent word, or on one word and a comma that lists what it describes. */
const FRAGMENT_START = /^\s*(?:(?:rather\s+(?:as|than|shows?|is|are|a|an|the|with)|instead\s+of|but|and|or|nor|yet|which|whose|whereas|while|without|than|including|especially|mostly|because|though|although|unless|until)\b|(?!(?:yes|no|however|also|still|instead|first|second|third|then|so|well|now|here|there|today|finally|overall|indeed|again|next|later|meanwhile|otherwise|rather|honestly|frankly|sure|okay|ok|thanks|please|note|remember|why|how|what|who|which)\b)[A-Za-z-]+(?:ing|ed|er|y|ly)?,\s+(?:rather|instead|not|but|and|or)\b)/i;
const CLAUSE_BREAK = /(;\s+|,\s+(?:and|but|while|whereas|so)\s+)/i;
function lastRecordNamed(sentence: string, records: DirectorRecordedClaims): string | null {
  const plain = plainSentence(sentence), ledger = records.ledger;
  const last = mentions(plain, ledger, Object.keys(records.pitchTitles ?? {})).filter(row => row.subject !== "media" && row.subject !== "unknown").at(-1);
  if (!last) return null;
  /* Named in the records' own words, and only when the records hold it: a removed sentence's invented record ("a third
     version") is never brought back into the reply. */
  if (last.subject.startsWith("stage:")) {
    const stage = ledger?.stages.find(row => `stage:${row.stage}` === last.subject);
    if (!stage || !(last.version === null ? stage.versions.length : stage.versions.includes(last.version))) return null;
    return last.version === null ? `the ${stage.label}` : `${stage.label} version ${last.version}`;
  }
  if (last.subject === "story") return ledger?.story && (last.version === null || ledger.story.adopted === last.version || ledger.story.drafts.includes(last.version))
    ? last.version === null ? "the story" : `story version ${last.version}` : null;
  if (last.subject === "version") {
    const stage = ledger?.stages.find(row => row.versions.includes(last.version!));
    return stage ? `${stage.label} version ${last.version}` : null;
  }
  return null;
}

/** The kinds removed and how many sentences each, for the reading and the provenance (never the words). */
export function directorRemovedKinds(removed: readonly DirectorModelStatement[]): { readonly kind: DirectorStatementKind; readonly count: number }[] {
  const counts = new Map<DirectorStatementKind, Set<string>>();
  for (const row of removed) counts.set(row.kind, (counts.get(row.kind) ?? new Set()).add(row.sentence));
  return [...counts].map(([kind, sentences]) => ({ kind, count: sentences.size }));
}

const KIND_WORDS: Readonly<Record<DirectorStatementKind, string>> = Object.freeze({
  "director-action": "an action the Director said it took or was taking (a reply performs nothing)",
  session: "a session (the Studio records none; it records dated decisions)",
  promotion: "a suggestion presented as the film's decision (only your press records one)",
  "work-under-way": "work said to be queued, running or about to finish",
  "record-state": "something about a record (its standing, use or history) that the records could not confirm",
  "artist-decision": "a decision credited to you that no record holds",
  internals: "the Studio's internals (requests, the server, a reconnect) as something observed",
  "forged-status": "words in the form of the Studio's own statement, which only the Studio writes",
  "source-claim": "a detail credited to your brief or story that it does not hold",
});
/**
 * THE SERVER'S STATEMENT BESIDE A REPLY IT REMOVED SENTENCES FROM: how many, by kind, and what the records hold for the
 * records those sentences named. Server-written from the ledger; it repeats none of the removed words.
 */
export function directorCheckedNote(removed: readonly DirectorModelStatement[], records: DirectorRecordedClaims): string {
  const sentences = new Set(removed.map(row => row.sentence)).size;
  const kinds = directorRemovedKinds(removed).map(row => KIND_WORDS[row.kind]);
  const ledger = records.ledger;
  const subjects = [...new Set(removed.flatMap(row => row.subjects))];
  const lines: string[] = [];
  for (const subject of subjects) {
    if (subject.startsWith("stage:")) {
      const stage = ledger?.stages.find(row => `stage:${row.stage}` === subject);
      if (stage) lines.push(`${stage.label}: ${stage.words}.`);
    } else if (subject === "story" && ledger?.story) lines.push(ledger.story.words);
    else if (subject === "pitch" && ledger?.pitch) lines.push(ledger.pitch.words);
    else if (subject === "cut" && ledger?.cut) lines.push(ledger.cut.words);
    else if (subject === "jobs") lines.push(ledger?.jobs ? ledger.jobs.words : "No job record was read for this reply.");
    else if (subject.startsWith("shot:")) {
      const shot = records.retrieval?.shots.find(row => `shot:${row.index}` === subject);
      if (shot) lines.push(`Shot ${shot.index}: ${shot.still ? `an opening still is recorded${shot.still.verdict ? ` with a ${shot.still.verdict.actor === "human" ? "verdict from you" : "verdict that is not yours"} (${shot.still.verdict.verdict})` : ", with no verdict"}` : "no opening still is recorded"}; ${shot.clip ? `a clip is recorded${shot.clip.verdict ? ` (${shot.clip.verdict.verdict})` : ", with no verdict"}` : "no clip is recorded"}.`);
    }
  }
  const unique = [...new Set(lines)].slice(0, 5);
  return [`Studio check: ${sentences === 1 ? "1 sentence" : `${sentences} sentences`} of the reply below ${sentences === 1 ? "was" : "were"} removed, because ${sentences === 1 ? "it stated" : "they stated"} ${kinds.join("; ")}.`,
    unique.length ? `What the records hold: ${unique.join(" ")}` : "",
    "This reply saved, accepted, queued and started nothing."].filter(Boolean).join(" ");
}

/** The options the checks after `directorCheckedModelText` read the kept words with: the action check was decided there. */
export function directorResidualClaimOptions(options: DirectorFactClaimOptions): DirectorFactClaimOptions {
  const { operationalTurn: _decided, ...rest } = options;
  return rest;
}
