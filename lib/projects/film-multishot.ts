/**
 * SHOOT 2-4 SHOTS OF ONE SCENE AS ONE TAKE (owner, 2026-12-09: "let's build native multi-shot into the director").
 *
 * LTX 2.5 makes several connected shots in one generation from one paragraph that names its cuts (Lightricks'
 * multi-shot prompting guide). Measured here (MEASURED_REFERENCE §8bi, §8ee): the paragraph's ORDER is obeyed and its
 * timing is not; a shot's still written in place at the frame where that shot begins (the multi-shot packages,
 * lib/comfy/ltx25-lab-multishot-packages.ts) pulls the change to within the 2 s before that frame, and keeps the same
 * person across the cut; but only 2 of 4 seeds made a hard cut there, the other two blended, and every seed jumped
 * onto the placed still in the first frames after it. So a multi-shot take is SPLIT, never played whole:
 *
 *  - shot 1's still is the take's first frame; each next shot's still is placed after the one before by that shot's
 *    still lead-in (FILM_CLIP_LEAD_SECONDS), its slot and a 2.5 s spare stretch (FILM_MULTISHOT_SPARE_SECONDS), rounded
 *    UP to the model's 8-frame grid, so the change the model makes before a still falls in the spare stretch;
 *  - each shot gets its own piece of the take: shot 1's from the end of its still lead-in, each later shot's from
 *    FILM_MULTISHOT_JUMP_FRAMES past its still (past the jump), and every piece runs the shot's slot plus the Film's
 *    half-second handle. A piece plays from its first frame, so it needs no lead recorded anywhere; the spare stretch
 *    is in no piece. The Editor makes the hard cut, whatever the model did.
 *
 * The words are the artist's: each shot's own bound clip words (the ones its clip binds, `editAiMotionWords`), in
 * order, joined by the vendor's cut sentence, shown in full and editable before the press. Nothing is added at queue
 * time. The result is one candidate take per shot; nothing is put in the cut and no take is chosen.
 *
 * Pure and client-safe: the card and the admission door read the same plan.
 */
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";
import { LAB_MULTISHOT_FRAME_GRID, LAB_MULTISHOT_MAX_SHOTS, LAB_MULTISHOT_MIN_SHOTS, planLabMultishot } from "@/lib/lab/lab-multishot";
import { FILM_CLIP_HANDLE_SECONDS, FILM_CLIP_LEAD_SECONDS } from "./film-clip-handle";
import { shotNumberLabel, shotNumbers } from "./shot-number";
import type { ComfyRef, Shot } from "./types";

/** The vendor's cut sentence (Lightricks' multi-shot prompting guide), between one shot's words and the next's. */
export const FILM_MULTISHOT_CUT_SENTENCE = "A hard cut transitions to the next shot: ";
/** Room before each next still for the change the model makes there (§8ee: it began up to 2.0 s before the still). */
export const FILM_MULTISHOT_SPARE_SECONDS = 2.5;
/** A later shot's piece starts this many frames past its still: the picture jumps onto the still in the frames just after it (§8ee). */
export const FILM_MULTISHOT_JUMP_FRAMES = 3;
/**
 * Frames kept free after the last piece. The §8ee takes were asked for 337 frames (14 s) and came back with 329, so the
 * last piece never relies on the take's final latent frame.
 */
export const FILM_MULTISHOT_END_MARGIN_FRAMES = LAB_MULTISHOT_FRAME_GRID;

export type FilmMultishotShot = Pick<Shot, "id" | "index" | "label" | "prompt" | "motionPrompt" | "durationSeconds" | "fps" | "width" | "height" | "keyframe" | "status" | "sceneNumber"> & { readonly film?: unknown };

export interface FilmMultishotPiece {
  readonly shotId: string;
  /** "04", the shot's number as the cut says it. */
  readonly number: string;
  readonly label: string;
  readonly still: ComfyRef;
  readonly words: string;
  readonly slotSeconds: number;
  /** The frame this shot's still is written at (0 for shot 1). */
  readonly startFrame: number;
  /** The piece of the take that becomes this shot's take: frames [inFrame, outFrame). */
  readonly inFrame: number;
  readonly outFrame: number;
}

export interface FilmMultishotPlan {
  readonly pieces: readonly FilmMultishotPiece[];
  readonly fps: number;
  /** The take's frame count, as the graph makes it from `durationSeconds`. */
  readonly frames: number;
  /** What the graph is asked for (its frame count is 1 + floor(fps x seconds / 8) x 8). */
  readonly durationSeconds: number;
  /** The paragraph proposed: each shot's words in order, joined by the cut sentence. The artist edits it before the press. */
  readonly paragraph: string;
  readonly width: number;
  readonly height: number;
  readonly sceneNumber: number;
}

/**
 * A shot's number as the film and the Editor say it ("01" for the first): its place among the project's shots in index
 * order, counted from 1 (the Editor's slot numbers count the same way, `film-timeline.ts`; the one rule is
 * `shot-number.ts`). Never `shot.index` itself: a project reordered before 2026-12-12 stores its keys from 0 (The Last
 * Relay's first shot is index 0), a built one from 1, and a delete leaves a gap.
 */
