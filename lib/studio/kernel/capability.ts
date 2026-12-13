/**
 * WHAT THIS RIG CAN DO TODAY — the first contract of the studio kernel.
 *
 * ## Why this exists
 *
 * The old surface asked producers to choose between things it could not deliver.
 * The project wizard offered a "Performance / lip-sync" preset while WAN S2V is
 * paused; the shot panel offered a resolution picker with one option; the package
 * dropdown said "(candidate)" beside names like `ltx25-ingredients` and left the
 * reader to work out which one held a face. Every one of those was a control
 * derived from what the CODE contains rather than from what the RIG can do.
 *
 * This module is the single answer to "what is actually possible right now", and
 * every studio surface reads it rather than deriving its own. It is deliberately
 * pure and synchronous: it reports declared capability, not live health. Whether
 * ComfyUI is answering is a different question with a different answer shape, and
 * conflating them is how a UI ends up claiming a lane is unavailable because a
 * socket blipped.
 *
 * ## The rule this enforces
 *
 * A capability is described by what it PRODUCES, never by the package that
 * produces it. `ltx25-ingredients` is an implementation; "holds one character's
 * face across a shot" is a capability. Producers choose outcomes; the pin is a
 * consequence. The package id stays visible in the proof drawer, where it belongs.
 *
 * Anything paused is REPORTED, not hidden — with the reason and the condition
 * that would return it. An artist deciding whether this tool fits their film is
 * owed the shape of the medium up front, and a capability that silently does not
 * appear reads as a tool that cannot do it, which is a different and worse claim.
 */

import {
  LTX_INGREDIENTS_PACKAGE_ID,
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
  LTX_PACKAGE_ID,
  LTX_MSR_PACKAGE_ID,
  LTX_MSR_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
  type LtxPackageId,
  LTX_OFFERED_PACKAGE_IDS,
} from "@/lib/comfy/ltx-package-selection";
import {
  LTX_DEFAULT_RENDER_BUDGET_ID,
  LTX_OFFERED_RENDER_BUDGET_IDS,
  LTX_RENDER_BUDGETS,
} from "@/lib/projects/ltx-render-budget";
import {
  LTX25_MAX_SECONDS,
  LTX25_MEASURED_SAFE_SECONDS,
  LTX25_UNMEASURED_WARN_SECONDS,
} from "@/lib/comfy/ltx-timing";
import {
  PUBLIC_ALPHA_LEGACY_MOTION_ENABLED,
  PUBLIC_ALPHA_RENDER_BATCH_ENABLED,
  UNPACKAGED_GENERATION_ENABLED,
} from "@/lib/recovery/authority";

/** What a producer is choosing between when they choose how a shot moves. */
export interface MotionCapability {
  id: LtxPackageId;
  /** What it PRODUCES, in producer language. Never the package name. */
  outcome: string;
  /** When to reach for it. One sentence. */
  useWhen: string;
  /** What it costs or gives up, stated plainly. Null when there is no trade. */
  tradeoff: string | null;
  /** True for the lane a shot gets when the producer expresses no preference. */
  isDefault: boolean;
  /** Does this lane carry identity from a composite reference sheet? */
  carriesCastIdentity: boolean;
  /**
   * Real completed renders on this rig, counted at the moment of display, or
   * null when the caller had no way to count. Zero is not a defect — it means
   * nobody has proven it here yet, which is the truth on a fresh install.
   */
  provenRuns: number | null;
}

/** Something the rig cannot do today, with the reason and the way back. */
export interface PausedCapability {
  id: string;
  /** What an artist would call it. */
  label: string;
  /** Why it is off, in one sentence a producer can act on. */
  reason: string;
  /** What would have to be true for it to return. */
  returnsWhen: string;
}

export interface TakeLimits {
  /** Longest take the model's positional horizon admits. */
  maxSeconds: number;
  /** Longest take measured end to end on this rig. */
  measuredSafeSeconds: number;
  /** Past here nothing has been measured; surfaces should say so. */
  unmeasuredAboveSeconds: number;
}

