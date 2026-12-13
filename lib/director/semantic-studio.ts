import "server-only";
/**
 * THE STUDIO-WIDE SEMANTIC ADAPTERS (r14, owner directive 2026-11-29: "the artist talks naturally to the Director across the
 * Studio; the local 35B reads the words; the application resolves targets from records, validates arguments through each
 * family's EXISTING parser, and reaches the EXISTING owner").
 *
 * One adapter per integrated catalogue kind, keyed by `DirectorOperationKind` (`operation-catalogue.ts` is the one registry
 * of command kinds; this map `satisfies` a partial record of it, so it can never name a kind the catalogue lacks). Each:
 *  - `available(ctx)`: whether the Studio can do it in the current state, read from the records (the reading is told only
 *    these, one line each, `says`);
 *  - `build(args, ctx)`: the exact command, every id, sha and binding read from the RECORDS (the displayed question, story
 *    draft, board, still or cut review) and only the artist's own values from the reading's arguments, validated by the
 *    family's own parse function; or one question (`clarify`), or an honest sentence (`unsupported`);
 *  - `rebuild(command, ctx)`: the same command rebuilt from the records as they are now, so a card press is refused when
 *    anything it was built from has changed;
 *  - `card(command, ctx)`: for kinds that save, create, record a decision, adopt, authorize or apply, what the artist's
 *    press will do, what stays, and what it does not do.
 * `mode` is "direct" only for the kinds `DIRECTOR_SEMANTIC_DIRECT_KINDS` lists (reads, previews and unadopted drafts);
 * every other kind is a card. The interpretation is never its own authorization: a card runs only on the artist's press,
 * through the existing owner, which checks the shared semantic basis (`semantic-basis.ts`).
 *
 * Never: a fabricated typed phrase, composed exact words (`exactWords` must occur in the artist's own message), a verdict,
 * a release approval, Mark Film Complete, a stop/delete/restore of a take, or a Shot reorder.
 */
import type { Project, Shot } from "@/lib/projects/types";
import type { DirectorConversationCommand, DirectorConversationMessage, DirectorConversationSnapshot, DirectorLocationCandidate } from "./conversation-types";
import type { DirectorOperationKind } from "./operation-catalogue";
import { DIRECTOR_SEMANTIC_DIRECT_KINDS, directorCommandSha } from "./semantic-basis";
import { DIRECTOR_PLANNING_BOARD_KINDS, DIRECTOR_PLANNING_STUDIO_KINDS, DIRECTOR_STUDIO_KINDS, isDirectorPlanningBoardKind, DIRECTOR_STUDIO_NO_ARGS, directorArtistExactWords, isDirectorPlanningStudioKind, type DirectorPlanningStudioKind, type DirectorSemanticPlanning,
  type DirectorStudioArgs, type DirectorStudioCapabilityLine, type DirectorStudioKind } from "./semantic-shot-intent";
