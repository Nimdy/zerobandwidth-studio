import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { SONG_LAYER_LABELS, SONG_LAYERS } from "@/lib/projects/song-reading";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { storyboardPanelIsDerivedLanding, storyboardPanelWordsMarkedEdited, type StoryboardBoardV1, type StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { ComfyRef, Project } from "@/lib/projects/types";
import type { PlanningFinding, PlanningFindingSeverity } from "./planning-findings";
import type { PlanningKeyStatus } from "./planning-route-server";
import type { SectionPlanSectionV1, SectionPlanV1, ShotSpecV1 } from "./director-types";
import type { PlanShotsV1 } from "./shots-types";

/**
 * THE PLANNING CARD'S READING OF THE STAGE TABLE: pure, client-importable,
 * and held by tests without a mounted card.
 *
 * WHERE EACH STAGE IS SHOWN. The design put a minimal Planning card in the
 * Director sidebar (ARTIST_DIRECTOR_DESIGN "First slice" 8). The sidebar is
 * 23rem wide, and the look's three pitches are read SIDE BY SIDE, so the card
 * sits on the stage it fills instead: the song notes on Brief, the pitches and
 * the style lock on Look, presence, places and props on References, and the
 * section plan, shots and revisions on Board. Each copy of the card lists
 * every stage in order, so the whole walk is visible from any of the four.
 *
 * NOTHING HERE DERIVES A STATUS. The server's table says running, stale,
 * draft, accepted, failed, waiting or ready (`readPlanningStageTable`); this
 * only puts words and a tone on it.
 */

export const PLANNING_CARD_FOCUS: Readonly<Partial<Record<ArtistStage, readonly string[]>>> = Object.freeze({
  brief: ["song-notes", "film-notes"],
  look: ["look", "design-style", "film-look", "film-design-style"],
  references: ["design-presence", "design-place", "design-props", "film-design-presence", "film-design-place", "film-design-props", "film-design-angles"],
  board: ["section-plan", "shots", "revise-panel", "film-scenes", "film-blocking", "film-shots"],
});

/**
 * THE REEL'S "NEEDS ATTENTION" ON A WORKSPACE STAGE (owner, 2026-11-18: "i guess there in but it says needs
 * attendtion"). It read the accepted version's `stale` flag, so it lit while the Director's current version 4 of the
 * timing sat waiting for review, and it lit on the shot list that only waits for that timing. It now reads the
 * server's status: a key out of date with nothing newer written for it, or one whose inputs are broken while nothing
 * (no draft to review, no pass running) is on its way to answer them. A draft in hand is the ordinary next step.
 */
export function planningStageNeedsAttention(
  rows: readonly { readonly stage: string; readonly applicable?: boolean; readonly keys: readonly { readonly status: PlanningKeyStatus; readonly orphaned?: boolean; readonly inputsError?: string | null }[] }[],
  focus: ArtistStage,
): boolean {
  const live = rows.filter((row) => row.applicable !== false);
  const inHand = live.some((row) => row.keys.some((key) => !key.orphaned && (key.status === "draft" || key.status === "running" || key.status === "queued")));
  return live.some((row) => !!PLANNING_CARD_FOCUS[focus]?.includes(row.stage)
    && row.keys.some((key) => !key.orphaned && (key.status === "stale" || (!!key.inputsError && !inHand))));
}

/** Both source modes have a complete planning path; the server offers applicable stages and keeps prior history readable. */
export function directorPlanningPlansPiece(_project: Pick<Project,"kind"|"song">): boolean { return true; }

/** The workspace stage a planning stage is shown on; null for a stage registered after this list was written. */
export function planningCardStageOf(stage: string): ArtistStage | null {
  for (const [focus, stages] of Object.entries(PLANNING_CARD_FOCUS)) {
    if (stages?.includes(stage)) return focus as ArtistStage;
  }
  return null;
}

const STAGE_WORDS: Readonly<Record<string, { readonly name: string; readonly fills: string }>> = Object.freeze({
  "film-notes": { name: "Film notes", fills: "Scenes, exact spoken lines and duration declarations from your treatment and brief; uncertain readings stay visible." },
  "film-look": { name: "Three Film pitches", fills: "Three visual choices for your scenes. You choose one; proofs test its medium, not character identity." },
  "film-design-style": { name: "Film style lock", fills: "The chosen pitch's finish, palette, light and sketch settings." },
  "film-design-presence": { name: "Film cast", fills: "Shared shots retain their ordered cast; wardrobe stays yours." },
  "film-design-place": { name: "Film places", fills: "Each scene's places, furniture and lights." },
  "film-design-props": { name: "Film props", fills: "Recurring objects and their allowed places." },
  "film-design-angles": { name: "Film locations plan", fills: "Each place's views beyond its wide picture: side, closer or reverse, each toward one thing in it." },
  "film-scenes": { name: "Film scene timing", fills: "Explicit integer-frame budgets and shot holds. Conflicting lengths are never silently scaled." },
  "film-blocking": { name: "Film blocking", fills: "Each scene's furniture on a grid, the side of the action the camera keeps to, its views and where each person enters, moves and leaves. Planning only." },
  "film-shots": { name: "Film shots", fills: "Recorded instruction drafts, ordered cast, frames and exact unvoiced script lines. Build does not accept future images." },
  "song-notes": { name: "Song notes", fills: "One mood per section, verbatim imagery from your words, what the piece is not." },
  look: { name: "Three pitches", fills: "Three different worlds, each with its medium, palette and cast. You choose one." },
  "design-style": { name: "Style lock", fills: "The chosen pitch's finish per palette group, light law, sketch idiom and piece rules." },
  "design-presence": { name: "Who is in it", fills: "Form and pronoun for each cast member. Wardrobe only when you write or confirm it." },
  "design-place": { name: "Places", fills: "One paragraph per place, with the furniture and lights a shot can aim at." },
  "design-props": { name: "Props", fills: "The recurring objects and lights, and where each may appear." },
  "section-plan": { name: "Section plan", fills: "Each section's places, energy and slots; code cuts the bars to the song." },
  shots: { name: "Shots", fills: "One section's panels, composed by code from the Director's shot specs." },
  "revise-panel": { name: "Revise panels", fills: "Rewrites only the shots the board checks refused; a rewrite is kept only when it clears." },
});

export function planningStageName(stage: string): string {
  return STAGE_WORDS[stage]?.name ?? stage;
}

/** The stage that writes each artifact kind, for naming a recorded input (`kind:key`) the way the card names its stage. */
const KIND_STAGE: Readonly<Record<string, string>> = Object.freeze({
  "film.notes": "film-notes", "film.look": "film-look", "film.design.style": "film-design-style",
  "film.design.presence": "film-design-presence", "film.design.place": "film-design-place", "film.design.props": "film-design-props", "film.design.angles": "film-design-angles",
  "film.scenes": "film-scenes", "film.blocking": "film-blocking", "film.shots": "film-shots",
  "song.notes": "song-notes",
  look: "look",
  "design.style": "design-style",
  "design.presence": "design-presence",
  "design.place": "design-place",
  "design.props": "design-props",
  "plan.sections": "section-plan",
  "plan.shots": "shots",
});
const SOURCE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  "source.film-words": "your exact Film words", "source.film-clock": "the Film frame rate and target length", "source.film-cast-policy": "the Film cast policy",
  /* The adopted story's people and places (`FILM_ADOPTED_DESIGNS_REF`); the raw ref reached the Look card on 2026-11-23. */
  "source.film-adopted-designs": "the story you adopted",
  "source.library-picks": "the places and characters you picked for this film",
  /* film-blocking@2 (2026-11-19): a place's kept wide picture, read for where its furniture stands. */
  "source.film-place-reading": "where things stand in a place's picture",
  /* film-design-place@7 (2026-11-22): what a place's library picture shows, listed, which its furniture is chosen from. */
  "source.place-inventory": "what a place's picture shows",
  "source.song": "the song reading",
  "source.words": "your words",
  "source.cast": "the character library",
  "source.castable": "who this piece may cast",
  "source.styles": "the style library",
});

