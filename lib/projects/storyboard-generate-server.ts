import { BrainError, brainChat } from "@/lib/brain/client";
import { storyboardDirectionDecided } from "@/lib/projects/directions";
import {
  extractJson,
  storyboardOutlineMessages,
  storyboardPanelsMessages,
} from "@/lib/brain/prompts";
import { treatmentCardContext } from "./treatment-card";
import { BRAIN_SLOTS, pooled } from "@/lib/brain/pooled";
import { listCharacters } from "@/lib/projects/character-store";
import { addStoryboardPanel, getProject } from "@/lib/projects/store";
import {
  clampStoryboardHold,
  STORYBOARD_MAX_BEAT_CHARS,
  STORYBOARD_MAX_MOTION_CHARS,
  STORYBOARD_MAX_PANELS,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_MIN_HOLD_SECONDS,
  isStoryboardCameraMoveId,
  STORYBOARD_MONOCHROME_MEDIA,
  storyboardBoardSketchMedium,
  storyboardBoardStyleContract,
  type StoryboardCameraMoveId,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import { STORYBOARD_CAMERA_MOVES, STORYBOARD_SHOT_SIZES, isStoryboardShotSize } from "@/lib/projects/storyboard-board-types";
import type { StoryboardShotSize } from "@/lib/projects/storyboard-board-types";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import {
  storyboardCameraWordsIn,
  storyboardHueWordsIn,
  storyboardNegationWordsIn,
  storyboardStyleContractSketchLanguage,
} from "@/lib/projects/storyboard-style-contract";

/**
 * GENERATE A BOARD FROM A CONCEPT.
 *
 * The step the producer described and the wizard was missing: after picking a
 * visual direction, "produce some very manageable outline and story with how
 * many shots within how many scenes, total time, then the initial scene
 * storyboards get populated."
 *
 * SCENES ARE FANNED OUT CONCURRENTLY, one brain request each. Measured on this
 * rig 2026-08-27: the local llama-server batches across its four slots, so three
 * concurrent requests returned in 11.0s against 8.0s for a single one. Requesting
 * a whole board in one call would be slower AND would lose the whole board to one
 * unparseable reply; per scene, a bad scene costs a scene.
 *
 * NOTHING IS WRITTEN UNTIL EVERY PANEL IS VALID. The panels are generated,
 * normalised and checked as a set, and only then added. A board half-populated
 * behind an error is the failure AGENTS.md rule 6 is about, and the processor
 * next door already learned it the hard way.
 */

/** Concurrency cap, matched to the brain's four slots rather than guessed. */
/*
 * TEN MINUTES, from three (2026-09-03). With the treatment card in front of
 * the writer and a 6,000-character treatment as the concept, the FIRST four
 * scene calls -- one per brain slot, all cold, all prefilling ~3k tokens on
 * the CPU at once -- ran past 180 s and were dropped; scenes 5-9, warm,
 * landed. A board of 10 panels out of 18 stalled the whole night walk on its
 * first gate. The pool is the slot count, so a call never queues behind
 * another; the timeout must cover a cold call, not a warm one.
 *
 * ONE AT A TIME ON THE SPARK (2026-11-23). The Spark 4B now runs one slot with
 * flash attention off (MEASURED_REFERENCE §8dr), so the client admits these
 * calls one at a time and the rest wait in it, their timeouts not yet started.
 * Computed from §8dr's one-slot rates, not measured: a cold scene (~3,000
 * prompt tokens at 117-134 tok/s, then at most 1,400 tokens at about 14 tok/s,
 * 14.7 measured after a 3,975-token prompt) takes about 2 to 2.5 minutes at
 * most on a quiet host, so ten minutes still covers a cold call with room for a
 * busy host. A board of N scenes takes about N times that, plus the outline.
 * Off the Spark the 4B is not capped and the pool runs four at once, as before.
 */
const TIMEOUT_MS = 600_000;

export interface StoryboardGeneratedPanel {
  readonly sceneNumber: number;
  readonly beat: string;
  readonly sketchPrompt: string;
  readonly camera: StoryboardCameraMoveId;
  readonly holdSeconds: number;
  /**
   * HOW BIG THE SUBJECT IS, and the reason a generated board needs it.
   *
   * `cast-staged-too-wide` reads `panel.shotSize` first and falls back to a
   * regex over the board's staging prose. The catalog's staging no longer
   * states frame occupancy -- a test forbids it, because occupancy is this
   * field's job -- so on a board seeded from any catalog look that fallback
   * matches nothing. Verified by execution against all eight seeds: a cast
   * panel staged wide produced an EMPTY warnings array, 8 times out of 8.
   *
   * So a generated panel with no size is a panel the framing warning cannot
   * see, on the path that creates most boards. Measured cost of missing it
   * once: a 46px face at identity 0.2695, under the 82px floor where a score
   * cannot be read at all, for a 186-second render.
   *
   * Absent when the brain does not say, which keeps the prose fallback live
   * rather than fabricating a size nobody chose.
   */
  readonly shotSize?: StoryboardShotSize;
  /** What moves during the hold (#110), when the brain says. */
  readonly motion?: string;
}

export type StoryboardGenerateOutcome =
  | {
      readonly outcome: "generated";
      readonly panels: readonly StoryboardPanelV1[];
      readonly notes: readonly string[];
    }
  | { readonly outcome: "no-project" }
  | { readonly outcome: "no-board" }
  /** No direction chosen and no look locked by hand (#167): the board is written inside a direction. */
  | { readonly outcome: "no-direction" }
  | { readonly outcome: "board-not-empty"; readonly panelCount: number }
  | { readonly outcome: "brain-unreachable"; readonly message: string }
  | { readonly outcome: "nothing-usable"; readonly message: string };

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

/**
 * Coerce one model-authored panel into something the board can store.
 *
 * COERCION IS RIGHT HERE and refusal would not be, which is the opposite of the
 * rule for producer-typed values. A producer who types an impossible hold should
 * be told, because they meant something; a model that returns "slow zoom" for a
 * camera meant the nearest legal thing and there is nobody to tell. Every
 * coercion is REPORTED, so the producer can see what the model got wrong.
 */
function normalisePanel(
  raw: unknown,
  sceneNumber: number,
  notes: string[],
  /** Whether the board's medium is one of STORYBOARD_MONOCHROME_MEDIA. */
  monochrome: boolean,
): StoryboardGeneratedPanel | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;

  const sketchPrompt = text(value.sketchPrompt, STORYBOARD_MAX_SKETCH_PROMPT_CHARS);
  if (!sketchPrompt) return null;
  const beat = text(value.beat, STORYBOARD_MAX_BEAT_CHARS) || "untitled beat";

  let camera: StoryboardCameraMoveId = "static";
  if (isStoryboardCameraMoveId(value.camera)) {
    camera = value.camera;
  } else if (value.camera !== undefined) {
    notes.push(
      `Scene ${sceneNumber}: "${String(value.camera).slice(0, 24)}" is not a move this board offers, so that panel is locked off.`,
    );
  }

  /*
   * CLAMPED TO THE VOCABULARY, and absent when unrecognised.
   *
   * Same discipline as `camera` above: a 4B model at temperature will answer
   * "wide shot", "closeup" or "medium-wide", and a size that LOOKS chosen is
   * worse than an absent one -- absent keeps the prose fallback live, while a
   * fabricated "wide" would put the framing warning on a panel nobody staged
   * wide. Reported either way, because a silent drop is how the producer comes
   * to believe the board decided something it did not.
   */
  let shotSize: StoryboardShotSize | undefined;
  if (isStoryboardShotSize(value.shotSize) && value.shotSize !== "unset") {
    shotSize = value.shotSize;
  } else if (value.shotSize !== undefined && value.shotSize !== "unset") {
    notes.push(
      `Scene ${sceneNumber}: "${String(value.shotSize).slice(0, 24)}" is not a shot size this board offers, `
      + "so that panel carries none and its framing is not checked.",
    );
  }

  const rawHold = typeof value.holdSeconds === "number" && Number.isFinite(value.holdSeconds)
    ? value.holdSeconds
    : STORYBOARD_MIN_HOLD_SECONDS * 2;
  const holdSeconds = clampStoryboardHold(rawHold);
  if (Math.abs(holdSeconds - rawHold) > 0.26) {
    notes.push(
      `Scene ${sceneNumber}: a ${rawHold}s hold was brought to ${holdSeconds}s, the range a take can actually render.`,
    );
  }

  /*
   * CAMERA LANGUAGE IN THE PROSE, which the prompt forbids and a real
   * generation produced anyway: "the same rail junction, now with a subtle
   * descent-push-in on the synth rig". It matters more than it looks, because
   * a panel's words become the KEYFRAME prompt, and naming the camera there is
   * the trap that moved a shot far enough to lose a performer out of frame.
   *
   * REPORTED, NOT STRIPPED. Cutting the phrase out would mangle the sentence
   * around it -- AGENTS.md rule 11 is about exactly that kind of mechanical
   * edit -- and the panel is one click from being fixed by hand. The move
   * itself is already carried by the `camera` field.
   */
  const strayCamera = storyboardCameraWordsIn(sketchPrompt);
  if (strayCamera.length) {
    notes.push(
      `Scene ${sceneNumber}, "${beat}": the text names the camera (${strayCamera.slice(0, 2).join(", ")}). `
      + "Each panel already carries its move as an arrow, and camera words in the prompt "
      + "reach the keyframe. Worth editing out.",
    );
  }

  /*
   * HUE IN THE PROSE ON A MONOCHROME BOARD, the same shape as the camera note
   * above and for the same reason: reported, not stripped. The brief forbids
   * colour words and a real generation on 2026-09-04 wrote "cyan hands", "gold
   * and violet particles" and "deep indigo" into 36 of 36 panels anyway,
   * copied off the character sheet in the treatment card; the z-image lane
   * reads every one of them, and one panel measured on one seed went from a
   * neon CGI figure to a pencil drawing when they came out (_00010_ against
   * _00011_). A colour board is not told: there the hue renders.
   */
  const strayHue = monochrome ? storyboardHueWordsIn(sketchPrompt) : [];
  if (strayHue.length) {
    notes.push(
      `Scene ${sceneNumber}, "${beat}": the text names a hue (${strayHue.slice(0, 3).join(", ")}). `
      + "This board's sketches are monochrome; colour lives in Film look and reaches the still, "
      + "and a hue word here pulls the sketch toward a different medium. Worth editing out.",
    );
  }

  /* Spread only when chosen, so an absent size stays absent on the panel and
   * the prose fallback stays live. */
  const motion = text(value.motion, STORYBOARD_MAX_MOTION_CHARS);

  /*
   * NEGATIONS, reported on the same terms as the camera words below and for a
   * stronger reason: a camera word MOVES the shot, a negation DRAWS THE THING.
   * At cfg 1 there is no negative channel (§8w, §8ad) and the template's own
   * negative node was proven dead by render (§8ar), so "no shadow" is "shadow".
   *
   * Both fields are checked because both are bound: `sketchPrompt` composes
   * into the keyframe prompt, and `motion` goes to the clip lane, which is the
   * one running at cfg 1. Measured 2026-09-21 on a real brief, the motion field
   * was the worse offender — "No movement", "not pulse", "No change".
   */
  for (const [field, text] of [["picture words", sketchPrompt], ["motion", motion]] as const) {
    const negations = storyboardNegationWordsIn(text ?? "");
    if (!negations.length) continue;
    notes.push(
      `Scene ${sceneNumber}, "${beat}": the ${field} say what is NOT there `
      + `(${negations.slice(0, 3).join(", ")}). On this stack a negation is read as the thing `
      + "itself, so it draws what it means to remove. Say what IS there instead.",
    );
  }

  return {
    sceneNumber, beat, sketchPrompt, camera, holdSeconds,
    ...(shotSize ? { shotSize } : {}),
    ...(motion ? { motion } : {}),
  };
}