import { directorStorySourceSha } from "@/lib/projects/director-story-source";
import { parseDirectorFilmIntakeCommand } from "./film-intake-server";
import { parseDirectorStoryCommand } from "./story-development-server";
import { directorCurrentQuestionWords, directorStatedPlanningVersionRefusal, parseDirectorConversationCommand, validateDirectorCommand } from "./project-conversation-server";
import { directorCorrectionAsked, directorCorrectionResolve } from "./correction-target";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { directorBoardProductionReviewFromMessages, parseDirectorBoardProductionCommand } from "./board-production-commands";
import { directorStillDirectionReviewFromMessages, parseDirectorStillDirectionCommand } from "./still-direction-commands";
import { directorCutReviewFromMessages, parseDirectorCutCommand } from "./cut-commands";
import { parseDirectorQualityReviewCommand } from "./quality-review-intent";
import { projectTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
import { parseTimelineEdit } from "@/lib/projects/timeline-edit";
import { currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { directorConversationEntry } from "./production-intent";
import { directorDescribedClip } from "./edit-described-clip";
import { directorStoryIdeaNote, directorTypedStoryNote, directorTypedStoryRequest, DIRECTOR_STORY_NOTE_MAX_CHARS } from "./first-conversation";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { sha256Hex } from "@/lib/comfy/template-parity";
import type { DirectorStillDirectionReview } from "./still-direction-types";
import { directorBoardPictureEditReviewFromMessages } from "./board-production-commands";
import { storyboardBoardContentSha256 } from "@/lib/projects/board-approval";
import { parseCharacterCastForm } from "@/lib/projects/character-cast-form";
import type { DirectorAssetCardReading, DirectorAssetReading } from "./asset-development-types";
import type { DirectorCharacterReferenceReading, DirectorCharacterReferenceView } from "./character-reference-types";
import type { DirectorBoardProductionReview } from "./board-production-types";
import type { DirectorPitchLetter, DirectorRetrievedBudget } from "./conversation-types";
import { DIRECTOR_PROOF_CARD_MAX_NEW_RUNS } from "./conversation-types";

/** What an adapter reads: the project, the conversation snapshot, the history, the interface's selected Shot and the words. */
export interface DirectorStudioContext {
  readonly project: Project;
  readonly snapshot: DirectorConversationSnapshot;
  readonly history: readonly DirectorConversationMessage[];
  readonly selectedShot: Shot | null;
  /** The artist's own message this turn, as typed (the press's rebuild passes the empty string: it reads no words). */
  readonly text: string;
  /** r15: what the reading recorded the artist as asking to change and to keep (guidance; never used as their words). */
  readonly guidance?: { readonly changes: readonly string[]; readonly keep: readonly string[] };
  /**
   * r15: the requests the reading quoted from THIS message (`directorSemanticRequests`: only quotes that occur in it);
   * undefined where no reading applies (a press's rebuild, an adapter driven alone).
   */
  readonly requests?: readonly string[];
  /**
   * r15 recheck: the artist's earlier message that this turn's yes answers (the Studio's own "Do you mean Shot N?"), from
   * the records: exact words are checked against it, and a proposal is drafted from it, instead of from the bare yes.
   */
  readonly askedText?: string;
  /**
   * r16: the artist's EARLIER messages, verbatim, that this turn adds to and that still apply (`directorStillWantedMessages`:
   * the reading's `stillWanted` quotes, each found in an artist message sent since the waiting question was asked). A
   * correction carries them with this turn's words, so a request made over several turns reaches the Planner whole.
   */
  readonly stillWanted?: readonly string[];
}
export type DirectorStudioTargets = Readonly<Record<string, string | number | null>>;
export type DirectorStudioBuild =
  /** The exact command (normalized JSON, family-parsed). `kind` may differ from the asked kind only for a direct read run first. */
  | { readonly command: DirectorConversationCommand; readonly kind: DirectorOperationKind; readonly targets: DirectorStudioTargets; readonly lead?: string;
      /** A direct kind offered as a card all the same (its owner needs the command frozen on the request). */
      readonly asCard?: true }
  | { readonly clarify: string }
  | { readonly unsupported: string }
  /** An Editor edit: the artist's original words go to the existing Editor proposal path (`proposeDirectorEditSequence`). */
  | { readonly editor: true }
  /** An existing card (a saved-motion draft, a take proposal, an edit proposal) is re-presented, never executed. */
  | { readonly represent: "take" | "draft" };
export interface DirectorStudioCard { readonly title: string; readonly lines: readonly string[]; readonly button: string }
interface Adapter {
  readonly says: string;
  readonly available: (ctx: DirectorStudioContext) => boolean;
  readonly build: (args: DirectorStudioArgs, ctx: DirectorStudioContext) => DirectorStudioBuild;
  /** Card kinds: the command rebuilt from the records as they are now (a press is refused unless it hashes the same). */
  readonly rebuild?: (command: DirectorConversationCommand, ctx: DirectorStudioContext) => DirectorStudioBuild;
  readonly card?: (command: DirectorConversationCommand, ctx: DirectorStudioContext) => DirectorStudioCard;
}

/* ── shared readers ───────────────────────────────────────────────────────────────────────────────────────────────── */
/** A command as JSON (no undefined fields), so its sha is what the owner computes on what it receives. */
const normal = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const failure = (error: unknown): string => error instanceof Error && error.message ? error.message : "That request does not fit the current records.";
/** Run a family parser; its refusal is the artist's question, never a guess. */
function parsed(kind: DirectorOperationKind, make: () => DirectorConversationCommand | null, targets: DirectorStudioTargets, lead?: string): DirectorStudioBuild {
  try {
    const command = make();
    if (!command || command.kind !== kind) return { clarify: "That request does not fit the current records, so nothing was prepared." };
    return { command: normal(command), kind, targets, ...(lead ? { lead } : {}) };
  } catch (error) { return { clarify: failure(error) }; }
}
const fold = (text: string) => text.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\b(?:the|a|an)\b/g, " ").replace(/\s+/g, " ").trim();
/** Records named by the artist's words: an exact name first, else every name containing (or contained by) the words. */
function byName<T extends { readonly name: string }>(rows: readonly T[], said: string | null): T[] {
  if (!said || !fold(said)) return [];
  const want = fold(said);
  const exact = rows.filter(row => fold(row.name) === want);
  if (exact.length) return exact;
  return rows.filter(row => { const name = fold(row.name); return !!name && (name.includes(want) || want.includes(name)); });
}
const list = (names: readonly string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
/** Every one of them ("A, B and C"), where `list` offers a choice. */
const all = (names: readonly string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
/**
 * The artist's exact words, only when they occur in the artist's own message (never composed by the reading;
 * `directorArtistExactWords`). r15 recheck: checked against the message a yes answers (`askedText`) when there is one, never a
 * quote the reading recorded as something to keep; `object` (a Shot's still words) also requires the quote to be the
 * request's object.
 */
function exactFromArtist(args: DirectorStudioArgs, ctx: DirectorStudioContext, object = false): string | null {
  return directorArtistExactWords(args.exactWords, ctx.askedText ?? ctx.text, { keep: ctx.guidance?.keep ?? [], object });
}
const latestAssistant = <T,>(ctx: DirectorStudioContext, pick: (row: DirectorConversationMessage) => T | null | undefined): { row: DirectorConversationMessage; value: T } | null => {
  for (let index = ctx.history.length - 1; index >= 0; index--) {
    const row = ctx.history[index];
    if (row.role !== "assistant" || row.conversation?.historical) continue;
    const value = pick(row);
    if (value) return { row, value };
  }
  return null;
};
const shotLabel = (shot: Pick<Shot, "index" | "label">) => `Shot ${shot.index} (“${shot.label}”)`;
/** The Shot a request is about: the number given, else the selected Shot, else the only Shot. */
function targetShot(args: DirectorStudioArgs, ctx: DirectorStudioContext): Shot | { readonly clarify: string } {
  const shots = [...ctx.project.shots].sort((a, b) => a.index - b.index);
  const number = args.shotNumber;
  if (number !== null) {
    const named = shots.find(row => row.index === number);
    if (!named) return { clarify: `This film has no Shot ${number}; it has ${shots.length} Shot${shots.length === 1 ? "" : "s"}${shots.length ? `, numbered 1–${shots.length}` : ""}. Which one did you mean?` };
    /* The words and the selected Shot disagree (review r14, finding 9; the r10 rule): asked, never chosen. */
    if (ctx.selectedShot && ctx.selectedShot.id !== named.id) return { clarify: `Do you mean ${shotLabel(named)}, which your words name, or ${shotLabel(ctx.selectedShot)}, which is selected?` };
    return named;
  }
  if (ctx.selectedShot) return ctx.selectedShot;
  if (shots.length === 1) return shots[0];
  return { clarify: shots.length ? `Which Shot do you mean? This film has ${shots.length} Shots (1–${shots.length}).` : "This film has no Shots yet." };
}
const film = (project: Project) => project.kind === "visual" && !project.song;
const story = (ctx: DirectorStudioContext) => ctx.snapshot.state.story ?? null;
/** The story draft waiting for a decision: the latest proposal, not stale and not the adopted one. */
function waitingDraft(ctx: DirectorStudioContext) {
  const reading = story(ctx), proposal = reading?.proposal ?? null;
  return proposal && !reading!.stale && reading!.adoption?.proposalMessageId !== proposal.binding.messageId ? proposal : null;
}
/**
 * r17 (owner directive, item 4: a story change asked while another planning question waits is a story revision, not that
 * question's correction): THE STORY DRAFT A REVISION REWRITES. The draft waiting; else the ADOPTED story itself, when it is
 * the current proposal (the story owner revises an adopted draft into a new unadopted one; the adoption, and the planning
 * built on it, stay until the artist adopts the new draft).
 */
function revisableDraft(ctx: DirectorStudioContext): { readonly proposal: NonNullable<ReturnType<typeof waitingDraft>>; readonly adopted: boolean } | null {
  const waiting = waitingDraft(ctx);
  if (waiting) return { proposal: waiting, adopted: false };
  const reading = story(ctx), proposal = reading?.proposal ?? null;
  /* Review r17, finding 10: only on a Film still being planned (no Shots); a built Film's story is not reopened from here. */
  return proposal && !reading!.stale && ctx.project.shots.length === 0 && reading!.adoption?.proposalMessageId === proposal.binding.messageId ? { proposal, adopted: true } : null;
}
const asked = (ctx: DirectorStudioContext, kind: DirectorOperationKind) => !!ctx.snapshot.question?.allowedCommands.includes(kind);
/**
 * Whether the latest story attempt in this conversation produced no draft (r15): its reply carries the story writer's
 * record (`reading.provenance.path` "story") and no proposal. A draft shown since then is the latest attempt.
 */
function lastStoryAttemptFailed(ctx: DirectorStudioContext): boolean {
  const latest = latestAssistant(ctx, row => row.conversation?.story || row.conversation?.reading?.provenance?.path === "story" ? row : null);
  return !!latest && !latest.value.conversation?.story;
}
/**
 * AN AGREEMENT WITH NO DRAFT TO AGREE TO (r15, STORY-WRITER-DIAGNOSIS.md section 7). On app-cand-965e2fe4 the writer's
 * draft was refused, and the artist's next "yes that's the one, use it" ran the writer again with those words in its
 * note. When no story draft is waiting, or the last attempt drafted nothing, an agreement is answered plainly: there is
 * no draft to use, and the Studio offers to write one (no card, no writer call). Null when a draft waits normally.
 */
export function directorStoryAgreementAnswer(ctx: DirectorStudioContext): string | null {
  if (!film(ctx.project) || !story(ctx)) return null;
  const waiting = waitingDraft(ctx), failed = lastStoryAttemptFailed(ctx);
  if (!failed && (waiting || ctx.project.directorStoryAdoption)) return null;
  const offer = "Ask me to write the story and I'll draft one for you to read first.";
  if (waiting) return `The last story draft I tried was not written, so there is no new draft to use. Story draft ${waiting.binding.revision}, shown earlier, is still the one waiting for your decision: say “adopt story draft ${waiting.binding.revision}” if that is the one you mean, or ask me for a new draft. Nothing was changed.`;
  return `There is no story draft to use: ${failed ? "the last one was not drafted" : "none has been drafted yet"}, so nothing is waiting for you to adopt. ${offer} Nothing was changed.`;
}
/** A Shot, panel, place, pitch, character or asset the artist's words name in a go-ahead (r15): what a waiting card must match. */
export interface DirectorStudioNamedTarget {
  readonly number: number | null; readonly place: string | null; readonly pitch: "A" | "B" | "C" | null;
  /** r15 review: every Shot number this message writes as a Shot ("shots 1 and 2"), for a card bound to several Shots. */
  readonly shots?: readonly number[];
  /** r15 review: a character (or asset) by the name the reading gave, and the reference view these words (or the reading) name. */
  readonly character?: string | null; readonly view?: DirectorCharacterReferenceView | null;
  /** r15 review: every pitch letter this message names, and whether it names them both by letter and by position. */
  readonly letters?: readonly ("A" | "B" | "C")[]; readonly lettersAmbiguous?: boolean;
}
/**
 * What a go-ahead's own words name (r15): a number only when this message writes it as a Shot or panel reference ("shot 4",
 * "panel 2", "#4"), whether the reading gave it as the Shot or as an argument; a place or a character by the name the reading
 * gave; a reference view and the pitch letters as this message names them. Nothing is taken from an earlier turn.
 */
export function directorStudioNamedTarget(args: DirectorStudioArgs, text: string, readingShot: number | null): DirectorStudioNamedTarget {
  const words = directorConversationEntry(text).text;
  const typed = (n: number) => new RegExp(`(?:\\b(?:shots?|panels?|clips?|scenes?|no\\.?)\\s*#?\\s*|#\\s*)${n}(?!\\d|\\.\\d)`, "i").test(words);
  const numbers = [...new Set([args.shotNumber, readingShot].filter((n): n is number => n !== null && typed(n)))];
  const letters = pitchLetterReading(words);
  return { number: numbers.length === 1 ? numbers[0] : numbers.length > 1 ? -1 : null, place: args.placeName, pitch: pitchLetter(words),
    shots: statedShots(words), character: args.characterName, view: referenceView(args.view) ?? referenceView(words),
    letters: [...letters.all].sort(), lettersAmbiguous: letters.ambiguous };
}
/**
 * A WAITING CARD FOR ANOTHER TARGET (r15). "Yes, the trim for shot 4" with the trim card for Shot 2 waiting re-presented the
 * Shot 2 card. The target the go-ahead names (a Shot, panel, place or pitch) is compared with the card's own target, read
 * from the card's command and the records; a mismatch is one question, never the other card. Null when they agree or the
 * words name no target of the card's kind.
 */
export function directorStudioTargetMismatch(command: DirectorConversationCommand, named: DirectorStudioNamedTarget, ctx: DirectorStudioContext): string | null {
  const ask = (waiting: string, said: string, what: string) => `The card waiting is ${waiting}, but your words name ${said}. Which ${what} do you mean? A typed yes does not do either; say which and I'll show its card.`;
  const shotNamed = (n: number) => n === -1 ? "more than one Shot" : `Shot ${n}`;
  if (command.kind === "trim-exact-take" || command.kind === "save-still-direction" || command.kind === "preview-still-direction") {
    const shot = command.kind === "trim-exact-take" ? ctx.project.shots.find(row => row.id === command.shotId)
      : command.kind === "save-still-direction" ? ctx.project.shots.find(row => row.id === command.binding.shotId) : ctx.project.shots.find(row => row.index === command.shotNumber);
    if (!shot || named.number === null || named.number === shot.index) return null;
    const what = command.kind === "trim-exact-take" ? "the trim" : "the still instruction";
    return ask(`${what} for ${shotLabel(shot)}`, shotNamed(named.number), "Shot");
  }
  if (command.kind === "edit-board-panel-words") {
    const panel = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[])?.panels.find(row => row.panelId === command.panelId);
    if (!panel || named.number === null || named.number === panel.number) return null;
    return ask(`the new picture words for panel ${panel.number}`, named.number === -1 ? "more than one panel" : `panel ${named.number}`, "panel");
  }
  if (command.kind === "select-location") {
    const choice = ctx.snapshot.question?.locationChoice, place = choice?.candidates.find(row => row.id === command.locationId);
    if (!place || !named.place || byName([place, ...(choice ? [{ name: choice.name }] : [])], named.place).length) return null;
    return ask(`to use “${place.name}”${choice ? ` for ${choice.name}` : ""}`, `“${named.place}”`, "place");
  }
  if (command.kind === "choose-pitch") {
    if (!named.pitch || named.pitch === command.choice) return null;
    return ask(`to choose pitch ${command.choice}`, `pitch ${named.pitch}`, "pitch");
  }
  /* r15 review (finding 2): the wave 3 cards, each against its own target read from the command and the records. */
  if (command.kind === "render-authorized-still") {
    const shot = ctx.project.shots.find(row => row.id === command.shotId);
    if (!shot || named.number === null || named.number === shot.index) return null;
    return ask(`to render the opening still for ${shotLabel(shot)}`, shotNamed(named.number), "Shot");
  }
  if (command.kind === "authorize-production-stills") {
    const indices = command.targets.map(row => ctx.project.shots.find(shot => shot.id === row.shotId)?.index).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
    const said = [...new Set([...(named.shots ?? []), ...(named.number !== null && named.number > 0 ? [named.number] : [])])].sort((a, b) => a - b);
    if (!said.length || said.join() === indices.join()) return null;
    const shotsWord = (rows: readonly number[]) => `${rows.length === 1 ? "Shot" : "Shots"} ${all(rows.map(String))}`;
    return ask(`the still allowance for ${shotsWord(indices)}`, shotsWord(said), "Shots");
  }
  if (command.kind === "authorize-board-panel-sketch") {
    const panel = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[])?.panels.find(row => row.panelId === command.panelId);
    if (!panel || named.number === null || named.number === panel.number) return null;
    return ask(`to draw panel ${panel.number}'s sketch`, named.number === -1 ? "more than one panel" : `panel ${named.number}`, "panel");
  }
  if (command.kind === "authorize-character-reference") {
    const preview = previewOf(ctx, command.binding.messageId);
    if (!preview) return null;
    const otherPerson = !!named.character && !byName([{ name: preview.name }], named.character).length, otherView = !!named.view && named.view !== preview.targetView;
    if (!otherPerson && !otherView) return null;
    return ask(`to draw ${preview.name}'s ${viewWords(preview.targetView)}`, `${otherPerson ? `“${named.character}”` : preview.name}'s ${viewWords(otherView ? named.view! : preview.targetView)}`, "reference");
  }
  if (command.kind === "authorize-asset-candidates" || command.kind === "pick-asset-candidate" || command.kind === "make-asset-official") {
    const card = assetReading(ctx)?.cards.find(row => row.cardId === command.cardId), said = named.character ?? named.place;
    if (!card || !said || byName([card], said).length) return null;
    return ask(`for the asset “${card.name}”`, `“${said}”`, "asset");
  }
  if (command.kind === "authorize-proofs") {
    if (named.lettersAmbiguous) return `Your words name the pitches both by letter and by position, so I can't tell which you mean. The card waiting draws proofs for ${all([...command.letters])}: which directions do you mean? A typed yes does not do either; say which and I'll show its card.`;
    const said = named.letters ?? [];
    if (!said.length || said.join() === [...command.letters].sort().join()) return null;
    return ask(`to draw proofs for ${all([...command.letters])}`, `${said.length === 1 ? "pitch" : "pitches"} ${all(said)}`, "directions");
  }
  return null;
}
/** The latest cut review shown in this conversation, and whether the cut it read is still the project's cut. */
function shownCut(ctx: DirectorStudioContext) {
  const review = directorCutReviewFromMessages(ctx.history as readonly unknown[]);
  if (!review) return null;
  let current = false;
  try { current = review.expected === projectTimelineEditExpected(ctx.project); } catch { current = false; }
  return { review, current };
}
const ASK_CUT = "Ask me to show the cut first, so the decision names its exact takes and frames.";
/** A planning question's command, validated by the planning owner's own validator against the snapshot. */
function planning(kind: DirectorOperationKind, ctx: DirectorStudioContext, fields: Record<string, unknown>, targets: DirectorStudioTargets): DirectorStudioBuild {
  const question = ctx.snapshot.question;
  if (!question || !question.allowedCommands.includes(kind)) return { clarify: "No question waiting in this conversation asks for that right now, so nothing was prepared." };
  return parsed(kind, () => {
    const command = parseDirectorConversationCommand({ kind, binding: question.binding, ...fields });
    if (command.kind === "accept-notes" || command.kind === "accept-planning" || command.kind === "choose-pitch" || command.kind === "select-location" || command.kind === "create-location"
      || command.kind === "request-correction" || command.kind === "continue-text-planning" || command.kind === "authorize-proofs")
      validateDirectorCommand(ctx.project.id, ctx.snapshot, command);
    return command;
  }, targets);
}
const stageName = (ctx: DirectorStudioContext) => ctx.snapshot.question?.title ?? "the current planning step";
/** A letter the artist's own words name for a pitch ("B", "pitch b", "the second one"); null when none or several. */
function pitchLetter(text: string): "A" | "B" | "C" | null {
  const letters = pitchLetterSet(text);
  return letters.size === 1 ? [...letters][0] : null;
}
/** Every pitch letter the artist's own words name (r15 wave 3: concept proofs may name several); "all three" names A, B and C. */
/** r17 (review, finding 4): the pitch letters the artist's own words name (by letter or position), for a go-ahead's referent. */
export function directorPitchLettersNamed(text: string): string[] {
  return [...pitchLetterSet(directorConversationEntry(text).text)];
}
function pitchLetterSet(text: string): Set<"A" | "B" | "C"> {
  return pitchLetterReading(text).all;
}
/**
 * The pitch letters the words name, by letter and by position. An ordinal counts only as a position among the pitches, directly
 * before "pitch", "option", "direction" or "one" ("the second one", "the first pitch"): "for B first, then C" names B and C,
 * never A (review r15, finding 3). `ambiguous` when the words name pitches both by letter and by position.
 */
function pitchLetterReading(text: string): { readonly all: Set<"A" | "B" | "C">; readonly ambiguous: boolean } {
  const words = directorConversationEntry(text).text;
  const letters = new Set<"A" | "B" | "C">(), positions = new Set<"A" | "B" | "C">();
  if (/\ball\s+(?:three|3)\b|\b(?:all|each|every)\s+(?:of\s+)?(?:the\s+)?(?:pitches|directions|looks|options)\b/i.test(words)) return { all: new Set(["A", "B", "C"]), ambiguous: false };
  for (const match of words.matchAll(/\b(?:pitch|option|direction|letter)\s+([abc])\b/gi)) letters.add(match[1].toUpperCase() as "A" | "B" | "C");
  /* A bare capital letter only (a lower-case "a" is an article). */
  for (const match of words.matchAll(/(?:^|[\s(“"'])([ABC])(?=[\s.,!?)”"']|$)/g)) {
    /* "A darker one…" opens with an article (review r14, finding 9): a capital A counts only when it stands alone. */
    const rest = words.slice((match.index ?? 0) + match[0].length);
    if (match[1] === "A" && /^\s+(?!(?:or|and|nor)\b)[a-z]/.test(rest)) continue;
    letters.add(match[1] as "A" | "B" | "C");
  }
  const ordinals: Record<string, "A" | "B" | "C"> = { first: "A", second: "B", third: "C" };
  for (const match of words.matchAll(/\b(first|second|third)\s+(?:pitch|option|direction|one)\b/gi)) positions.add(ordinals[match[1].toLowerCase()]);
  return { all: new Set([...letters, ...positions]), ambiguous: letters.size > 0 && positions.size > 0 };
}

/** The Film Pitches waiting (the film-look question's lettered options), from the records. */
const waitingPitches = (ctx: DirectorStudioContext) => {
  const question = ctx.snapshot?.question;
  return question?.binding.stage === "film-look" ? question.options.filter(option => /^[ABC]$/.test(option.value)) : [];
};
/** A pitch's own short description, from its recorded detail only (never written here): its first ~160 characters. */
function pitchSummary(option: { readonly detail: string }): string {
  const flat = option.detail.replace(/\s+/g, " ").trim();
  if (flat.length <= 160) return flat && !/[.!?…]$/.test(flat) ? `${flat}.` : flat;
  const cut = flat.slice(0, 159), space = cut.lastIndexOf(" ");
  return `${(space > 80 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, "")}…`;
}
/** The one question when a pitch cannot be told from the words: every pitch waiting, by letter and title. */
export function directorPlanningWhichPitch(ctx: DirectorStudioContext): string | null {
  const pitches = waitingPitches(ctx);
  return pitches.length > 1 ? `Which pitch: ${list(pitches.map(option => `${option.value} “${option.label}”`))}? Tell me its letter and I'll prepare it for you to confirm. Nothing was changed.` : null;
}
/**
 * r15 journey: THE PITCH A DESCRIPTION NAMES, when the artist's own words name no letter ("Let's go with the quieter one.").
 * Deterministic and from the records only: the letter the reading resolved the description to (its `note`, told each pitch's
 * own description; review r15: a reading is never its own authorization, the card names the pitch and only the press
 * chooses it), or a pitch whose whole title the artist's own words contain. Exactly one pitch waiting, or none: several, or a
 * letter not waiting, is asked about. No synonym is matched.
 *
 * r15 recheck: the note counts only when it is a single letter, as its own instruction asks (a title or a description in
 * it is the reading's paraphrase, never read here); and a title in the artist's words counts only when it is not negated in
 * its clause ("not the Iron Quiet one, the warmer one" never names Iron Quiet). Unsure is asked.
 */
function pitchFromReading(args: DirectorStudioArgs, ctx: DirectorStudioContext): "A" | "B" | "C" | null {
  const pitches = waitingPitches(ctx);
  if (!pitches.length || pitchLetterSet(ctx.text).size) return null;
  const found = new Set<string>();
  const letter = args.note?.trim().match(/^(?:pitch\s+)?([abc])[.!]?$/i);
  if (letter) found.add(letter[1].toUpperCase());
  const said = directorConversationEntry(ctx.text).text;
  for (const option of pitches) if (titleNamed(said, option.label)) found.add(option.value);
  const only = [...found];
  return only.length === 1 && pitches.some(option => option.value === only[0]) ? only[0] as "A" | "B" | "C" : null;
}
/** Words that negate what follows them in a clause ("not", "no", "except", "other than", "instead of", "anything but"). */
const NEGATED = /\b(?:no|not|never|nor|don t|dont|do not|doesn t|isn t|except|excepting|other than|instead of|rather than|apart from|besides|anything but|everything but|all but)\b/;
/** A title the words contain, in a clause (between , ; . ! ? and a "but") where nothing before it negates it. */
function titleNamed(text: string, label: string): boolean {
  const title = fold(label);
  if (!title) return false;
  return text.split(/[,.;!?]+/).some(clause => {
    const folded = ` ${fold(clause)} `, at = folded.indexOf(` ${title} `);
    if (at < 0) return false;
    const before = folded.slice(0, at);
    /* "anything but X" negates; any other "but" starts a new clause ("not A but B" names B). */
    if (/\b(?:anything|everything|all)\s+but\s*$/.test(before)) return false;
    return !NEGATED.test(before.split(/\bbut\b/).at(-1) ?? "");
  });
}

/* ── the adapters ─────────────────────────────────────────────────────────────────────────────────────────────────── */
function intake(seconds: number | null, ctx: DirectorStudioContext, characterName: string | null = null): DirectorStudioBuild {
  /* The intake owner always sets new characters developed for the film (review r14, finding 7): a request naming a character
     is asked about rather than bundled with a cast change the artist did not ask for. */
  if (characterName) return { clarify: `Setting the length here also sets the cast to new characters developed for this film, so “${characterName}” would not be cast from your library. Should I do that, or would you rather set the length on the Brief step and keep casting from your library?` };
  if (seconds === null) return { clarify: `How long should this film be? Tell me the length (for example “two minutes”) and I'll set it up for you to confirm.` };
  const project = ctx.project;
  return parsed("configure-film-intake", () => parseDirectorFilmIntakeCommand({ kind: "configure-film-intake", sourceSha: directorStorySourceSha(project), projectUpdatedAt: project.updatedAt,
    castsLibrary: project.directorCastsLibrary !== false, targetSeconds: seconds, castPolicy: "ensemble", directorCastsLibrary: false }), { seconds });
}
function createFilm(name: string | null, seconds: number | null): DirectorStudioBuild {
  if (!name) return { clarify: "What should the new film be called? Give me its name and length and I'll set it up for you to confirm." };
  if (seconds === null) return { clarify: `How long should “${name}” be? A new film can be 4 to 120 seconds.` };
  return parsed("create-film", () => parseDirectorStoryCommand({ kind: "create-film", name, targetSeconds: seconds }), { filmName: name, seconds });
}
function location(ctx: DirectorStudioContext, candidate: DirectorLocationCandidate | null, said: string | null): DirectorStudioBuild {
  const choice = ctx.snapshot.question?.locationChoice;
  if (!choice || !asked(ctx, "select-location")) return { clarify: "No location question is waiting in this conversation, so there is no place to choose for yet." };
  if (!candidate) {
    const matches = byName(choice.candidates, said);
    if (matches.length > 1) return { clarify: `Do you mean ${list(matches.map(row => `“${row.name}”`))}? Tell me which one to use for ${choice.name}.` };
    if (!matches.length) return { clarify: choice.candidates.length
      ? `${said ? `None of the places I can offer for ${choice.name} is called “${said}”` : `Which place should ${choice.name} use`}. The places I can offer are ${list(choice.candidates.map(row => `“${row.name}”`))}; or ask me to develop a new location for it.`
      : `I have no existing place to offer for ${choice.name}. I can develop a new location for it instead.` };
    /* One partial match is offered on the card, which names the place exactly; the artist's press is the confirmation. */
    candidate = matches[0];
  }
  return planning("select-location", ctx, { locationId: candidate.id, sourceSha: candidate.sourceSha }, { place: choice.name, locationId: candidate.id, locationName: candidate.name });
}
/**
 * r17 (owner directive, item 3; SET15 s12 "draft the opening for the jetty panel, i want it to feel lonely and wide"): A PANEL
 * THE ARTIST ASKS THE DIRECTOR TO WRITE is resolved against the records before anything is offered, and each case goes to
 * the owner that can prepare it, with who writes the words said on the card:
 *  - a panel PLANNED in the shot list waiting for review (not yet on the Board: panels are written when that list is
 *    accepted) is a correction of that list, in the artist's words: the Planner writes the new words, as a new version for
 *    review (`request-correction`);
 *  - a panel ON THE BOARD whose Shot is built: the Director proposes that Shot's opening still (`stillPreview`, labelled as
 *    the Director's words; the Save is the artist's own card);
 *  - a panel on the Board with no Shot built yet: no owner here writes panel words for the artist, which is said, with what
 *    can (the artist's quoted words, or building the Shots);
 *  - words that fit several panels are asked about; words that fit none are said not to, with what exists.
 * Nothing is created, and no panel is said to have changed.
 */
interface DirectorPanelPlace { readonly number: number; readonly title: string; readonly words: string; readonly shotId?: string; readonly panelId?: string }
function plannedPanels(ctx: DirectorStudioContext): { readonly name: string; readonly panels: DirectorPanelPlace[] } | null {
  const question = ctx.snapshot.question;
  if (!question || question.binding.stage !== "film-shots") return null;
  const content = ctx.snapshot.state?.artifacts?.find(row => row.id === question.binding.artifactId)?.content as
    { plan?: { shots?: readonly { title?: unknown; visual?: { words?: unknown } }[] }; preview?: { shots?: readonly { stillInstruction?: unknown }[] } } | undefined;
  const shots = Array.isArray(content?.plan?.shots) ? content!.plan!.shots! : [];
  if (!shots.length) return null;
  return { name: questionName(ctx), panels: shots.map((shot, at) => ({ number: at + 1, title: typeof shot.title === "string" ? shot.title : `Shot ${at + 1}`,
    words: [shot.visual?.words, content?.preview?.shots?.[at]?.stillInstruction].filter((row): row is string => typeof row === "string").join(" ") })) };
}
function boardPanels(ctx: DirectorStudioContext): DirectorPanelPlace[] {
  /* The Board shown in this conversation, as its review numbers and words them; else the project's own Board, in order. */
  const review = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[]);
  if (review?.panels.length) return review.panels.map(panel => ({ number: panel.number, title: panel.label?.trim() || `Panel ${panel.number}`, words: panel.instruction ?? "", panelId: panel.panelId,
    shotId: ctx.project.shots.find(shot => shot.storyboardPanelId === panel.panelId)?.id }));
  const panels = [...(ctx.project.storyboardBoard?.panels ?? [])].sort((a, b) => a.order - b.order);
  return panels.map((panel, at) => ({ number: at + 1, title: panel.beat?.trim() || `Panel ${at + 1}`, words: panel.sketchPrompt ?? "", panelId: panel.id,
    shotId: ctx.project.shots.find(shot => shot.storyboardPanelId === panel.id)?.id }));
}
function whichPanel(ctx: DirectorStudioContext, panelNumber: number | null, list: readonly DirectorPanelPlace[], what: string, noun = "panel"): DirectorPanelPlace | { readonly clarify: string } | null {
  const said = directorConversationEntry(ctx.text).text;
  const typed = /\b(?:panel|shot)\s*#?\s*(\d+)\b/i.exec(said), number = typed ? Number(typed[1]) : panelNumber;
  if (number !== null) return list.find(row => row.number === number) ?? { clarify: `${what} has no ${noun} ${number}; it has ${list.length}. Which one did you mean?` };
  /* SET17 u09 (r17 first run): a whole title typed ("the wheat path panel") names every panel with that title; the clip
     resolver leaves whole titles to the Editor's own reading, so they are matched here first. */
  const loose = (value: string) => ` ${value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const titled = list.filter(row => row.title.trim().split(/\s+/).length >= 2 && loose(said).includes(loose(row.title)));
  if (titled.length === 1) return titled[0];
  if (titled.length > 1) {
    const names = titled.slice(0, 12).map(row => `${noun} ${row.number} (“${row.title}”)`);
    return { clarify: `“${titled[0].title}” fits more than one ${noun} in ${what}: ${names.length === 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`}. Which one do you mean? Nothing was prepared.` };
  }
  const found = directorDescribedClip(said, list.map(row => ({ index: row.number, label: row.title, evidence: [row.words] })));
  if (!found) return list.length === 1 ? list[0] : null;
  if (found.kind === "resolved") return list.find(row => row.number === found.shot) ?? null;
  const names = found.shots.map(row => `${noun} ${row.index} (“${list.find(item => item.number === row.index)?.title ?? ""}”)`);
  return { clarify: `“${found.words}” fits more than one ${noun} in ${what}: ${names.length === 2 ? names.join(" or ") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`}. Which one do you mean? Nothing was prepared.` };
}
function boardDraft(ctx: DirectorStudioContext, panelNumber: number | null): DirectorStudioBuild {
  const onBoard = boardPanels(ctx);
  if (onBoard.length) {
    const panel = whichPanel(ctx, panelNumber, onBoard, "The Board");
    if (panel && "clarify" in panel) return panel;
    if (panel) {
      const shot = panel.shotId ? ctx.project.shots.find(row => row.id === panel.shotId) : undefined;
      if (shot) {
        const built = stillPreview({ ...DIRECTOR_STUDIO_NO_ARGS, shotNumber: shot.index }, ctx, null);
        /* Review r17, finding 7: the lead says only what the records establish; whether words are proposed is the preview's own lead. */
        return "command" in built ? { ...built, lead: `Panel ${panel.number} (“${panel.title}”) is ${shotLabel(shot)}, so its opening is that Shot's opening still.${built.lead ? ` ${built.lead}` : ""}` } : built;
      }
      return { clarify: `Panel ${panel.number} (“${panel.title}”) is on the Board, but its Shot is not built yet, so there is no opening still for me to propose words for, and no owner here writes a panel's words for you. You can give the panel's new words yourself, in quotes, or approve the Board and build its Shots; then I can propose panel ${panel.number}'s opening still. Nothing was changed.` };
    }
  }
  const planned = plannedPanels(ctx);
  if (planned) {
    const panel = whichPanel(ctx, panelNumber, planned.panels, planned.name, "planned shot");
    if (panel && "clarify" in panel) return panel;
    if (panel) {
      if (!asked(ctx, "request-correction")) return { clarify: `${planned.name} plans shot ${panel.number} (“${panel.title}”), but that question takes no correction right now, so I can't ask the Planner to rewrite it. Nothing was changed.` };
      const built = correction(ctx, [...(ctx.stillWanted ?? []), directorConversationEntry(ctx.text).text].join("\n"));
      return "command" in built ? { ...built, lead: `That panel is planned shot ${panel.number} (“${panel.title}”) in ${planned.name}, which is waiting for your review; it is not on the Board yet (its panel is written when you accept that shot list). I can ask the Planner to rewrite it from your words: the Planner writes the new words, and you review them as a new version before anything is drawn.` } : built;
    }
    /* Words about the list that name no panel ("the second shot should be wider") are the waiting shot list's own correction,
       as the planning reading would prepare it. Words that name a panel none fits ("the barn panel") are never forced into
       it: they are said to fit nothing, below. */
    if (!/\bpanels?\b/i.test(directorConversationEntry(ctx.text).text) && asked(ctx, "request-correction"))
      return correction(ctx, [...(ctx.stillWanted ?? []), directorConversationEntry(ctx.text).text].join("\n"));
  }
  const exists = onBoard.length ? `The Board has ${onBoard.length} panel${onBoard.length === 1 ? "" : "s"}` : planned ? `Nothing is on the Board yet; ${planned.name} plans ${planned.panels.length} panel${planned.panels.length === 1 ? "" : "s"}` : "This film has no Board panels and no planned shot list yet";
  return { clarify: `No panel in this film's records fits your words. ${exists}${onBoard.length || planned ? ": name one by its number or what happens in it" : ""}. Nothing was prepared.` };
}
function boardEdit(ctx: DirectorStudioContext, panelNumber: number | null, panelId: string | null, words: string | null): DirectorStudioBuild {
  /* r17 (item 3): the Director asked to WRITE a panel's words (no exact words given) is resolved from the records (`boardDraft`). */
  if (!words && !panelId) return boardDraft(ctx, panelNumber);
  const review = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[]);
  if (!review) return { clarify: "To change a panel's picture words I need the current Board on screen: ask me to show the board, then tell me the panel and the exact new words." };
  const panel = panelId ? review.panels.find(row => row.panelId === panelId) : panelNumber !== null ? review.panels.find(row => row.number === panelNumber) : review.panels.length === 1 ? review.panels[0] : null;
  if (!panel) return { clarify: panelNumber !== null ? `The Board shown has no panel ${panelNumber}; it has ${review.panels.length}. Which panel did you mean?` : `Which panel? The Board shown has ${review.panels.length} panels (1–${review.panels.length}).` };
  if (!words) return { clarify: `What are the exact new picture words for panel ${panel.number}? Put them in quotes; I won't write them for you.` };
  return parsed("edit-board-panel-words", () => parseDirectorBoardProductionCommand({ kind: "edit-board-panel-words",
    binding: { messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 }, panelId: panel.panelId, panelSha256: panel.panelSha256, words }),
    { panel: panel.number, panelId: panel.panelId });
}
function cutDecision(kind: "enable-exact-cut" | "export-exact-cut", ctx: DirectorStudioContext): DirectorStudioBuild {
  const shown = shownCut(ctx);
  if (!shown) return { clarify: ASK_CUT };
  if (!shown.current) return { clarify: `The cut changed since it was shown. ${ASK_CUT}` };
  if (kind === "enable-exact-cut" && shown.review.enabled) return { clarify: "This exact cut is already in use; nothing needs saving." };
  if (kind === "export-exact-cut" && !shown.review.enabled) return { clarify: "The cut shown is not in use yet: say “use this cut” first, then ask me to export it." };
  return parsed(kind, () => parseDirectorCutCommand({ kind, reviewMessageId: shown.review.messageId, sourceSha256: shown.review.sourceSha256 }), { reviewMessageId: shown.review.messageId });
}
function trim(ctx: DirectorStudioContext, shotId: string | null, frames: { inFrame: number; outFrame: number } | null, args: DirectorStudioArgs): DirectorStudioBuild {
  const shown = shownCut(ctx);
  if (!shown || !shown.current) return { command: { kind: "review-cut" }, kind: "review-cut", targets: {},
    lead: `To trim a clip I need the current cut on screen, so here it is${shown ? " again (it changed since it was shown)" : ""}. Nothing was trimmed: say the trim again and I'll prepare it for you to confirm.` };
  const review = shown.review;
  /* A trim needs the cut in use (SET14 f12): its card is offered, never a phrase to type. */
  if (!review.enabled) { const use = cutDecision("enable-exact-cut", ctx);
    return "command" in use ? { ...use, lead: "Trimming needs this exact cut in use first, so here is that step; once it is in use, ask for the trim again." } : use; }
  let take = shotId ? review.edits.find(row => row.shotId === shotId) : undefined;
  if (!take) {
    const shot = targetShot(args, ctx);
    if ("clarify" in shot) return shot;
    take = review.edits.find(row => row.shotId === shot.id);
    if (!take) return { clarify: `${shotLabel(shot)} has no take in the cut shown. Which clip did you mean?` };
  }
  const edit = take.edit;
  let bounds = frames;
  if (!bounds) {
    /* An amount the artist's words do not state is never used (review r14, finding 9): "a bit" is asked about. */
    const stated = /\d|\b(?:half|quarter|one|two|three|four|five|six|seven|eight|nine|ten|second|frame)s?\b/i.test(ctx.text);
    if (args.amountSeconds === null || !stated) return { clarify: `How much should come off Shot ${take.number}, and from its start or its end?` };
    if (args.edge === null) return { clarify: `Take ${args.amountSeconds} s off the start or the end of Shot ${take.number}?` };
    const exact = args.amountSeconds * edit.source.fpsNumerator / edit.source.fpsDenominator, count = Math.round(exact);
    if (Math.abs(exact - count) > 1e-6 || count <= 0) return { clarify: `${args.amountSeconds} s is not a whole number of frames in Shot ${take.number}'s clip; nothing was rounded. Ask for an amount that lands on a frame (for example ${(count * edit.source.fpsDenominator / edit.source.fpsNumerator).toFixed(3).replace(/\.?0+$/, "")} s).` };
    bounds = args.edge === "end" ? { inFrame: edit.inFrame, outFrame: edit.outFrame - count } : { inFrame: edit.inFrame + count, outFrame: edit.outFrame };
  }
  if (!parseTimelineEdit({ ...edit, inFrame: bounds.inFrame, outFrame: bounds.outFrame, holdFrames: 0 })) return { clarify: `That would leave nothing usable of Shot ${take.number}'s take, so nothing was prepared.` };
  return parsed("trim-exact-take", () => parseDirectorCutCommand({ kind: "trim-exact-take", reviewMessageId: review.messageId, sourceSha256: review.sourceSha256, shotId: take!.shotId,
    inFrame: bounds!.inFrame, outFrame: bounds!.outFrame, holdFrames: 0 }), { shot: take.number, shotId: take.shotId, inFrame: bounds.inFrame, outFrame: bounds.outFrame });
}
function stillSave(ctx: DirectorStudioContext, shotId: string | null, args: DirectorStudioArgs): DirectorStudioBuild {
  const found = latestAssistant(ctx, row => row.conversation?.stillDirectionReview ?? null);
  if (!found) return { clarify: "No still instruction preview is shown in this conversation to save. Ask me to show a Shot's opening still instruction first." };
  const review = found.value;
  /* Only the preview shown last is saved: one for another Shot means this Shot's is not the one on screen. */
  const wanted = shotId ?? (args.shotNumber !== null ? ctx.project.shots.find(row => row.index === args.shotNumber)?.id ?? "missing" : null);
  if (wanted && wanted !== review.shotId) return { clarify: "The still instruction preview shown last is for another Shot. Ask me to show this Shot's instruction again before saving it." };
  const checked = directorStillDirectionReviewFromMessages(ctx.history as readonly unknown[], { messageId: review.messageId, shotId: review.shotId, previewSha256: review.preview.previewSha256 });
  if (!checked) return { clarify: "The still instruction preview shown can no longer be read exactly. Ask me to show it again." };
  return parsed("save-still-direction", () => parseDirectorStillDirectionCommand({ kind: "save-still-direction", binding: { messageId: review.messageId, shotId: review.shotId, previewSha256: review.preview.previewSha256 } }),
    { shot: review.shotNumber, shotId: review.shotId });
}
function adoptStory(ctx: DirectorStudioContext): DirectorStudioBuild {
  const draft = waitingDraft(ctx);
  return draft ? parsed("adopt-story", () => parseDirectorStoryCommand({ kind: "adopt-story", binding: draft.binding }), { draft: draft.binding.revision, messageId: draft.binding.messageId })
    : { clarify: "No story draft is waiting to be adopted." };
}
function startPlanning(ctx: DirectorStudioContext): DirectorStudioBuild {
  const reading = story(ctx);
  return reading ? parsed("start-film-planning", () => parseDirectorStoryCommand({ kind: "start-film-planning", sourceSha: reading.sourceSha }), { sourceSha: reading.sourceSha })
    : { clarify: "This film has no story to plan from yet." };
}
/*
 * r15 (PLANNING-CONTRACTS 5.4, adapter parity): an accept or a pitch choice built from words is the command the question
 * card's own button sends (`components/director-chat.tsx`: “Accept Film Notes”, “Accept and continue” and “Choose X” all send
 * `continueTextPlanning: true`), so pressing either card is the same decision and the next text pass is queued by both.
 */
