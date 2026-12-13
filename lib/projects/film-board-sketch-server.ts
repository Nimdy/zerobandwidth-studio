import "server-only";
import { stillLocationOptions } from "./artist-still-direction-authority";
import { parseFilmPanelMetadata } from "./film-board-types";
import {
  FILM_SKETCH_COMPOSER_VERSION,
  parseFilmPanelSketchFacts,
  type FilmPanelSketchFactsV1,
  type FilmSketchPersonV1,
  type FilmSketchPronoun,
} from "./film-board-sketch";
import { currentAcceptedPlanningArtifact, getPlanningArtifact } from "./planning/artifact-store";
import { storyboardHandEditedPanelIds } from "./planning/compose-panel";
import { blockingSceneOfSlot } from "./planning/film-continuity";
import { parseFilmPlaceV1, parseFilmPresenceV1 } from "./planning/film-design";
import type { FilmShotPlanV1 } from "./planning/film-plan";
import { FILM_ARTIFACT_KINDS } from "./planning/film-types";
import { storyboardBoardSketchEngine, storyboardTrustedPanelPlan, type StoryboardBoardV1, type StoryboardPanelV1 } from "./storyboard-board-types";
import { STORYBOARD_PANEL_FILM_PLACE_PACKAGE_ID, storyboardSketchInputExtension } from "./storyboard-panel-workflow-package-contract";
import type { ComfyRef, Project } from "./types";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

/**
 * WHAT A FILM PANEL'S SKETCH IS DRAWN FROM, BEYOND THE PANEL (`film-sketch@N`, issue #255). The one decider: the panel
 * sketch admission, the staleness read and the Director's board review all ask here, and the store is handed the answer.
 * The facts it resolves name the current composer (`FILM_SKETCH_COMPOSER_VERSION`): what a sketch drawn now records.
 *
 * A Film panel (one carrying `FilmPanelMetadataV1`) whose plan the artist has not edited, whose place is kept as a
 * library location the project holds a frozen picture of (the picture its still is drafted from, `stillLocationOptions`),
 * on a machine that runs the klein edit graph, is drawn over that picture: "place", with the people its plan puts in frame
 * as the shot opens, each by the presence's form and pronoun, where the blocking stands them and what they face there.
 * Any other Film panel is drawn from its own words on the board's engine, in the board's drawing medium: "words". On the
 * reference engine a Film panel with no place picture keeps that engine's own path (null), which never carried a film
 * treatment. Every other panel: null, and is drawn exactly as before.
 *
 * Reads accepted, versioned planning artifacts (a recorded shot list never changes) and the project's frozen picture
 * record; draws nothing and writes nothing.
 */
export interface FilmPanelSketchResolution {
  readonly facts: FilmPanelSketchFactsV1;
  /** The place picture's stored file, for freezing into the Run's input; null on the words form. */
  readonly placeRef: ComfyRef | null;
}

export interface FilmPanelSketchReaders {
  readonly artifact: (id: string) => { readonly projectId: string; readonly kind: string; readonly content: unknown } | null;
  readonly accepted: (projectId: string, kind: string, key: string) => { readonly content: unknown } | null;
  readonly hardwareProfileId: () => string;
}

/** The live readers, each answer kept for the life of this reader so one board read asks each artifact once. */
export function filmPanelSketchReaders(base: Partial<FilmPanelSketchReaders> = {}): FilmPanelSketchReaders {
  const artifacts = new Map<string, ReturnType<FilmPanelSketchReaders["artifact"]>>();
  const accepted = new Map<string, ReturnType<FilmPanelSketchReaders["accepted"]>>();
  const readArtifact = base.artifact ?? getPlanningArtifact;
  const readAccepted = base.accepted ?? currentAcceptedPlanningArtifact;
  let profile: string | null = null;
  return {
    artifact: (id) => { if (!artifacts.has(id)) artifacts.set(id, readArtifact(id)); return artifacts.get(id) ?? null; },
    accepted: (projectId, kind, key) => {
      const at = JSON.stringify([projectId, kind, key]);
      if (!accepted.has(at)) accepted.set(at, readAccepted(projectId, kind, key));
      return accepted.get(at) ?? null;
    },
    hardwareProfileId: () => (profile ??= (base.hardwareProfileId ?? (() => currentRuntimePolicy().id))()),
  };
}

/* An anonymous figure has no pronoun on record; its own words say what it is ("a fisherman"). */
function anonymousPronoun(what: string): FilmSketchPronoun {
  if (/\b(?:woman|girl|lady|mother|sister)\b/i.test(what)) return "she";
  if (/\b(?:man|boy|father|brother)\b/i.test(what)) return "he";
  return "they";
}

