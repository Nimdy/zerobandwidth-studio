/**
 * THE FILM TIMELINE, READ (owner, 2026-11-18: the Board's "Storyboard board" block sat at the very bottom, under the
 * shot list, and the owner wanted "a scene and shot timeline at the top that is the film"). One reading of the film in
 * order: its scenes as ribbons, each ribbon's shots as slots sized by time, and for every slot the picture it has
 * reached and how far it has come (sketch ▸ still ▸ clip ▸ in the cut).
 *
 * A PROJECTION, NOTHING MORE. It reads the plan in hand (`filmPlanPreview`), the board's panels and the project's Shots
 * and joins them on the plan's own address: a Film panel records its source scene and slot (`FilmPanelMetadataV1`), a
 * built Shot names its panel (`storyboardPanelId`) and carries the same metadata (`Shot.film`). A panel is a slot's only
 * when it holds the slot's exact frames, so a board drawn for another version of the plan never lends a sketch to a slot
 * it was not drawn for; such panels are counted, never hidden silently. It decides, writes and accepts nothing, and it
 * imports nothing the browser cannot (the Board's strip reads it; tests/film-timeline.test.mjs holds it).
 *
 * A ribbon is one of the Director's scenes and carries its id (spec P1): the id a timing stores for it, or the one its
 * story unit and place give it when the timing was recorded before scene ids. A slot's `sceneId` is that scene, and its
 * `unitId` and `slot` the plan address every Film panel and Shot records. With no plan in hand, panels that name their
 * scene (`FilmPanelMetadataV1.directorSceneId`) still group by it.
 */
import { filmPanelShotPlan, filmPlanPlaceName, type FilmPlanPreview, type FilmPlanScenePreview, type FilmPlanShotPlaceholder } from "@/lib/director/film-plan-preview";
import { parseFilmPanelMetadata, type FilmPanelMetadataV1 } from "@/lib/projects/film-board-types";
import { storyboardPanelHoldSeconds, storyboardTrustedPanelPlan, type StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { EditSequence } from "@/lib/projects/edit-sequence";
import type { ComfyRef, Shot } from "@/lib/projects/types";

/** Which lane is the large picture in each slot: the stage the timeline is seen from (spec §1.2). */
export type FilmTimelineLens = "board" | "still" | "motion" | "edit";

/** What Editor mode shows: the whole film (its Cut panel, monitor, inspector and timeline), or the lens itself. */
export type FilmEditorView = "film" | "lens";

/**
 * WHERE A STAGE CHIP (or its key, 4–7) TAKES EDITOR MODE (owner, 2026-11-22: the chips "do not do [anything]"): Board, Still
 * and Motion open their lens, so the press shows that stage's view of the shot; Edit returns to the whole film, the cut's
 * own view. One rule for the header's chips and the workspace's keys, so the two never disagree.
 */
export function filmEditorLensView(lens: FilmTimelineLens): FilmEditorView {
  return lens === "edit" ? "film" : "lens";
}

/** One step of a slot's way to the cut. `redraw`: a sketch no longer what its panel would draw. */
export type FilmSlotMark = "done" | "redraw" | "working" | "failed" | "none";
export interface FilmSlotSteps {
  readonly sketch: FilmSlotMark;
  readonly still: FilmSlotMark;
  readonly clip: FilmSlotMark;
  readonly cut: FilmSlotMark;
}
export const FILM_SLOT_STEPS = ["sketch", "still", "clip", "cut"] as const satisfies readonly (keyof FilmSlotSteps)[];

/** What the timeline reads of a board panel and of a Shot; the full records satisfy both. */
export type FilmTimelinePanel = Pick<StoryboardPanelV1, "id" | "order" | "sceneNumber" | "beat" | "film" | "art" | "renderError"> & Partial<Pick<StoryboardPanelV1, "holdSeconds" | "plan">>;
export type FilmTimelineShot = Pick<Shot, "id" | "index" | "label" | "keyframe" | "clip" | "status" | "durationSeconds"> & Partial<Pick<Shot, "stage" | "storyboardPanelId" | "film">>;

export interface FilmTimelineSlot<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  /** Stable for the life of the slot: the plan's shot id, else its plan address, else its panel. */
  readonly key: string;
  /** The shot's place in the film, counted across every scene from 1. */
  readonly number: number;
  readonly ribbon: number;
  /** The shot list's title (or the panel's beat); empty until either is written. */
  readonly title: string;
  readonly startSeconds: number;
  readonly seconds: number;
  /** In the plan's frames, where the plan or the panel records them. */
  readonly startFrame: number | null;
  readonly frames: number | null;
  /** `FilmPanelMetadataV1.shotId`: the plan's own id for this shot, once a Film panel or Shot carries it. */
  readonly planShotId: string | null;
  /**
   * The DIRECTOR'S SCENE this shot sits in (spec P1), its ribbon's id: with `planShotId`, the slot's address. Read from
   * the plan in hand; with no plan, from a panel projected from a timing that stores its scenes' ids, else null.
   */
  readonly sceneId: string | null;
  /** The story unit (the treatment's source scene) the slot's plan address names, with `slot` its place in that unit. */
  readonly unitId: string | null;
  readonly slot: number | null;
  /**
   * The Director's placeholder for this shot (its place, intention and production plan), when the plan holds it; with
   * no plan in hand, a Film panel's own recorded plan (its framing, cast, side and move, without the blocking).
   */
  readonly placeholder: FilmPlanShotPlaceholder | null;
  readonly panel: P | null;
  readonly shot: S | null;
  readonly steps: FilmSlotSteps;
}