const accept = (kind: "accept-notes" | "accept-planning", ctx: DirectorStudioContext) =>
  planning(kind, ctx, { continueTextPlanning: true }, { stage: ctx.snapshot.question?.binding.stage ?? null, version: ctx.snapshot.question?.binding.artifactVersion ?? null });
const choosePitch = (choice: "A" | "B" | "C", ctx: DirectorStudioContext) => planning("choose-pitch", ctx, { choice, continueTextPlanning: true }, { choice });
/** Asking for looks also draws their pictures (owner, 2026-12-04), said before the press. */
const FILM_LOOK_PICTURES_LINE = "Cost: up to four pictures are drawn of each look, at most twelve new images on the GPU.";
/** What the next text pass is, as the cards say it (the planning owner's `continueTextPlanning` decides what it queues). */
const NEXT_PASS = "Then the next text planning pass is queued with the Planner for your review, as the question card's own button does; its proposal stays unaccepted.";
/** The accepted Notes are the question and no look exists yet: only then are the three Film directions developed from words. */
const notesAcceptedNoLook = (ctx: DirectorStudioContext) => {
  const question = ctx.snapshot.question;
  return !!question && question.binding.stage === "film-notes" && question.status === "accepted" && !ctx.snapshot.state.artifacts.some(row => row.kind === "film.look");
};
/** The waiting question by its stage and version ("Film notes version 2", "Film places · The Hall version 1"). */
function questionName(ctx: DirectorStudioContext, binding = ctx.snapshot.question?.binding): string {
  if (!binding) return "the planning question";
  const place = binding.stage === "film-design-place" ? ctx.snapshot.question?.locationChoice?.name : null;
  return `${planningStageName(binding.stage)}${place ? ` · ${place}` : ""} version ${binding.artifactVersion}`;
}
/**
 * r15: A CORRECTION OF THE QUESTION WAITING, read from natural words (PLANNING-CONTRACTS 5.4). The note is the artist's own
 * text of this turn exactly as the typed path takes it (`typedDirectorPlanningCommand`: `directorConversationEntry(text).text`,
 * `note: text`), never the reading's `args.note`. Before it is bound, the words are resolved against the records as the typed
 * path resolves them (`directorCorrectionResolve`): words naming a Shot, another planning stage or several records get that
 * server sentence and no card, so a correction never takes the waiting question's binding for another record.
 */
/**
 * r16 (SET15 s10): WHAT IS STILL WANTED FROM EARLIER TURNS, from the records. The reading quotes earlier requests the message
 * adds to; each counts only when it occurs in an artist message sent AFTER the waiting question was asked (so a request
 * already sent as a correction, or decided, belongs to an earlier question and is never carried again) and not in this
 * turn's own words. The artist's whole earlier message is returned, verbatim, oldest first; the model's quote never is.
 */
/**
 * r16: WHERE THE WAITING QUESTION BEGINS in the conversation, from the records: the index of the first message after it. A
 * planning question is not a stored message (its id is derived from its artifact), so it begins when its artifact was made
 * or, once decided (accepted Notes asking to develop directions), when it was decided. -1 when no question waits.
 */
function questionStart(ctx: Pick<DirectorStudioContext, "snapshot" | "history">): number {
  const question = ctx.snapshot?.question;
  if (!question) return -1;
  const stored = ctx.history.findIndex(row => row.id === question.binding.messageId);
  if (stored >= 0) return stored + 1;
  const artifact = ctx.snapshot.state?.artifacts?.find(row => row.id === question.binding.artifactId);
  const times = [artifact?.createdAt, artifact?.decidedAt].map(value => Date.parse(value ?? "")).filter(Number.isFinite);
  if (!times.length) return -1;
  const at = Math.max(...times);
  const first = ctx.history.findIndex(row => Date.parse(row.ts) >= at);
  return first < 0 ? ctx.history.length : first;
}
/** Review r16, finding 7: nothing at or before the latest press of a correction card (a correction already sent) is carried again. */
function afterLastPress(ctx: Pick<DirectorStudioContext, "history">, start: number): number {
  let last = -1;
  const corrections = new Set(ctx.history.filter(row => row.role === "assistant" && row.conversation?.semanticProposal?.kind === "request-correction").map(row => row.id));
  ctx.history.forEach((row, at) => { if (row.role === "user" && row.conversation?.semanticPress && corrections.has(row.conversation.semanticPress.proposalMessageId)) last = at; });
  return Math.max(start, last + 1);
}
/** The Planner's note limit (`parseDirectorPlanningCommand`): carried messages never push a correction over it. */
const CORRECTION_NOTE_LIMIT = 2000;
export function directorStillWantedMessages(ctx: Pick<DirectorStudioContext, "snapshot" | "history" | "text">, quotes: readonly string[]): string[] {
  return directorStillWantedReading(ctx, quotes).kept;
}
/**
 * r17 (owner directive: "If applicable earlier requirements cannot fit within the existing correction limits, tell the artist
 * rather than silently dropping them"): the earlier messages carried (`kept`, oldest first) and those that did not fit in the
 * Planner's note limit beside this turn's words (`dropped`, oldest first), which the reply names.
 */
export function directorStillWantedReading(ctx: Pick<DirectorStudioContext, "snapshot" | "history" | "text">, quotes: readonly string[]): { readonly kept: string[]; readonly dropped: string[] } {
  if (!quotes.length) return { kept: [], dropped: [] };
  const begun = questionStart(ctx);
  if (begun < 0) return { kept: [], dropped: [] };
  const start = afterLastPress(ctx, begun);
  const loose = (value: string) => ` ${value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const current = loose(directorConversationEntry(ctx.text).text);
  const since = ctx.history.slice(start).filter(row => row.role === "user" && !row.conversation?.semanticPress && !!row.text.trim());
  const found = new Set<number>();
  for (const quote of quotes) {
    const q = loose(quote);
    if (q.trim().split(" ").length < 2 || current.includes(q)) continue;
    for (let i = since.length - 1; i >= 0; i--) if (loose(directorConversationEntry(since[i].text).text).includes(q)) { found.add(i); break; }
  }
  const carried = [...found].sort((a, b) => a - b).map(i => directorConversationEntry(since[i].text).text.trim()).filter(words => loose(words) !== current);
  /* Newest kept first when the whole note would pass the Planner's limit; the oldest are left out rather than the turn refused. */
  const room = CORRECTION_NOTE_LIMIT - directorConversationEntry(ctx.text).text.trim().length - 1, kept: string[] = [];
  let used = 0, full = false;
  for (const words of [...carried].reverse()) { if (full || used + words.length + 1 > room) { full = true; continue; } kept.unshift(words); used += words.length + 1; }
  return { kept, dropped: carried.filter(words => !kept.includes(words)) };
}
/** r17: whether the artist wrote anything since the waiting question began (after the last correction pressed) besides this turn. */
export function directorEarlierArtistTurns(ctx: Pick<DirectorStudioContext, "snapshot" | "history">): boolean {
  const begun = questionStart(ctx);
  return begun >= 0 && ctx.history.slice(afterLastPress(ctx, begun)).some(row => row.role === "user" && !row.conversation?.semanticPress && !!row.text.trim());
}
/**
 * r17 (SET17, final runs): AN EARLIER CORRECTION A NEW CARD WOULD SILENTLY REPLACE. Only the newest card of a kind can be
 * pressed, so an earlier correction card for the same question, never pressed, whose words the new card does not carry,
 * would be lost without the artist seeing it. Its words are named before the new card. Whether an earlier remark that
 * produced no card still applies stays the reading's judgement (`stillWanted`); naming every earlier message instead listed
 * unrelated turns ("Approve this edit.") on real conversations.
 */
export function directorEarlierNotCarried(ctx: Pick<DirectorStudioContext, "snapshot" | "history" | "text">, carried: readonly string[]): string | null {
  const question = ctx.snapshot?.question, begun = questionStart(ctx);
  if (!question || begun < 0) return null;
  const loose = (value: string) => value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const current = loose(directorConversationEntry(ctx.text).text), kept = new Set(carried.map(loose));
  const left: string[] = [];
  for (const row of ctx.history.slice(afterLastPress(ctx, begun))) {
    const card = row.role === "assistant" ? row.conversation?.semanticProposal : undefined;
    if (!card || card.kind !== "request-correction" || card.question?.messageId !== question.binding.messageId) continue;
    const note = (card.command as { note?: unknown } | null)?.note;
    if (typeof note !== "string") continue;
    for (const line of note.split("\n").map(words => words.trim()).filter(Boolean))
      if (loose(line) !== current && !kept.has(loose(line)) && !left.some(words => loose(words) === loose(line))) left.push(line);
  }
  if (!left.length) return null;
  const shown = left.slice(-2).map(words => `“${words.length > 160 ? `${words.slice(0, 159).trimEnd()}…` : words}”`).join(" and ");
  return `This card replaces the correction offered earlier, and does not carry ${shown}. If ${left.length === 1 ? "that still applies" : "those still apply"}, say so and I'll add ${left.length === 1 ? "it" : "them"}.`;
}
/** r17: what the reply says before a correction card when earlier requests did not fit in it (never silently left out). */
export function directorStillWantedDroppedLead(dropped: readonly string[]): string | null {
  if (!dropped.length) return null;
  const quoted = dropped.map(words => `“${words.length > 160 ? `${words.slice(0, 159).trimEnd()}…` : words}”`).join(", ");
  return `${dropped.length === 1 ? "One earlier request" : `${dropped.length} earlier requests`} of yours still apply${dropped.length === 1 ? "s" : ""} but did not fit in this correction (the Planner takes at most ${CORRECTION_NOTE_LIMIT.toLocaleString("en-US")} characters at once), so ${dropped.length === 1 ? "it is" : "they are"} not on this card: ${quoted}. Send ${dropped.length === 1 ? "it" : "them"} again after this correction and I'll prepare ${dropped.length === 1 ? "it" : "them"} next.`;
}
function correction(ctx: DirectorStudioContext, note: string): DirectorStudioBuild {
  const question = ctx.snapshot.question;
  if (!question || !asked(ctx, "request-correction")) return { clarify: "No question waiting in this conversation takes a correction right now, so nothing was prepared." };
  if (!note.trim()) return { clarify: `What should change in ${questionName(ctx)}? Tell me in your own words and I'll prepare it for you to confirm.` };
  /* The reading decided the words ask for a correction: read as the typed path reads "Fix …" when no correction verb leads. */
  const ask = directorCorrectionAsked(note) ?? { form: "revise" as const, head: "", content: true };
  const resolution = directorCorrectionResolve({ text: note, ask, question, questionWords: directorCurrentQuestionWords(ctx.snapshot), artifacts: ctx.snapshot.state?.artifacts ?? [],
    stages: (ctx.snapshot.state?.planningStages ?? []).map(row => ({ stage: row.stage, kind: row.kind })), project: ctx.project, focusShotId: ctx.selectedShot?.id ?? null });
  if (resolution.outcome === "reply") {
    /* The typed path's order: a stated version of the waiting question's own artifact is refused with S2's words first. */
    const refusal = resolution.about === "stage" ? directorStatedPlanningVersionRefusal(ctx.snapshot, question.binding, note) : null;
    return { unsupported: refusal ?? resolution.text };
  }
  if (resolution.outcome === "guidance") return { clarify: `That reads as a correction of my advice, not of ${questionName(ctx)}, so nothing was prepared. Say what should change in ${questionName(ctx)} and I'll prepare it for you to confirm.` };
  if (resolution.outcome === "question" && resolution.letter && (question.binding.stage !== "film-look" || !question.options.some(option => option.value === resolution.letter)))
    return { unsupported: "That correction names a pitch outside the current question. Nothing was queued or changed." };
  return planning("request-correction", ctx, { note }, { stage: question.binding.stage, version: question.binding.artifactVersion });
}
function newLocation(ctx: DirectorStudioContext): DirectorStudioBuild {
  const choice = ctx.snapshot.question?.locationChoice;
  if (!choice) return { clarify: "No location question is waiting in this conversation." };
  /* Never replaces an established place: a place already bound to a library location with a picture is kept. */
  if (choice.selected?.image) return { clarify: `“${choice.name}” already uses the library place “${choice.selected.name}”, which keeps its picture; I won't replace it. Say which place you want changed if you meant another.` };
  return planning("create-location", ctx, {}, { place: choice.name });
}
/** A request only to see, show or read something (never a change): "show me shot 1's still instruction", "let me see it". */
const SEE_ONLY = /^(?:(?:please|ok(?:ay)?|so|now|and|then|first|just|can|could|would|will)\s+)*(?:you\s+)?(?:show|see|view|read|display|open|bring\s+up|pull\s+up|look\s+at|let\s+me\s+(?:see|look|read|view)|remind\s+me|tell\s+me\s+what)\b/i;
/** The Shot's still itself, named as a whole ("opening still", "the keyframe", "the picture"): never something a still revision keeps. */
const STILL_ITSELF = /^(?:the\s+)?(?:current\s+|existing\s+|same\s+)?(?:opening\s+)?(?:still|key\s?frame|opening image|image|picture|frame)(?:\s+itself)?[.!]?$/i;
/** The reading's guidance lines as the still owner admits them (1-160 characters, at most six). */
const clipGuidance = (rows: readonly string[] | undefined) => [...new Set((rows ?? []).map(row => row.trim()).filter(row => row && row.length <= 160))].slice(0, 6);
/**
 * A Shot's opening still instruction, shown (direct); or, with the artist's exact words and that Shot's preview the latest
 * shown, previewed replaced by them (a card: its owner requires the command frozen on the request); with the artist's exact
 * words and no such preview shown (r15 journey), previewed replaced by them against the Shot's current direction read from
 * the records (direct, labelled as the artist's words); or (r15), with a change
 * the reading recorded and no exact words, the Director's PROPOSED words previewed (direct), labelled as the Director's. A
 * change without exact words or a recorded reading is never written for the artist: the current instruction is shown.
 */
function stillPreview(args: DirectorStudioArgs, ctx: DirectorStudioContext, words: string | null): DirectorStudioBuild {
  const shot = targetShot(args, ctx);
  if ("clarify" in shot) return shot;
  const shown = latestAssistant(ctx, row => row.conversation?.stillDirectionReview?.shotId === shot.id ? row.conversation.stillDirectionReview : null);
  const latest = latestAssistant(ctx, row => row.conversation?.stillDirectionReview ?? null);
  if (words && shown && latest?.row.id === shown.row.id) {
    const review = shown.value;
    const built = parsed("preview-still-direction", () => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: review.shotNumber, exactInstruction: words,
      binding: { messageId: review.messageId, shotId: review.shotId, previewSha256: review.preview.previewSha256 } }), { shot: shot.index, shotId: shot.id, exact: "artist" });
    return "command" in built ? { ...built, asCard: true } : built;
  }
  /* r15 journey (owner directive 2026-11-30: "Do not require the artist to repeat an instruction merely because the current
     instruction had not already been shown on screen, where the application can safely retrieve and bind it itself"):
     EXACT WORDS WITH NO PREVIEW OF THIS SHOT SHOWN LAST are bound to the Shot's CURRENT direction read from the records (its
     accepted revision and the sha of its words), exactly as a proposal is, and previewed verbatim as the artist's words.
     DIRECT, as the proposal is, and for the same reason: a preview saves nothing and renders nothing, the owner refuses if
     the direction changed between this build and its run, and the decision itself is the Save, offered as its own card on
     the preview's message. (The displayed-binding path above stays a card because its owner checks the command frozen on
     the request, which only a press carries; this one is checked against the records instead.) */
  if (words) {
    const accepted = parseStillDirection(shot.stillDirection);
    if (shot.stillDirection && !accepted) return { clarify: `${shotLabel(shot)}'s saved still direction can't be read, so I can't preview new words against it. Review its sources first.` };
    const current = accepted?.exactInstruction ?? shot.prompt ?? "";
    return parsed("preview-still-direction", () => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: shot.index, exactInstruction: words,
      basis: { shotId: shot.id, revision: accepted?.revision ?? null, instructionSha256: sha256Hex(current) } }), { shot: shot.index, shotId: shot.id, exact: "artist" });
  }
  /* r15: A CHANGE DESCRIBED WITHOUT EXACT WORDS is proposed by the Director: the Shot's CURRENT direction is bound from the
     records (its revision and the sha of its words), never from a displayed message, and the guidance is the reading's.
     A preview (direct): the owner drafts, checks and previews the words; nothing is saved without the artist's Save. */
  /* A keep that names the still itself cannot hold while the still is revised (owner's production turn, 2026-12-01: a
     reading carried "opening still" into what to keep from an earlier turn that never said it, and the proposal then
     listed "opening still" among what stays). It is left out; every other keep is the reading's. */
  const changes = clipGuidance(ctx.guidance?.changes), keep = clipGuidance(ctx.guidance?.keep).filter(row => !STILL_ITSELF.test(row.trim()));
  /* Review r15, finding 10: the reading carries earlier turns' changes forward, so a plain request to SEE the instruction
     ("show me shot 1's still instruction") arrived with changes and drafted a proposal. Only THIS message's own requests
     decide: a proposal is drafted only when one of them asks for something other than to see or read the instruction.
     With no reading (an adapter driven alone) it reads as before. */
  const asksChange = ctx.requests === undefined || ctx.requests.some(quote => !SEE_ONLY.test(directorConversationEntry(quote).text.trim()));
  if (!words && changes.length && asksChange) {
    const accepted = parseStillDirection(shot.stillDirection);
    if (shot.stillDirection && !accepted) return { clarify: `${shotLabel(shot)}'s saved still direction can't be read, so I can't propose words for it. Review its sources first.` };
    const current = accepted?.exactInstruction ?? shot.prompt ?? "";
    if (!current.trim()) return { clarify: `${shotLabel(shot)} has no opening still instruction yet, so there are no words to revise. Tell me the words you want in quotes and I'll preview them.` };
    return parsed("preview-still-direction", () => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: shot.index,
      proposal: { origin: "director-proposal", basis: { shotId: shot.id, revision: accepted?.revision ?? null, instructionSha256: sha256Hex(current) }, changes, keep,
        ...((ctx.askedText ?? ctx.text).trim() ? { request: directorConversationEntry(ctx.askedText ?? ctx.text).text.trim().slice(0, 600) } : {}) } }),
      { shot: shot.index, shotId: shot.id, words: "director-proposal" });
  }
  const lead = asksChange && (args.note || args.exactWords) ?`A still revision needs your exact words for the new instruction; I won't write them for you. Here is ${shotLabel(shot)}'s current opening instruction: tell me the new one in quotes and I'll preview it. Nothing was changed.`
    : undefined;
  return parsed("preview-still-direction", () => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: shot.index }), { shot: shot.index, shotId: shot.id }, lead);
}
const kindOf = <K extends DirectorConversationCommand["kind"]>(command: DirectorConversationCommand, kind: K) => command.kind === kind ? command as Extract<DirectorConversationCommand, { kind: K }> : null;

/* ── r15 wave 3: the remaining existing owners, as cards built from the displayed records ────────────────────────────
 * Character references, assets, concept proofs, the Board's approval and sketches, production stills and their allowance.
 * Every one is a card (never direct): every id, sha, binding and budget is read from the records the artist has on screen
 * (the displayed reference preview, the asset cards, the planning question, the Board review, the Shots' accepted still
 * sources, the recorded allowances), and a count is used only when the artist's own words state it or the record itself
 * fixes it (one image per preview or panel, the frames still missing). The card says what runs, what it costs in GPU runs,
 * what stays and what it does not do. A verdict, a pick of a take, a release or completion are never here.
 */