/**
 * A RECORDED INPUT IN WORDS (2026-09-27): `song.notes:` is “Song notes”,
 * `plan.shots:3` is “Shots” for section 4, `design.place:the-drying-loft` is
 * “Places” for the drying loft, `source.song:` the song reading. The raw ref
 * put a colon into the artist's sentence ("nothing is accepted for song.notes:;"),
 * so the ref is never shown whole; an unknown kind is named without its colon.
 */
export function planningInputWords(ref: string): string {
  const colon = ref.indexOf(":");
  const kind = colon > 0 ? ref.slice(0, colon) : ref;
  const key = colon > 0 ? ref.slice(colon + 1) : "";
  if (SOURCE_WORDS[kind]) return SOURCE_WORDS[kind];
  const stage = KIND_STAGE[kind];
  const name = stage ? `“${planningStageName(stage)}”` : kind;
  if (!key) return name;
  const label = planningKeyLabel(stage ?? kind, key);
  return `${name} for ${label[0].toLowerCase()}${label.slice(1)}`;
}

/** Why an accepted version is stale, in words, from the table's structured reason (its sha pair stays in the row, not in the sentence). */
export function planningStaleReasonWords(reason: { readonly input: string; readonly reason: "changed" | "missing" }): string {
  return reason.reason === "missing"
    ? `${planningInputWords(reason.input)} has no accepted version any more`
    : `${planningInputWords(reason.input)} changed since this was made`;
}

export function planningStageFills(stage: string): string {
  return STAGE_WORDS[stage]?.fills ?? "";
}

export type PlanningTone = "neutral" | "accent" | "warm" | "good" | "danger" | "muted";

export const PLANNING_STATUS_WORDS: Readonly<Record<PlanningKeyStatus, { readonly label: string; readonly tone: PlanningTone }>> = Object.freeze({
  running: { label: "running", tone: "accent" },
  queued: { label: "queued", tone: "accent" },
  stale: { label: "out of date", tone: "warm" },
  draft: { label: "draft to review", tone: "accent" },
  accepted: { label: "accepted", tone: "good" },
  failed: { label: "failed", tone: "danger" },
  "waiting-upstream": { label: "waiting", tone: "muted" },
  ready: { label: "ready to run", tone: "neutral" },
});

/**
 * A SECTION AS THE ARTIST COUNTS IT (2026-09-27): from 1, the way the song
 * reading's table, the board's scenes (section index + 1) and a person count.
 * The plan stores the index from 0 and keeps it; only the words change.
 */
export function planningSectionNumber(sectionIndex: number): number {
  return sectionIndex + 1;
}

