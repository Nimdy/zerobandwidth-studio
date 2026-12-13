/**
 * THE FILM CONVERSATION, READ AS A CONVERSATION (owner, 2026-12-04: "the chat box is suppose to be the chat box"). The
 * transcript keeps every record's exact words; this only decides what its bubbles say. One event is said once: the records of
 * a pass that has only just started, or of a decision the artist has just made, fold under the reply that already said so. The
 * Studio's own record sentences are said in the artist's words, with the exact text one press away. The artist's words and
 * the Director's written answers are never reworded. Pure: nothing stored changes, so an old project's history reads well too.
 */
import type { DirectorConversationMessage, DirectorConversationSnapshot } from "./conversation-types";
import { FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD } from "@/lib/projects/planning/film-fix-note";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";

/** Each Film planning stage as the artist knows it. */
const STAGE: Readonly<Record<string, { readonly name: string; readonly many?: boolean }>> = {
  "film-notes": { name: "story breakdown" }, "film-look": { name: "three looks", many: true }, "film-design-style": { name: "visual style" },
  "film-design-presence": { name: "cast" }, "film-design-place": { name: "places", many: true }, "film-design-props": { name: "props", many: true },
  "film-design-angles": { name: "new angles", many: true }, "film-scenes": { name: "scenes", many: true }, "film-blocking": { name: "blocking" }, "film-shots": { name: "shot list" },
};
/** A stage in the artist's words ("visual style"), or null for one that is not a Film stage. */
export const filmStagePlainName = (stage: string | null | undefined): string | null => STAGE[stage ?? ""]?.name ?? null;
const your = (stage: string) => `your ${STAGE[stage].name}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Longest record name first, so "Film locations plan" is not read as "Film places". */
const RECORD_NAMES = Object.keys(STAGE).map(stage => [planningStageName(stage), stage] as const).sort((a, b) => b[0].length - a[0].length);
const stageOfRecordName = (name: string) => RECORD_NAMES.find(([record]) => record.toLowerCase() === name.trim().toLowerCase())?.[1] ?? null;

/** One bubble: the message, what it says, and the records of the same event that are kept under its Details. */
export interface DirectorConversationRow {
  readonly message: DirectorConversationMessage;
  readonly text: string;
  /** The record's own words, when the bubble says them more plainly. */
  readonly exact: string | null;
  readonly folded: readonly DirectorConversationMessage[];
}
type State = Pick<DirectorConversationSnapshot["state"], "planningStages" | "artifacts" | "proofAuthorizations"> | null | undefined;

/** The accepted look's places, by key: each place's own name. */
export function filmLookPlaceNames(artifacts: readonly { readonly kind: string; readonly status: string; readonly content: unknown }[] | null | undefined): ReadonlyMap<string, string> {
  const look = (artifacts ?? []).find(row => row.kind === "film.look" && row.status === "accepted")?.content as { chosen?: unknown; pitches?: readonly { letter: string; places: readonly { id: string; name: string }[] }[] } | undefined;
  return new Map((look?.pitches?.find(row => row.letter === look.chosen)?.places ?? []).map(row => [row.id, row.name]));
}
/** What an artist's button press says: its own short words, where the record is a long instruction for the planner. */
function pressWords(text: string): string {
  if ([FILM_FIX_NOTE_HEAD, FILM_FIX_NOTE_PLAIN_HEAD].some(head => text.startsWith(`${head}\n`))) return "Fix what the checks found, and keep the rest.";
  if (/^Adopt this exact story version \d+ and start Film Notes\.$/.test(text)) return "Use this story.";
  if (/^Start Film Notes\.$/.test(text)) return "Read my story.";
  if (/^Accept this .+ proposal and continue text planning\.$/.test(text)) return "Yes, continue.";
  if (/^Cancel this proof authorization\.$/.test(text)) return "Stop drawing.";
  if (/^Prepare the new characters and locations from this exact story and direction\.$/.test(text)) return "Prepare the new people and places.";
  if (/^Link the reviewed new identities in a new unaccepted Film Pitch version\./.test(text)) return "Put them in the look.";
  return text;
}

/** The Studio's own record sentences, in the artist's words. A sentence this does not know keeps its meaning, with the records' names replaced. */
function recordWords(text: string, stage: string | null, running: string | null, writing: boolean): string {
  let found: RegExpExecArray | null;
  if (stage === "film-design-style" && text.startsWith("The creative Planner finished ")) return "I wrote your visual style.";
  if (stage && (found = /^(?:The creative Planner finished|This pass reused recorded) /.exec(text))) return `${capital(your(stage))} ${STAGE[stage].many ? "are" : "is"} ready.`;
  if (stage && text.startsWith(`${planningStageName(stage)} was cancelled.`)) return `${capital(your(stage))} ${STAGE[stage].many ? "were" : "was"} stopped before ${STAGE[stage].many ? "they were" : "it was"} finished.`;
  if (stage && text.startsWith(`${planningStageName(stage)} failed:`)) return `I couldn't finish ${your(stage)}. Nothing you chose was changed.`;
  if (/^(?:The creative Planner is (?:working|developing)|Your request for three Film directions is queued)/.test(text) || /^.+ is queued\. Its result will appear in this conversation\.$/.test(text))
    return stage ? `I'm working on ${your(stage)}.` : "I'm working on it.";
  if ((found = /^Adopted story version \d+ exactly as reviewed\./.exec(text))) return /did not start|failed:/.test(text) ? "Your story is saved. I couldn't start reading it yet." : "Your story is saved. I started reading it.";
  if (/^Film Notes (?:is|was) /.test(text)) return "I started reading your story.";
  if ((found = /^(.+?) version \d+ (?:is accepted through the existing artist gate|was accepted)\./.exec(text))) {
    const accepted = stageOfRecordName(found[1]);
    if (accepted) {
      const next = /\bI queued (.+?)(?: · .+?)? for your review\b/.exec(text), following = next ? stageOfRecordName(next[1]) : null;
      const said = accepted === "film-look" ? "Your look is chosen." : `You accepted ${your(accepted)}.`;
      const board = /It was not written onto the board: (.+?)\. To try/.exec(text);
      const dropped = /(?:^|\. )([^.]*\bdropped\b[^.]*\.)/.exec(text)?.[1] ?? "";
      const drawing = /I'm drawing \d+ new pictures? of your places\./.exec(text)?.[0] ?? "", unstarted = /Some pictures did not start: .+ on the page\./.exec(text)?.[0] ?? "";
      return [said, drawing, unstarted, board ? `It isn't on your board yet: ${board[1]}.` : "", dropped, following ? `I started on ${your(following)}.` : ""].filter(Boolean).join(" ");
    }
  }
  if (/^Your exact Film Notes version \d+ is accepted\./.test(text)) return "You accepted your story breakdown.";
  if ((found = /^Pitch ([ABC]) is accepted through/.exec(text))) return `Look ${found[1]} is chosen.`;
  if (/^I requested a corrected proposal from the Planner/.test(text)) return `${writing ? "I'm writing" : "I wrote"} ${running ? your(running) : "it"} again with your change.`;
  if ((found = /^An earlier (.+?) (?:proposal|review|question) is history\./.exec(text))) return `An earlier version of ${stageOfRecordName(found[1]) ? your(stageOfRecordName(found[1])!) : "this"}.`;
  if (/^I queued three Film directions from accepted Notes/.test(text)) return "I started writing three looks.";
  if ((found = /^I linked (.+?) in a new unaccepted Film place version\./.exec(text))) return `${found[1]} is linked to this place.`;
  if ((found = /^I created (.+?) in Canvas Locations from this exact design/.exec(text))) return `I made ${found[1]} a new location. It has no picture yet.`;
  if (/^I recorded your visual-development authorization:/.test(text)) return "I'll draw those pictures, one at a time.";
  if (/^Your authorized concept proof set is complete/.test(text)) return "The pictures you asked for are ready.";
  if (/^Your proof authorization is cancelled\./.test(text)) return "The pictures were stopped.";
  if (/^The authorized proof work stopped/.test(text)) return "I couldn't finish the pictures. The reason is under Details.";
  if (/^Your (?:visual development request|bounded proof request|authorized (?:proof set|concept proof work)) is |^The Studio is admitting the next authorized/.test(text)) return "I'm drawing the pictures you asked for.";
  return RECORD_NAMES.reduce((said, [record, name]) => said.replace(new RegExp(`\\b${record}\\b`, "gi"), your(name)), text).replace(/(^|[.!?]\s+)your /g, "$1Your ");
}