export function filmShotNumber(shots: readonly Pick<Shot, "id" | "index">[], shotId: string): string {
  const number = shotNumbers(shots).get(shotId);
  return number === undefined ? "??" : shotNumberLabel(number);
}
const gridUp = (frame: number) => Math.ceil(frame / LAB_MULTISHOT_FRAME_GRID) * LAB_MULTISHOT_FRAME_GRID;

/** The words a clip of this shot binds, exactly as admission reads them (`resolvedLtxMotionPrompt`). */
export function filmMultishotWords(shot: Pick<Shot, "prompt" | "motionPrompt">): string {
  return (shot.motionPrompt?.trim() ? shot.motionPrompt : shot.prompt).trim();
}

/** The paragraph a group is proposed with: each shot's own words, in order, the cut sentence between them. */
export function filmMultishotParagraph(words: readonly string[]): string {
  return words.map((text, index) => (index === 0 ? text : `${FILM_MULTISHOT_CUT_SENTENCE}${text}`)).join(" ");
}

/** The seconds that make the graph draw exactly `frames` frames (1 + floor(fps x s / 8) x 8), half a frame past the grid. */
function secondsFor(frames: number, fps: number): number {
  return Math.round(((frames - 1 + 0.5) / fps) * 1e6) / 1e6;
}

/**
 * The plan for shooting these shots as one take, or the reason it cannot be, naming the shot. `shots` is the project's
 * shots (any order); `shotIds` the ones chosen, in any order: they must be 2-4 consecutive shots of one Film scene.
 */
export function planFilmMultishot(
  shots: readonly FilmMultishotShot[],
  shotIds: readonly string[],
): FilmMultishotPlan | { readonly refusal: string } {
  const unique = [...new Set(shotIds)];
  if (unique.length < LAB_MULTISHOT_MIN_SHOTS || unique.length > LAB_MULTISHOT_MAX_SHOTS || unique.length !== shotIds.length) {
    return { refusal: `One take carries ${LAB_MULTISHOT_MIN_SHOTS} to ${LAB_MULTISHOT_MAX_SHOTS} different shots of one scene; ${shotIds.length} were chosen.` };
  }
  const ordered = [...shots].sort((a, b) => a.index - b.index);
  const number = (shot: FilmMultishotShot) => String(ordered.indexOf(shot) + 1).padStart(2, "0");
  const name = (shot: FilmMultishotShot) => `${number(shot)} · ${shot.label}`;
  const chosen = unique.map((id) => ordered.find((shot) => shot.id === id) ?? null);
  if (chosen.some((shot) => shot === null)) return { refusal: "A chosen shot is not in this film." };
  const group = (chosen as FilmMultishotShot[]).sort((a, b) => a.index - b.index);
  const first = ordered.indexOf(group[0]);
  for (const [offset, shot] of group.entries()) {
    if (ordered[first + offset] !== shot) {
      return { refusal: `The shots of one take follow each other in the film: ${name(ordered[first + offset] ?? group[offset])} comes between ${name(group[0])} and ${name(shot)}.` };
    }
  }
  for (const shot of group) {
    if (!shot.film) return { refusal: `${name(shot)} is not a Film shot. One take joins the shots of one Film scene.` };
  }
  const scene = group[0].sceneNumber;
  if (typeof scene !== "number" || scene <= 0) return { refusal: `${name(group[0])} belongs to no scene. One take joins the shots of one scene.` };
  for (const shot of group) {
    if (shot.sceneNumber !== scene) {
      return { refusal: `One take joins the shots of one scene: ${name(group[0])} is in Scene ${scene} and ${name(shot)} in ${typeof shot.sceneNumber === "number" ? `Scene ${shot.sceneNumber}` : "no scene"}. A scene change is a cut the Editor makes.` };
    }
  }
  for (const shot of group) {
    if (shot.status === "queued" || shot.status === "rendering") return { refusal: `${name(shot)} is rendering now. Shoot them as one take when it lands.` };
    if (!shot.keyframe) return { refusal: `${name(shot)} has no still yet. Each shot's still is where that shot begins in the take: draw it first.` };
    if (!filmMultishotWords(shot)) return { refusal: `${name(shot)} has no clip words yet. Its words are what happens in its part of the take.` };
    if (!(shot.durationSeconds > 0)) return { refusal: `${name(shot)} has no length.` };
  }
  const fps = group[0].fps;
  if (!Number.isInteger(fps) || fps <= 0) return { refusal: `${name(group[0])} has no whole-number frame rate.` };
  for (const shot of group) {
    if (shot.fps !== fps) return { refusal: `One take has one frame rate: ${name(group[0])} is ${fps} fps and ${name(shot)} ${shot.fps} fps.` };
    if (shot.width !== group[0].width || shot.height !== group[0].height) {
      return { refusal: `One take has one picture size: ${name(group[0])} is ${group[0].width}×${group[0].height} and ${name(shot)} ${shot.width}×${shot.height}.` };
    }
  }

  const leadFrames = Math.round(FILM_CLIP_LEAD_SECONDS * fps);
  const starts: number[] = [0];
  for (let k = 1; k < group.length; k += 1) {
    const before = group[k - 1];
    starts.push(gridUp(starts[k - 1] + Math.ceil((FILM_CLIP_LEAD_SECONDS + before.durationSeconds + FILM_MULTISHOT_SPARE_SECONDS) * fps - 1e-9)));
  }
  const pieces = group.map((shot, k): FilmMultishotPiece => {
    const inFrame = k === 0 ? leadFrames : starts[k] + FILM_MULTISHOT_JUMP_FRAMES;
    return Object.freeze({
      shotId: shot.id,
      number: number(shot),
      label: shot.label,
      still: shot.keyframe as ComfyRef,
      words: filmMultishotWords(shot),
      slotSeconds: shot.durationSeconds,
      startFrame: starts[k],
      inFrame,
      outFrame: inFrame + Math.ceil((shot.durationSeconds + FILM_CLIP_HANDLE_SECONDS) * fps - 1e-9),
    });
  });
  const needed = pieces[pieces.length - 1].outFrame + FILM_MULTISHOT_END_MARGIN_FRAMES;
  const frames = 1 + gridUp(needed - 1);
  const maxFrames = 1 + Math.floor((fps * LTX25_MAX_SECONDS) / LAB_MULTISHOT_FRAME_GRID) * LAB_MULTISHOT_FRAME_GRID;
  if (frames > maxFrames) {
    const total = Number((frames / fps).toFixed(1));
    return {
      refusal: `These ${group.length} shots need a ${total} s take: each shot's slot, its still lead-in, ${FILM_MULTISHOT_SPARE_SECONDS} s before each next still for the cut, and the last shot's handle. The model makes at most ${LTX25_MAX_SECONDS} s in one take. Shoot fewer shots together, or shorter ones.`,
    };
  }
  const durationSeconds = secondsFor(frames, fps);
  /* The Lab's own door, on the same numbers: every start on the grid, in order, each leaving the next frames of its own. */
  const checked = planLabMultishot({ durationSeconds, fps, startFrames: starts.slice(1) }, group.length);
  if ("refusal" in checked) return checked;
  if (checked.frames !== frames) return { refusal: "The take's length does not land on the model's frame grid." };
  return Object.freeze({
    pieces: Object.freeze(pieces),
    fps,
    frames,
    durationSeconds,
    paragraph: filmMultishotParagraph(pieces.map((piece) => piece.words)),
    width: group[0].width,
    height: group[0].height,
    sceneNumber: scene,
  });
}