/** Run `jobs` with at most `limit` in flight, preserving order. */
export interface StoryboardGenerateDependencies {
  readonly chat: typeof brainChat;
}

const DEPENDENCIES: StoryboardGenerateDependencies = { chat: brainChat };

export async function generateStoryboardBoard(
  input: {
    readonly projectId: string;
    readonly concept: string;
    readonly sceneCount: number;
    readonly panelsPerScene: number;
    /**
     * APPEND (#118): write after the panels already on the board. The guided
     * face draws a story-card panel before the board is written, so the
     * refusal below would otherwise stop the board from ever being written.
     * The new panels take the orders after the last one; scene numbers are
     * the brain's own, so the story card, on scene 1, opens scene 1.
     */
    readonly append?: boolean;
  },
  dependencyOverrides: Partial<StoryboardGenerateDependencies> = {},
): Promise<StoryboardGenerateOutcome> {
  const dependencies = { ...DEPENDENCIES, ...dependencyOverrides };
  const project = await getProject(input.projectId);
  if (!project) return { outcome: "no-project" };
  const board = project.storyboardBoard;
  if (!board) return { outcome: "no-board" };
  if (!storyboardDirectionDecided(board)) return { outcome: "no-direction" };
  if (board.panels.length > 0 && !input.append) {
    /*
     * Refused rather than appended, unless the caller SAYS append. Generating
     * onto a board that already has panels would silently double a producer's
     * work, and "which of these did I write?" is not a question a board should
     * be able to raise. The guided face says append, once, after the story
     * card it drew the directions on.
     */
    return { outcome: "board-not-empty", panelCount: board.panels.length };
  }

  const contract = storyboardBoardStyleContract(board);
  const sharedStyle = contract ? storyboardStyleContractSketchLanguage(contract) : "";
  const monochrome = STORYBOARD_MONOCHROME_MEDIA.has(storyboardBoardSketchMedium(board));
  /*
   * THE TREATMENT CARD REACHES BOTH WRITERS (2026-09-02). The outline is
   * written from its arc in order; each scene's panels are told which key
   * frame they own and what the movement feels like. Without a card the
   * writers read the concept alone, which is how nine scenes converged on the
   * treatment's one strongest image.
   */
  const outlineCard = board.treatmentCard ? treatmentCardContext(board.treatmentCard, "outline") : undefined;
  const panelsCard = board.treatmentCard ? treatmentCardContext(board.treatmentCard, "panels") : undefined;
  const characters = await listCharacters();
  /*
   * LOCKED INTO THE BOARD (#130, step 5). When the piece has made its own
   * people official through the casting room, THEY are the names a panel may
   * carry -- not every character the library happens to hold. The official
   * places reach every scene writer as the rooms the piece is set in, by name
   * and description, so a panel is written inside one of them rather than in
   * a place invented per scene. Without official cards, the writers read the
   * library and the concept as before.
   */
  const officialPeople = (board.casting ?? []).filter((card) => card.kind === "character" && card.officialId !== null && card.status !== "dropped");
  const officialPlaces = (board.casting ?? []).filter((card) => card.kind === "place" && card.officialId !== null && card.status !== "dropped");
  const castNames = officialPeople.length > 0
    ? officialPeople.map((card) => card.name)
    : characters.map((character) => character.name).filter(Boolean);
  const places = officialPlaces.length > 0
    ? "THE PLACES, official and already made; every panel is set inside one of them, named as the piece names it:\n"
      + officialPlaces.map((card) => `  ${card.name}: ${card.role} ${card.description}`).join("\n")
    : undefined;
  const cameraMoveIds = STORYBOARD_CAMERA_MOVES.map((move) => move.id);

  const notes: string[] = [];

  /*
   * PASS ONE: the outline. One cheap call that says what each scene is FOR.
   *
   * Added after the first real generation returned scene 1 as "dawn breathes on
   * steel" and scene 4 as "dawn persists" -- near-duplicates, because each scene
   * knew only the concept and converged on the same strongest image. The
   * per-scene calls below still run concurrently; they just carry the whole
   * outline now, so they can differ deliberately.
   *
   * A failed outline is NOT fatal. The panels are still worth writing without
   * it; they simply lose the guard against repetition, and the producer is told.
   */
  let outline: { title: string; intent: string }[] = [];
  try {
    const reply = await dependencies.chat(
      storyboardOutlineMessages({ concept: input.concept, sceneCount: input.sceneCount, card: outlineCard }),
      { json: true, temperature: 0.8, maxTokens: 700, timeoutMs: TIMEOUT_MS },
    );
    const parsed = extractJson<{ scenes?: unknown }>(reply);
    outline = (Array.isArray(parsed.scenes) ? parsed.scenes : [])
      .map((entry) => {
        const value = (entry ?? {}) as Record<string, unknown>;
        return { title: text(value.title, 60), intent: text(value.intent, 240) };
      })
      .filter((scene) => scene.title || scene.intent)
      .slice(0, input.sceneCount);
  } catch (cause) {
    notes.push(
      "The scene outline could not be written, so scenes were composed independently "
      + "and may repeat each other. "
      + (cause instanceof Error ? cause.message : ""),
    );
  }

  const settled = await pooled(
    Array.from({ length: input.sceneCount }, (_unused, index) => async () => {
      const sceneNumber = index + 1;
      const reply = await dependencies.chat(
        storyboardPanelsMessages({
          concept: input.concept,
          sharedStyle,
          sceneNumber,
          sceneCount: input.sceneCount,
          panelCount: input.panelsPerScene,
          outline,
          castNames,
          cameraMoveIds,
          /*
           * WITHOUT "unset", which is absence rather than a choice. Offering it
           * would invite the brain to state a non-answer the parser then drops,
           * producing a note about a size the model was told it could pick.
           */
          shotSizeIds: STORYBOARD_SHOT_SIZES
            .map((entry) => entry.id)
            .filter((id) => id !== "unset"),
          minHoldSeconds: STORYBOARD_MIN_HOLD_SECONDS,
          maxHoldSeconds: LTX25_MEASURED_SAFE_SECONDS,
          card: panelsCard,
          places,
        }),
        { json: true, temperature: 0.85, maxTokens: 1_400, timeoutMs: TIMEOUT_MS },
      );
      const parsed = extractJson<{ panels?: unknown }>(reply);
      const list = Array.isArray(parsed.panels) ? parsed.panels : [];
      const panels = list
        .map((entry) => normalisePanel(entry, sceneNumber, notes, monochrome))
        .filter((panel): panel is StoryboardGeneratedPanel => panel !== null);
      if (panels.length === 0) throw new Error(`Scene ${sceneNumber} came back with no usable panels.`);
      return panels;
    }),
    BRAIN_SLOTS,
  );

  const planned = settled.flatMap((result, index) => {
    if (result.status === "fulfilled") return result.value;
    notes.push(
      `Scene ${index + 1} could not be written and was skipped: `
      + (result.reason instanceof Error ? result.reason.message : "the brain returned nothing usable."),
    );
    return [];
  });

  if (planned.length === 0) {
    const firstRejection = settled.find((result) => result.status === "rejected");
    const cause = firstRejection?.status === "rejected" ? firstRejection.reason : null;
    if (cause instanceof BrainError) {
      return { outcome: "brain-unreachable", message: cause.message };
    }
    return {
      outcome: "nothing-usable",
      message: cause instanceof Error ? cause.message : "The brain returned nothing usable.",
    };
  }

  /*
   * HOW OFTEN THE CAST ACTUALLY APPEARS, reported rather than controlled.
   *
   * MEASURED 2026-08-27 across four generations of one concept explicitly about
   * a single performer: 5, 5, 2 and 7 panels of 9 named him. The prompt asks for
   * most panels to feature him and the 4B honours it anywhere between 22% and
   * 78% of the time. That is not a tuning problem with a next attempt in it --
   * it is the model, and pretending otherwise would ship a control that does not
   * control.
   *
   * So the producer is TOLD the ratio. A board where the performer is in two
   * shots of nine is a legitimate artistic choice and a likely accident, and the
   * only way to tell them apart is to show the number to the person who knows.
   */
  if (castNames.length > 0) {
    const named = planned.filter((panel) => castNames.some(
      (name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i")
        .test(`${panel.beat} ${panel.sketchPrompt}`),
    )).length;
    if (named * 2 < planned.length) {
      notes.push(
        `${named} of ${planned.length} panels name a character, so most shots will have `
        + "nobody specific in them. If the piece is about a performer, edit the panels that "
        + "should feature them: a panel naming nobody renders a place, not a person.",
      );
    }
  }

  const capped = planned.slice(0, STORYBOARD_MAX_PANELS);
  if (capped.length < planned.length) {
    /*
     * Said out loud rather than silently truncated. A board that quietly lost
     * panels reads as a model that wrote fewer.
     */
    notes.push(
      `${planned.length} panels were written but a board holds ${STORYBOARD_MAX_PANELS}; the last ${planned.length - capped.length} were dropped.`,
    );
  }

  const written: StoryboardPanelV1[] = [];
  for (const panel of capped) {
    const stored = await addStoryboardPanel(input.projectId, {
      beat: panel.beat,
      sketchPrompt: panel.sketchPrompt,
      sceneNumber: panel.sceneNumber,
      camera: panel.camera,
      holdSeconds: panel.holdSeconds,
      /*
       * THE WRITE THAT WAS MISSING. Without it every generated panel reached
       * the board with no size, and `cast-staged-too-wide` -- whose prose
       * fallback matches nothing on a catalog look -- could not see any of
       * them. `addStoryboardPanel` stores "unset" as absent, so passing an
       * absent size here is still absent on disk.
       */
      ...(panel.shotSize ? { shotSize: panel.shotSize } : {}),
      ...(panel.motion ? { motion: panel.motion } : {}),
    });
    if (stored) written.push(stored);
  }

  return { outcome: "generated", panels: written, notes };
}