/** What a key is called on the card: a place by its name, a section by its number, counted from 1. */
export function planningKeyLabel(stage: string, key: string): string {
  if (!key) return "";
  if (stage === "film-shots" || stage === "film-blocking") return "Earlier source scene";
  if (stage === "shots" || stage === "revise-panel") {
    const index = Number(key);
    return Number.isInteger(index) && index >= 0 ? `Section ${planningSectionNumber(index)}` : `Section ${key}`;
  }
  const words = key.replace(/-/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
}

/**
 * A MACHINE WORD IN A PLANNER'S SENTENCE, SAID AS THE PAGE SAYS IT: a measured
 * layer by its label ("lowHits" is "low hits", `SONG_LAYER_LABELS`). Display
 * only, for the planner's own text (its evidence, a layer it names); the
 * stored answer is unchanged, and the artist's quoted words never pass here.
 */
export function planningPlainWords(text: string): string {
  let out = text;
  for (const layer of SONG_LAYERS) {
    if (SONG_LAYER_LABELS[layer] !== layer) out = out.replace(new RegExp(`\\b${layer}\\b`, "g"), SONG_LAYER_LABELS[layer]);
  }
  return out;
}

/**
 * THE ORDER A STAGE'S KEYS ARE LISTED IN: section keys by number (0, 1, 2 ...
 * 10, 11), never as text (0, 1, 10, 11, 2 ...), and any other key (a place's
 * id) as text, which is how the table always listed them.
 */
export function comparePlanningKeys(a: string, b: string): number {
  const numeric = /^\d+$/;
  if (numeric.test(a) && numeric.test(b)) return Number(a) - Number(b);
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The board scene a section's shots are written onto (section index + 1), or null for any other stage. */
export function planningSceneNumber(stage: string, key: string): number | null {
  if (stage !== "shots" && stage !== "revise-panel") return null;
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 ? index + 1 : null;
}

/**
 * A SCENE'S PANELS THAT A PERSON WROTE OR TOUCHED, as far as the browser can
 * tell: unplanned panels, and planned ones the store stamped as edited.
 * `replaceStoryboardSection` refuses to replace any of them unconfirmed. The
 * server also compares each panel's words with the composer's hash, which the
 * browser cannot, so the card's confirmation names EVERY panel of the scene
 * (`planningScenePanelIds`) rather than only these.
 */
export function planningHandPanelIds(board: Pick<StoryboardBoardV1, "panels"> | null | undefined, sceneNumber: number): string[] {
  return (board?.panels ?? [])
    .filter((panel) => panel.sceneNumber === sceneNumber && (!panel.plan || (panel.plan.artistEdits ?? []).length > 0))
    .map((panel) => panel.id);
}

export function planningScenePanelIds(board: Pick<StoryboardBoardV1, "panels"> | null | undefined, sceneNumber: number): string[] {
  return (board?.panels ?? []).filter((panel) => panel.sceneNumber === sceneNumber).map((panel) => panel.id);
}

/** What an accept's `confirm` names for the style lock to replace a person's contract (`DIRECTOR_STYLE_CONFIRM`). */
export const PLANNING_STYLE_CONFIRM = "style-contract";

export interface PlanningConfirmation {
  /** The sentence beside the checkbox. */
  readonly sentence: string;
  /** What the accept sends as `confirm` once it is ticked. */
  readonly ids: readonly string[];
}

/**
 * WHAT ACCEPTING THIS VERSION WOULD REPLACE THAT A PERSON OWNS, and so what the
 * artist ticks before the accept is sent: a section's hand-written panels, a
 * panel with a built shot that the new shots no longer have, the scenes a
 * shorter section plan leaves behind, a person's own style contract on a hand
 * board. Null when nothing needs confirming. The server refuses the same
 * things unconfirmed; this only asks first.
 */
export function planningConfirmation(
  stage: string,
  key: string,
  content: unknown,
  project: Pick<Project, "shots" | "storyboardBoard">,
  filmSceneNumber?: number,
): PlanningConfirmation | null {
  const board = project.storyboardBoard ?? null;
  if (!board) return null;
  const built = new Set(project.shots.map((shot) => shot.storyboardPanelId).filter((id): id is string => typeof id === "string"));
  const handOrEdited = (panel: StoryboardBoardV1["panels"][number]) => !panel.plan || (panel.plan.artistEdits ?? []).length > 0;
  const record = content && typeof content === "object" && !Array.isArray(content) ? content as Record<string, unknown> : {};
  if (stage === "design-style" || stage === "film-design-style") {
    const hand = board.panels.filter((panel) => !panel.plan).length;
    return board.styleContract && hand > 0
      ? { sentence: `This board holds ${hand} panel${hand === 1 ? "" : "s"} a person wrote, under a style contract of its own. Replace that contract and its sketch settings; every drawing goes stale.`, ids: [PLANNING_STYLE_CONFIRM] }
      : null;
  }
  if (stage === "section-plan" || stage === "film-scenes") {
    const parts = stage === "film-scenes" ? record.scenes : record.sections;
    const sections = Array.isArray(parts) ? parts.length : 0;
    const beyond = board.panels.filter((panel) => panel.sceneNumber > sections);
    const owned = beyond.filter((panel) => handOrEdited(panel) || built.has(panel.id));
    return owned.length
      ? { sentence: `The plan has ${sections} ${stage === "film-scenes" ? "scene" : "section"}${sections === 1 ? "" : "s"}, and the board's later scenes hold ${owned.length} panel${owned.length === 1 ? "" : "s"} a person wrote or built into a shot. Remove those scenes (the shots stay in the project).`, ids: beyond.map((panel) => panel.id) }
      : null;
  }
  const sceneNumber = stage === "film-shots" ? filmSceneNumber ?? null : planningSceneNumber(stage, key);
  if (sceneNumber === null) return null;
  const scene = board.panels.filter((panel) => panel.sceneNumber === sceneNumber);
  const plan = stage === "film-shots" && record.plan && typeof record.plan === "object" && !Array.isArray(record.plan) ? record.plan as Record<string,unknown> : record;
  const slots = Array.isArray(plan.shots) ? plan.shots.length : 0;
  const hand = scene.filter(handOrEdited);
  const orphaned = scene.filter((panel) => (!panel.plan || panel.plan.slot >= slots) && built.has(panel.id));
  if (hand.length === 0 && orphaned.length === 0) return null;
  const parts = [
    ...(hand.length ? [`${hand.length} panel${hand.length === 1 ? "" : "s"} a person wrote or edited`] : []),
    ...(orphaned.length ? [`${orphaned.length} built panel${orphaned.length === 1 ? "" : "s"} these shots no longer have (the shot${orphaned.length === 1 ? " stays" : "s stay"} in the project)`] : []),
  ];
  return { sentence: `Scene ${sceneNumber} holds ${parts.join(" and ")}. Replace them with this ${stage === "film-shots" ? "scene" : "section"}'s panels.`, ids: scene.map((panel) => panel.id) };
}

/** The blocks that stand between this version (on a look: this pitch) and acceptance, split as the server splits them. */
export function planningOpenBlocks(findings: readonly PlanningFinding[], pitchIndex: number | null = null): { readonly cast: number; readonly other: number } {
  const blocks = findings.filter((finding) => finding.severity === "block").filter((finding) => {
    if (pitchIndex === null) return true;
    const match = /^pitches\[(\d+)\]/.exec(finding.path);
    return !match || Number(match[1]) === pitchIndex;
  });
  const cast = blocks.filter((finding) => finding.code === "CAST").length;
  return { cast, other: blocks.length - cast };
}

const SEVERITIES: readonly PlanningFindingSeverity[] = ["block", "gate", "report"];

/** An artifact's findings, read defensively: an entry that is not a finding is dropped, never shown as one. */
export function planningFindings(value: unknown): PlanningFinding[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is PlanningFinding => {
    if (!entry || typeof entry !== "object") return false;
    const finding = entry as Record<string, unknown>;
    return typeof finding.code === "string" && typeof finding.message === "string"
      && SEVERITIES.includes(finding.severity as PlanningFindingSeverity);
  }).sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
}

/* ------------------------------------------------------ findings in words */

/** A field of a version as the card labels it; "" leaves the step out ("risks[0].what" is "risk 1"). */
const FIELD_WORDS: Readonly<Record<string, string>> = Object.freeze({
  pitches: "the pitches",
  sections: "the section plan",
  oneLine: "one line",
  worldSentence: "world",
  visualLaw: "visual law",
  capture: "surface",
  layersVisible: "the music on screen",
  setPieces: "set piece",
  setPiece: "set piece",
  keyFrames: "key frame",
  places: "place",
  risks: "risk",
  what: "",
  propStates: "story object",
  storyObject: "story object",
  lane: "treatment",
  paletteGroups: "palette group",
  finishSentence: "finish",
  pieceIsNot: "what the piece is not",
  imageryQuotes: "imagery",
  voiceRoles: "voice",
  harmonicTurns: "turn",
  shots: "slot",
});
const deCamel = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const recordOf = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const textOf = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const indexOf = (value: unknown, fallback: number): number => typeof value === "number" && Number.isInteger(value) ? value : fallback;

/** The pitch a finding is about (0, 1, 2), from its path, or null for one about the version as a whole. */
export function planningFindingPitchIndex(finding: Pick<PlanningFinding, "path">): number | null {
  const match = /^pitches\[(\d+)\]/.exec(finding.path ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * WHERE A FINDING IS, IN THE CARD'S WORDS (2026-09-27): `pitches[1].places[2].oneLine`
 * is "Pitch B · The flooded court · one line", `sections[3].slots` is "Section 4 ·
 * slots", `sectionMoods[0].mood` is "Section 1 · mood". Names come from the version
 * the finding is about; a field the version does not hold is numbered from 1.
 * Inside its pitch's own card the pitch is left out. "" for no path.
 */
export function planningFindingPlace(path: string, content: unknown, options: { readonly withinPitch?: boolean } = {}): string {
  if (!path) return "";
  const words: string[] = [];
  let node: unknown = content;
  for (const step of path.split(".")) {
    const match = /^([A-Za-z_$][\w$]*)(?:\[(\d+)\])?$/.exec(step);
    if (!match) { words.push(step); node = null; continue; }
    const [, name, rawIndex] = match;
    const collection = recordOf(node)?.[name];
    if (rawIndex === undefined) {
      node = collection;
      const word = FIELD_WORDS[name] ?? deCamel(name);
      if (word) words.push(word);
      continue;
    }
    const index = Number(rawIndex);
    node = Array.isArray(collection) ? collection[index] : undefined;
    const item = recordOf(node);
    if (name === "pitches") {
      if (!options.withinPitch) words.push(`Pitch ${textOf(item?.letter) ?? String.fromCharCode(65 + index)}`);
    } else if (name === "sections" || name === "sectionMoods") {
      words.push(`Section ${planningSectionNumber(indexOf(item?.sectionIndex, index))}`);
    } else if (name === "shots") {
      /* A slot is numbered as the Shots view numbers it. */
      words.push(`Slot ${indexOf(item?.slot, index)}`);
    } else {
      const named = name === "places" || name === "setPieces" || name === "facets" ? textOf(item?.name) : null;
      words.push(named ?? `${FIELD_WORDS[name] || deCamel(name)} ${index + 1}`);
    }
  }
  return words.join(" · ");
}

/** A section named by number in a planner's sentence, with any list after it: "section 3", "Sections 2 and 5", "sections 3, 7 and 9". */
const SECTION_NUMBERS = /\b([Ss]ections?) (\d+(?:(?:, and |, | and )\d+)*)\b/g;
/**
 * The section numbers of a planner's own sentence, counted from 1, whatever its case ("The song turns in section 3"
 * said section 3 beside "Section 4 · set piece"); quoted words are left as written.
 */
function sectionsFromOne(message: string): string {
  return message.split(/("[^"]*"|“[^”]*”)/).map((part, index) => index % 2 === 1 ? part
    : part.replace(SECTION_NUMBERS, (_, word: string, numbers: string) => `${word} ${numbers.replace(/\d+/g, (n) => String(planningSectionNumber(Number(n))))}`)).join("");
}

/**
 * THE FINDINGS WHOSE SENTENCES NUMBER SECTIONS FROM 0 (2026-09-27): the section plan's (`sections…`) and a pitch's set
 * pieces (`pitches[n].setPieces…`: "is in section 7, which this song does not have", "no set piece in sections 3, 7"),
 * both written from the stored index. A finding about anything else keeps its sentence as written.
 */
function numbersSectionsFromZero(path: string | undefined): boolean {
  return /^(?:sections\b|pitches\[\d+\]\.setPieces\b)/.test(path ?? "");
}

export interface PlanningFindingWords {
  readonly severity: PlanningFindingSeverity;
  readonly code: string;
  /** Where it is, in words; "" when the message already says (it used to repeat the raw path in quotes). */
  readonly where: string;
  readonly message: string;
  readonly match: string | null;
  readonly source: string | null;
}

/**
 * A FINDING AS THE ARTIST READS IT (2026-09-27): no `name[n].field` path in the
 * sentence. The checks write the path into their messages ("\"pitches[1].places[2].oneLine\"
 * asks for dripping"), and the card printed it twice; both become the words of
 * `planningFindingPlace`. A section plan's and a pitch's set pieces' own section
 * numbers count from 1, as their rows do, in the sentence and in a match that is
 * the sentence's list of sections. Display only: the stored finding, its code,
 * its match and its source are unchanged, and the checks keep writing paths for
 * the retakes that read them.
 */
export function planningFindingWords(finding: PlanningFinding, content: unknown, options: { readonly withinPitch?: boolean } = {}): PlanningFindingWords {
  const place = planningFindingPlace(finding.path ?? "", content, options);
  const fromZero = numbersSectionsFromZero(finding.path);
  let message = fromZero ? sectionsFromOne(finding.message) : finding.message;
  /* A match that is the sentence's own list of sections ("3, 7" after "sections 3, 7") is counted the same way. */
  const listed = fromZero && !!finding.match && /^\d+(?:(?:, and |, | and )\d+)*$/.test(finding.match)
    && finding.message.split(/"[^"]*"|“[^”]*”/).some((part) => new RegExp(`\\b[Ss]ections? ${finding.match}(?!\\d)`).test(part));
  const match = listed ? finding.match!.replace(/\d+/g, (n) => String(planningSectionNumber(Number(n)))) : finding.match ?? null;
  let where = place;
  /* Only a structured path (`name[n]` or `a.b`) is replaced inside the sentence: a one-word path ("pitches") is also an
     ordinary word of it ("All three pitches build…"). */
  if (finding.path && /[[.]/.test(finding.path) && message.includes(finding.path)) {
    const said = place || (options.withinPitch ? "this pitch" : "this version");
    message = message.split(`"${finding.path}"`).join(said).split(finding.path).join(said);
    where = "";
  }
  /* "Section 2 · slots: Section 2: The lengths…" says where twice; the message keeps its own sentence. */
  const head = where.split(" · ")[0];
  if (head && message.startsWith(`${head}: `)) message = message.slice(head.length + 2);
  return { severity: finding.severity, code: finding.code, where, message, match, source: finding.source ?? null };
}

export function planningFindingCounts(findings: readonly PlanningFinding[]): Record<PlanningFindingSeverity, number> {
  return {
    block: findings.filter((finding) => finding.severity === "block").length,
    gate: findings.filter((finding) => finding.severity === "gate").length,
    report: findings.filter((finding) => finding.severity === "report").length,
  };
}

/**
 * How the pass went, in one line: attempts (and what went wrong with the
 * refused ones), wall time and whether it thought. A truncated attempt is
 * named, because "never parse a truncated answer" is only visible if the
 * artist can see one was thrown away. Repairs of a refused answer (stage-kit
 * convention 8) are counted apart from the written attempts, each with how it
 * ended, the ones that worked included.
 */
export function planningMetricsLine(metrics: unknown): string {
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return "";
  const m = metrics as Record<string, unknown>;
  const parts: string[] = [];
  if (Array.isArray(m.attempts)) {
    const rows = m.attempts.map((attempt) => (attempt && typeof attempt === "object" ? (attempt as Record<string, unknown>) : {}));
    const isRepair = (row: Record<string, unknown>) => typeof row.repair === "number";
    const tally = (list: readonly Record<string, unknown>[], counted: (outcome: string) => boolean) => {
      const outcomes = list.map((row) => row.outcome).filter((outcome): outcome is string => typeof outcome === "string" && counted(outcome));
      return outcomes.length ? ` (${[...new Set(outcomes)].map((outcome) => `${outcomes.filter((o) => o === outcome).length} ${outcome}`).join(", ")})` : "";
    };
    const written = rows.filter((row) => !isRepair(row));
    const repairs = rows.filter(isRepair);
    parts.push(`${written.length} attempt${written.length === 1 ? "" : "s"}${tally(written, (outcome) => outcome !== "ok" && outcome !== "accepted")}`);
    if (repairs.length) parts.push(`${repairs.length} repair${repairs.length === 1 ? "" : "s"}${tally(repairs, () => true)}`);
  }
  if (typeof m.wallMs === "number") parts.push(`${Math.max(1, Math.round(m.wallMs / 1000))} s`);
  if (typeof m.thinking === "boolean") parts.push(m.thinking ? "thinking on" : "thinking off");
  if (typeof m.choice === "string") parts.push(`pitch ${m.choice} chosen`);
  return parts.join(" · ");
}

/* --------------------------------------------------------------- run them all */

/** The stages planned in separate parts (`PLANNING_RUN_ALL_STAGES`), and what the artist calls one of their parts. */
const RUN_ALL_PARTS: Readonly<Record<string, readonly [one: string, many: string]>> = Object.freeze({
  "film-design-place": ["place", "places"], "film-blocking": ["scene", "scenes"], "film-shots": ["scene", "scenes"],
});
interface RunAllKey {
  readonly key: string; readonly label?: string; readonly status: PlanningKeyStatus; readonly acceptedId: string | null; readonly draftIds: readonly string[];
  readonly locked: boolean; readonly orphaned: boolean; readonly missingSummary: string | null; readonly waitingRun?: unknown;
  readonly jobs: readonly { readonly id: string; readonly status: string; readonly createdAt: string }[];
}
/**
 * "RUN ALL PLACES", "RUN ALL SCENES" (2026-12-04, #230): offered when two or more parts of a stage have nothing written yet
 * and at least one of them can start. The server decides each part again when it is pressed (`queuePlanningStageRemaining`);
 * `waiting` names the parts that would stay behind and what each waits on. Null when a single Run says it all.
 */
export function planningRunAll(row: { readonly stage: string; readonly applicable?: boolean; readonly keys: readonly RunAllKey[] }): {
  readonly label: string; readonly waiting: readonly { readonly label: string; readonly words: string }[];
} | null {
  const parts = RUN_ALL_PARTS[row.stage];
  if (!parts || row.applicable === false) return null;
  const open = row.keys.filter((key) => !key.orphaned && !key.locked && !key.acceptedId && !key.draftIds.length && !key.waitingRun
    && (key.status === "ready" || key.status === "failed" || key.status === "waiting-upstream"));
  const ready = open.filter((key) => key.status !== "waiting-upstream");
  if (open.length < 2 || !ready.length) return null;
  return { label: `Run all ${parts[1]} · ${ready.length} to write`,
    waiting: open.filter((key) => key.status === "waiting-upstream").map((key) => ({ label: key.label ?? planningKeyLabel(row.stage, key.key), words: key.missingSummary ?? "the step before it is not accepted yet" })) };
}
/** The stage's passes in flight, newest first, when there is more than one to stop: the queued ones stop before the one at work, so none takes its turn. */
export function planningStopAll(row: { readonly stage: string; readonly keys: readonly RunAllKey[] }): { readonly label: string; readonly jobIds: readonly string[] } | null {
  const jobs = RUN_ALL_PARTS[row.stage] ? row.keys.flatMap((key) => key.jobs.filter((job) => job.status === "queued" || job.status === "running")) : [];
  if (jobs.length < 2) return null;
  const order = (job: { readonly status: string }) => (job.status === "running" ? 1 : 0);
  return { label: `Stop all ${jobs.length} passes`, jobIds: [...jobs].sort((a, b) => order(a) - order(b) || b.createdAt.localeCompare(a.createdAt)).map((job) => job.id) };
}
type RunAllRows = readonly { readonly key: string; readonly label: string; readonly words?: string }[];
/** What a press of "Run all" did, in plain words: what is queued, what waits and on what, and what is the artist's to review. */
export function planningRunAllWords(stage: string, result: { readonly queued: RunAllRows; readonly kept: RunAllRows; readonly waiting: RunAllRows; readonly active: RunAllRows; readonly review: RunAllRows }): string {
  const [one, many] = RUN_ALL_PARTS[stage] ?? ["pass", "passes"];
  const names = (rows: RunAllRows) => { const items = rows.map((row) => row.label); return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`; };
  const count = (rows: RunAllRows) => `${rows.length} ${rows.length === 1 ? one : many}`;
  return [
    result.queued.length ? `Queued ${count(result.queued)}: ${names(result.queued)}. They are written one after another; each waits for your review.` : "Nothing new was queued.",
    ...result.kept.map((row) => `${row.label} starts by itself once its picture is read.`),
    ...result.waiting.map((row) => `${row.label} is not queued: ${row.words}.`),
    ...(result.active.length ? [`Already on the way: ${names(result.active)}.`] : []),
    ...(result.review.length ? [`Waiting for your review: ${names(result.review)}.`] : []),
  ].join(" ");
}

/* ------------------------------------------------------------- the dock */

/** What the artist has to act on: a draft to review, a stale or failed version, a stage ready to run. */
export const PLANNING_NEEDS_ARTIST: readonly PlanningKeyStatus[] = Object.freeze(["draft", "stale", "failed", "ready"]);
/** The order a stage's statuses are said in on the status line: what needs the artist first. */
const DOCK_ORDER: readonly PlanningKeyStatus[] = ["failed", "stale", "draft", "ready", "running", "queued", "waiting-upstream", "accepted"];

export interface PlanningDockPart {
  readonly status: PlanningKeyStatus;
  readonly count: number;
  readonly tone: PlanningTone;
  /** "draft to review" for a one-key stage; "11 accepted" for a keyed one. */
  readonly words: string;
}

export interface PlanningDockSummary {
  readonly stages: readonly { readonly stage: string; readonly name: string; readonly parts: readonly PlanningDockPart[] }[];
  /** Keys the artist has to act on (`PLANNING_NEEDS_ARTIST`). */
  readonly attention: number;
}

/**
 * THE DOCK'S ONE STATUS LINE (2026-09-27): each of this workspace stage's
 * planning stages by name, and its keys counted by the status the server
 * derived ("Shots 11 accepted, 1 draft to review"), with how many wait on the
 * artist. Nothing here derives a status; an orphaned key is not counted.
 */
export function planningDockSummary(rows: readonly { readonly stage: string; readonly keyed?: boolean; readonly keys: readonly { readonly status: PlanningKeyStatus; readonly orphaned?: boolean }[] }[]): PlanningDockSummary {
  let attention = 0;
  const stages = rows.map((row) => {
    const live = row.keys.filter((entry) => !entry.orphaned);
    const counts = new Map<PlanningKeyStatus, number>();
    for (const entry of live) counts.set(entry.status, (counts.get(entry.status) ?? 0) + 1);
    if (live.length === 0) counts.set("waiting-upstream", 0);
    const counted = row.keyed === true || live.length > 1;
    const parts = DOCK_ORDER.filter((status) => counts.has(status)).map((status) => {
      const count = counts.get(status) ?? 0;
      if (PLANNING_NEEDS_ARTIST.includes(status)) attention += count;
      const { label, tone } = PLANNING_STATUS_WORDS[status];
      return { status, count, tone, words: counted && count > 0 ? `${count} ${label}` : label };
    });
    return { stage: row.stage, name: planningStageName(row.stage), parts };
  });
  return { stages, attention };
}

/** A pass is in flight somewhere in the table: the card re-reads it until none is. */
export function planningInFlight(stages: readonly { readonly keys: readonly { readonly status: string }[] }[] | null): boolean {
  return (stages ?? []).some((stage) => stage.keys.some((row) => row.status === "running" || row.status === "queued"));
}

/** Built shots whose panel the Director planned: what "Bind stills from the board" covers. */
export function directorPlannedShotIds(project: Pick<Project, "shots" | "storyboardBoard">): string[] {
  const planned = new Set((project.storyboardBoard?.panels ?? []).filter((panel) => panel.plan && !panel.film && panel.plan.timing !== "frames").map((panel) => panel.id));
  return project.shots.filter((shot) => !shot.film && shot.storyboardPanelId && planned.has(shot.storyboardPanelId)).map((shot) => shot.id);
}

/**
 * BUILT SHOTS WHOSE STILL WAITS ON "BIND STILLS FROM THE BOARD" (2026-09-27). On Board that control sits in the
 * planning dock, closed by default, and the dock's line and its Review count read only the planning stages: once
 * they were accepted the line said "accepted" with a quiet Open over a board none of whose stills was bound. A
 * built shot from a planned panel waits here while its panel is drawn, its drawing is current, and its still
 * direction is not the one bound from that drawing (`bindDirectorStills` writes the drawing's Run as the
 * composition's origin). A derived landing is bound when its still is generated, not here; a panel still to draw
 * waits on the sketch first. Display only: the bind decides, and says why for each shot.
 */
export function directorStillsToBind(project: Pick<Project, "shots" | "storyboardBoard">, staleSketchPanelIds: readonly string[]): number {
  const stale = new Set(staleSketchPanelIds);
  const panels = new Map((project.storyboardBoard?.panels ?? []).map((panel) => [panel.id, panel]));
  return project.shots.filter((shot) => {
    const panel = shot.storyboardPanelId ? panels.get(shot.storyboardPanelId) : undefined;
    if (shot.film || panel?.film || panel?.plan?.timing === "frames" || !panel?.plan || !panel.art || stale.has(panel.id) || storyboardPanelIsDerivedLanding(panel)) return false;
    const origin = parseStillDirection(shot.stillDirection)?.inputs.find((input) => input.role === "composition")?.origin;
    return !(origin?.kind === "drawing" && origin.panelId === panel.id && origin.runId === panel.art.runId);
  }).length;
}

/* ------------------------------------------------------------------ *
 * THE DIRECTOR'S PEOPLE AND PLACES ON THE REFERENCES ROSTER (2026-09-25)
 * ------------------------------------------------------------------ */

type RosterPanel = Pick<StoryboardPanelV1, "order" | "sceneNumber" | "plan" | "castExcluded" | "art">;

/**
 * WHO A PANEL CASTS FROM THE DIRECTOR'S PLAN, as the build reads it
 * (`storyboard-shot-plan.ts`): a planned panel whose words are still the
 * Director's is cast from `plan.presence` and nothing else, and the scene's
 * cast list (`sceneCast`) does not reach it. Null for a hand panel, a panel
 * whose words a person edited, a panel with nobody cast, and one excluded.
 */
export function directorPanelCast(panel: Pick<StoryboardPanelV1, "plan" | "castExcluded">): string | null {
  if (!panel.plan || panel.castExcluded || storyboardPanelWordsMarkedEdited(panel)) return null;
  const presence = panel.plan.presence;
  return presence.kind === "cast" || presence.kind === "cast-distant" ? presence.characterId : null;
}

/** How many panels the Director's plan casts each person in, by character id, in board order. */
export function directorPlannedCast(panels: readonly Pick<StoryboardPanelV1, "plan" | "castExcluded">[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const panel of panels) {
    const id = directorPanelCast(panel);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/**
 * A SCENE THE DIRECTOR CASTS: every panel in it is planned and its words are
 * still the Director's. The roster's scene toggle writes `sceneCast`, which
 * the build ignores for such panels while the board approval hashes it, so on
 * these scenes a toggle would change nothing but the approval. A scene with
 * one hand panel keeps its toggle: that panel is cast from the scene list.
 */
export function directorCastsScene(panels: readonly Pick<StoryboardPanelV1, "sceneNumber" | "plan">[], sceneNumber: number): boolean {
  const scene = panels.filter((panel) => panel.sceneNumber === sceneNumber);
  return scene.length > 0 && scene.every((panel) => !!panel.plan && !storyboardPanelWordsMarkedEdited(panel));
}

/** A design-place key as the stage table reports it: only the fields the roster reads. */
export interface DirectorPlaceRow {
  readonly key: string;
  readonly acceptedId: string | null;
  readonly orphaned: boolean;
  readonly stale: boolean;
}

export interface DirectorPiecePlace {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly timeOfDay: string;
  readonly paragraph: string;
  /** The accepted version was written from inputs that have since changed. */
  readonly stale: boolean;
  /** Panels whose plan puts them here. */
  readonly panelCount: number;
  /** The board's own drawing of this place (an empty view first), with its 1-based position on the board. */
  readonly drawing: { readonly ref: ComfyRef; readonly panelNumber: number } | null;
}

const plainWords = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/**
 * The design-place keys that are this piece's places now: accepted, and still
 * named by the chosen pitch. A place from an earlier look keeps its accepted
 * version but is `orphaned`, and is not one of this piece's places. The one
 * rule for which accepted versions the roster reads and shows.
 */
export function directorLivePlaceRows(rows: readonly DirectorPlaceRow[]): DirectorPlaceRow[] {
  return rows
    .filter((row) => !!row.acceptedId && !row.orphaned)
    .map((row) => ({ key: row.key, acceptedId: row.acceptedId, orphaned: row.orphaned, stale: row.stale }));
}

/**
 * THE PLACES THE DIRECTOR DESIGNED FOR THIS PIECE, for the roster to show. A
 * Director place is a paragraph (`design.place`), not a library location, so
 * it has no card and no picture of its own; the roster shows the words and
 * the board's own drawing of it. Only keys the chosen pitch still names and
 * that have an accepted version: a place from an earlier look is `orphaned`
 * and left out. The content is read field by field, never trusted whole.
 */
export function directorPiecePlaces(
  rows: readonly DirectorPlaceRow[],
  acceptedContentByKey: Readonly<Record<string, unknown>>,
  panels: readonly RosterPanel[],
): DirectorPiecePlace[] {
  const ordered = [...panels].sort((a, b) => a.order - b.order);
  const places: DirectorPiecePlace[] = [];
  for (const row of directorLivePlaceRows(rows)) {
    const content = acceptedContentByKey[row.key];
    if (!content || typeof content !== "object" || Array.isArray(content)) continue;
    const place = content as Record<string, unknown>;
    const here = ordered.filter((panel) => panel.plan?.placeId === row.key);
    const drawn = here.filter((panel) => panel.art);
    const shown = drawn.find((panel) => panel.plan?.presence.kind === "none") ?? drawn[0] ?? null;
    places.push({
      key: row.key,
      name: plainWords(place.name) || planningKeyLabel("design-place", row.key),
      kind: plainWords(place.kind),
      timeOfDay: plainWords(place.timeOfDay),
      paragraph: plainWords(place.paragraph),
      stale: row.stale,
      panelCount: here.length,
      drawing: shown?.art ? { ref: shown.art.ref, panelNumber: shown.order + 1 } : null,
    });
  }
  return places;
}

/* ------------------------------------------------------------ the bind */

/** One shot's bind outcome, as the Board copy of the card reads it. */
export interface DirectorBindOutcomeRow {
  readonly shotId: string;
  readonly label: string;
  readonly outcome: "bound" | "already-bound" | "skipped" | "refused";
  readonly reason?: string;
  readonly awaitingShotId?: string;
  readonly notes?: readonly string[];
}

/**
 * A LANDING THAT WAITS IS NOT A FAILURE (review of 3efa35ef). A derived
 * landing's still is an edit of its opening's still, so its bind is refused,
 * naming the opening (`awaitingShotId`), until that still is drawn; the Still
 * step's Generate (`enqueueProjectRenders`) and the render batch each bind it
 * just before drawing it. On the card that reads "waits for <the opening>",
 * naming the step that draws it, in a quiet tone, and is counted apart from
 * the refusals a person has to act on.
 */
export function directorBindOutcomeLine(
  row: DirectorBindOutcomeRow,
  shots: readonly { readonly id: string; readonly label: string }[],
): { readonly tone: "danger" | "warm" | "muted"; readonly text: string; readonly waiting: boolean } {
  if (row.outcome === "refused" && row.awaitingShotId) {
    const opening = shots.find((shot) => shot.id === row.awaitingShotId)?.label ?? row.awaitingShotId;
    return { tone: "muted", waiting: true, text: `${row.label}: waits for “${opening}”: its still is an edit of that shot's still. Once that still is drawn, generating this one on the Still step (or the render batch) binds and draws it.` };
  }
  const tone = row.outcome === "refused" ? "danger" : row.outcome === "skipped" ? "warm" : "muted";
  return {
    tone,
    waiting: false,
    text: `${row.label}: ${row.outcome}${row.reason ? ` · ${row.reason}` : ""}${row.notes?.length ? ` · ${row.notes.join(" ")}` : ""}`,
  };
}

/** The bind's counts, with a landing that waits for its opening counted as waiting, not refused. */
export function directorBindCounts(result: {
  readonly bound: number;
  readonly alreadyBound: number;
  readonly skipped: number;
  readonly shots: readonly DirectorBindOutcomeRow[];
}): {
  readonly bound: number;
  readonly alreadyBound: number;
  readonly skipped: number;
  readonly refused: number;
  readonly waiting: number;
} {
  const waiting = result.shots.filter((row) => row.outcome === "refused" && !!row.awaitingShotId).length;
  const refused = result.shots.filter((row) => row.outcome === "refused").length - waiting;
  return { bound: result.bound, alreadyBound: result.alreadyBound, skipped: result.skipped, refused, waiting };
}

/* ------------------------------------------------------------- set pieces */

/** What a slot renders as, in the card's words: a cut, a bridge, slow motion, or a set piece's landing (an edit of the still before it). */
export type DirectorLaneLabel = "cut" | "bridge" | "slow motion" | "landing";

export function directorLaneLabel(spec: Pick<ShotSpecV1, "lane" | "landing">): DirectorLaneLabel {
  if (spec.landing) return "landing";
  if (spec.lane === "bridge") return "bridge";
  if (spec.lane === "slow-motion") return "slow motion";
  return "cut";
}

/** The section's set piece in one line: "headline · ignite · The furnace wakes · the-flooded-foundry". */
export function directorSectionSetPieceLine(section: Pick<SectionPlanSectionV1, "setPiece">): string {
  const piece = section.setPiece;
  if (!piece) return "";
  return [piece.scale, piece.kind, piece.name, piece.facetId ? `${piece.placeId} (${piece.facetId})` : piece.placeId].join(" · ");
}

/** What the section's story object looks like in this section (its state), or "" when the section names none. */
export function directorSectionStory(plan: Pick<SectionPlanV1, "storyObject">, section: Pick<SectionPlanSectionV1, "propStates">): string {
  const states = section.propStates ?? [];
  const row = plan.storyObject ? states.find((state) => state.propId === plan.storyObject) : states[0];
  return row?.state ?? "";
}

export interface DirectorSetPieceRow {
  readonly name: string;
  readonly kind: string;
  readonly scale: "headline" | "small";
  readonly placeId: string;
  readonly facetId: string | null;
  readonly sectionIndex: number;
  readonly startSeconds: number;
  /** The opening: its still's bound words, and how long its bridge holds. */
  readonly opening: { readonly slot: number; readonly holdSeconds: number; readonly still: string };
  /** The landing: the exact edit instruction its still binds, and its own hold. */
  readonly landing: { readonly slot: number; readonly holdSeconds: number; readonly instruction: string };
  /** The bridge's clip words: the event line. */
  readonly clip: string;
  /** What has rendered, from the board's shots built from these two slots' panels: null until it has. */
  readonly renders: { readonly openingStill: ComfyRef | null; readonly landingStill: ComfyRef | null; readonly bridgeClip: ComfyRef | null };
}

/**
 * A SECTION'S SET PIECE AS THE CARD LISTS IT (the set-piece design,
 * 2026-09-26): where and when, its kind, the three texts that will bind --
 * the opening's still, the landing's edit instruction, the bridge's clip --
 * read from the composed rows the pass stored (the same functions the bind
 * and the build call), and the holds. Once the board's shots are built and
 * rendered, the opening and landing stills and the bridge clip are the shots'
 * own, found through the panels the accepted shots were written onto.
 */
export function directorSetPieceRows(
  shots: Pick<PlanShotsV1, "sectionIndex" | "composed" | "setPiece">,
  artifactId: string | null,
  project: Pick<Project, "shots" | "storyboardBoard"> | null,
): DirectorSetPieceRow[] {
  const piece = shots.setPiece;
  if (!piece) return [];
  const row = (slot: number) => (shots.composed ?? []).find((entry) => entry.slot === slot) ?? null;
  const shotOf = (slot: number) => {
    if (!artifactId || !project) return null;
    const panel = (project.storyboardBoard?.panels ?? []).find((candidate) => candidate.plan?.artifactId === artifactId && candidate.plan.slot === slot);
    return panel ? project.shots.find((shot) => shot.storyboardPanelId === panel.id) ?? null : null;
  };
  const opening = row(piece.slot);
  const landing = row(piece.slot + 1);
  const openingShot = shotOf(piece.slot);
  const landingShot = shotOf(piece.slot + 1);
  return [{
    name: piece.name,
    kind: piece.kind,
    scale: piece.scale,
    placeId: piece.placeId,
    facetId: piece.facetId,
    sectionIndex: shots.sectionIndex,
    startSeconds: piece.startSeconds,
    opening: { slot: piece.slot, holdSeconds: opening?.holdSeconds ?? 0, still: opening?.stillPrompt ?? "" },
    landing: { slot: piece.slot + 1, holdSeconds: landing?.holdSeconds ?? 0, instruction: landing?.stillPrompt ?? "" },
    clip: opening?.motionPrompt ?? "",
    renders: {
      openingStill: openingShot?.keyframe ?? null,
      landingStill: landingShot?.keyframe ?? null,
      bridgeClip: openingShot?.clip ?? null,
    },
  }];
}