export interface RenderGeometry {
  /** The vendor blueprint's own 16:9 size. */
  exampleLabel: string;
  /** True when the producer has no geometry choice to make. */
  singleGeometry: boolean;
  note: string;
}

export interface StudioCapability {
  motion: readonly MotionCapability[];
  paused: readonly PausedCapability[];
  take: TakeLimits;
  geometry: RenderGeometry;
}

/**
 * Proven-run counts are NOT stored here.
 *
 * An earlier revision carried them as constants with a recorded date, on the
 * reasoning that this module must stay pure and synchronous for client surfaces.
 * That held until the local content was reset and the shell reported "28 finished
 * renders on this machine" against an empty ledger — a number that had been true,
 * asserted as though it still were.
 *
 * A count of real work has to be measured when it is shown. Server surfaces read
 * `provenRunsByPackage()` and pass the result to `studioCapability`; callers that
 * cannot count say nothing rather than remembering.
 *
 * THAT FUNCTION DOES NOT EXIST. `provenRunsByPackage` has exactly one hit in
 * the repo and it is this sentence. The only caller, `app/projects/new/page.tsx`,
 * calls `studioCapability()` with no argument, so `provenRuns` is `null` on
 * every declaration today -- which is the SAFE half of the rule above (a
 * surface that cannot count says nothing) reached by accident rather than by
 * design. Left as an instruction for whoever wires a real count, and marked so
 * the next reader does not go looking for it.
 */

export type MotionDeclaration = Omit<MotionCapability, "provenRuns">;

const MOTION: readonly MotionDeclaration[] = Object.freeze([
  Object.freeze({
    id: LTX_PACKAGE_ID,
    outcome: "Animates your opening frame in one pass",
    useWhen: "You want it faster and the shot has no fine texture to lose.",
    /*
     * THE DEFAULT MOVED AND THIS DID NOT FOLLOW. `resolveLtxPackageId` ends
     * `return LTX_TWO_STAGE_PACKAGE_ID`, so an unpinned Shot has resolved to
     * two-stage since the budget ladder changed -- while this file went on
     * declaring the single-stage lane `isDefault: true`. Two copies of one
     * rule, and the copy a producer READS was the wrong one (AGENTS.md 8a).
     *
     * The trade is real and now stated: at the `native` rung this renders
     * 960x544, and the same shot two-stage at 1920x1088 resolved individual
     * bricks, mortar and rain streaks where this one was soft everywhere.
     */
    tradeoff: "Renders at a smaller size, so fine detail stays soft.",
    isDefault: false,
    carriesCastIdentity: false,
  }),
  Object.freeze({
    id: LTX_INGREDIENTS_PACKAGE_ID,
    outcome: "Holds a character's face through the shot",
    useWhen: "Someone from your cast is in frame and has to stay themselves.",
    // Measured on a three-shot sequence: a sheet-conditioned close-up scored
    // 0.524 against a 0.343 stranger floor. The trade is real and worth stating —
    // the sheet supplies the person, so the still must supply only the place.
    tradeoff: "The opening frame must show the place with nobody in it.",
    isDefault: false,
    carriesCastIdentity: true,
  }),
  Object.freeze({
    id: LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
    outcome: "Generates video from a reviewed reference sheet",
    useWhen: "You have a reviewed sheet and an exact video instruction; no opening image is required.",
    tradeoff: "Native size only; experimental, with visual quality not yet proven.",
    isDefault: false,
    carriesCastIdentity: true,
  }),
  Object.freeze({
    id: LTX_TWO_STAGE_PACKAGE_ID,
    outcome: "Animates your opening frame, then refines it at full size",
    useWhen: "Most shots. This is what an unpinned shot uses.",
    /*
     * The old copy here read "Measured 23-26% faster, but judged worse on
     * moving grass", which is the opposite of what this lane is for and dates
     * from before the budget ladder moved. Measured on scene 1 of the matrix
     * project, same prompt, same duration, same frame count: two-stage at
     * 1920x1088 resolves bricks, mortar, graffiti, window bars and rain
     * streaks; the single-stage native take is soft everywhere. It costs about
     * a minute more.
     */
    tradeoff: "About a minute longer than the single pass.",
    isDefault: true,
    carriesCastIdentity: false,
  }),
  Object.freeze({
    id: LTX_TWO_STAGE_TEMPORAL_PACKAGE_ID,
    outcome: "Animates your opening frame, refines it at full size, then doubles the frames from the model's own sense of the motion",
    useWhen: "A shot whose motion should read smooth at 48 fps without a pixel-space polish afterwards.",
    tradeoff: "Measured once: no extra VRAM and no extra time over the refined take. Whether it looks better is your call on the two kept takes.",
    isDefault: false,
    carriesCastIdentity: false,
  }),
  Object.freeze({
    id: LTX_MSR_PACKAGE_ID,
    outcome: "Holds two faces for the whole shot, not just the first frame",
    useWhen: "Two of your cast share a long shot and both have to stay themselves.",
    /*
     * Stated as a trade because it IS one, and because the producer is the one
     * paying for it. Every other lane conditions identity at frame 0; measured
     * over 15s, that slid on both characters (0.3861 -> 0.2928, 0.4030 ->
     * 0.3587). This lane conditions every frame -- and does it with a
     * third-party adapter that has zero runs on this rig.
     */
    tradeoff: "Unproven here, and adds a third-party adapter to every take it renders.",
    isDefault: false,
    carriesCastIdentity: true,
  }),
  Object.freeze({
    id: LTX_MSR_TWO_STAGE_PACKAGE_ID,
    outcome: "Holds two faces for the whole shot, at full render size",
    useWhen: "Two of your cast share a long shot and you are not on the Native budget.",
    tradeoff: "Unproven here, and adds a third-party adapter to every take it renders.",
    isDefault: false,
    carriesCastIdentity: true,
  }),
]);