/** The people the plan puts in frame as the shot opens, or null when one of them cannot be read (then: the words form). */
function peopleInFrame(project: Project, panel: StoryboardPanelV1, plan: NonNullable<StoryboardPanelV1["plan"]>, readers: FilmPanelSketchReaders): FilmSketchPersonV1[] | null {
  const presence = plan.presence;
  if (presence.kind === "none") return [];
  if (presence.kind === "anonymous") return [{ form: presence.what, pronoun: anonymousPronoun(presence.what), stand: null, toward: null }];
  const presenceRow = readers.accepted(project.id, FILM_ARTIFACT_KINDS.presence, "");
  const design = presenceRow ? parseFilmPresenceV1(presenceRow.content) : null;
  if (!design?.ok) return null;
  /* Where the blocking stands each person as the shot opens: the exact recorded shot list the panel was projected from. */
  const metadata = parseFilmPanelMetadata(panel.film)!;
  const artifact = readers.artifact(metadata.artifactId);
  const shots = artifact && artifact.projectId === project.id && artifact.kind === FILM_ARTIFACT_KINDS.shots
    ? (artifact.content as { readonly plan?: FilmShotPlanV1 } | null)?.plan ?? null : null;
  const shot = shots?.shots.find((row) => row.id === metadata.shotId) ?? null;
  const scene = shots?.version === 2 && shots.blocking && shot ? blockingSceneOfSlot(shots.blocking, shot.slot) : null;
  /* Only furniture the blocking lays out, which is only what the place's picture shows (film-blocking@2): never an id of a person or a prop. */
  const zones = new Set((scene?.zones ?? []).map((zone) => zone.furniture));
  const zone = (id: string | null | undefined): string | null => (id && zones.has(id) ? id : null);
  const person = (characterId: string): FilmSketchPersonV1 | null => {
    const cast = design.value.people.find((row) => row.characterId === characterId);
    if (!cast) return null;
    const opening = shot?.continuity?.cast.find((row) => row.characterId === characterId && row.inFrame)?.start ?? null;
    return { form: cast.form, pronoun: cast.pronoun, stand: zone(opening?.zone), toward: zone(opening?.facing) ?? zone(opening?.eyeline) };
  };
  const ids = presence.kind === "ensemble" ? presence.members.map((member) => member.characterId) : [presence.characterId];
  const people = ids.map(person);
  return people.every((row): row is FilmSketchPersonV1 => row !== null) ? people : null;
}

export async function resolveFilmPanelSketch(
  project: Project,
  board: StoryboardBoardV1,
  panel: StoryboardPanelV1,
  readers: FilmPanelSketchReaders = filmPanelSketchReaders(),
): Promise<FilmPanelSketchResolution | null> {
  if (!parseFilmPanelMetadata(panel.film)) return null;
  const words = (): FilmPanelSketchResolution | null => storyboardBoardSketchEngine(board) === "reference"
    ? null : { facts: { composer: FILM_SKETCH_COMPOSER_VERSION, place: null, people: [] }, placeRef: null };
  /* A plan the artist's own words replaced no longer says what the panel shows (R7): the panel is drawn from its words. */
  const plan = storyboardTrustedPanelPlan(panel, storyboardHandEditedPanelIds([panel]));
  if (!plan?.placeId) return words();
  /* The klein edit graph runs on the DGX Spark only (workflow-hosts.json); elsewhere the words form draws on the board's engine. */
  if (!workflowPackageRunsOn(STORYBOARD_PANEL_FILM_PLACE_PACKAGE_ID, readers.hardwareProfileId())) return words();
  const placeRow = readers.accepted(project.id, FILM_ARTIFACT_KINDS.place, plan.placeId);
  const place = placeRow ? parseFilmPlaceV1(placeRow.content) : null;
  const locationId = place?.ok ? place.value.locationId ?? null : null;
  /* The board read with the panel, not whichever copy the project record happened to carry: its place cards name the pictures. */
  const picture = locationId ? stillLocationOptions({ ...project, storyboardBoard: board }).find((entry) => entry.locationId === locationId) ?? null : null;
  if (!locationId || !picture) return words();
  const people = peopleInFrame(project, panel, plan, readers);
  if (!people) return words();
  const facts = parseFilmPanelSketchFacts({
    composer: FILM_SKETCH_COMPOSER_VERSION,
    place: { locationId, sha256: picture.sha256, byteLength: picture.byteLength, extension: storyboardSketchInputExtension(picture.ref.filename) },
    people,
  });
  return facts ? { facts, placeRef: picture.ref } : words();
}

/**
 * The names a Film sketch's words must never carry: the project's cast (as frozen on it and as the board casts them),
 * the library's characters, and the trained adapter's trigger the shot's clip words open on. The server refuses a
 * sketch whose words carry one (`filmSketchNamesIn`).
 */
export function filmSketchForbiddenNames(project: Project, board: StoryboardBoardV1, panel: StoryboardPanelV1, libraryNames: readonly string[]): string[] {
  const trigger = parseFilmPanelMetadata(panel.film)?.draftInstructions?.adapter?.trigger ?? null;
  return [...new Set([
    ...Object.values(project.castDescriptors ?? {}).map((descriptor) => descriptor?.name ?? ""),
    ...(board.casting ?? []).filter((card) => card.kind === "character").map((card) => card.name),
    ...libraryNames,
    ...(trigger ? [trigger] : []),
  ].map((name) => name.trim()).filter(Boolean))];
}