const NUMBER_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  single: 1, another: 1 };
const COUNTED = "(?:images?|pictures?|stills?|runs?|renders?|candidates?|options?|sketch(?:es)?|drawings?|proofs?|frames?|tries|attempts|units?|more)";
/**
 * A COUNT THE ARTIST'S OWN WORDS STATE ("three more images", "at most 6", "two candidates each"): a number next to what is
 * counted, or after "at most"/"up to"/"no more than". A Shot, panel, candidate, version or pitch number is not a count. Null
 * when none is stated or several different ones are (asked, never guessed).
 */
function statedCount(text: string): number | null {
  const words = directorConversationEntry(text).text.toLowerCase()
    .replace(/(?:\b(?:shots?|panels?|versions?|drafts?|scenes?|clips?|takes?|number|no\.?)|\bcandidates?(?=\s*#?\s*\d)|#)\s*#?\s*\d+(?:\s*(?:,|and|&)\s*#?\s*\d+)*/g, " ");
  const value = (token: string) => /^\d+$/.test(token) ? Number(token) : NUMBER_WORDS[token] ?? null;
  const token = "(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|single|another)";
  const found = new Set<number>();
  for (const match of words.matchAll(new RegExp(`\\b${token}\\s+(?:(?:more|new|extra|additional|gpu|concept|candidate|opening|still)\\s+)*${COUNTED}\\b`, "g"))) {
    const n = value(match[1]); if (n !== null) found.add(n);
  }
  for (const match of words.matchAll(new RegExp(`\\b(?:at most|up to|no more than|a maximum of|maximum of|max(?:imum)?|a budget of|budget of|limit(?: it)? to)\\s+${token}\\b`, "g"))) {
    const n = value(match[1]); if (n !== null) found.add(n);
  }
  return found.size === 1 ? [...found][0] : null;
}
/** The Shot numbers THIS message names ("shots 1, 2 and 3", "shot 4"); empty when it names none. */
function statedShots(text: string): number[] {
  const words = directorConversationEntry(text).text;
  const numbers = new Set<number>();
  for (const match of words.matchAll(/\bshots?\s*#?\s*(\d+(?:\s*(?:,|and|&)\s*#?\s*\d+)*)/gi)) for (const n of match[1].match(/\d+/g) ?? []) numbers.add(Number(n));
  return [...numbers].sort((a, b) => a - b);
}
/** A candidate's position the words name ("candidate 2", "option #2", "the second one"); null when none or several. */
function statedPosition(text: string): number | null {
  const words = directorConversationEntry(text).text;
  const found = new Set<number>();
  for (const match of words.matchAll(/\b(?:candidate|option|image|picture|number|no\.?)\s*#?\s*(\d)\b|#\s*(\d)\b/gi)) found.add(Number(match[1] ?? match[2]));
  const ordinals: Record<string, number> = { first: 1, second: 2, third: 3 };
  for (const match of words.matchAll(/\b(first|second|third)\b/gi)) found.add(ordinals[match[1].toLowerCase()]);
  return found.size === 1 ? [...found][0] : null;
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const runs = (n: number) => plural(n, "GPU run");

/* character references */
const viewName = (view: DirectorCharacterReferenceView) => view === "body" ? "Full Body" : "Headshot";
const viewWords = (view: DirectorCharacterReferenceView) => view === "body" ? "full body" : "headshot";
/** The view the words name: a face or head picture is the Headshot; a full, whole or standing figure is the Full Body. */
function referenceView(...said: (string | null | undefined)[]): DirectorCharacterReferenceView | null {
  const words = said.filter(Boolean).join(" ");
  const head = /\b(?:head\s*shot|headshot|face|head|portrait|close[- ]?up)\b/i.test(words), body = /\b(?:full[- ]?body|full[- ]?length|whole\s+(?:body|figure)|body|figure|head[- ]to[- ](?:toe|boots))\b/i.test(words);
  return head === body ? null : head ? "headshot" : "body";
}
type ReferencePerson = DirectorCharacterReferenceReading["characters"][number];
const referenceReading = (ctx: DirectorStudioContext) => ctx.snapshot.state.characterReferences ?? null;
/** The character the request is about: named by the words, else the only one. */
function referencePerson(ctx: DirectorStudioContext, said: string | null, id: string | null, eligible: (person: ReferencePerson) => boolean): ReferencePerson | { readonly clarify: string } {
  const reading = referenceReading(ctx);
  if (!reading || reading.error) return { clarify: reading?.error ?? "The film's character references could not be read just now, so nothing was prepared." };
  const people = reading.characters;
  if (!people.length) return { clarify: "No new official character of this film is ready for reference pictures yet, so nothing was prepared." };
  if (id) return people.find(row => row.characterId === id) ?? { clarify: "That character is no longer one of this film's characters." };
  if (said) {
    const named = byName(people, said);
    if (!named.length) return { clarify: `This film has no character called “${said}” with references to prepare; its characters are ${list(people.map(row => row.name))}.` };
    if (named.length > 1) return { clarify: `Do you mean ${list(named.map(row => row.name))}?` };
    return named[0];
  }
  const open = people.filter(eligible);
  if (open.length === 1) return open[0];
  return { clarify: `Which character: ${list((open.length ? open : people).map(row => row.name))}?` };
}
function prepareReference(ctx: DirectorStudioContext, said: string | null, id: string | null, view: DirectorCharacterReferenceView | null): DirectorStudioBuild {
  const person = referencePerson(ctx, said, id, row => row.views.some(item => !item.adopted && !item.reusedSource));
  if ("clarify" in person) return person;
  if (!view) return { clarify: `Which reference should I prepare for ${person.name}: the headshot or the full body?` };
  const row = person.views.find(item => item.targetView === view);
  if (row?.adopted || row?.reusedSource) return { clarify: `${person.name}'s ${viewName(view)} reference is already in place, so there is nothing to prepare.` };
  /* The owner's own order (a human's Headshot is adopted before the Full Body), said before a card is offered. */
  if (view === "body" && person.required.includes("headshot") && !person.views.some(item => item.targetView === "headshot" && item.adopted))
    return { clarify: `${person.name}'s Headshot has to be reviewed and adopted first; then the Full Body is prepared against it. Ask me to prepare the headshot.` };
  /* No `exactPrompt`: the instruction words are the managed recipe's, never composed by the reading. */
  return parsed("prepare-character-reference", () => parseDirectorConversationCommand({ kind: "prepare-character-reference", characterId: person.characterId, targetView: view,
    characterRevision: person.characterRevision, sourceSha256: person.sourceSha256 }), { character: person.name, characterId: person.characterId, view });
}
function reuseReferenceSource(ctx: DirectorStudioContext, said: string | null, id: string | null): DirectorStudioBuild {
  const person = referencePerson(ctx, said, id, row => !!row.sourceRunId && !row.views.some(item => item.targetView === "body" && (item.adopted || item.reusedSource)));
  if ("clarify" in person) return person;
  if (!person.sourceRunId) return { clarify: `${person.name}'s original image has no recorded Run, so it cannot be reused as the Full Body reference.` };
  if (person.views.some(item => item.targetView === "body" && (item.adopted || item.reusedSource))) return { clarify: `${person.name}'s Full Body reference is already in place, so nothing needs reusing.` };
  return parsed("reuse-character-source-full-body", () => parseDirectorConversationCommand({ kind: "reuse-character-source-full-body", characterId: person.characterId,
    characterRevision: person.characterRevision, sourceSha256: person.sourceSha256, sourceRunId: person.sourceRunId }), { character: person.name, characterId: person.characterId });
}
/** The reference previews shown in THIS conversation (the owner's own packet, by its message) for a view with no Run and no adoption yet. */
function waitingPreviews(ctx: DirectorStudioContext) {
  const shown = new Set(ctx.history.filter(row => row.role === "assistant" && !row.conversation?.historical).map(row => row.id));
  return (referenceReading(ctx)?.characters ?? []).flatMap(person => person.views.filter(item => item.preview && !item.run && !item.adopted && shown.has(item.preview.messageId))
    .map(item => ({ person, view: item.targetView, preview: item.preview! })));
}
/**
 * THE DISPLAYED REFERENCE PREVIEW (r15 wave 3): the authorization binds the preview the owner itself issued and showed in THIS
 * conversation (its message and preview sha), for a view with no Run yet; one image, as the preview reserves exactly one Run.
 */
function authorizeReference(ctx: DirectorStudioContext, said: string | null, view: DirectorCharacterReferenceView | null, bound: { messageId: string; previewSha: string } | null): DirectorStudioBuild {
  const reading = referenceReading(ctx);
  if (!reading || reading.error) return { clarify: reading?.error ?? "The film's character references could not be read just now, so nothing was prepared." };
  const waiting = waitingPreviews(ctx);
  let rows = bound ? waiting.filter(row => row.preview.messageId === bound.messageId && row.preview.previewSha === bound.previewSha) : waiting;
  if (!bound && said) {
    const named = byName(reading.characters, said);
    if (!named.length) return { clarify: `This film has no character called “${said}”; its characters are ${list(reading.characters.map(row => row.name))}.` };
    rows = rows.filter(row => named.some(person => person.characterId === row.person.characterId));
  }
  if (!bound && view) rows = rows.filter(row => row.view === view);
  if (!rows.length) return { clarify: bound ? "That reference preview is no longer the one waiting to be drawn." : "No reference instructions shown in this conversation are waiting to be drawn. Ask me to prepare a character's headshot or full body first, so you can read its instructions." };
  if (rows.length > 1) return { clarify: `Which one should be drawn: ${list(rows.map(row => `${row.person.name}'s ${viewWords(row.view)}`))}?` };
  const { person, preview } = rows[0];
  return parsed("authorize-character-reference", () => parseDirectorConversationCommand({ kind: "authorize-character-reference", binding: { messageId: preview.messageId, previewSha: preview.previewSha }, maxNewRuns: 1 }),
    { character: person.name, characterId: person.characterId, view: preview.targetView, messageId: preview.messageId });
}
const previewOf = (ctx: DirectorStudioContext, messageId: string) => referenceReading(ctx)?.characters.flatMap(person => person.views.flatMap(item => item.preview?.messageId === messageId ? [item.preview] : []))[0] ?? null;

/* assets */
const assetReading = (ctx: DirectorStudioContext): DirectorAssetReading | null => ctx.snapshot.state.assets ?? null;
const ASSET_ACTIVE = new Set(["authorized", "ready", "admitting", "running"]);
const assetBusy = (reading: DirectorAssetReading) => reading.authorizations.some(row => ASSET_ACTIVE.has(row.status));
function assetPhase(ctx: DirectorStudioContext): DirectorAssetReading | { readonly clarify: string } {
  const reading = assetReading(ctx);
  if (!reading || reading.error || !reading.binding) return { clarify: reading?.error ?? reading?.unavailable ?? "This film has no adopted story with an accepted direction and style for new assets yet, so nothing was prepared." };
  return reading;
}
/** The asset card the request is about: named by the words (a character or a place), else the only eligible one. */
function assetCard(ctx: DirectorStudioContext, args: DirectorStudioArgs, id: string | null, eligible: (card: DirectorAssetCardReading) => boolean, what: string): DirectorAssetCardReading | { readonly clarify: string } {
  const reading = assetPhase(ctx);
  if ("clarify" in reading) return reading;
  if (!reading.phaseId || !reading.cards.length) return { clarify: "The new character and location cards have not been prepared yet. Ask me to prepare the new assets first." };
  if (id) return reading.cards.find(row => row.cardId === id) ?? { clarify: "That asset card is no longer one of this film's cards." };
  const said = args.characterName ?? args.placeName;
  const pool = reading.cards.filter(eligible);
  if (said) {
    const named = byName(reading.cards, said);
    if (!named.length) return { clarify: `No new asset of this film is called “${said}”; its cards are ${list(reading.cards.map(row => `“${row.name}”`))}.` };
    if (named.length > 1) return { clarify: `Do you mean ${list(named.map(row => `“${row.name}”`))}?` };
    return named[0];
  }
  if (pool.length === 1) return pool[0];
  return { clarify: pool.length ? `Which asset ${what}: ${list(pool.map(row => `“${row.name}”`))}?` : `No asset card is ready for that: ${what}.` };
}
const unofficial = (card: DirectorAssetCardReading) => !card.officialId;
function prepareAssets(ctx: DirectorStudioContext): DirectorStudioBuild {
  const reading = assetPhase(ctx);
  if ("clarify" in reading) return reading;
  if (reading.phaseId) return { clarify: "This film's new asset cards are already prepared." };
  return parsed("prepare-assets", () => parseDirectorConversationCommand({ kind: "prepare-assets", binding: reading.binding }), { look: reading.binding!.lookArtifactId });
}
function assetCandidates(ctx: DirectorStudioContext, args: DirectorStudioArgs, id: string | null, count: number | null): DirectorStudioBuild {
  const card = assetCard(ctx, args, id, unofficial, "should get candidates");
  if ("clarify" in card) return card;
  const reading = assetReading(ctx)!;
  if (card.officialId) return { clarify: `“${card.name}” is already official; its identity stays as it is, so no new candidates are drawn.` };
  if (assetBusy(reading)) return { clarify: "An asset candidate budget is already drawing; wait for it or stop it before another." };
  if (count === null) return { clarify: `How many candidate images should I draw for “${card.name}”: one, two or three?` };
  if (count < 1 || count > 3) return { clarify: `An asset gets one to three candidate images at a time; “${count}” is outside that. How many (1–3)?` };
  return parsed("authorize-asset-candidates", () => parseDirectorConversationCommand({ kind: "authorize-asset-candidates", binding: reading.binding, cardId: card.cardId, cardSha: card.cardSha, maxNewRuns: count }),
    { asset: card.name, cardId: card.cardId, images: count });
}
function assetBatch(ctx: DirectorStudioContext, cards: readonly { cardId: string; candidateCount: number }[] | null): DirectorStudioBuild {
  const reading = assetPhase(ctx);
  if ("clarify" in reading) return reading;
  if (!reading.phaseId) return { clarify: "The new character and location cards have not been prepared yet. Ask me to prepare the new assets first." };
  if (assetBusy(reading)) return { clarify: "An asset candidate budget is already drawing; wait for it or stop it before another." };
  const open = reading.cards.filter(unofficial);
  if (!open.length) return { clarify: "Every new asset of this film is already official, so there is nothing to draw." };
  let allocations: { cardId: string; cardSha: string; candidateCount: number }[];
  if (cards) {
    if (cards.length !== open.length || cards.some(row => !open.some(card => card.cardId === row.cardId))) return { clarify: "The asset cards changed since this was shown." };
    allocations = cards.map(row => ({ cardId: row.cardId, cardSha: open.find(card => card.cardId === row.cardId)!.cardSha, candidateCount: row.candidateCount }));
  } else {
    const count = statedCount(ctx.text), each = /\b(?:each|apiece|per\s+(?:card|asset|character|place))\b/i.test(directorConversationEntry(ctx.text).text);
    const per = count === null ? 1 : each ? count : count === open.length ? 1 : null;
    if (per === null || per < 1 || per > 3) return { clarify: `There ${open.length === 1 ? "is one new asset" : `are ${open.length} new assets`} (${list(open.map(row => `“${row.name}”`))}). How many candidate images each (one to three)?` };
    allocations = open.map(card => ({ cardId: card.cardId, cardSha: card.cardSha, candidateCount: per }));
  }
  const total = allocations.reduce((sum, row) => sum + row.candidateCount, 0);
  if (total > 12) return { clarify: `That would be ${total} images; one asset budget is at most twelve. Ask for fewer candidates each.` };
  return parsed("authorize-asset-batch", () => parseDirectorConversationCommand({ kind: "authorize-asset-batch", binding: reading.binding, cards: allocations, maxNewRuns: total }), { cards: allocations.length, images: total });
}
function assetPick(ctx: DirectorStudioContext, args: DirectorStudioArgs, id: string | null, conceptId: string | null): DirectorStudioBuild {
  const card = assetCard(ctx, args, id, row => unofficial(row) && row.candidates.some(item => item.status === "completed" && !!item.artSha256), "should I record a pick for");
  if ("clarify" in card) return card;
  if (card.officialId) return { clarify: `“${card.name}” is already official; its identity stays as it is.` };
  const done = card.candidates.filter(item => item.status === "completed" && !!item.artSha256);
  if (!done.length) return { clarify: `“${card.name}” has no finished candidate image to pick yet.` };
  const position = conceptId ? null : statedPosition(ctx.text);
  const candidate = conceptId ? card.candidates.find(item => item.conceptId === conceptId) : position !== null ? card.candidates.find(item => item.index + 1 === position) : done.length === 1 ? done[0] : undefined;
  if (!candidate) return { clarify: position !== null ? `“${card.name}” has no candidate ${position}. Which one: ${list(done.map(item => `candidate ${item.index + 1}`))}?` : `Which candidate for “${card.name}”: ${list(done.map(item => `candidate ${item.index + 1}`))}?` };
  if (candidate.status !== "completed" || !candidate.artSha256) return { clarify: `Candidate ${candidate.index + 1} for “${card.name}” has no finished image to pick.` };
  return parsed("pick-asset-candidate", () => parseDirectorConversationCommand({ kind: "pick-asset-candidate", binding: assetReading(ctx)!.binding, cardId: card.cardId, cardSha: card.cardSha,
    conceptId: candidate.conceptId, artSha256: candidate.artSha256 }), { asset: card.name, cardId: card.cardId, candidate: candidate.index + 1 });
}
function assetOfficial(ctx: DirectorStudioContext, args: DirectorStudioArgs, id: string | null, needIndex: number | null): DirectorStudioBuild {
  const card = assetCard(ctx, args, id, row => unofficial(row) && !!row.selectedConceptId && row.reviewed, "should be made official");
  if ("clarify" in card) return card;
  const reading = assetReading(ctx)!;
  if (card.officialId) return { clarify: `“${card.name}” is already official.` };
  const candidate = card.candidates.find(item => item.conceptId === card.selectedConceptId);
  if (!card.selectedConceptId || !card.reviewed || candidate?.status !== "completed" || !candidate.artSha256 || !candidate.runId)
    return { clarify: `Pick and review one finished image for “${card.name}” before making it official.` };
  const bound = { kind: "make-asset-official", binding: reading.binding, cardId: card.cardId, cardSha: card.cardSha, conceptId: candidate.conceptId, artSha256: candidate.artSha256 };
  if (card.kind === "place") return parsed("make-asset-official", () => parseDirectorConversationCommand(bound), { asset: card.name, cardId: card.cardId });
  const form = parseCharacterCastForm(card.proposedCastForm);
  if (!form.ok || !form.value) return { clarify: `“${card.name}” has no valid character form in the adopted story. Review that form before making the character official.` };
  /* Only a role no official character fills yet (the owner refuses a role linked to another card). */
  const open = reading.castNeeds.filter(need => !need.linkedTo);
  let need = needIndex !== null ? open.find(row => row.index === needIndex) : undefined;
  if (needIndex === null) {
    const words = fold(directorConversationEntry(ctx.text).text);
    const named = open.filter(row => fold(row.needs) && words.includes(fold(row.needs)));
    need = named.length === 1 ? named[0] : open.length === 1 ? open[0] : undefined;
    if (!need) return { clarify: open.length ? `Which role should “${card.name}” fill: ${list(open.map(row => `“${row.needs}”`))}?` : `The chosen direction has no open role for “${card.name}”.` };
  }
  if (!need) return { clarify: "That role is no longer open." };
  return parsed("make-asset-official", () => parseDirectorConversationCommand({ ...bound, castForm: form.value, pitchNeedIndex: need!.index }), { asset: card.name, cardId: card.cardId, role: need.needs });
}
function carryCast(ctx: DirectorStudioContext): DirectorStudioBuild {
  const reading = assetPhase(ctx);
  if ("clarify" in reading) return reading;
  if (!reading.phaseId) return { clarify: "The new assets have not been prepared yet." };
  if (reading.carryForwardArtifactId) return { clarify: "The new cast is already linked in a Film Pitch draft waiting for your review." };
  if (!reading.cards.some(card => card.kind === "character" && card.officialId)) return { clarify: "No new character is official yet, so there is no new cast to link." };
  return parsed("carry-forward-asset-cast", () => parseDirectorConversationCommand({ kind: "carry-forward-asset-cast", binding: reading.binding }), { look: reading.binding!.lookArtifactId });
}

/* concept proofs */
const PROOF_ACTIVE = new Set(["authorized", "waiting-planner", "ready", "admitting", "running"]);
/** The frames the question's pitches plan for these letters, and how many already have a current matching image (as its card shows). */
function proofFrames(ctx: DirectorStudioContext, letters: readonly DirectorPitchLetter[]): { planned: number; reusable: number } | null {
  const question = ctx.snapshot.question;
  if (question?.binding.stage !== "film-look") return null;
  const content = ctx.snapshot.state.artifacts.find(row => row.id === question.binding.artifactId)?.content as unknown as { pitches?: unknown } | undefined;
  const pitches = Array.isArray(content?.pitches) ? content!.pitches as { letter?: unknown; keyFrames?: unknown }[] : [];
  const counts = new Map(pitches.flatMap(row => typeof row?.letter === "string" && Array.isArray(row.keyFrames) ? [[row.letter, row.keyFrames.length] as const] : []));
  if (!letters.every(letter => counts.has(letter))) return null;
  const reusable = new Set(ctx.snapshot.state.proofs.filter(proof => proof.current === true && proof.status === "completed" && letters.includes(proof.letter)).map(proof => `${proof.letter}:${proof.frameIndex}`)).size;
  return { planned: letters.reduce((sum, letter) => sum + counts.get(letter)!, 0), reusable };
}
function proofs(ctx: DirectorStudioContext, chosen: readonly DirectorPitchLetter[] | null, budget: number | null): DirectorStudioBuild {
  const question = ctx.snapshot.question;
  if (!question || !asked(ctx, "authorize-proofs")) return { clarify: "No question waiting in this conversation takes concept proofs right now, so nothing was prepared." };
  if (question.blocked) return { clarify: `${questionName(ctx)} needs correction before any concept proof is drawn.` };
  const offered = question.binding.stage === "film-look" ? question.options.filter(option => /^[ABC]$/.test(option.value)).map(option => option.value as DirectorPitchLetter) : ["A", "B", "C"] as DirectorPitchLetter[];
  /* Pitches named both by letter and by position ("A, the second one") are asked about, never resolved (review r15, finding 3). */
  const named = chosen ? null : pitchLetterReading(ctx.text);
  if (named?.ambiguous) return { clarify: `Your words name the pitches both by letter and by position, so I can't tell which you mean. Which directions should get concept proofs: ${list(offered)}, or all of them?` };
  const letters = chosen ?? (["A", "B", "C"] as const).filter(letter => named!.all.has(letter));
  if (!letters.length) return { clarify: `Which directions should get concept proofs: ${list(offered)}, or all of them?` };
  if (letters.some(letter => !offered.includes(letter))) return { clarify: `The question waiting offers pitches ${list(offered)}; which of those should get concept proofs?` };
  const frames = proofFrames(ctx, letters), missing = frames ? Math.max(0, frames.planned - frames.reusable) : null;
  /* The question card's own cap (`DIRECTOR_PROOF_CARD_MAX_NEW_RUNS`, review r15, finding 4): more missing frames than one card
     may draw, with no count stated, is asked about; the missing count is never silently cut down. */
  const stated = budget ?? statedCount(ctx.text);
  const MAX = DIRECTOR_PROOF_CARD_MAX_NEW_RUNS;
  if (stated === null && missing !== null && missing > MAX) return { clarify: `Pitch${letters.length === 1 ? "" : "es"} ${all(letters)} still miss ${missing} planned frames, more than one proof budget draws (at most ${MAX} new images). How many new concept proof images at most (1–${MAX})?` };
  const count = stated ?? missing;
  if (count === null) return { clarify: `How many new concept proof images at most? The Planner's three directions will set the frame count, so tell me the limit (1–${MAX}).` };
  if (count === 0) return { clarify: `Every planned frame of pitch${letters.length === 1 ? "" : "es"} ${all(letters)} already has a matching current image, so there is nothing new to draw.` };
  if (count < 1 || count > MAX) return { clarify: `A proof budget is one to ${MAX} new images; “${count}” is outside that. How many at most?` };
  return planning("authorize-proofs", ctx, { letters, maxNewRuns: count }, { letters: letters.join(""), images: count });
}
function cancelProofs(ctx: DirectorStudioContext, id: string | null): DirectorStudioBuild {
  const active = ctx.snapshot.state.proofAuthorizations.filter(row => PROOF_ACTIVE.has(row.status) && (!id || row.authorizationId === id));
  if (!active.length) return { clarify: id ? "That proof group is no longer running." : "No concept proof group is running, so there is nothing to stop." };
  if (active.length > 1) return { clarify: "More than one proof group is active; which one should stop?" };
  return parsed("cancel-proofs", () => parseDirectorConversationCommand({ kind: "cancel-proofs", authorizationId: active[0].authorizationId }), { authorizationId: active[0].authorizationId });
}

/* the Board */
const ASK_BOARD = "Ask me to show the Board first, so the decision names its exact panels and words.";
/** The latest Board review shown in this conversation, and whether the Board is still exactly what it showed. */
function shownBoard(ctx: DirectorStudioContext): { review: DirectorBoardProductionReview; current: boolean } | null {
  const review = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[]);
  if (!review) return null;
  let current = false;
  try { current = review.projectId === ctx.project.id && ctx.project.storyboardBoard?.id === review.boardId && storyboardBoardContentSha256(ctx.project) === review.contentSha256; } catch { current = false; }
  return { review, current };
}
const boardBinding = (review: DirectorBoardProductionReview) => ({ messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 });
function approveBoard(ctx: DirectorStudioContext): DirectorStudioBuild {
  const shown = shownBoard(ctx);
  if (!shown) return { clarify: ASK_BOARD };
  if (!shown.current) return { clarify: `The Board changed since it was shown. ${ASK_BOARD}` };
  if (shown.review.buildError) return { clarify: `This Board cannot be built yet: ${shown.review.buildError}` };
  if (shown.review.approved && shown.review.panels.every(row => row.built)) return { clarify: "This Board is already approved and its Shots are built; nothing needs doing." };
  return parsed("approve-build-board-production", () => parseDirectorConversationCommand({ kind: "approve-build-board-production", binding: boardBinding(shown.review) }),
    { panels: shown.review.panels.length, messageId: shown.review.messageId });
}
function boardSketch(ctx: DirectorStudioContext, panelNumber: number | null, panelId: string | null): DirectorStudioBuild {
  const shown = shownBoard(ctx);
  if (!shown) return { clarify: ASK_BOARD };
  if (!shown.current) return { clarify: `The Board changed since it was shown. ${ASK_BOARD}` };
  const review = shown.review;
  if (review.panels.some(row => row.phase === "queued" || row.phase === "rendering")) return { clarify: "A Board sketch is already queued or drawing; look at its result before another panel is drawn." };
  const panel = panelId ? review.panels.find(row => row.panelId === panelId) : panelNumber !== null ? review.panels.find(row => row.number === panelNumber) : review.panels.find(row => !row.current && !!row.sourceSha256);
  if (!panel) return { clarify: panelNumber !== null ? `The Board shown has no panel ${panelNumber}; it has ${review.panels.length}. Which panel?` : "Every panel shown already has a current sketch." };
  if (panel.current) return { clarify: `Panel ${panel.number} already has a current sketch; no extra variant is drawn.` };
  if (!panel.sourceSha256) return { clarify: `Panel ${panel.number}'s source could not be read, so it cannot be drawn exactly. ${ASK_BOARD}` };
  if (panel.engine === "reference") return { clarify: `Panel ${panel.number} uses the reference-sketch lane, which this conversation cannot authorize; draw it from the Board.` };
  if (panel.phase === "failed") return { clarify: `Panel ${panel.number}'s last sketch failed and is kept for review; this does not retry it.` };
  return parsed("authorize-board-panel-sketch", () => parseDirectorConversationCommand({ kind: "authorize-board-panel-sketch", binding: boardBinding(review), panelId: panel.panelId, sourceSha256: panel.sourceSha256, maxNewRuns: 1 }),
    { panel: panel.number, panelId: panel.panelId });
}
function acceptPictureEdit(ctx: DirectorStudioContext): DirectorStudioBuild {
  const edit = directorBoardPictureEditReviewFromMessages(ctx.history as readonly unknown[]);
  if (!edit) return { clarify: "No picture-change preview is shown in this conversation to accept. Ask me to change a panel's picture words first." };
  let current = false;
  try { current = edit.projectId === ctx.project.id && storyboardBoardContentSha256(ctx.project) === edit.board.contentSha256; } catch { current = false; }
  if (!current) return { clarify: "The Board changed since that picture change was shown, so it can no longer be accepted as shown. Ask for the change again." };
  return parsed("accept-board-picture-edit", () => parseDirectorConversationCommand({ kind: "accept-board-picture-edit", binding: { messageId: edit.messageId, previewSha256: edit.previewSha256 } }),
    { panel: edit.panelNumber, messageId: edit.messageId });
}

/* production stills and their allowance */
const retrievalOf = (ctx: DirectorStudioContext) => ctx.snapshot.state.retrieval ?? null;
const sourceOf = (ctx: DirectorStudioContext, shotId: string) => retrievalOf(ctx)?.shots.find(row => row.shotId === shotId) ?? null;
const exactTarget = (row: { shotId: string; sourceSha: string | null; directionRevision: string | null }) => `${row.shotId}:${row.sourceSha}:${row.directionRevision}`;
function stillAllowance(ctx: DirectorStudioContext, args: DirectorStudioArgs, shotIds: readonly string[] | null, budget: number | null): DirectorStudioBuild {
  const retrieval = retrievalOf(ctx);
  if (!retrieval) return { clarify: "The Shots' accepted still sources could not be read just now, so nothing was prepared." };
  let shots: Shot[];
  if (shotIds) shots = shotIds.map(id => ctx.project.shots.find(row => row.id === id)).filter((row): row is Shot => !!row);
  else {
    const named = statedShots(ctx.text);
    if (named.length > 1) {
      const missing = named.filter(n => !ctx.project.shots.some(row => row.index === n));
      if (missing.length) return { clarify: `This film has no Shot ${list(missing.map(String))}; it has ${ctx.project.shots.length}.` };
      shots = named.map(n => ctx.project.shots.find(row => row.index === n)!);
    } else {
      const one = targetShot(named.length === 1 ? { ...args, shotNumber: named[0] } : args, ctx);
      if ("clarify" in one) return one;
      shots = [one];
    }
  }
  if (shotIds && shots.length !== shotIds.length) return { clarify: "A Shot in this allowance no longer exists." };
  const targets: { shotId: string; sourceSha: string; directionRevision: string }[] = [];
  for (const shot of shots) {
    const source = sourceOf(ctx, shot.id);
    if (!source?.sourceSha || !source.directionRevision || source.sourceError) return { clarify: `${shotLabel(shot)} has no accepted opening still direction to render from yet; save one first.` };
    targets.push({ shotId: shot.id, sourceSha: source.sourceSha, directionRevision: source.directionRevision });
  }
  const count = budget ?? statedCount(ctx.text) ?? targets.length;
  if (count < 1 || count > 24) return { clarify: `A still allowance is one to 24 new runs; “${count}” is outside that. How many at most?` };
  return parsed("authorize-production-stills", () => parseDirectorConversationCommand({ kind: "authorize-production-stills", targets, maxNewRuns: count }),
    { shots: shots.map(row => row.index).join(","), runs: count });
}
const stillGrants = (ctx: DirectorStudioContext, target: string) => (retrievalOf(ctx)?.budgets ?? []).filter(row => row.scope === "production-stills" && row.status === "authorized" && !row.error
  && !!row.authorizationSha && row.remainingNewRuns > 0 && row.targets.includes(target));
function renderStill(ctx: DirectorStudioContext, args: DirectorStudioArgs, shotId: string | null): DirectorStudioBuild {
  const shot = shotId ? ctx.project.shots.find(row => row.id === shotId) ?? { clarify: "That Shot no longer exists." } : targetShot(args, ctx);
  if ("clarify" in shot) return shot;
  const retrieval = retrievalOf(ctx), source = sourceOf(ctx, shot.id);
  if (!retrieval?.budgetsRead) return { clarify: "The recorded still allowances could not be read just now, so no render was prepared." };
  if (!source?.sourceSha || !source.directionRevision || source.sourceError) return { clarify: `${shotLabel(shot)} has no accepted opening still direction to render from yet.` };
  const grants = stillGrants(ctx, exactTarget(source));
  if (!grants.length) return { clarify: `${shotLabel(shot)} has no recorded still allowance left for its current source. Ask me to authorize a new still for it first.` };
  if (grants.length > 1) return { clarify: `More than one allowance covers ${shotLabel(shot)}; render it from the Shot so the allowance is named.` };
  return parsed("render-authorized-still", () => parseDirectorConversationCommand({ kind: "render-authorized-still", authorizationId: grants[0].authorizationId, authorizationSha: grants[0].authorizationSha!,
    shotId: shot.id, sourceSha: source.sourceSha!, directionRevision: source.directionRevision! }), { shot: shot.index, shotId: shot.id, authorizationId: grants[0].authorizationId });
}
const SCOPE_NAMES: Readonly<Record<DirectorRetrievedBudget["scope"], string>> = { proofs: "concept proof", assets: "asset candidate", "production-stills": "opening still", "production-clips": "motion test" };
const exhausted = (row: DirectorRetrievedBudget) => !row.error && !!row.authorizationSha && (row.status === "budget-exhausted" || row.remainingNewRuns === 0);
function extendAllowance(ctx: DirectorStudioContext, id: string | null, additional: number | null): DirectorStudioBuild {
  const budgets = retrievalOf(ctx)?.budgets ?? [];
  let rows = budgets.filter(row => (id ? row.authorizationId === id : true) && exhausted(row));
  if (!id && rows.length > 1) {
    const words = directorConversationEntry(ctx.text).text.toLowerCase();
    const scoped = rows.filter(row => words.includes(SCOPE_NAMES[row.scope].split(" ")[1] ?? SCOPE_NAMES[row.scope]) || words.includes(SCOPE_NAMES[row.scope]));
    if (scoped.length) rows = scoped;
  }
  if (!rows.length) return { clarify: id ? "That allowance is no longer used up, so it needs nothing added." : "No recorded allowance is used up, so there is nothing to add to." };
  if (rows.length > 1) return { clarify: `Which allowance should get more: ${list(rows.map(row => `the ${SCOPE_NAMES[row.scope]} allowance (${row.usedRuns} of ${row.effectiveMaxNewRuns} used)`))}?` };
  const count = additional ?? statedCount(ctx.text);
  if (count === null) return { clarify: `How many more runs should the ${SCOPE_NAMES[rows[0].scope]} allowance get (1–24)?` };
  if (count < 1 || count > 24) return { clarify: `An addition is one to 24 new runs; “${count}” is outside that. How many?` };
  return parsed("extend-generation-budget", () => parseDirectorConversationCommand({ kind: "extend-generation-budget", budgetKind: rows[0].scope, authorizationId: rows[0].authorizationId,
    authorizationSha: rows[0].authorizationSha!, additionalNewRuns: count }), { scope: rows[0].scope, authorizationId: rows[0].authorizationId, runs: count });
}
const grantOf = (ctx: DirectorStudioContext, id: string) => retrievalOf(ctx)?.budgets.find(row => row.authorizationId === id) ?? null;

const ADAPTERS = {
  "configure-film-intake": {
    says: "set the length (seconds) of THIS film, the one this conversation belongs to, when the filmmaker describes the film they want to make here; before its story, with new characters developed for it.",
    available: ctx => film(ctx.project) && !ctx.project.shots.length && !ctx.project.directorStoryAdoption && !ctx.project.treatment?.trim(),
    build: (args, ctx) => intake(args.seconds, ctx, args.characterName),
    rebuild: (command, ctx) => intake(kindOf(command, "configure-film-intake")?.targetSeconds ?? null, ctx),
    card: command => { const c = command as Extract<DirectorConversationCommand, { kind: "configure-film-intake" }>;
      return { title: `Set this film to ${c.targetSeconds} seconds`, button: `Set this film to ${c.targetSeconds} seconds`, lines: [
        `This film's target length becomes ${c.targetSeconds} seconds.`, "Its cast is set to new characters developed for this film; casting from your existing library is turned off.",
        "Your idea, the film's name and everything else stay as they are.", "No story is written, nothing is generated and nothing is accepted."] }; },
  },
  "create-film": {
    says: "create ANOTHER film project, separate from this one, only when the filmmaker asks for a separate or second project; a film described in this conversation is this film.",
    available: () => true,
    build: args => createFilm(args.filmName, args.seconds),
    rebuild: command => { const c = kindOf(command, "create-film"); return createFilm(c?.name ?? null, c?.targetSeconds ?? null); },
    card: command => { const c = command as Extract<DirectorConversationCommand, { kind: "create-film" }>;
      return { title: `Create the film “${c.name}”`, button: `Create “${c.name}”`, lines: [
        `A separate new film project named “${c.name}”, ${c.targetSeconds} seconds long, with new characters developed for it.`, "This film and its conversation stay exactly as they are.",
        "No story, asset or render is made or accepted; you develop the new film in its own conversation."] }; },
  },
  "propose-story": {
    says: "write a story draft now from the filmmaker's own words, only when they ask for a story to be written (not while they describe or discuss an idea, and never when they agree to a draft that is waiting: that is adopt-story).",
    available: ctx => film(ctx.project) && !!story(ctx),
    build: (_args, ctx) => {
      const reading = story(ctx)!;
      /* r15: THIS MESSAGE MUST ASK FOR IT. On app-cand-965e2fe4 "yes that's the one, use it" was read as propose-story (its
         premise taken from an earlier turn) and the writer ran with those words in its note. The reading's own record of
         what this message asks (`requests`, quoted from it) decides: with none, the words are not idea text and the draft is
         offered as a card, never written directly. With no reading (an adapter driven alone) it reads as before.
         Review r15, finding 6: a request counts only when it asks for a STORY — the typed story-request recogniser accepts
         that quote, or it is the message's first quoted request and names a story, draft, script or outline. Any other
         request ("make it three minutes") is not a story request, and the card path is taken. */
      const requested = ctx.requests === undefined || ctx.requests.some((quote, index) => !!directorTypedStoryRequest(quote)
        /* r15 journey: "Write it up for me." asks for the story as plainly as "a story" does: writing or drafting it up counts. */
        || index === 0 && (/\b(?:story|stories|storyline|draft|script|outline)\b/i.test(quote) || /\b(?:write|draft)\s+(?:it|this|that)\s+(?:up|out)\b/i.test(quote)));
      const words = requested ? directorConversationEntry(ctx.text).text.trim() : "";
      /* A new draft while another waits, or once a story exists or is adopted, replaces what is under review or adopted
         (review r14, finding 2; live-233: a story request wrote a draft beside the adopted story): then it is a card. */
      const replaces = !!waitingDraft(ctx) || !!reading.proposal || !!ctx.project.directorStoryAdoption;
      /* The note is the artist's own words: the brief and their idea turns as a typed request sends them, else their turns. */
      const ideas = ctx.history.filter(row => !(row.role === "user" && row.conversation?.semanticPress));
      const note = directorTypedStoryNote(ctx.project, ideas, ctx.snapshot.state, words || null)?.note
        ?? [directorStoryIdeaNote(ideas)?.note, words].filter((line): line is string => !!line).join("\n\n");
      if (!note.trim() && !requested) return { clarify: "What should the story be about? Tell me the idea and ask me to write it, and I'll draft it for you to read first." };
      if (!note.trim() || note.length > DIRECTOR_STORY_NOTE_MAX_CHARS) return { clarify: `Your words for the story are longer than the story writer's ${DIRECTOR_STORY_NOTE_MAX_CHARS.toLocaleString("en-US")}-character limit; say it in fewer words.` };
      const built = parsed("propose-story", () => parseDirectorStoryCommand({ kind: "propose-story", sourceSha: reading.sourceSha, note }), { sourceSha: reading.sourceSha });
      return (replaces || !requested) && "command" in built ? { ...built, asCard: true } : built;
    },
    rebuild: (command, ctx) => { const c = kindOf(command, "propose-story"), reading = story(ctx);
      return c && reading && c.sourceSha === reading.sourceSha ? parsed("propose-story", () => parseDirectorStoryCommand({ kind: "propose-story", sourceSha: reading.sourceSha, note: c.note }), { sourceSha: reading.sourceSha })
        : { clarify: "The story changed since this card was shown." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "propose-story" }>, waiting = waitingDraft(ctx);
      return { title: "Write a new story draft", button: "Write a new story draft", lines: [
        `A new story draft is written from your words: “${c.note.slice(0, 400)}”.`, waiting ? `Story draft ${waiting.binding.revision} stays in the conversation, but the new draft becomes the one waiting for your decision.` : "Nothing is replaced.",
        "Nothing is adopted; the new draft waits for your review."] }; },
  },
  "revise-story": {
    says: "revise the story with the filmmaker's correction, as a new unadopted draft: the draft that is waiting, or the adopted story when the change is to the story itself rather than to the planning question waiting.",
    available: ctx => film(ctx.project) && !!revisableDraft(ctx),
    build: (_args, ctx) => {
      const draft = revisableDraft(ctx);
      if (!draft) return { clarify: "No story draft is waiting for a revision." };
      /* The artist's words of this turn are the revision note, as typed (never the reading's paraphrase). */
      const note = directorConversationEntry(ctx.text).text.trim();
      return parsed("revise-story", () => parseDirectorStoryCommand({ kind: "revise-story", binding: draft.proposal.binding, note }), { draft: draft.proposal.binding.revision, messageId: draft.proposal.binding.messageId });
    },
    /* A revision replaces the draft under review, so it runs only on the artist's press (review r14, finding 2: no typed
       reply becomes a story rewrite by itself). */
    rebuild: (command, ctx) => { const c = kindOf(command, "revise-story"), draft = revisableDraft(ctx)?.proposal;
      return c && draft && draft.binding.messageId === c.binding.messageId && draft.binding.contentSha === c.binding.contentSha
        ? parsed("revise-story", () => parseDirectorStoryCommand({ kind: "revise-story", binding: draft.binding, note: c.note }), { draft: draft.binding.revision, messageId: draft.binding.messageId })
        : { clarify: "The story draft changed since this card was shown." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "revise-story" }>, adopted = revisableDraft(ctx)?.adopted === true;
      return adopted ? { title: `Revise the adopted story (version ${c.binding.revision})`, button: `Write a revised story from version ${c.binding.revision}`, lines: [
        `The adopted story, version ${c.binding.revision}, is rewritten as a new draft with your words: “${c.note.slice(0, 400)}”.`,
        `Version ${c.binding.revision} stays the adopted story, and the planning built on it stays as it is; the new draft waits for your review.`,
        "Adopting the new draft is a separate decision: it starts Film Notes again from the new story.", "Nothing is adopted, and no image or video is started by this."] }
      : { title: `Revise story draft ${c.binding.revision}`, button: `Revise draft ${c.binding.revision} with these words`, lines: [
        `Story draft ${c.binding.revision} is rewritten as a new draft with your words: “${c.note.slice(0, 400)}”.`, `Draft ${c.binding.revision} stays in the conversation; the new draft becomes the one waiting for your decision.`,
        "Nothing is adopted."] }; },
  },
  "adopt-story": {
    says: "adopt the story draft that is waiting as the film's story (this starts Film Notes).",
    available: ctx => film(ctx.project) && !!waitingDraft(ctx),
    build: (_args, ctx) => adoptStory(ctx),
    rebuild: (_command, ctx) => adoptStory(ctx),
    card: command => { const c = command as Extract<DirectorConversationCommand, { kind: "adopt-story" }>;
      return { title: `Adopt story draft ${c.binding.revision}`, button: `Adopt story draft ${c.binding.revision}`, lines: [
        `Story draft ${c.binding.revision} becomes the film's story, exactly as shown, and Film Notes is queued with the Planner.`, "Earlier drafts stay in the conversation.",
        "No image or video is authorized; the Film Notes stay a draft for your review."] }; },
  },
  "start-film-planning": {
    says: "start the film's planning (Film Notes) from its saved story.",
    /* Not while an adoption has already queued Film Notes (live r14 A4: offered, then refused as changed on its press). */
    available: ctx => film(ctx.project) && !!story(ctx) && !!(ctx.project.treatment?.trim() || ctx.project.brief?.trim()) && !ctx.snapshot.state.artifacts.some(row => row.kind === "film.notes")
      && !ctx.project.directorStoryAdoption,
    build: (_args, ctx) => startPlanning(ctx),
    rebuild: (_command, ctx) => startPlanning(ctx),
    card: () => ({ title: "Start Film Notes", button: "Start Film Notes", lines: [
      "Film Notes is queued with the Planner from the film's saved story and idea.", "The story and the brief stay as they are.",
      "Its result is a draft for your review; no image or video is authorized."] }),
  },
  "accept-notes": {
    says: "accept the Film Notes waiting for review.",
    available: ctx => asked(ctx, "accept-notes"),
    build: (_args, ctx) => accept("accept-notes", ctx),
    rebuild: (_command, ctx) => accept("accept-notes", ctx),
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "accept-notes" }>;
      return { title: `Accept Film Notes version ${c.binding.artifactVersion}`, button: `Accept Film Notes version ${c.binding.artifactVersion}`, lines: [
        `Film Notes version ${c.binding.artifactVersion} is accepted exactly as shown${ctx.snapshot.question?.acceptWrites?.length ? `; ${ctx.snapshot.question.acceptWrites.join(" ")}` : "."}`,
        "Then three looks are written for you to choose from, as the question card's own “Accept Film Notes” button does; none is chosen.", FILM_LOOK_PICTURES_LINE,
        "Earlier versions stay in the planning history.", "Nothing else is drawn by this."] }; },
  },
  "accept-planning": {
    says: "accept the planning proposal waiting for review (the current planning step).",
    available: ctx => asked(ctx, "accept-planning"),
    build: (_args, ctx) => accept("accept-planning", ctx),
    rebuild: (_command, ctx) => accept("accept-planning", ctx),
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "accept-planning" }>;
      return { title: `Accept ${stageName(ctx)} (version ${c.binding.artifactVersion})`, button: `Accept version ${c.binding.artifactVersion}`, lines: [
        `Version ${c.binding.artifactVersion} of ${stageName(ctx)} is accepted exactly as shown.`, ...(ctx.snapshot.question?.acceptWrites ?? []),
        NEXT_PASS.replace("the question card's own button", "the question card's own “Accept and continue”"),
        "Earlier versions stay in the planning history.", "No image or video is started by this."] }; },
  },
  "choose-pitch": {
    says: "choose one of the Film Pitches waiting (A, B or C). When the words describe a pitch instead of naming its letter, put that pitch's letter in `note` only if the description fits exactly one pitch as the question describes them; if it fits more than one, choose clarify with this studioKind.",
    available: ctx => asked(ctx, "choose-pitch"),
    /* The artist's own letter first; else the one pitch a description resolves to (`pitchFromReading`); else one question. */
    build: (args, ctx) => { const choice = pitchLetter(ctx.text) ?? pitchFromReading(args, ctx);
      return choice ? choosePitch(choice, ctx) : { clarify: directorPlanningWhichPitch(ctx) ?? "Which pitch do you want: A, B or C?" }; },
    rebuild: (command, ctx) => { const c = kindOf(command, "choose-pitch"); return c ? choosePitch(c.choice, ctx) : { clarify: "Which pitch?" }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "choose-pitch" }>;
      /* r15 journey: the card names the pitch by its title and its own words, from the records, so a pitch chosen by a
         description is seen before the press. */
      const option = waitingPitches(ctx).find(row => row.value === c.choice);
      /* r15 recheck: a pitch read from a description (the words name no letter) says how the words were read. */
      const said = directorConversationEntry(ctx.text).text.trim().replace(/\s+/g, " ");
      const readFrom = said && !pitchLetterSet(said).size ? [`I read your words “${said.length > 160 ? `${said.slice(0, 159).trimEnd()}…` : said}” as pitch ${c.choice}${option ? ` “${option.label}”` : ""}. If you meant another pitch, tell me its letter instead.`] : [];
      return { title: `Choose pitch ${c.choice}`, button: `Choose pitch ${c.choice}`, lines: [
        `Pitch ${c.choice} is recorded as your choice for this film.`, ...readFrom, ...(option ? [`Pitch ${c.choice} is “${option.label}”: ${pitchSummary(option)}`] : []), "Its visual style is written and approved with this choice, then your cast is written for your review. You can change the style later.",
        "The other pitches stay in the planning history.", "No image or video is started by this."] }; },
  },
  "request-correction": {
    says: "ask the Planner for a corrected version of the planning question waiting, with the filmmaker's own words as the correction (a new unaccepted version).",
    available: ctx => asked(ctx, "request-correction"),
    /* The artist's words of this turn, exactly as the typed path takes them; the reading's `args.note` is never used. */
    /* r16: earlier requests that still apply (`stillWanted`, verified against the records) come first, in the artist's words. */
    build: (_args, ctx) => correction(ctx, [...(ctx.stillWanted ?? []), directorConversationEntry(ctx.text).text].join("\n")),
    rebuild: (command, ctx) => { const c = kindOf(command, "request-correction"); return c ? correction(ctx, c.note) : { clarify: "That correction is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "request-correction" }>, name = questionName(ctx, c.binding);
      return { title: `Ask the Planner to correct ${name}`, button: "Ask the Planner for this correction", lines: [
        `Ask the Planner to correct ${name} with your words: “${c.note.split("\n").map(line => line.trim()).filter(Boolean).join("” and “").slice(0, 600)}”.`, `${name} stays available, and the corrected version waits for your review.`,
        "Nothing is accepted, and no image or video is started by this."] }; },
  },
  "continue-text-planning": {
    says: "develop the three Film directions (pitches A, B and C) from the accepted Film Notes, as unaccepted text for review.",
    available: ctx => asked(ctx, "continue-text-planning") && notesAcceptedNoLook(ctx),
    build: (_args, ctx) => planning("continue-text-planning", ctx, {}, { version: ctx.snapshot.question?.binding.artifactVersion ?? null }),
    rebuild: (_command, ctx) => planning("continue-text-planning", ctx, {}, { version: ctx.snapshot.question?.binding.artifactVersion ?? null }),
    card: command => { const c = command as Extract<DirectorConversationCommand, { kind: "continue-text-planning" }>;
      return { title: "Develop three Film directions", button: "Develop three Film directions", lines: [
        `The Planner is asked for three Film directions (pitches A, B and C) from accepted Film Notes version ${c.binding.artifactVersion}, for your review.`,
        "The accepted Notes stay as they are; the directions stay unaccepted.", "No image or video is started; concept proofs need their own budget."] }; },
  },
  "select-location": {
    says: "use an existing place from the library for the place the location question asks about (by its name).",
    available: ctx => asked(ctx, "select-location") && !!ctx.snapshot.question?.locationChoice,
    build: (args, ctx) => location(ctx, null, args.placeName),
    rebuild: (command, ctx) => { const c = kindOf(command, "select-location"), choice = ctx.snapshot.question?.locationChoice;
      const candidate = c && choice?.candidates.find(row => row.id === c.locationId) || null;
      return candidate ? location(ctx, candidate, null) : { clarify: "That place is no longer offered for this question." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "select-location" }>, choice = ctx.snapshot.question?.locationChoice;
      const name = choice?.candidates.find(row => row.id === c.locationId)?.name ?? "this place";
      return { title: `Use “${name}” for ${choice?.name ?? "this place"}`, button: `Use “${name}”`, lines: [
        `The film's place ${choice?.name ? `“${choice.name}”` : ""} is linked to the library place “${name}” in a new draft of the place design, for your review.`.replace("  ", " "),
        `“${name}” itself is not changed, and no other place is touched.`, "Nothing is accepted, drawn or rendered by this."] }; },
  },
  "create-location": {
    says: "develop a NEW library location for the place the location question asks about (instead of an existing one).",
    available: ctx => asked(ctx, "create-location") && !!ctx.snapshot.question?.locationChoice,
    build: (_args, ctx) => newLocation(ctx),
    rebuild: (_command, ctx) => newLocation(ctx),
    card: (_command, ctx) => { const name = ctx.snapshot.question?.locationChoice?.name ?? "this place";
      return { title: `Develop a new location for “${name}”`, button: "Develop a new location", lines: [
        `A new library location is written from the place design's words for “${name}”, and linked in a new draft for your review.`, "Existing library places are not changed.",
        "No picture is drawn and nothing is accepted; drawing it is a separate step with its own budget."] }; },
  },
  "inspect-character-references": {
    says: "show which reference images the film's characters have and what is still missing (read only).",
    available: ctx => film(ctx.project) && !!ctx.snapshot.state.characterReferences,
    build: (args, ctx) => {
      const people = ctx.snapshot.state.characterReferences?.characters ?? [];
      if (args.characterName && people.length) {
        const named = byName(people, args.characterName);
        if (!named.length) return { clarify: `This film has no character called “${args.characterName}” with references to show; its characters are ${list(people.map(row => row.name))}.` };
        if (named.length > 1) return { clarify: `Do you mean ${list(named.map(row => row.name))}?` };
        return parsed("inspect-character-references", () => ({ kind: "inspect-character-references" }), { character: named[0].name, characterId: named[0].characterId });
      }
      return parsed("inspect-character-references", () => ({ kind: "inspect-character-references" }), { character: null });
    },
  },
  "review-board-production": {
    says: "show the film's Board (its storyboard panels) and what is planned for each (read only).",
    available: ctx => !!ctx.project.storyboardBoard,
    build: (args) => parsed("review-board-production", () => ({ kind: "review-board-production" }), { panel: args.shotNumber }),
  },
  "edit-board-panel-words": {
    says: "replace one Board panel's picture words with words the filmmaker gives exactly (quoted); or, when the filmmaker asks the Director to write or draft a panel's picture or opening without giving the words, prepare that from the records (the planned shot list's correction, or the built Shot's opening still).",
    /* r17 (item 3): a panel planned in the shot list waiting for review is reachable too (no Board object needed). */
    available: ctx => !!ctx.project.storyboardBoard || !!plannedPanels(ctx),
    build: (args, ctx) => boardEdit(ctx, args.shotNumber, null, exactFromArtist(args, ctx)),
    rebuild: (command, ctx) => { const c = kindOf(command, "edit-board-panel-words"); return c ? boardEdit(ctx, null, c.panelId, c.words) : { clarify: "That panel change is no longer shown." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "edit-board-panel-words" }>;
      const panel = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[])?.panels.find(row => row.panelId === c.panelId);
      return { title: `Change panel ${panel?.number ?? ""}'s picture words`.replace("  ", " "), button: "Use these exact words", lines: [
        `Panel ${panel?.number ?? "?"}'s picture words become exactly: “${c.words}”.`, ...(panel ? [`Its words now: “${panel.instruction.slice(0, 300)}”.`] : []),
        "On a Film board this prepares a picture-change preview for you to accept; other panels and the Shots stay as they are.", "No sketch, still or clip is drawn."] }; },
  },
  "preview-still-direction": {
    says: "show a Shot's exact opening still instruction (read only), or preview it replaced by words the filmmaker gives exactly, or (a change described in their own words, with what to keep) preview words the Director proposes for them to review and save.",
    available: ctx => ctx.project.shots.length > 0,
    build: (args, ctx) => stillPreview(args, ctx, exactFromArtist(args, ctx, true)),
    /* Only the exact-words preview is a card (its owner needs the command frozen on the request, which a press carries). */
    rebuild: (command, ctx) => { const c = kindOf(command, "preview-still-direction");
      return c?.exactInstruction ? stillPreview({ ...DIRECTOR_STUDIO_NO_ARGS, shotNumber: c.shotNumber }, ctx, c.exactInstruction) : { clarify: "That preview is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "preview-still-direction" }>;
      const shot = ctx.project.shots.find(row => row.index === c.shotNumber);
      return { title: `Preview new words for ${shot ? shotLabel(shot) : `Shot ${c.shotNumber}`}'s opening still`, button: "Preview these exact words", lines: [
        `Shows the opening still instruction replaced by exactly: “${(c.exactInstruction ?? "").slice(0, 400)}”, with its ordered images, for your review.`,
        "Nothing is saved: the Shot's current instruction stays until you save the preview.", "No still is rendered."] }; },
  },
  "save-still-direction": {
    says: "save the still instruction preview shown as the Shot's opening instruction.",
    available: ctx => !!latestAssistant(ctx, row => row.conversation?.stillDirectionReview ?? null),
    build: (args, ctx) => stillSave(ctx, null, args),
    rebuild: (command, ctx) => { const c = kindOf(command, "save-still-direction"); return c ? stillSave(ctx, c.binding.shotId, DIRECTOR_STUDIO_NO_ARGS) : { clarify: "That still preview is no longer shown." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "save-still-direction" }>;
      const shot = ctx.project.shots.find(row => row.id === c.binding.shotId);
      const shown = directorStillDirectionReviewFromMessages(ctx.history as readonly unknown[], c.binding), proposal = shown?.proposal;
      /* r15 journey: the artist's exact words previewed against the Shot's current direction (no preview shown first). */
      const replaces = !proposal && shown?.instructionOrigin === "artist-words" ? shown.replaces : undefined;
      /* r15 recheck: a Shot with no accepted still direction has its DEFAULT sources bound in the preview; they are not
         saved yet and become its sources by this Save, so they are named, never said to "stay as they are". */
      const previous = proposal?.previousInstruction ?? replaces?.previousInstruction ?? null, unsaved = (proposal?.basis ?? replaces?.basis)?.revision === null;
      const sourcesLine = previous === null ? [] : unsaved
        ? [`${shot ? shotLabel(shot) : "The Shot"} has no saved still direction yet: ${shown?.orderedInputLabels?.length ? `the default sources in the preview (${shown.orderedInputLabels.join(", ")}), not saved yet, become its sources when you save` : "the preview binds no images, and saving makes it the Shot's first still direction"}; its current words (“${previous.slice(0, 300)}”) are replaced.`]
        : [`Its ordered images stay exactly as they are; its current words (“${previous.slice(0, 300)}”) are replaced.`];
      return { title: `Save ${shot ? shotLabel(shot) : "this Shot"}'s opening instruction`, button: proposal ? "Save the Director's proposed words" : replaces ? "Save your exact words" : "Save this exact instruction", lines: [
        proposal ? `The Director's proposed words in the preview shown (not your words) become ${shot ? shotLabel(shot) : "the Shot"}'s opening still instruction; you are recorded as the one who accepted them, the Director as their author.`
          : replaces ? `Your exact words in the preview shown become ${shot ? shotLabel(shot) : "the Shot"}'s opening still instruction, word for word; you are recorded as their author.`
          : `The instruction and ordered images in the preview shown become ${shot ? shotLabel(shot) : "the Shot"}'s opening still direction.`,
        ...sourcesLine,
        "Its current still, takes and other Shots stay as they are.", "No still is rendered; that needs its own authorization."] }; },
  },
  "review-cut": {
    says: "show the current cut: each Shot's selected take, its frames and the total length (read only).",
    available: ctx => ctx.project.shots.some(row => !!row.clip),
    build: () => parsed("review-cut", () => ({ kind: "review-cut" }), {}),
  },
  "trim-exact-take": {
    says: "trim a Shot's clip in the cut (how many seconds off its start or end).",
    available: ctx => ctx.project.shots.some(row => !!row.clip) && !currentEditSequence(ctx.project.editor),
    build: (args, ctx) => trim(ctx, null, null, args),
    rebuild: (command, ctx) => { const c = kindOf(command, "trim-exact-take"); return c ? trim(ctx, c.shotId, { inFrame: c.inFrame, outFrame: c.outFrame }, DIRECTOR_STUDIO_NO_ARGS) : { clarify: "That trim is no longer shown." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "trim-exact-take" }>;
      const take = shownCut(ctx)?.review.edits.find(row => row.shotId === c.shotId), fps = take ? take.edit.source.fpsNumerator / take.edit.source.fpsDenominator : null;
      const seconds = (frames: number) => fps ? `${(frames / fps).toFixed(2).replace(/\.?0+$/, "")} s` : `${frames} frames`;
      const shot = ctx.project.shots.find(row => row.id === c.shotId);
      return { title: shot ? `Trim ${shotLabel(shot)}'s take` : "Trim this take", button: "Trim this take", lines: [
        `Shot ${take?.number ?? "?"} plays its take from ${seconds(c.inFrame)} to ${seconds(c.outFrame)}${take ? ` (now ${seconds(take.edit.inFrame)} to ${seconds(take.edit.outFrame)})` : ""}.`,
        "The take's file and every other Shot stay as they are.", "Nothing is rendered or exported."] }; },
  },
  "enable-exact-cut": {
    says: "use the cut shown as the film's exact cut (frame-accurate editing).",
    available: ctx => !!shownCut(ctx) && !shownCut(ctx)!.review.enabled,
    build: (_args, ctx) => cutDecision("enable-exact-cut", ctx),
    rebuild: (_command, ctx) => cutDecision("enable-exact-cut", ctx),
    card: (_command, ctx) => ({ title: "Use this exact cut", button: "Use this exact cut", lines: [
      `The cut shown (${shownCut(ctx)?.review.edits.length ?? 0} takes, ${shownCut(ctx)?.review.totalSeconds.toFixed(1) ?? "?"} s) becomes the film's exact cut, with frame-accurate editing.`,
      "The takes themselves stay as they are.", "Nothing is rendered or exported."] }),
  },
  "export-exact-cut": {
    says: "export the cut shown (already in use) as a new provisional export file.",
    available: ctx => !!shownCut(ctx)?.review.enabled,
    build: (_args, ctx) => cutDecision("export-exact-cut", ctx),
    rebuild: (_command, ctx) => cutDecision("export-exact-cut", ctx),
    card: (_command, ctx) => ({ title: "Export this exact cut", button: "Export this exact cut", lines: [
      `A new provisional export file is made from the cut shown (${shownCut(ctx)?.review.totalSeconds.toFixed(1) ?? "?"} s).`, "The cut and earlier exports stay as they are.",
      "This is not a release approval and does not mark the film complete; those stay yours."] }),
  },
  "review-project-quality": {
    says: "review the film's quality from its records ('movie' for the whole film, 'coverage' for whether every Shot is covered).",
    available: ctx => ctx.project.shots.length > 0,
    build: args => parsed("review-project-quality", () => parseDirectorQualityReviewCommand({ kind: "review-project-quality", scope: args.scope ?? "movie" }), { scope: args.scope ?? "movie" }),
  },
  "apply-edit-sequence-review": {
    says: "change the Editor's cut (trim, level, fade, move or swap a clip); the Editor drafts the exact edit for review.",
    available: ctx => !!currentEditSequence(ctx.project.editor),
    build: (_args, ctx) => currentEditSequence(ctx.project.editor) ? { editor: true } : { unsupported: "This film has no Editor cut yet, so there is nothing for the Editor to change." },
  },
  "save-motion-candidate": {
    says: "save the revised motion instruction waiting for the filmmaker's Save (its card is shown again).",
    available: ctx => ctx.history.some(row => row.role === "assistant" && !row.conversation?.historical && !!row.conversation?.motionCandidate),
    build: () => ({ represent: "draft" }),
  },
  "authorize-production-clip": {
    says: "render the take proposal waiting for the filmmaker's Authorize (its card is shown again).",
    available: ctx => ctx.history.some(row => row.role === "assistant" && !row.conversation?.historical && !!row.conversation?.motionTestProposal),
    build: () => ({ represent: "take" }),
  },
  /* ── r15 wave 3 ── */
  "prepare-character-reference": {
    says: "prepare the managed reference instructions (headshot or full body) for one of the film's new characters, for the filmmaker to read before any image is drawn.",
    available: ctx => film(ctx.project) && !!referenceReading(ctx)?.characters.some(person => person.views.some(item => !item.adopted && !item.reusedSource)),
    build: (args, ctx) => prepareReference(ctx, args.characterName, null, referenceView(args.view, ctx.text)),
    rebuild: (command, ctx) => { const c = kindOf(command, "prepare-character-reference"); return c ? prepareReference(ctx, null, c.characterId, c.targetView) : { clarify: "That preparation is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "prepare-character-reference" }>;
      const name = referenceReading(ctx)?.characters.find(row => row.characterId === c.characterId)?.name ?? "this character";
      return { title: `Prepare ${name}'s ${viewName(c.targetView)} instructions`, button: `Prepare ${name}'s ${viewWords(c.targetView)}`, lines: [
        `The managed ${viewName(c.targetView)} instructions for ${name} are prepared from ${name}'s reviewed selected source, exactly as it is on record now, for you to read. Their words are the Studio's managed recipe; the Director writes none of them.`,
        "Cost: no GPU run and no image. Drawing it is a separate card for exactly one image.",
        `${name}'s selected identity, pictures and other references stay as they are.`, "Nothing is drawn, reviewed or adopted by this."] }; },
  },
  "reuse-character-source-full-body": {
    says: "use a new character's reviewed original complete-figure image as their Full Body reference, with no new image drawn.",
    available: ctx => film(ctx.project) && !!referenceReading(ctx)?.characters.some(person => !!person.sourceRunId && !person.views.some(item => item.targetView === "body" && (item.adopted || item.reusedSource))),
    build: (args, ctx) => reuseReferenceSource(ctx, args.characterName, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "reuse-character-source-full-body"); return c ? reuseReferenceSource(ctx, null, c.characterId) : { clarify: "That reuse is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "reuse-character-source-full-body" }>;
      const name = referenceReading(ctx)?.characters.find(row => row.characterId === c.characterId)?.name ?? "this character";
      return { title: `Use ${name}'s original image as the Full Body reference`, button: `Use ${name}'s original image as the full body`, lines: [
        `${name}'s reviewed original complete-figure image (Run ${c.sourceRunId}, SHA-256 ${c.sourceSha256.slice(0, 12)}…) becomes the Full Body reference, by its exact bytes. This records your decision that it is right for that role.`,
        "Cost: zero new image runs; nothing is drawn.",
        `${name}'s selected identity, Headshot and earlier generated pictures stay as they are; only the Full Body slot takes this image.`, "No other character or production prop is approved by this."] }; },
  },
  "authorize-character-reference": {
    says: "draw the ONE reference image (headshot or full body) whose instructions are shown in this conversation, on the GPU.",
    available: ctx => film(ctx.project) && !referenceReading(ctx)?.error && waitingPreviews(ctx).length > 0,
    build: (args, ctx) => authorizeReference(ctx, args.characterName, referenceView(args.view, ctx.text), null),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-character-reference"); return c ? authorizeReference(ctx, null, null, c.binding) : { clarify: "That drawing is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-character-reference" }>, preview = previewOf(ctx, c.binding.messageId);
      const name = preview?.name ?? "this character", view = preview?.targetView ?? "headshot";
      /* The button names the character and the view: the reference owner keeps its own words check on the press (review r14, finding 10). */
      return { title: `Draw ${name}'s ${viewName(view)}`, button: `Draw ${name}'s ${viewWords(view)}`, lines: [
        `One new ${viewName(view)} image of ${name} is drawn on the DGX worker from the exact instructions shown in this conversation (preview ${c.binding.previewSha.slice(0, 12)}…); those instructions are accepted as shown.`,
        "Cost: 1 GPU run (one image); no variants and no automatic retries.", `${name}'s selected identity and existing references stay as they are.`,
        "Nothing is reviewed or adopted: the image stops for your review."] }; },
  },
  "prepare-assets": {
    says: "prepare the new character and location cards from the adopted story and the accepted direction and style (no images).",
    available: ctx => { const reading = assetReading(ctx); return !!reading?.binding && !reading.error && !reading.phaseId; },
    build: (_args, ctx) => prepareAssets(ctx),
    rebuild: (_command, ctx) => prepareAssets(ctx),
    card: () => ({ title: "Prepare the new asset cards", button: "Prepare the new asset cards", lines: [
      "New character and location cards are written from the adopted story, inside the accepted direction and style, for your review.",
      "Cost: no GPU run and no image.", "The story, the chosen direction and your library stay as they are; people and places cast from your library get no new card.",
      "Nothing is drawn, picked or made official by this."] }),
  },
  "authorize-asset-candidates": {
    says: "draw one to three candidate images for ONE new asset card (a character or a place), on the GPU, with the number the filmmaker gives.",
    available: ctx => { const reading = assetReading(ctx); return !!reading?.phaseId && !reading.error && reading.cards.some(unofficial) && !assetBusy(reading); },
    build: (args, ctx) => assetCandidates(ctx, args, null, statedCount(ctx.text)),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-asset-candidates"); return c ? assetCandidates(ctx, DIRECTOR_STUDIO_NO_ARGS, c.cardId, c.maxNewRuns) : { clarify: "That budget is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-asset-candidates" }>;
      const name = assetReading(ctx)?.cards.find(row => row.cardId === c.cardId)?.name ?? "this asset";
      return { title: `Draw ${plural(c.maxNewRuns, "candidate")} for “${name}”`, button: `Draw ${plural(c.maxNewRuns, "candidate")} for ${name}`, lines: [
        `Up to ${plural(c.maxNewRuns, "new candidate image")} for “${name}” ${c.maxNewRuns === 1 ? "is" : "are"} drawn from its card, one at a time on the governed GPU worker.`,
        `Cost: at most ${runs(c.maxNewRuns)} (${plural(c.maxNewRuns, "image")}); a matching current image is reused without spending it.`,
        `“${name}”'s card, the other cards and your library stay as they are.`, "No candidate is picked or made official by this."] }; },
  },
  "authorize-asset-batch": {
    says: "draw candidate images for EVERY new asset card at once (one each unless the filmmaker gives a number each), on the GPU.",
    available: ctx => { const reading = assetReading(ctx); return !!reading?.phaseId && !reading.error && reading.cards.some(unofficial) && !assetBusy(reading); },
    build: (_args, ctx) => assetBatch(ctx, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-asset-batch");
      if (!c) return { clarify: "That budget is no longer offered." };
      const built = assetBatch(ctx, c.cards);
      return "command" in built && (built.command as typeof c).maxNewRuns !== c.maxNewRuns ? { clarify: "The budget changed." } : built; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-asset-batch" }>;
      const names = c.cards.map(row => `“${assetReading(ctx)?.cards.find(card => card.cardId === row.cardId)?.name ?? row.cardId}” (${row.candidateCount})`);
      return { title: `Draw candidates for ${plural(c.cards.length, "new asset")}`, button: `Draw ${plural(c.maxNewRuns, "candidate image")}`, lines: [
        `Candidate images are drawn for ${all(names)}, one at a time on the governed GPU worker.`,
        `Cost: at most ${runs(c.maxNewRuns)} (${plural(c.maxNewRuns, "image")}) in one budget; matching current images are reused without spending it.`,
        "The cards, the official assets and your library stay as they are.", "No candidate is picked or made official by this."] }; },
  },
  "pick-asset-candidate": {
    says: "record which finished candidate image the filmmaker picks for a new asset card (not official yet).",
    available: ctx => !!assetReading(ctx)?.cards.some(card => unofficial(card) && card.candidates.some(item => item.status === "completed" && !!item.artSha256)),
    build: (args, ctx) => assetPick(ctx, args, null, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "pick-asset-candidate"); return c ? assetPick(ctx, DIRECTOR_STUDIO_NO_ARGS, c.cardId, c.conceptId) : { clarify: "That pick is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "pick-asset-candidate" }>;
      const card = assetReading(ctx)?.cards.find(row => row.cardId === c.cardId), n = (card?.candidates.find(row => row.conceptId === c.conceptId)?.index ?? -1) + 1;
      return { title: `Pick candidate ${n || "?"} for “${card?.name ?? "this asset"}”`, button: `Pick candidate ${n || "?"} for ${card?.name ?? "this asset"}`, lines: [
        `Candidate ${n || "?"} (its exact image, SHA-256 ${c.artSha256.slice(0, 12)}…) is recorded as your pick for “${card?.name ?? "this asset"}”.`,
        "Cost: no GPU run.", "The other candidates stay; the pick can be changed until the asset is made official.",
        "It is not made official by this; that is its own card."] }; },
  },
  "make-asset-official": {
    says: "make a new asset's picked and reviewed image official: a new Canvas character (in one of the chosen direction's roles) or location. Irreversible.",
    available: ctx => !!assetReading(ctx)?.cards.some(card => unofficial(card) && !!card.selectedConceptId && card.reviewed),
    build: (args, ctx) => assetOfficial(ctx, args, null, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "make-asset-official"); return c ? assetOfficial(ctx, DIRECTOR_STUDIO_NO_ARGS, c.cardId, c.pitchNeedIndex ?? null) : { clarify: "That acceptance is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "make-asset-official" }>, reading = assetReading(ctx);
      const card = reading?.cards.find(row => row.cardId === c.cardId), name = card?.name ?? "this asset", role = reading?.castNeeds.find(row => row.index === c.pitchNeedIndex)?.needs;
      return { title: `Make “${name}” official`, button: `Make ${name} official`, lines: [
        card?.kind === "place" ? `“${name}” becomes a new official Canvas location, with the picked and reviewed image (SHA-256 ${c.artSha256.slice(0, 12)}…) as its establishing picture.`
          : `“${name}” becomes a new official Canvas character, with the picked and reviewed image (SHA-256 ${c.artSha256.slice(0, 12)}…) as its identity source, as ${c.castForm?.form ?? "the form the story proposed"}${role ? `, cast in the role “${role}”` : ""}.`,
        "This is an irreversible acceptance: the new Canvas record is kept, and nothing here undoes it later.",
        "Cost: no GPU run.", "The other candidates and earlier records stay as they are."] }; },
  },
  "carry-forward-asset-cast": {
    says: "link the new official cast into a Film Pitch draft for the filmmaker's review (nothing accepted).",
    available: ctx => { const reading = assetReading(ctx); return !!reading?.phaseId && !reading.carryForwardArtifactId && reading.cards.some(card => card.kind === "character" && !!card.officialId); },
    build: (_args, ctx) => carryCast(ctx),
    rebuild: (_command, ctx) => carryCast(ctx),
    card: () => ({ title: "Link the new cast into the Film Pitches", button: "Link the new cast", lines: [
      "An unaccepted Film Pitch draft is saved that links only the new official cast to the chosen direction's roles.",
      "Cost: no GPU run.", "Every creative word of pitches A, B and C stays as it is, and no pitch is chosen.", "Nothing is accepted; you review the draft."] }),
  },
  "authorize-proofs": {
    says: "draw concept proof images for one or more of the Film's directions (pitches A, B, C), on the GPU, within an image budget.",
    available: ctx => asked(ctx, "authorize-proofs") && !ctx.snapshot.question?.blocked,
    build: (_args, ctx) => proofs(ctx, null, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-proofs"); return c ? proofs(ctx, c.letters, c.maxNewRuns) : { clarify: "That budget is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-proofs" }>, frames = proofFrames(ctx, c.letters);
      const which = `${c.letters.length === 1 ? "pitch" : "pitches"} ${all(c.letters)}`;
      return { title: `Draw concept proofs for ${which}`, button: `Draw ${all(c.letters)} proofs (at most ${plural(c.maxNewRuns, "image")})`, lines: [
        `Concept proof images for ${which} are drawn one at a time on the governed GPU worker, in the order ${c.letters.join(" → ")}.`,
        `Cost: at most ${runs(c.maxNewRuns)} (${plural(c.maxNewRuns, "new image")})${frames ? `; ${c.letters.length === 1 ? "it plans" : "they plan"} ${plural(frames.planned, "frame")} and ${frames.reusable} already ${frames.reusable === 1 ? "has" : "have"} a matching current image, which is reused` : ""}.`,
        "The pitches, the Film Notes and earlier proofs stay as they are; no pitch is chosen or accepted.", "Concept proofs do not bind approved character identity pictures."] }; },
  },
  "cancel-proofs": {
    says: "stop the concept proof group that is drawing (completed images are kept).",
    available: ctx => ctx.snapshot.state.proofAuthorizations.some(row => PROOF_ACTIVE.has(row.status)),
    build: (_args, ctx) => cancelProofs(ctx, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "cancel-proofs"); return c ? cancelProofs(ctx, c.authorizationId) : { clarify: "That stop is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "cancel-proofs" }>;
      const group = ctx.snapshot.state.proofAuthorizations.find(row => row.authorizationId === c.authorizationId);
      return { title: "Stop the concept proofs", button: "Stop the concept proofs", lines: [
        `The proof group${group?.letters?.length ? ` for ${all(group.letters)}` : ""} is stopped${group ? ` (${group.usedRuns} of ${group.effectiveMaxNewRuns ?? group.maxNewRuns} images committed)` : ""}: its queued or running proof is stopped, and nothing more is drawn under it.`,
        "Cost: none; no new image.", "Completed proof images stay.", "No pitch is chosen or rejected by this."] }; },
  },
  "approve-build-board-production": {
    says: "approve the Board shown in this conversation exactly as shown and build its production Shots (no image drawn).",
    available: ctx => "command" in approveBoard(ctx),
    build: (_args, ctx) => approveBoard(ctx),
    rebuild: (_command, ctx) => approveBoard(ctx),
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "approve-build-board-production" }>;
      const review = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[], c.binding), n = review?.panels.length ?? 0;
      return { title: "Approve this Board and build its Shots", button: `Approve the Board and build ${plural(n, "Shot")}`, lines: [
        `The Board shown (${plural(n, "panel")}, ${plural(review?.findings.length ?? 0, "finding")}) is approved exactly as shown, and its production Shots are built from it.`,
        "Cost: no GPU run; no sketch, still or motion is drawn.", "The panels, their words and pictures stay as they are; Shots already built are not duplicated.",
        "No still or clip is approved by this."] }; },
  },
  "authorize-board-panel-sketch": {
    says: "draw ONE sketch image for one Board panel (by its number, else the next panel without one), on the GPU.",
    available: ctx => { const shown = shownBoard(ctx); return !!shown?.current && shown.review.panels.some(row => !row.current && !!row.sourceSha256); },
    build: (args, ctx) => boardSketch(ctx, args.shotNumber, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-board-panel-sketch"); return c ? boardSketch(ctx, null, c.panelId) : { clarify: "That sketch is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-board-panel-sketch" }>;
      const panel = directorBoardProductionReviewFromMessages(ctx.history as readonly unknown[], c.binding)?.panels.find(row => row.panelId === c.panelId);
      return { title: `Draw panel ${panel?.number ?? "?"}'s sketch`, button: `Draw panel ${panel?.number ?? "?"}'s sketch`, lines: [
        `One sketch image is drawn for panel ${panel?.number ?? "?"}${panel ? ` (“${panel.label}”)` : ""} from its words shown, on the governed GPU worker.`,
        "Cost: 1 GPU run (one image); no variants and no automatic retries.", "The other panels, the Board's words and the Shots stay as they are.",
        "This does not approve a still or motion."] }; },
  },
  "accept-board-picture-edit": {
    says: "accept the panel picture change previewed in this conversation (a new accepted Film Shots version).",
    available: ctx => "command" in acceptPictureEdit(ctx),
    build: (_args, ctx) => acceptPictureEdit(ctx),
    rebuild: (_command, ctx) => acceptPictureEdit(ctx),
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "accept-board-picture-edit" }>;
      const edit = directorBoardPictureEditReviewFromMessages(ctx.history as readonly unknown[], c.binding);
      return { title: `Accept panel ${edit?.panelNumber ?? "?"}'s picture change`, button: `Accept panel ${edit?.panelNumber ?? "?"}'s picture change`, lines: [
        `The picture change shown for panel ${edit?.panelNumber ?? "?"} is saved as a new accepted, locked Film Shots version, and the Board is updated from it${edit ? `: its words become “${edit.proposed.words.slice(0, 300)}”` : ""}.`,
        "Cost: no GPU run; nothing is drawn.", "The earlier version and every picture stay in history; the other panels are unchanged.",
        "No sketch, still or clip is approved by this."] }; },
  },
  "authorize-production-stills": {
    says: "authorize an allowance of new opening still renders for one or more Shots (from each Shot's accepted still direction), on the GPU.",
    available: ctx => !!retrievalOf(ctx)?.shots.some(row => !!row.sourceSha && !!row.directionRevision && !row.sourceError),
    build: (args, ctx) => stillAllowance(ctx, args, null, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "authorize-production-stills"); return c ? stillAllowance(ctx, DIRECTOR_STUDIO_NO_ARGS, c.targets.map(row => row.shotId), c.maxNewRuns) : { clarify: "That allowance is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "authorize-production-stills" }>;
      const shots = c.targets.map(row => ctx.project.shots.find(shot => shot.id === row.shotId)?.index ?? "?").join(", ");
      return { title: `Authorize new opening stills for ${c.targets.length === 1 ? "Shot" : "Shots"} ${shots}`, button: `Authorize at most ${plural(c.maxNewRuns, "still")} for ${c.targets.length === 1 ? "Shot" : "Shots"} ${shots}`, lines: [
        `An allowance of at most ${plural(c.maxNewRuns, "new opening still run")} is recorded for ${c.targets.length === 1 ? "Shot" : "Shots"} ${shots}, bound to each Shot's accepted still direction exactly as it is now.`,
        `Cost: at most ${runs(c.maxNewRuns)}, spent only when a still is rendered; recording the allowance draws nothing.`,
        "The Shots' instructions, stills and takes stay as they are.", "No still is rendered or accepted by this; each render is its own card."] }; },
  },
  "render-authorized-still": {
    says: "render ONE new opening still for a Shot under its recorded still allowance, on the GPU.",
    available: ctx => !!retrievalOf(ctx)?.budgetsRead && !!retrievalOf(ctx)?.shots.some(row => !!row.sourceSha && !!row.directionRevision && stillGrants(ctx, exactTarget(row)).length > 0),
    build: (args, ctx) => renderStill(ctx, args, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "render-authorized-still"); return c ? renderStill(ctx, DIRECTOR_STUDIO_NO_ARGS, c.shotId) : { clarify: "That render is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "render-authorized-still" }>;
      const shot = ctx.project.shots.find(row => row.id === c.shotId), grant = grantOf(ctx, c.authorizationId), label = shot ? `Shot ${shot.index}` : "this Shot";
      return { title: `Render ${label}'s opening still`, button: `Render ${label}'s opening still`, lines: [
        `One new opening still is rendered for ${shot ? shotLabel(shot) : label} from its accepted still direction, under the recorded allowance${grant ? ` (${grant.remainingNewRuns} of ${grant.effectiveMaxNewRuns} left)` : ""}.`,
        "Cost: 1 GPU run (one image) from that allowance.",
        /* What a new still actually does to the Shot (owner, 2026-12-01): it becomes the Shot's still when it lands (the
           store's adoption), the current one stays a still take, and a clip animated from it moves to the past takes. */
        `When it lands it becomes ${label}'s still; the current still stays in its Still takes and can be put back.`,
        ...(shot?.clip ? [`${label}'s clip was animated from the current still: it moves to the Shot's past takes, the cut keeps playing it until you update the cut in Edit, and no new clip is made.`] : []),
        "No animation is authorized and nothing is accepted by this."] }; },
  },
  "extend-generation-budget": {
    says: "add more runs to a recorded allowance that is used up (concept proofs, asset candidates, opening stills or motion tests), with the number the filmmaker gives.",
    available: ctx => (retrievalOf(ctx)?.budgets ?? []).some(exhausted),
    build: (_args, ctx) => extendAllowance(ctx, null, null),
    rebuild: (command, ctx) => { const c = kindOf(command, "extend-generation-budget"); return c ? extendAllowance(ctx, c.authorizationId, c.additionalNewRuns) : { clarify: "That addition is no longer offered." }; },
    card: (command, ctx) => { const c = command as Extract<DirectorConversationCommand, { kind: "extend-generation-budget" }>, grant = grantOf(ctx, c.authorizationId), what = SCOPE_NAMES[c.budgetKind];
      return { title: `Add ${plural(c.additionalNewRuns, "run")} to the ${what} allowance`, button: `Add ${c.additionalNewRuns} more to the ${what} allowance`, lines: [
        `The ${what} allowance${grant ? ` (${grant.usedRuns} of ${grant.effectiveMaxNewRuns} used)` : ""} is raised by ${plural(c.additionalNewRuns, "new run")}${grant ? `, to ${grant.effectiveMaxNewRuns + c.additionalNewRuns}` : ""}.`,
        `Cost: up to ${runs(c.additionalNewRuns)} more, spent only by the work that allowance already covers.`,
        "The original limit and its history stay as recorded; failed, refused and cancelled work stays stopped.", "Nothing is started by this."] }; },
  },
} satisfies Partial<Record<DirectorOperationKind, Adapter>> & Record<DirectorStudioKind, Adapter>;