export interface FilmTimelineRibbon<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  /**
   * The Director's scene's own id (`FilmPlanScenePreview.id`): stable for the life of the scene, where `number` and
   * `index` are places. Null only on a board read without a plan whose panels do not name their scene.
   */
  readonly id: string | null;
  readonly index: number;
  readonly number: number;
  readonly title: string | null;
  readonly places: readonly string[];
  readonly what: string;
  readonly startSeconds: number;
  readonly seconds: number;
  /** Where its length came from: the story, the Director, nowhere yet, or the board's own holds. */
  readonly timing: FilmPlanScenePreview["timing"] | "board";
  readonly reason: string | null;
  /** The source scene of the treatment it sits in; a heavy divider is drawn where this changes. */
  readonly unit: string | null;
  readonly unitStart: boolean;
  /** The board's scene band its panels sit in (where the scene's cast and setting are kept), when it has panels. */
  readonly boardScene: number | null;
  /** The plan's own scene reading, for the cards. */
  readonly scene: FilmPlanScenePreview | null;
  readonly slots: readonly FilmTimelineSlot<P, S>[];
}

export interface FilmTimeline<P extends FilmTimelinePanel = FilmTimelinePanel, S extends FilmTimelineShot = FilmTimelineShot> {
  /** Read from the Director's plan, or (with no plan in hand) from the board's own panels in their order. */
  readonly source: "plan" | "board";
  readonly status: FilmPlanPreview["status"] | null;
  readonly version: number | null;
  readonly fps: number | null;
  readonly totalSeconds: number;
  readonly targetSeconds: number | null;
  readonly fit: FilmPlanPreview["fit"] | null;
  readonly ribbons: readonly FilmTimelineRibbon<P, S>[];
  readonly slots: readonly FilmTimelineSlot<P, S>[];
  /** Board panels no slot claims: drawn for another version of the plan, or with no Film address. */
  readonly unplacedPanels: number;
  /** Shots no slot claims: added by hand, or built from a board the plan has since moved past. */
  readonly unplacedShots: number;
}

const live = (shot: FilmTimelineShot) => shot.status === "queued" || shot.status === "rendering";

function stepsOf(panel: FilmTimelinePanel | null, shot: FilmTimelineShot | null, stale: ReadonlySet<string>, cut: ReadonlySet<string>): FilmSlotSteps {
  const sketch: FilmSlotMark = panel?.art ? (stale.has(panel.id) ? "redraw" : "done") : panel?.renderError ? "failed" : "none";
  if (!shot) return { sketch, still: "none", clip: "none", cut: "none" };
  const working = live(shot), failed = shot.status === "failed" || shot.stage === "failed";
  const still: FilmSlotMark = shot.keyframe ? "done" : working ? "working" : failed ? "failed" : "none";
  const clip: FilmSlotMark = shot.clip ? "done" : working && shot.keyframe ? "working" : failed && shot.keyframe ? "failed" : "none";
  return { sketch, still, clip, cut: cut.has(shot.id) ? "done" : "none" };
}