/**
 * Everything the rig refuses today.
 *
 * `returnsWhen` is not decoration. Two of these have already had their condition
 * quietly satisfied while the flag stayed false — batch is the live example — so
 * writing the condition down beside the flag is what makes it checkable.
 */
function pausedCapabilities(): readonly PausedCapability[] {
  const paused: PausedCapability[] = [];
  if (!PUBLIC_ALPHA_RENDER_BATCH_ENABLED) {
    /*
     * REWRITTEN 2026-11-23, when the batch was paused again. The old pair named
     * the receipt condition, which the ledger met in September; the reasons it
     * is off now are that it drew stills nobody had accepted a direction for and
     * reseeded takes (`lib/recovery/authority.ts`).
     */
    paused.push({
      id: "batch",
      label: "Render a whole sequence unattended",
      reason:
        "Paused 2026-11-23: a batch drew stills for shots with no accepted still direction and retook stills and clips with fresh random seeds. Generate all stills and Animate all render a project's shots instead, through the same reviewed lanes as one shot.",
      returnsWhen:
        "Only on the owner's decision, and only once a batch draws nothing without an accepted still direction and keeps the seed each shot carries.",
    });
  }
  if (!PUBLIC_ALPHA_LEGACY_MOTION_ENABLED) {
    /*
     * REWRITTEN 2026-08-30. `returnsWhen` said the lip-sync lane comes back
     * "when that graph is promoted into a Workflow Package with a receipt" --
     * a promise nothing can keep. WAN S2V is DELETED, not paused: the template,
     * the weights, the segment-chain worker and every writer of
     * `method: "lipsync"` went in ab87ed5, so there is no graph left to promote.
     * The reason was wrong too; receipts were never why.
     *
     * This list is not rendered by any surface today, which is exactly why it
     * was safe to be wrong for months -- and why it is worth fixing now rather
     * than when a surface starts reading it. The module's own doc says surfaces
     * SHOULD render from here.
     */
    paused.push({
      id: "lipsync",
      label: "Lip-sync a performance to audio",
      reason:
        "WAN S2V rendered it, and that lane was deleted with its template and weights. Stored lip-sync shots stay readable and are refused at admission rather than rendered as something else.",
      returnsWhen:
        "Not from a flag. It would be new work: a lip-sync graph built against LTX 2.5 and packaged.",
    });
    paused.push({
      id: "wan-motion",
      label: "WAN motion chains",
      reason:
        "Deleted rather than superseded. Chaining existed because a fixed take length forced long shots into segments; LTX 2.5 declares duration as a real slot and reaches its horizon in one take.",
      returnsWhen: "Never. There is nothing left to chain.",
    });
  }
  if (!UNPACKAGED_GENERATION_ENABLED) {
    paused.push({
      id: "effects",
      label: "Effects, inpainting and pose transfer",
      reason: "These lanes were built against a model generation that is deleted.",
      returnsWhen: "Their graphs are rebuilt on the current base and packaged.",
    });
  }
  return Object.freeze(paused);
}