/* ── what the route asks ──────────────────────────────────────────────────────────────────────────────────────────── */
export type DirectorStudioMode = "direct" | "card";
/** Direct only for the reads, previews and unadopted drafts `semantic-basis.ts` lists; everything else is a card. */
export function directorStudioMode(kind: DirectorOperationKind): DirectorStudioMode {
  return DIRECTOR_SEMANTIC_DIRECT_KINDS.has(kind) ? "direct" : "card";
}
function adapter(kind: string): Adapter | null {
  return (DIRECTOR_STUDIO_KINDS as readonly string[]).includes(kind) ? (ADAPTERS as Record<DirectorStudioKind, Adapter>)[kind as DirectorStudioKind] : null;
}
/** The capabilities available in this state, one line each, for the reading. A failing reader leaves its kind out. */
export function directorStudioCapabilities(ctx: DirectorStudioContext): DirectorStudioCapabilityLine[] {
  /* Every kind, the unavailable ones with the reason (live r14: a kind left out was forced into the nearest one listed). */
  return DIRECTOR_STUDIO_KINDS.map(kind => {
    let available = false;
    try { available = ADAPTERS[kind].available(ctx); } catch { available = false; }
    return available ? { kind, says: ADAPTERS[kind].says } : { kind, says: ADAPTERS[kind].says, notNow: notHere(kind).replace(/ Nothing was changed\.$/, "") };
  });
}
/** What the Studio cannot do here, said plainly (the kind is real but not available in this state). */
function notHere(kind: DirectorStudioKind): string {
  const why: Partial<Record<DirectorStudioKind, string>> = {
    "configure-film-intake": "This film already has a story or Shots, so its length is set on the Brief step rather than here.",
    "revise-story": "No story draft is waiting for a revision.", "adopt-story": "No story draft is waiting to be adopted.",
    "start-film-planning": "Film planning has already started (or the film has no story to plan from yet).",
    "accept-notes": "No Film Notes are waiting for your review.", "accept-planning": "No planning proposal is waiting for your review.",
    "choose-pitch": "No Film Pitches are waiting for a choice.", "select-location": "No location question is waiting in this conversation.",
    "create-location": "No location question is waiting in this conversation.", "review-board-production": "This film has no Board yet.",
    "edit-board-panel-words": "This film has no Board yet.", "preview-still-direction": "This film has no Shots yet.",
    "save-still-direction": "No still instruction preview is shown in this conversation to save.", "review-cut": "No Shot has a take yet, so there is no cut to show.",
    "trim-exact-take": "No Shot has a take to trim here (with an Editor cut, ask the Editor for the trim).",
    "enable-exact-cut": "No cut is shown that is waiting to be used.", "export-exact-cut": "No cut in use is shown to export.",
    "review-project-quality": "This film has no Shots to review yet.", "apply-edit-sequence-review": "This film has no Editor cut yet.",
    "save-motion-candidate": "No revised motion instruction is waiting for a Save.", "authorize-production-clip": "No take proposal is waiting for an Authorize.",
    "request-correction": "No planning question waiting in this conversation takes a correction right now.",
    "continue-text-planning": "No accepted Film Notes are waiting for their three Film directions to be developed.",
    "prepare-character-reference": "This film has no new official character whose reference pictures still need preparing.",
    "reuse-character-source-full-body": "No new official character has an original complete-figure image waiting to be used as its Full Body reference.",
    "authorize-character-reference": "No reference instructions shown in this conversation are waiting to be drawn; ask for a character's headshot or full body to be prepared first.",
    "prepare-assets": "This film has no adopted story with an accepted direction and style waiting for new asset cards (or they are already prepared).",
    "authorize-asset-candidates": "No new asset card is waiting for candidate images (or a candidate budget is already drawing).",
    "authorize-asset-batch": "No new asset card is waiting for candidate images (or a candidate budget is already drawing).",
    "pick-asset-candidate": "No new asset has a finished candidate image to pick.", "make-asset-official": "No new asset has a picked and reviewed image waiting to be made official.",
    "carry-forward-asset-cast": "There is no new official cast waiting to be linked into the Film Pitches.",
    "authorize-proofs": "No planning question waiting in this conversation takes concept proofs right now.", "cancel-proofs": "No concept proof group is running.",
    "approve-build-board-production": "No current Board shown in this conversation is waiting for approval and its Shots (ask to see the Board first).",
    "authorize-board-panel-sketch": "No current Board shown in this conversation has a panel waiting for its sketch (ask to see the Board first).",
    "accept-board-picture-edit": "No panel picture change is previewed in this conversation for the current Board.",
    "authorize-production-stills": "No Shot has an accepted opening still direction to render from yet.",
    "render-authorized-still": "No Shot has a recorded still allowance left for its current source.", "extend-generation-budget": "No recorded allowance is used up.",
  };
  return `${why[kind] ?? "The Studio cannot do that here."} Nothing was changed.`;
}