/**
 * The bubbles of a Film conversation, oldest first, from the messages shown. A folded record keeps its place under the
 * Details of the reply, or of the record, that says the same thing.
 */
export function directorConversationRows(messages: readonly DirectorConversationMessage[], state: State): DirectorConversationRow[] {
  const stages = state?.planningStages ?? [];
  const jobs = new Map(stages.flatMap(row => row.keys.flatMap(key => key.jobs.map(job => [job.id, { stage: row.stage, key: key.key, status: job.status }] as const))));
  const keyOfArtifact = new Map((state?.artifacts ?? []).map(row => [row.id, row.key ?? ""]));
  const stageOfKind = new Map(stages.map(row => [row.kind, row.stage]));
  const stageOfArtifact = new Map((state?.artifacts ?? []).map(row => [row.id, stageOfKind.get(row.kind) ?? null]));
  const placeNames = filmLookPlaceNames(state?.artifacts);
  const proofs = new Map((state?.proofAuthorizations ?? []).map(row => [`director-proof-authorization:${row.authorizationId}`, row]));
  /* What each reply of the conversation says it did: the ids of the records its own outcome names. */
  const replies = messages.filter(row => row.role === "assistant" && row.conversation?.outcome)
    .map(row => ({ id: row.id, at: row.ts, names: JSON.stringify(row.conversation!.outcome!.statements) }));
  const replyNaming = (id: string | null | undefined) => id ? replies.find(row => row.names.includes(id))?.id ?? null : null;
  /* The reply to the press that made a decision is written right after it; a later answer that only mentions it is not that reply. */
  const replyDeciding = (id: string | null | undefined, at: string) => id ? replies.find(row => row.names.includes(id) && row.names.includes('"claim":"accepted"') && row.at >= at && Date.parse(row.at) - Date.parse(at) < 60_000)?.id ?? null : null;
  const home = new Map<string, string>();
  for (const row of messages) {
    const said = row.conversation;
    if (row.role !== "assistant" || said?.kind !== "milestone") continue;
    const proof = proofs.get(row.id), job = jobs.get(said.jobId ?? "");
    const going = row.id.startsWith("director-planning:") ? job?.status === "queued" || job?.status === "running"
      : proof ? ["waiting-planner", "authorized", "ready", "admitting", "running"].includes(proof.status) : false;
    /* Work under way is the Now strip's to say; a decision is said by the reply to the press that made it. */
    const to = proof ? going ? replyNaming(proof.authorizationId) ?? replyNaming(proof.plannerJobId) : null
      : row.id.startsWith("director-accepted:") ? replyDeciding(said.artifactId, row.ts) : going ? replyNaming(said.jobId) : null;
    if (to && messages.some(other => other.id === to)) home.set(row.id, to);
  }
  return messages.filter(row => !home.has(row.id)).map(message => {
    const said = message.conversation, folded = messages.filter(row => home.get(row.id) === message.id);
    const job = jobs.get(said?.jobId ?? ""), stage = job?.stage ?? stageOfArtifact.get(said?.artifactId ?? "") ?? null;
    const running = /planning-job\/([\w-]+)/.exec(said?.outcome ? JSON.stringify(said.outcome.statements) : "")?.[1] ?? null;
    const known = (name: string | null | undefined) => name && STAGE[name] ? name : null;
    /* Only what the Studio wrote is reworded; a Director's answer carries a reading and stays as it was written. */
    const text = message.role === "user" ? pressWords(message.text)
      : !said?.reading && (said?.source === "planner" || said?.source === "system" || said?.source === "artist") ? recordWords(message.text, known(stage), known(jobs.get(running ?? "")?.stage), ["queued", "running"].includes(jobs.get(running ?? "")?.status ?? "")) : message.text;
    /* One place at a time: "You accepted your places" was said of one of four (owner's film, 2026-12-04). */
    const decided = text !== message.text && said?.outcome ? JSON.stringify(said.outcome.statements) : "", accepted = decided ? (state?.artifacts ?? []).find(row => row.kind === "film.design.place" && decided.includes(row.id)) : undefined;
    const place = text === message.text ? undefined : stage === "film-design-place" ? placeNames.get(job?.key ?? keyOfArtifact.get(said?.artifactId ?? "") ?? "") : accepted ? placeNames.get(accepted.key ?? "") : undefined;
    const named = place ? text.replace(/\byour places (are|were)\b/gi, (_all, verb: string) => `${place} ${verb === "are" ? "is" : "was"}`).replace(/\byour places\b/gi, place).replace("before they were finished", "before it was finished") : text;
    return { message, text: named, exact: named === message.text ? null : message.text, folded };
  });
}