/** The Shots the cut plays: a video instance whose source names the Shot. */
function inCut(sequence: Pick<EditSequence, "sources" | "instances"> | null | undefined): Set<string> {
  if (!sequence) return new Set();
  const used = new Set(sequence.instances.map((instance) => instance.sourceId));
  return new Set(sequence.sources.flatMap((source) => source.kind === "video" && source.shotId && used.has(source.id) ? [source.shotId] : []));
}

export function filmTimeline<P extends FilmTimelinePanel, S extends FilmTimelineShot>(input: {
  readonly preview: FilmPlanPreview | null;
  readonly panels: readonly P[];
  readonly shots: readonly S[];
  /** The server's set of sketches that no longer match their panel (`staleSketchPanelIds`). */
  readonly staleSketchPanelIds?: readonly string[];
  /** The cut, when there is one (`currentEditSequence(project.editor)`). */
  readonly sequence?: Pick<EditSequence, "sources" | "instances"> | null;
  /**
   * With no plan in hand, read each Film panel's own recorded plan as its slot's placeholder (the Board's cards and
   * strip), with the names it is read by: the story's places, the cast by library id, and the server's set of planned
   * panels a person edited (`handEditedPanelIds`), whose plan is no longer the panel's. Absent: no placeholder, as before.
   */
  readonly panelPlans?: { readonly placeNames?: readonly string[]; readonly castNames?: Readonly<Record<string, string>>; readonly handEditedPanelIds?: readonly string[] };
}): FilmTimeline<P, S> | null {
  const { preview } = input;
  const panels = [...input.panels].sort((a, b) => a.order - b.order);
  const stale = new Set(input.staleSketchPanelIds ?? []), cut = inCut(input.sequence);
  const metadata = new Map<string, FilmPanelMetadataV1>();
  for (const panel of panels) { const film = parseFilmPanelMetadata(panel.film); if (film) metadata.set(panel.id, film); }
  const claimedPanels = new Set<string>(), claimedShots = new Set<string>();
  /* A plan address is the story unit and the slot in it, as every Film panel and Shot records it. */
  const shotFor = (panel: P | null, address: { unitId: string; slot: number } | null): S | null => {
    const film = panel ? metadata.get(panel.id) : undefined;
    const found = (panel && input.shots.find((shot) => shot.storyboardPanelId === panel.id))
      ?? (film && input.shots.find((shot) => shot.film?.shotId === film.shotId))
      ?? (address && input.shots.find((shot) => shot.film?.sceneId === address.unitId && shot.film.slot === address.slot))
      ?? null;
    if (found) claimedShots.add(found.id);
    return found;
  };
  const slotOf = (fields: Omit<FilmTimelineSlot<P, S>, "number" | "steps" | "shot"> & { shot?: S | null }, address: { unitId: string; slot: number } | null): FilmTimelineSlot<P, S> => {
    if (fields.panel) claimedPanels.add(fields.panel.id);
    const shot = fields.shot === undefined ? shotFor(fields.panel, address) : fields.shot;
    return { ...fields, number: 0, shot, planShotId: fields.planShotId ?? shot?.film?.shotId ?? null, steps: stepsOf(fields.panel, shot, stale, cut) };
  };
  let ribbons: FilmTimelineRibbon<P, S>[];

  if (preview && preview.scenes.some((scene) => scene.shots.length > 0)) {
    /* A plan address to its panel, kept only when the panel holds the very frames the plan gives it. */
    const panelAt = new Map<string, P>();
    for (const panel of panels) {
      const film = metadata.get(panel.id);
      if (film) panelAt.set(`${film.sceneId}\u0000${film.slot}`, panel);
    }
    let previousUnit: string | null = null;
    ribbons = preview.scenes.map((scene, index) => {
      const slots = scene.shots.map((shot) => {
        /* A draft's new shot (spec P2) is its source's placeholder with no panel or Shot of its own yet. */
        if (shot.draft?.copy) return slotOf({ key: shot.draft.key, ribbon: index, title: shot.title ?? "", startSeconds: shot.startSeconds, seconds: shot.seconds,
          startFrame: null, frames: null, planShotId: null, sceneId: scene.id, unitId: shot.sceneId, slot: null, placeholder: shot, panel: null, shot: null }, null);
        const candidate = panelAt.get(`${shot.sceneId}\u0000${shot.slot}`) ?? null;
        const film = candidate ? metadata.get(candidate.id) : undefined;
        const own = film && film.startFrame === shot.startFrame && film.durationFrames === shot.durationFrames && film.fps === preview.fps ? film : null;
        const panel = own ? candidate : null;
        return slotOf({
          key: own?.shotId ?? `${shot.sceneId}:${shot.slot}`, ribbon: index, title: shot.title ?? panel?.beat ?? "",
          startSeconds: shot.startSeconds, seconds: shot.seconds, startFrame: shot.startFrame, frames: shot.durationFrames,
          planShotId: own?.shotId ?? null, sceneId: scene.id, unitId: shot.sceneId, slot: shot.slot, placeholder: shot, panel,
        }, { unitId: shot.sceneId, slot: shot.slot });
      });
      const unit = scene.unitId;
      const unitStart = index > 0 && unit !== previousUnit;
      previousUnit = unit;
      const bands = [...new Set(slots.flatMap((slot) => slot.panel ? [slot.panel.sceneNumber] : []))];
      const start = scene.startSeconds ?? slots[0]?.startSeconds ?? 0;
      return { id: scene.id, index, number: scene.number, title: scene.title, places: scene.places, what: scene.what, startSeconds: start,
        seconds: scene.seconds ?? slots.reduce((sum, slot) => sum + slot.seconds, 0), timing: scene.timing, reason: scene.reason,
        unit, unitStart, boardScene: bands.length === 1 ? bands[0] : null, scene, slots };
    }).filter((ribbon) => ribbon.slots.length > 0);
  } else if (panels.length > 0) {
    /*
     * No plan in hand: the board's panels in their own order, each held for its hold. A ribbon is each run of one
     * Director's scene where the panels name it (projected from a timing that stores its scenes' ids), else each run of
     * one board scene, as the board has always grouped them.
     */
    const runs: { band: number; scene: string | null; members: P[] }[] = [];
    for (const panel of panels) {
      const last = runs.at(-1), scene = metadata.get(panel.id)?.directorSceneId ?? null;
      if (last && last.band === panel.sceneNumber && last.scene === scene) last.members.push(panel);
      else runs.push({ band: panel.sceneNumber, scene, members: [panel] });
    }
    /*
     * A FILM PANEL KEEPS ITS PLAN (owner, 2026-11-19). The plan in hand arrives with the Director's reading, which on a
     * built film takes half a minute and can fail; until then a Film panel's card and slot are its own recorded plan
     * (`filmPanelShotPlan`, the plan the build trusts), at its own address and frames, never a bare picture and a title.
     */
    const panelPlaceholder = (panel: P, film: FilmPanelMetadataV1, number: number, startSeconds: number, seconds: number): FilmPlanShotPlaceholder | null => {
      const names = input.panelPlans;
      const recorded = names ? storyboardTrustedPanelPlan(panel, names.handEditedPanelIds ?? []) : null;
      const plan = recorded ? filmPanelShotPlan(recorded, { castNames: names?.castNames }) : null;
      if (!recorded || !plan) return null;
      const placeKey = recorded.placeId ?? "";
      return { number, sceneId: film.sceneId, slot: film.slot, startFrame: film.startFrame, durationFrames: film.durationFrames, seconds, startSeconds,
        placeKey, placeName: filmPlanPlaceName(placeKey, names?.placeNames), locationId: null, what: "", title: panel.beat || null, plan };
    };
    let at = 0;
    ribbons = runs.map(({ band, scene, members }, index) => {
      const start = at;
      const slots = members.map((panel, place) => {
        const film = metadata.get(panel.id) ?? null;
        const hold = storyboardPanelHoldSeconds(panel);
        const seconds = Number.isFinite(hold) ? hold : 0;
        const slot = slotOf({ key: film?.shotId ?? panel.id, ribbon: index, title: panel.beat, startSeconds: at, seconds,
          startFrame: film?.startFrame ?? null, frames: film?.durationFrames ?? null, planShotId: film?.shotId ?? null, sceneId: film?.directorSceneId ?? null,
          unitId: film?.sceneId ?? null, slot: film?.slot ?? null, placeholder: film ? panelPlaceholder(panel, film, place + 1, at, seconds) : null, panel }, null);
        at += seconds;
        return slot;
      });
      return { id: scene, index, number: scene ? index + 1 : band, title: null, places: [], what: "", startSeconds: start, seconds: at - start, timing: "board" as const, reason: null,
        unit: metadata.get(members[0].id)?.sceneId ?? null, unitStart: false, boardScene: band, scene: null, slots };
    });
  } else return null;

  let number = 0;
  ribbons = ribbons.map((ribbon, index) => ({ ...ribbon, index, slots: ribbon.slots.map((slot) => ({ ...slot, ribbon: index, number: ++number })) }));
  const slots = ribbons.flatMap((ribbon) => ribbon.slots);
  const end = slots.reduce((max, slot) => Math.max(max, slot.startSeconds + slot.seconds), 0);
  const plan = preview && ribbons[0]?.scene ? preview : null;
  return {
    source: plan ? "plan" : "board",
    status: plan?.status ?? null, version: plan?.version ?? null, fps: plan?.fps ?? null,
    totalSeconds: Math.max(end, plan?.totalSeconds ?? 0), targetSeconds: preview?.targetSeconds ?? null, fit: plan?.fit ?? null,
    ribbons, slots,
    unplacedPanels: panels.filter((panel) => !claimedPanels.has(panel.id)).length,
    unplacedShots: input.shots.filter((shot) => !claimedShots.has(shot.id)).length,
  };
}