/* ── r15: the planning phase (PLANNING-CONTRACTS section 5) ───────────────────────────────────────────────────────── */
const STORY_KINDS = new Set<DirectorStudioKind>(["configure-film-intake", "propose-story", "revise-story", "adopt-story", "start-film-planning"]);
/** Why a Studio kind is not possible while a planning question waits, in one sentence (the reading is told it; a reply says it). */
function planningNotNow(kind: DirectorStudioKind, ctx: DirectorStudioContext): string {
  if (isDirectorPlanningStudioKind(kind)) return notHere(kind).replace(/ Nothing was changed\.$/, "");
  return STORY_KINDS.has(kind) ? "The film's story is adopted and planning is under way; a change to it now is a correction of the planning step waiting."
    : `Planning is under way and ${questionName(ctx)} is waiting for a decision; this is not one of its decisions.`;
}
/** r16: the Board's card operations available now (each adapter's own `available`), reachable while a planning question waits. */
function planningBoardKindsNow(ctx: DirectorStudioContext): DirectorStudioKind[] {
  return DIRECTOR_PLANNING_BOARD_KINDS.filter(kind => { try { return ADAPTERS[kind].available(ctx); } catch { return false; } });
}
/** The waiting question's own decisions available now (each adapter's `available`, among the question's `allowedCommands`). */
function planningKindsNow(ctx: DirectorStudioContext): DirectorPlanningStudioKind[] {
  return DIRECTOR_PLANNING_STUDIO_KINDS.filter(kind => { try { return asked(ctx, kind) && ADAPTERS[kind].available(ctx); } catch { return false; } });
}
const TAKES: Readonly<Record<DirectorPlanningStudioKind, string>> = {
  "accept-notes": "accepting these Film Notes as shown", "accept-planning": "accepting this proposal as shown", "choose-pitch": "choosing one of its pitches",
  "select-location": "using one of the library places it offers", "create-location": "developing a new library location for this place",
  "request-correction": "a correction of this version in the filmmaker's own words", "continue-text-planning": "developing the three Film directions from these accepted Notes",
  "authorize-proofs": "concept proof images for the pitches the filmmaker names, within an image budget (GPU; offered as a card)",
};
/**
 * THE PLANNING QUESTION WAITING, AS THE READING IS TOLD IT (PLANNING-CONTRACTS 5.3), from the records only: its stage, version
 * and status, its options, the place it asks about and the places offered, what it takes, and what it is NOT about.
 */