/**
 * The groups a shot can start or join: for each size 2-4, the consecutive run of this scene's shots that starts at this
 * shot (or, when this shot is near the scene's end, the run that ends at it). Each with its plan or its refusal.
 */
export function filmMultishotGroupsFor(
  shots: readonly FilmMultishotShot[],
  shotId: string,
): readonly { readonly shotIds: readonly string[]; readonly plan: FilmMultishotPlan | { readonly refusal: string } }[] {
  const ordered = [...shots].sort((a, b) => a.index - b.index);
  const at = ordered.findIndex((shot) => shot.id === shotId);
  if (at < 0) return [];
  const scene = ordered[at].sceneNumber;
  const sameScene = (shot: FilmMultishotShot | undefined) => Boolean(shot && typeof scene === "number" && shot.sceneNumber === scene);
  const groups: { shotIds: string[]; plan: FilmMultishotPlan | { readonly refusal: string } }[] = [];
  for (let size = LAB_MULTISHOT_MIN_SHOTS; size <= LAB_MULTISHOT_MAX_SHOTS; size += 1) {
    /* This shot first when the scene has room after it; else the nearest run of the scene that still holds it. */
    for (let start = at; start >= Math.max(0, at - size + 1); start -= 1) {
      const run = ordered.slice(start, start + size);
      if (run.length !== size || !run.every(sameScene)) continue;
      const ids = run.map((shot) => shot.id);
      groups.push({ shotIds: ids, plan: planFilmMultishot(shots, ids) });
      break;
    }
  }
  return groups;
}

/** What the card says about where the result goes, word for word (the card shows it beside the press). */
export const FILM_MULTISHOT_RESULT_WORDS = "The take comes back as one candidate take per shot, each cut from its own part of the take. Nothing is put in the cut and no take is chosen: each shot's take stack offers its piece, and Use it there is the press.";

/** One line per still: where it lands, in frames and seconds. */
export function filmMultishotStillLine(piece: FilmMultishotPiece, fps: number): string {
  return `${piece.number} · ${piece.label}: its still at frame ${piece.startFrame} (${(piece.startFrame / fps).toFixed(2)} s); its take is ${((piece.outFrame - piece.inFrame) / fps).toFixed(2)} s from ${(piece.inFrame / fps).toFixed(2)} s.`;
}