/**
 * THE PICTURE A SLOT SHOWS, by the lens it is seen through. On Board the animatic upgrades itself shot by shot (spec
 * §1.4): the sketch until a still exists, then the still, then the clip (its poster is the still it was made from).
 * Still shows the still, Motion and Edit the clip. With nothing drawn, the Director's placeholder art stands in.
 */
export interface FilmSlotPicture {
  readonly kind: "clip" | "still" | "sketch" | "placeholder";
  /** The image to show; null for a placeholder, and for a clip whose opening has no still of its own. */
  readonly ref: ComfyRef | null;
}
export function filmSlotPicture(slot: Pick<FilmTimelineSlot, "panel" | "shot">, lens: FilmTimelineLens = "board"): FilmSlotPicture {
  const sketch = slot.panel?.art?.ref ?? null, still = slot.shot?.keyframe ?? null, clip = !!slot.shot?.clip;
  if (lens !== "still" && clip) return { kind: "clip", ref: still ?? sketch };
  if (still) return { kind: "still", ref: still };
  if (sketch) return { kind: "sketch", ref: sketch };
  return { kind: "placeholder", ref: null };
}

/** The slot under the playhead: the last slot whose start the clock has reached, so a gap holds the shot before it. */
export function filmTimelineSlotAt<T extends Pick<FilmTimelineSlot, "startSeconds" | "seconds">>(slots: readonly T[], seconds: number): number {
  if (!slots.length) return -1;
  let at = 0;
  for (let index = 0; index < slots.length; index++) if (slots[index].startSeconds <= seconds + 1e-9) at = index;
  return at;
}

/** The ruler's marks: a step that leaves roughly six to twelve labels whatever the film's length. */
export function filmTimelineRuler(totalSeconds: number): readonly number[] {
  if (!(totalSeconds > 0)) return [0];
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((candidate) => totalSeconds / candidate <= 12) ?? 900;
  const marks: number[] = [];
  for (let at = 0; at <= totalSeconds + 1e-9; at += step) marks.push(at);
  return marks;
}