export function directorPlanningQuestionState(ctx: DirectorStudioContext): string | null {
  const question = ctx.snapshot.question;
  if (!question) return null;
  const stage = question.binding.stage, name = questionName(ctx);
  const pitches = stage === "film-look" ? question.options.filter(option => /^[ABC]$/.test(option.value)) : [];
  const choice = question.locationChoice;
  const takes = planningKindsNow(ctx).map(kind => TAKES[kind]);
  const notAbout = stage === "film-look" ? "The pitches choose a visual direction; the story and the Film Notes are accepted and are not what this question changes."
    : stage === "film-notes" && question.status === "accepted" ? "The Film Notes are accepted; this question only asks whether to develop the three Film directions from them. The story is adopted and is not what it changes."
    : stage === "film-notes" ? "The Film Notes read the film's words into scenes; the story is adopted and is not what this question changes."
    : `It is about ${planningStageName(stage)} only; the story, the Film Notes and the chosen pitch are accepted and are not what this question changes.`;
  return ["THE PLANNING QUESTION WAITING (from the Studio's records):",
    `${name}, ${question.status === "accepted" ? "accepted" : "a draft waiting for the filmmaker's review"}.`,
    pitches.length ? `Its choices: ${list(pitches.map(option => `${option.value} “${option.label}”`))}.` : null,
    /* r15 journey ("Let's go with the quieter one." was read as discuss: the reading knew the pitches only by title): each
       pitch's own short description from the records, beside its letter and title, so a description can be resolved. */
    pitches.length ? `What each pitch is, in its own words: ${pitches.map(option => `${option.value} “${option.label}”: ${pitchSummary(option) || "(no description recorded)"}`).join(" ")}` : null,
    choice ? `It asks which place to use for “${choice.name}”${choice.selected ? ` (now linked to the library place “${choice.selected.name}”)` : ""}${choice.candidates.length ? `; the library places it offers: ${list(choice.candidates.map(row => `“${row.name}”`))}` : "; it offers no library place"}.` : null,
    takes.length ? `It takes: ${takes.join("; ")}.` : "It takes no decision in words right now.",
    notAbout,
    /* r16: the Board's own operations available now are studio too (each a card its own owner checks on the press). */
    planningBoardKindsNow(ctx).length ? `The film's Board (its storyboard panels) is open beside this question; these Board operations are available too: ${planningBoardKindsNow(ctx).join(", ")}.` : null,
    directorCurrentQuestionWords(ctx.snapshot)].filter(Boolean).join(" ");
}
/** The planning-phase reading's input and the Studio kinds as it is told them: the question's own decisions, every other kind not possible with why. */
export function directorStudioPlanningReading(ctx: DirectorStudioContext): { readonly planning: DirectorSemanticPlanning; readonly capabilities: DirectorStudioCapabilityLine[] } | null {
  const state = directorPlanningQuestionState(ctx);
  if (!state) return null;
  const kinds: DirectorStudioKind[] = [...planningKindsNow(ctx), ...planningBoardKindsNow(ctx)];
  return { planning: { state, kinds }, capabilities: DIRECTOR_STUDIO_KINDS.map(kind => (kinds as readonly string[]).includes(kind)
    ? { kind, says: ADAPTERS[kind].says } : { kind, says: ADAPTERS[kind].says, notNow: planningNotNow(kind, ctx) }) };
}
/** The plain "not possible" sentence for a Studio kind the planning question does not take (no card, nothing prepared). */
export function directorPlanningNotPossible(kind: DirectorStudioKind, ctx: DirectorStudioContext): string {
  const how = directorCurrentQuestionWords(ctx.snapshot);
  return `${planningNotNow(kind, ctx)}${how ? ` ${how}` : ""} Nothing was changed.`;
}
/**
 * A GO-AHEAD WHILE A PLANNING QUESTION WAITS ("Go with that.", "Looks good."): the question is the referent, and a typed yes
 * neither prepares nor runs anything. With several pitches and the words naming none, one question asks which; otherwise the
 * question's own presses are named (`directorCurrentQuestionWords`).
 */