/**
 * The whole picture, in one call.
 *
 * Surfaces should render FROM this rather than importing the constants directly.
 * That is the point: when a lane is added, paused or unpaused, exactly one file
 * changes and every surface follows.
 */
export function studioCapability(
  provenRuns?: Readonly<Record<LtxPackageId, number>>,
): StudioCapability {
  const budget = LTX_RENDER_BUDGETS[LTX_DEFAULT_RENDER_BUDGET_ID];
  return {
    /*
     * OFFERED, not merely declared. Fixed 2026-08-23.
     *
     * This mapped every MOTION declaration, so /studio advertised
     * `ltx25-i2v-two-stage` -- de-offered on 2026-08-23 because it needs /64 on
     * both axes and `ltxClipDims` rounds onto /32, producing 960x544, 544x960 and
     * 736x736, none of which qualify. Picking it reached a 409 at admission for
     * every geometry this app can produce, and the card selling it quoted a
     * "23-26% faster" figure that `ltx-package-selection.ts` itself labels
     * unevidenced.
     *
     * The tell was in this same object: `geometry` below already filters through
     * LTX_OFFERED_RENDER_BUDGET_IDS. One half of the projection honoured the
     * offered set and the other did not, which is exactly the split this file's
     * own doc comment exists to prevent -- "when a lane is added, paused or
     * unpaused, exactly one file changes and every surface follows".
     *
     * The page's own copy says "nothing can offer you a choice the machine cannot
     * honour" -- copy that lived on `app/studio/page.tsx`, a page since DELETED;
     * the surface is `app/projects/new` now. That sentence was false until this
     * filter.
     *
     * Registered-but-not-offered ids stay parseable everywhere else so a stored
     * pin still reads; they are simply not sold to a producer.
     */
    motion: MOTION
      .filter((m) => (LTX_OFFERED_PACKAGE_IDS as readonly string[]).includes(m.id))
      .map((m) => ({
        ...m,
        provenRuns: provenRuns ? provenRuns[m.id] ?? 0 : null,
      })),
    paused: pausedCapabilities(),
    take: {
      maxSeconds: LTX25_MAX_SECONDS,
      measuredSafeSeconds: LTX25_MEASURED_SAFE_SECONDS,
      unmeasuredAboveSeconds: LTX25_UNMEASURED_WARN_SECONDS,
    },
    geometry: {
      exampleLabel: budget.example,
      singleGeometry: LTX_OFFERED_RENDER_BUDGET_IDS.length < 2,
      note:
        "The blueprint's own size. One geometry means identity, VRAM and motion are measured here and nowhere else.",
    },
  };
}

/**
 * The lane a shot uses when the producer has expressed no preference.
 *
 * Returns the DECLARATION, without a run count: these accessors answer "which
 * lane", and a caller that wants counts asks for them where it can measure them.
 */
export function defaultMotionCapability(): MotionDeclaration {
  const fallback = MOTION.find((m) => m.isDefault);
  if (!fallback) throw new Error("No default motion capability is declared.");
  return fallback;
}

/** The lane that carries cast identity, or null when none is available. */
export function castIdentityCapability(): MotionDeclaration | null {
  return MOTION.find((m) => m.carriesCastIdentity) ?? null;
}