export function directorPlanningGoAhead(ctx: DirectorStudioContext): string {
  const question = ctx.snapshot.question;
  const pitches = question?.binding.stage === "film-look" ? question.options.filter(option => /^[ABC]$/.test(option.value)) : [];
  if (pitches.length > 1 && !pitchLetter(ctx.text)) return `Which pitch: ${list(pitches.map(option => `${option.value} “${option.label}”`))}? A typed yes does not choose one; nothing was changed.`;
  const how = directorCurrentQuestionWords(ctx.snapshot);
  return how ? `${how} A typed yes does not accept or choose anything; nothing was changed.` : "Nothing in this conversation is waiting for your go-ahead, and a typed yes does not accept or choose anything. Nothing was changed.";
}
/**
 * r16 (SET15 s12): THE CARD A GO-AHEAD MEANS WHILE A PLANNING QUESTION WAITS. The newest planning card the Studio offered
 * since the waiting question was asked, bound to that question as it stands now (same message, same status), not pressed,
 * and still rebuilding to its exact command: "yes" right after a correction card means that card, never the question's own
 * acceptance. Null when no such card is waiting (the go-ahead then names the question's own presses).
 */
export function directorPlanningCardWaiting(ctx: DirectorStudioContext): { readonly messageId: string; readonly card: NonNullable<NonNullable<DirectorConversationMessage["conversation"]>["semanticProposal"]> } | null {
  const question = ctx.snapshot.question, start = questionStart(ctx);
  if (!question || start < 0) return null;
  const row = [...ctx.history.slice(start)].reverse().find(item => item.role === "assistant" && !!item.conversation?.semanticProposal);
  const card = row?.conversation?.semanticProposal;
  /* A question card counts only bound to the question as it stands; a Board card is checked by its own rebuild below. */
  if (!row || !card || !(isDirectorPlanningStudioKind(card.kind) ? card.question?.messageId === question.binding.messageId && card.question.status === question.status : isDirectorPlanningBoardKind(card.kind))) return null;
  if (ctx.history.some(item => item.role === "user" && item.conversation?.semanticPress?.proposalMessageId === row.id)) return null;
  const fresh = directorStudioRebuild(card.command as DirectorConversationCommand, ctx);
  return "commandSha" in fresh && fresh.commandSha === card.commandSha ? { messageId: row.id, card } : null;
}
/**
 * r16 (live p3-warmer, unstable on the model's own subject label): A CORRECTION'S TARGET MUST BE IN THE QUESTION'S RECORDS.
 * The words a correction points at (the reading's `targetWords`, "the ending") are looked for, word by word, in the waiting
 * question's own artifact and options. When they name something and none of it is there, the words are about something
 * that question does not hold, and it is not that question's correction (under-reading: the conversation answers). Words
 * that point at nothing in particular are a correction of the question as a whole.
 */
export function directorCorrectionTargetInQuestion(ctx: Pick<DirectorStudioContext, "snapshot">, targetWords: string): boolean {
  const STOP = new Set(["the", "and", "for", "with", "her", "his", "its", "this", "that", "one", "make", "more", "less", "should", "would", "could", "want", "like", "bit", "little", "very", "just", "also", "please"]);
  const words = (text: string) => text.toLowerCase().normalize("NFKD").split(/[^a-z0-9]+/).filter(word => word.length > 2 && !STOP.has(word)).map(word => word.replace(/ies$/, "y").replace(/(?<=[^s])s$/, ""));
  const wanted = words(targetWords);
  const question = ctx.snapshot?.question;
  if (!wanted.length || !question) return true;
  const artifact = ctx.snapshot.state?.artifacts?.find(row => row.id === question.binding.artifactId);
  const held = new Set(words(`${JSON.stringify(artifact?.content ?? "")} ${question.options.map(option => `${option.value} ${option.label}`).join(" ")} ${question.binding.stage}`));
  /* r17 (owner directive: "Use the farmhouse kitchen." became a pitches correction because "farmhouse" is in the pitch text):
     the words' HEAD, their last content word ("kitchen" of "the farmhouse kitchen", "ending" of "the jetty ending"), must be
     something the question holds; one shared modifier does not make them about it. */
  /* r17 (live gate on b1ed91e, n1): words that name the question's OWN subject ("The pitches should feel colder, more like
     winter.", "the second shot", "the notes") correct it, whatever else they say; the model sometimes gives a whole
     sentence as the target, whose last word ("winter") is no head. */
  const own = new Set(words(`${planningStageName(question.binding.stage)} ${question.binding.stage}`).filter(word => word !== "film" && word !== "three"));
  if (wanted.some(word => own.has(word))) return true;
  /* Review r17, finding 6: in "the colour of the sky" the head is "colour", the last content word before "of". */
  const before = targetWords.split(/\s+of\s+/i)[0], headWords = words(before);
  return held.has((headWords.length ? headWords : wanted)[(headWords.length ? headWords : wanted).length - 1]);
}
/**
 * r17 (owner directive, item 2: "Distinguish the intended entity, requested relationship and available operation"): A REQUEST
 * TO USE A PLACE, while the question waiting does not choose places, is answered from the place records and never offered
 * as that question's correction. It says which of the film's planned places (and the library's) the words name, where a
 * place is chosen, and asks the one useful question: whether the waiting question should change. Pure; nothing prepared.
 */
export function directorPlaceRequestAnswer(ctx: Pick<DirectorStudioContext, "snapshot">, placeWords: string, library: readonly string[]): string {
  const STOP = new Set(["the", "and", "for", "with", "use", "reuse", "its", "this", "that", "her", "his", "their", "our", "place", "location", "there", "set", "shoot", "scene"]);
  const words = (text: string) => text.toLowerCase().normalize("NFKD").split(/[^a-z0-9]+/).filter(word => word.length > 2 && !STOP.has(word)).map(word => word.replace(/(?<=[^s])s$/, ""));
  const names = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (!value || typeof value !== "object" || depth > 4) return;
    if (Array.isArray(value)) { for (const row of value) visit(row, depth + 1); return; }
    const row = value as Record<string, unknown>;
    if (Array.isArray(row.places)) for (const place of row.places) if (place && typeof place === "object" && typeof (place as { name?: unknown }).name === "string") names.add(((place as { name: string }).name).trim());
    for (const [key, child] of Object.entries(row)) if (key !== "places" && typeof child === "object") visit(child, depth + 1);
  };
  for (const artifact of ctx.snapshot.state?.artifacts ?? []) if (artifact.status === "accepted" || artifact.id === ctx.snapshot.question?.binding.artifactId) visit(artifact.content, 0);
  for (const row of ctx.snapshot.question?.locationChoice?.candidates ?? []) names.add(row.name);
  /* The place as the artist named it, without the verb that asked for it ("Use the farmhouse kitchen" → "the farmhouse kitchen"). */
  const shown = placeWords.trim().replace(/[.!?]+$/, "").replace(/^(?:please\s+)?(?:let['’]?s\s+)?(?:use|reuse|choose|pick|go\s+with|set\s+(?:it|this|that|the\s+\w+)\s+in|shoot\s+(?:it\s+)?in)\s+/i, "") || placeWords.trim();
  const said = words(shown);
  const fits = (name: string) => said.length > 0 && said.every(word => words(name).includes(word));
  const shares = (name: string) => said.filter(word => words(name).includes(word));
  const planned = [...names].filter(Boolean), exact = planned.filter(fits), near = planned.filter(name => !fits(name) && shares(name).length);
  const inLibrary = library.filter(fits);
  const list = (rows: readonly string[]) => rows.map(name => `“${name}”`).join(", ");
  const entity = exact.length ? `“${shown}” is ${list(exact)}, ${exact.length === 1 ? "one of the places" : "places"} this film's plan already has.`
    : near.length ? `No place in this film's plan is “${shown}”: the nearest is ${list(near.slice(0, 3))}, which shares “${shares(near[0]).join(" ")}” with your words${planned.length > near.length ? `; the plan's places are ${list(planned.slice(0, 8))}` : ""}.`
    : planned.length ? `No place in this film's plan is “${shown}”; its places are ${list(planned.slice(0, 8))}.` : `This film's plan names no places yet.`;
  const lib = inLibrary.length ? ` The library has ${list(inLibrary.slice(0, 3))}.` : "";
  const question = ctx.snapshot.question, name = question ? planningStageName(question.binding.stage) : null;
  const correctable = !!question?.allowedCommands.includes("request-correction");
  return [`${entity}${lib}`,
    "A place is chosen for the film at the places step of planning, after a look is chosen: the Planner asks about each place, and there you can use a library place or have a new one made.",
    question ? `The question waiting now is ${name} version ${question.binding.artifactVersion}, which does not choose places${correctable ? `. If you want ${name} to change so that a scene happens in “${shown}”, tell me what should happen there, and I'll prepare that correction for you to confirm` : ""}.` : "",
    "Nothing was changed."].filter(Boolean).join(" ");
}
/**
 * r17 (owner directive, item 4): WHAT THE STUDIO DID WITH A CHANGE IT HEARD BUT DID NOT PREPARE, said by the server ahead of
 * the conversation's answer, so the model's prose never stands in for an operation: the change, why the question waiting
 * does not take it, and that nothing was changed. Null when the message asked for no change.
 */
export function directorPlanningHeldLead(ctx: Pick<DirectorStudioContext, "snapshot">, parts: readonly { readonly act: string; readonly about?: string; readonly words: string }[], text: string, why: "elsewhere" | "not-held" | "story-unavailable", targetWords = ""): string | null {
  const question = ctx.snapshot.question;
  const loose = (value: string) => ` ${value.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const changes = parts.filter(part => part.act === "corrects" && part.words && loose(text).includes(loose(part.words)));
  if (!question || !changes.length && why !== "not-held") return null;
  const name = `${planningStageName(question.binding.stage)} version ${question.binding.artifactVersion}`;
  const asked = changes.length ? `the change you asked for (“${changes.map(part => part.words).join("”, “")}”)` : "your change";
  /* Review r17, finding 2: a change to the question itself held because it was made conditional or put off says so; one held
     for no reason the server can state gets no lead (the conversation answers, as before). */
  const held = parts.some(part => part.act === "conditions" || part.act === "defers");
  if (why === "elsewhere" && changes.every(part => !part.about || part.about === "waiting-question")) {
    return held ? `I haven't prepared ${asked} yet, because you made it conditional or put it off; when you want it, say so and I'll prepare it for you to confirm. Nothing was changed.` : null;
  }
  /* Review r17, finding 6: a word match is said as one ("I couldn't find"), never as a fact about the records. */
  const reason = why === "not-held" && targetWords.trim() ? `I couldn't find “${targetWords.trim()}” in ${name}, so I haven't treated this as a correction of it`
    : why === "story-unavailable" ? `${asked} is to the story, and no story draft can be revised here right now`
    : `I read ${asked} as about ${changes[0]?.about === "shot" ? "a Shot" : changes[0]?.about === "board" ? "the Board" : changes[0]?.about === "cut" ? "the edit" : changes[0]?.about === "story" ? "the story" : changes[0]?.about === "place" ? "which place the film uses" : "something other than the question waiting"}, not ${name}`;
  return `${why === "not-held" ? `${reason}. Nothing was changed. If it is a change to ${name}, say which part, and I'll prepare it for you to confirm.` : `I haven't prepared anything for this: ${reason}. Nothing was changed.`}`;
}
/** What the Director says when it shows a waiting card again for a go-ahead (a typed yes presses nothing). */
export function directorCardAgainText(card: { readonly title: string; readonly button: string }): string {
  return `Here is the card again: ${card.title}. A typed yes does not do it: press “${card.button}” when you want it (this card replaces the earlier one).`;
}
/** The adapter's build for a reading: unavailable kinds get an honest sentence; a command is family-parsed and normalized. */
export function directorStudioBuild(kind: DirectorStudioKind, args: DirectorStudioArgs, ctx: DirectorStudioContext): DirectorStudioBuild {
  const row = adapter(kind);
  if (!row) return { unsupported: "The Studio has no such operation. Nothing was changed." };
  try {
    /* r15: an adoption asked with no draft to adopt says so, and offers to write one (`directorStoryAgreementAnswer`). */
    if (!row.available(ctx)) return { unsupported: kind === "adopt-story" ? directorStoryAgreementAnswer(ctx) ?? notHere(kind) : notHere(kind) };
    return row.build(args, ctx);
  } catch (error) { return { clarify: failure(error) }; }
}
/**
 * A PRESS'S REBUILD: the pressed command rebuilt from the records as they are now (for card kinds). Equal shas mean nothing
 * it was built from has changed; anything else (a newer question, draft, board or cut, a place no longer offered) refuses.
 */
export function directorStudioRebuild(command: DirectorConversationCommand, ctx: DirectorStudioContext): { readonly commandSha: string } | { readonly refused: string } {
  const row = adapter(command.kind);
  if (!row?.rebuild || !row.card) return { refused: "That card cannot be pressed." };
  try {
    if (!row.available(ctx)) return { refused: "This changed; ask again." };
    const built = row.rebuild(command, ctx);
    if (!("command" in built) || built.kind !== command.kind) return { refused: "This changed; ask again." };
    return { commandSha: directorCommandSha(built.command) };
  } catch { return { refused: "This changed; ask again." }; }
}
/** The card for a card kind's command: what the press does, what stays, what it does not do. */
export function directorStudioCard(command: DirectorConversationCommand, ctx: DirectorStudioContext): DirectorStudioCard | null {
  const row = adapter(command.kind);
  try { return row?.card ? row.card(command, ctx) : null; } catch { return null; }
}
/**
 * r15: THE SAVE CARD BESIDE A DIRECTOR PROPOSAL. A proposal is previewed directly (nothing saved); its Save is offered as
 * its own card, written by the server on the same message as the preview, naming the exact save command for that preview
 * (bound to the message id and its preview sha). The press runs the existing save path; nothing is saved before it.
 */
export function directorStillProposalSaveCard(review: DirectorStillDirectionReview, project: Project) {
  /* r15 journey: the artist's exact words bound server-side to the Shot's current direction get the same Save card. */
  if (!review.proposal && !(review.instructionOrigin === "artist-words" && review.replaces)) return null;
  const command = normal(parseDirectorStillDirectionCommand({ kind: "save-still-direction", binding: { messageId: review.messageId, shotId: review.shotId, previewSha256: review.preview.previewSha256 } }));
  if (!command) return null;
  const shown = { id: review.messageId, ts: new Date().toISOString(), role: "assistant", shotId: review.shotId, shotLabel: review.label, text: "",
    conversation: { kind: "reply", source: "system", stillDirectionReview: review } } as unknown as DirectorConversationMessage;
  const card = directorStudioCard(command, { project, snapshot: null as unknown as DirectorConversationSnapshot, history: [shown], selectedShot: null, text: "" });
  return card ? { version: 1 as const, kind: command.kind, command, commandSha: directorCommandSha(command), title: card.title, lines: [...card.lines], button: card.button,
    roomPassId: review.proposal?.roomPassIds[0] ?? null } : null;
}
/**
 * r17 (owner authority decision, 2026-11-30: "B but brighter" must not queue a Planner correction without its card):
 * ORDINARY TYPED WORDS HAVE THE SAME AUTHORITY WHETHER OR NOT A LEGACY PARSER RECOGNISES THEM. A command a closed parser
 * read from the artist's words, with no displayed proposal bound to it, is offered as the card the reading would offer for
 * the same operation: rebuilt from the records by its family's adapter (the press rebuilds it the same way and compares
 * shas), never run from the words. Null when the kind has no card (its owner keeps its own path); a clarification when the
 * records no longer offer it.
 */
export function directorTypedProposal(command: DirectorConversationCommand, ctx: DirectorStudioContext):
  { readonly command: DirectorConversationCommand; readonly kind: DirectorStudioKind; readonly card: DirectorStudioCard } | { readonly clarify: string } | null {
  const row = adapter(command.kind);
  if (!row?.rebuild || !row.card) return null;
  let built: DirectorStudioBuild;
  try {
    if (!row.available(ctx)) return { clarify: notHere(command.kind as DirectorStudioKind) };
    built = row.rebuild(command, ctx);
  } catch (error) { return { clarify: failure(error) }; }
  if (!("command" in built) || built.kind !== command.kind) return { clarify: "clarify" in built ? built.clarify : "unsupported" in built ? built.unsupported : "This changed since it was asked; nothing was prepared. Ask again." };
  /* Review r17, finding 3: the card is exactly what was typed, or nothing is offered. A rebuild that drops or narrows part of
     the typed command (quoted instruction words, a budget beyond the card's limit) is said, never silently substituted. */
  if (directorCommandSha(built.command) !== directorCommandSha(normal(command) ?? command))
    return { clarify: `I read your words as asking to ${(ADAPTERS as Record<string, Adapter>)[command.kind]?.says.replace(/\.$/, "") ?? command.kind}, but what the records let me prepare now is not exactly what you typed, so I haven't prepared it. Ask in your own words and I'll show you what I can offer. Nothing was changed.` };
  const card = directorStudioCard(built.command, ctx);
  return card ? { command: built.command, kind: command.kind as DirectorStudioKind, card } : null;
}
/** The kinds whose card the route offers (they have a rebuild and a card); the others are direct, editor or re-present. */
export function directorStudioHasCard(kind: string): boolean {
  const row = adapter(kind);
  return !!row?.card && !!row.rebuild;
}
