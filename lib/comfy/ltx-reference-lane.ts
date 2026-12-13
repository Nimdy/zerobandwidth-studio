import {
  type GuardedTemplateCompilation,
  type TemplateSlot,
  TemplateParityError,
  assertTemplateParity,
  compileGuardedTemplate,
  setAtExactPath,
  stableJsonSha256,
} from "./template-parity";
import { LTX_KEYFRAME_RESIZE_FLOOR } from "@/lib/comfy/clip-dims";
import {
  LTX25_I2V_SLOT_PATHS,
  LTX25_I2V_SOURCE_GRAPH_SHA256,
  LTX25_I2V_SOURCE_SHA256,
  LTX25_I2V_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-package";
import {
  LTX25_INGREDIENTS_SLOT_PATHS,
  LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256,
  LTX25_INGREDIENTS_SOURCE_SHA256,
  LTX25_INGREDIENTS_SOURCE_SLOT_VALUES,
} from "./ltx25-ingredients-package";
import {
  LTX25_MSR_SLOT_PATHS,
  LTX25_MSR_SOURCE_GRAPH_SHA256,
  LTX25_MSR_SOURCE_SHA256,
  LTX25_MSR_SOURCE_SLOT_VALUES,
} from "./ltx25-msr-package";
import {
  LTX25_MSR_TWO_STAGE_SLOT_PATHS,
  LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256,
  LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
  LTX25_MSR_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-msr-two-stage-package";
import {
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";
import {
  LTX25_I2V_SPEED_SLOT_PATHS,
  LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256,
  LTX25_I2V_SPEED_SOURCE_SHA256,
  LTX25_I2V_SPEED_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-speed-package";
import {
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
  LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-adapter-package";
import {
  LTX25_I2V_BRIDGE_SLOT_PATHS,
  LTX25_I2V_BRIDGE_SOURCE_SHA256,
  LTX25_I2V_BRIDGE_SOURCE_GRAPH_SHA256,
  LTX25_I2V_BRIDGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-bridge-package";
import {
  LTX25_A2V_SLOT_PATHS,
  LTX25_A2V_SOURCE_GRAPH_SHA256,
  LTX25_A2V_SOURCE_SHA256,
  LTX25_A2V_SOURCE_SLOT_VALUES,
} from "./ltx25-a2v-package";
import {
  LTX25_I2V_CINEMAGRAPH_SLOT_PATHS,
  LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256,
  LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
  LTX25_I2V_CINEMAGRAPH_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-cinemagraph-package";
import {
  LTX25_I2V_TWO_STAGE_BF16_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-bf16-package";
import {
  LTX25_I2V_TWO_STAGE_TEMPORAL_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
  LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-temporal-package";
import {
  LTX_A2V_CRF12_PACKAGE_ID,
  LTX_BRIDGE_CRF12_PACKAGE_ID,
  LTX_CINEMAGRAPH_CRF12_PACKAGE_ID,
  LTX_PACKAGE_ID,
  LTX_SPEED_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID,
  LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID,
  type LtxMasterEncodeRevisionId,
  type LtxPackageId,
} from "./ltx-package-selection";
import { ltx25MasterEncodeRevisionFor } from "./ltx25-master-encode-packages";
import {
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SLOT_PATHS,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES,
} from "./ltx25-ingredients-reference-only-package";

/**
 * The guarded LTX reference lane, for either package.
 *
 * Every LTX clip render goes through this lane — `decideRecoveryRenderLane`
 * routes all of them here — and it was bound to `ltx-i2v` at three levels at
 * once: the catalog id it read, the raw-source SHA it compiled against, and the
 * slot paths it patched. That made the shot-level package picker cosmetic: a
 * producer could select LTX 2.5 and still get a 2.3 render, with no error.
 *
 * WHAT IS PARAMETERISED, AND WHAT DELIBERATELY IS NOT
 *
 * Parameterised: which package's bytes and slot paths this lane compiles. That is
 * a routing question — the producer chose a lane.
 *
 * NOT parameterised: the guarantee itself. Each package still compiles against
 * its OWN pinned raw-source SHA and its OWN declared slot paths, so a 2.5 render
 * proves 2.5 parity and can never satisfy a check meant for 2.3. Nothing here
 * lets evidence cross between packages; that remains the sovereignty boundary.
 */

/**
 * The producer-set values every Run binds. Lived in the 2.3 module as
 * `LtxReferenceParams` until that module was deleted; the shape is the lane's,
 * not any one package's.
 */
export interface LtxReferenceParams {
  /** Raw user prompt. The reference lane does not rewrite it. */
  prompt: string;
  /** Resolved negative prompt. Absent means the empty string, which is bound. */
  negativePrompt?: string;
  /** Exact filename visible to the template's LoadImage node. */
  referenceImageName?: string;
  /**
   * Exact filename of the frame this take must END on (#172).
   *
   * REQUIRED by `ltx25-i2v-bridge` and meaningless to every other lane, in the
   * same way `referenceSheetName` is required by Ingredients. It is the NEXT
   * shot's keyframe, resolved by `journeySuccessor`, so the clip lands exactly
   * where the next one opens.
   *
   * Required rather than optional ON PURPOSE. The template's LoadImage#1200
   * ships with an empty filename, and ComfyUI answers an empty filename by
   * trying to open the input DIRECTORY. A missing end frame has to refuse at
   * bind time, not submit a graph that fails on the card.
   */
  endImageName?: string;
  /**
   * Exact filename of the composite Ingredients reference sheet, for packages
   * that declare one.
   *
   * REQUIRED by `ltx25-ingredients` and meaningless to `ltx25-i2v`. It is a
   * separate input from `referenceImageName`: the sheet carries identity, the
   * start frame carries composition. Conflating them was the first mistake in
   * the hand-built experiment — an empty start frame made ComfyUI try to open
   * its own input directory.
   */
  referenceSheetName?: string;
  /**
   * PER-SUBJECT reference filenames, in cast order, for the MSR lane.
   *
   * Distinct from `referenceSheetName`, which is ONE composed panel image. These
   * stay separate all the way to the graph because the adapter gives each its
   * own learned slot -- handing it a composed page would defeat the mechanism.
   */
  msrReferenceNames?: readonly string[];
  /**
   * Exact ComfyUI input selector for the project's SONG, for the lane that
   * generates against it (`ltx25-a2v`).
   *
   * REQUIRED there and meaningless everywhere else, exactly like
   * `endImageName`, and required for the same mechanical reason: the template's
   * LoadAudio#1300 ships with an empty filename and ComfyUI answers an empty
   * filename by trying to open the input DIRECTORY. A missing song has to
   * refuse at bind time rather than submit a graph that fails on the card.
   *
   * The WHOLE song is staged and the graph trims it, so this is one file per
   * project rather than one slice per shot, and the Run's evidence records
   * which seconds were used instead of a pre-cut file nobody can check.
   */
  audioReferenceName?: string;
  /**
   * THE TRAINED ADAPTER's `lora_name` (`cockpit/<sha256>.safetensors`) and strength, for the lane that loads one
   * (`ltx25-i2v-two-stage-adapter`). REQUIRED there and meaningless everywhere else, like `endImageName`: the
   * template's own `cockpit/unbound.safetensors` is no adapter's, so a missing one refuses at bind time. Both are
   * read from the Run's frozen evidence (`currentInputs.adapter`), never from the live registry.
   */
  adapterLoraName?: string;
  adapterStrength?: number;
  /**
   * Where in the song this take begins, in seconds — the shot's `audioStart`.
   *
   * Carried beside the filename rather than derived, because the two must
   * agree and only the caller knows both. NOT a craft dial: craft values are
   * dropped silently when unset, and a dropped start leaves the template's
   * literal 0, which renders every shot against the top of the track.
   */
  audioStartSeconds?: number;
  seed: number;
  outputPrefix: string;
}

/**
 * Everything about this lane that belongs to a package rather than to the lane.
 *
 * `negativePrompt` joined the bound set late and its absence was a live lie: the
 * package declares it at ["1008","inputs","text"], the Shot panel rendered it as
 * a bound system slot showing the producer's resolved negative, and the template
 * ships node 1008 with text "". So every 2.5 render submitted an EMPTY negative
 * while the UI stated the opposite.
 *
 * Both entries are LTX 2.5. That matters: the hazard that justified collapsing
 * the old seam was CROSS-GENERATION branching — 2.3 node ids reached by hand on
 * a 2.5 graph, throwing after the POST and parking the worker forever. Here each
 * package supplies its own paths, its own raw-source SHA and its own pinned
 * literals, so no expression in this file names a node id at all.
 */
const LANE_PACKAGES_BY_LANE = {
  [LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID]: {
    slotPaths: LTX25_INGREDIENTS_REFERENCE_ONLY_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SHA256,
    graphSha256: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: true,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  "ltx25-i2v": {
    slotPaths: LTX25_I2V_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_SOURCE_SHA256,
    graphSha256: LTX25_I2V_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  "ltx25-ingredients": {
    slotPaths: LTX25_INGREDIENTS_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_INGREDIENTS_SOURCE_SHA256,
    graphSha256: LTX25_INGREDIENTS_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_INGREDIENTS_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: true,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  // Same slot ROSTER as the sovereign lane — the producer contract is identical.
  // Only two paths differ, because width/height bind the final-output primitives
  // rather than the (half-resolution) stage-1 latent.
  "ltx25-i2v-two-stage": {
    slotPaths: LTX25_I2V_TWO_STAGE_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_TWO_STAGE_SOURCE_SHA256,
    graphSha256: LTX25_I2V_TWO_STAGE_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  // ltx25-i2v with the Cinemagraph LoRA between transformer and guider: every bound node keeps its id.
  "ltx25-i2v-cinemagraph": {
    slotPaths: LTX25_I2V_CINEMAGRAPH_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_CINEMAGRAPH_SOURCE_SHA256,
    graphSha256: LTX25_I2V_CINEMAGRAPH_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_CINEMAGRAPH_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  /*
   * ltx25-i2v-two-stage with the Slow Motion Control LoRA on both guiders and a
   * speed knob. Every bound node keeps its id, so the slot paths are the
   * two-stage ones; the three new nodes (2201 LoRA, 2202 speed, 2203 fps/speed)
   * are additions nothing else binds.
   */
  /*
   * The vendor's flf2v on our two-stage bytes: both in-place nodes carry TWO
   * images at frame 0 and -1. Every bound node keeps its parent id, so the slot
   * paths are the two-stage ones plus `endImage` and `endFrameStrength`.
   */
  "ltx25-i2v-bridge": {
    slotPaths: LTX25_I2V_BRIDGE_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_BRIDGE_SOURCE_SHA256,
    graphSha256: LTX25_I2V_BRIDGE_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_BRIDGE_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    /* The ONE lane that conditions on a closing frame as well as an opening one. */
    bindsEndImage: true,
    bindsAudio: false,
    bindsAdapter: false,
  },
  /*
   * The two-stage bytes with the audio latent GIVEN instead of generated: the
   * song slice is encoded, concatenated and noise-masked to zero through both
   * stages. Every bound node keeps its parent id, so the slot paths are the
   * two-stage ones plus `audioReference` and `audioStartSeconds`.
   */
  "ltx25-a2v": {
    slotPaths: LTX25_A2V_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_A2V_SOURCE_SHA256,
    graphSha256: LTX25_A2V_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_A2V_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    /* The ONE lane that takes a slice of the project's song as an input. */
    bindsAudio: true,
    bindsAdapter: false,
  },
  "ltx25-i2v-speed": {
    slotPaths: LTX25_I2V_SPEED_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_SPEED_SOURCE_SHA256,
    graphSha256: LTX25_I2V_SPEED_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_SPEED_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  /*
   * The shot package plus one trained adapter on both guiders (2026-11-20, #181 Phase 9). Every bound node keeps its
   * parent id, so the slot paths are the two-stage ones plus `adapter` and `adapterStrength` at node 2201, bound from
   * the Run's frozen adapter evidence.
   */
  "ltx25-i2v-two-stage-adapter": {
    slotPaths: LTX25_I2V_TWO_STAGE_ADAPTER_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SHA256,
    graphSha256: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_TWO_STAGE_ADAPTER_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    /* The ONE lane that loads a trained adapter the Run binds. */
    bindsAdapter: true,
  },
  "ltx25-i2v-two-stage-bf16": {
    slotPaths: LTX25_I2V_TWO_STAGE_BF16_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
    graphSha256: LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_TWO_STAGE_BF16_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  // The two-stage graph plus the temporal upsampler (#75). Every bound node
  // keeps its id, so the slot paths and literals are the parent's; only the
  // pinned bytes and graph differ.
  "ltx25-i2v-two-stage-temporal": {
    slotPaths: LTX25_I2V_TWO_STAGE_TEMPORAL_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SHA256,
    graphSha256: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_I2V_TWO_STAGE_TEMPORAL_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: false,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  /*
   * MSR binds two PER-SUBJECT references beside the start frame, where the sheet
   * lane binds one composed panel image. `bindsReferenceSheet` stays false: the
   * sheet is a different mechanism, and the lane must not compose a page for a
   * package that wants separate people.
   */
  "ltx25-msr-i2v": {
    slotPaths: LTX25_MSR_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_MSR_SOURCE_SHA256,
    graphSha256: LTX25_MSR_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_MSR_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: true,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
  // Same MSR mechanism, vendor two-stage topology. width/height bind the
  // final-output primitives because node 1016 holds the half-resolution stage-1
  // latent, exactly as on ltx25-i2v-two-stage.
  "ltx25-msr-two-stage": {
    slotPaths: LTX25_MSR_TWO_STAGE_SLOT_PATHS as Readonly<Record<string, readonly (string | number)[]>>,
    expectedRawSha256: LTX25_MSR_TWO_STAGE_SOURCE_SHA256,
    graphSha256: LTX25_MSR_TWO_STAGE_SOURCE_GRAPH_SHA256,
    slotValues: LTX25_MSR_TWO_STAGE_SOURCE_SLOT_VALUES as Readonly<Record<string, unknown>>,
    bindsReferenceSheet: false,
    bindsMsrReferences: true,
    bindsEndImage: false,
    bindsAudio: false,
    bindsAdapter: false,
  },
} as const;

/*
 * A MASTER-ENCODE REVISION BINDS EXACTLY WHAT ITS LANE BINDS (2026-09-26). Its
 * template is the parent's with only SaveVideo's codec changed, so every slot
 * path, every pinned literal and every `binds*` flag is the parent's; only the
 * raw and structural hashes are its own, which is what makes a CRF-12 Run prove
 * CRF-12 parity rather than borrow its parent's.
 */
function masterEncodeLanePackage(packageId: LtxMasterEncodeRevisionId) {
  const revision = ltx25MasterEncodeRevisionFor(packageId);
  return {
    ...LANE_PACKAGES_BY_LANE[revision.parentPackageId],
    slotPaths: revision.slotPaths,
    expectedRawSha256: revision.sourceSha256,
    graphSha256: revision.sourceGraphSha256,
    slotValues: revision.slotValues,
  };
}

const LANE_PACKAGES = {
  ...LANE_PACKAGES_BY_LANE,
  [LTX_TWO_STAGE_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_TWO_STAGE_CRF12_PACKAGE_ID),
  [LTX_BRIDGE_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_BRIDGE_CRF12_PACKAGE_ID),
  [LTX_SPEED_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_SPEED_CRF12_PACKAGE_ID),
  [LTX_A2V_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_A2V_CRF12_PACKAGE_ID),
  [LTX_CINEMAGRAPH_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_CINEMAGRAPH_CRF12_PACKAGE_ID),
  [LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_TWO_STAGE_TEMPORAL_CRF12_PACKAGE_ID),
  /* Binds exactly what the adapter lane binds, its adapter included (`bindsAdapter` comes from the parent). */
  [LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID]: masterEncodeLanePackage(LTX_TWO_STAGE_ADAPTER_CRF12_PACKAGE_ID),
} satisfies Record<LtxPackageId, unknown>;

function lanePackage(packageId: LtxPackageId) {
  const entry = LANE_PACKAGES[packageId];
  if (!entry) {
    throw new TemplateParityError(
      `The LTX reference lane has no pinned identity for package "${String(packageId)}".`,
    );
  }
  return entry;
}

/** Producer-set geometry and take length the lane submits. */
export interface LtxReferenceTimingParams {
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
}

/**
 * Keyframe conditioning dials. Absent means "leave the blueprint's own value",
 * so they are bound only when the producer set one.
 *
 * These were declared by the package, offered in the Shot panel as editable
 * fields with craft-language hints, persisted on the Shot, projected as bound —
 * and never submitted. The only code that applied them lived in a branch the
 * guarded lane never enters.
 */
export interface LtxReferenceCraftParams {
  keyframeStrength?: number | null;
  inputCompression?: number | null;
  /** How firmly the END frame governs the take, for the bridge lane. */
  endFrameStrength?: number | null;
  /**
   * Motion speed for the Slow Motion Control lane; the model's rate is
   * `fps / speed` and only the CONDITIONING sees it. Optional and package-gated:
   * every other package declares no `speed` path, so `laneSlotPath` returns null
   * and the slot is dropped for them exactly as the sheet and MSR slots are.
   */
  speed?: number | null;
}

/**
 * The exclusive mutation contract for the guarded lane, for one package.
 *
 * 2.3 binds FOUR slots because its graph owns everything else: a fixed-length take
 * at 960x544, which is why the UI calls those "workflow-owned fixed facts".
 *
 * 2.5 binds EIGHT. Its package declares geometry, take length and frame rate as
 * real slots, and binding only four would have quietly discarded them — a
 * producer setting a 6-second take at 1536x864 would still have received the
 * template's 5s at 960x544, with the UI claiming otherwise. Declaring a slot and
 * then not binding it is worse than not declaring it.
 */
/**
 * The Run-owned filename for a composed reference sheet.
 *
 * BOTH the compiler and the receipt reconstruction must arrive at this string
 * independently — the receipt reconstructs expected bindings from admitted
 * intent rather than trusting the compilation, so a name computed one way on
 * one side is a guaranteed "declared bindings conflict with admitted intent".
 *
 * Derived from `outputPrefix` because that is admitted intent both sides already
 * hold, and it is unique per Shot Run.
 */
export function ltxReferenceSheetInputName(outputPrefix: string): string {
  return `ingredients_sheet_${outputPrefix.replace(/[^a-zA-Z0-9]+/g, "_")}.png`;
}

/**
 * The expected input STEM for one MSR subject reference.
 *
 * A stem, not a filename: the extension belongs to the artifact being promoted,
 * and `promoteToInput` appends it. Derived from `outputPrefix` for the same
 * reason the sheet name is -- admitted intent both sides already hold -- and
 * sanitised the same way `promoteToInput` sanitises a stem, so
 * the name computed at admission is byte-identical to the one produced at
 * submission. Building this by concatenating onto the SHEET name produced
 * "…ltx_reference.png-msr-1.jpg", which is why it is its own function.
 * The prefix uses project slug and Shot label, not Run ID: successive renders
 * reuse this staging path. The binding is frozen; subject bytes are not yet
 * Run-specific evidence (docs/AUDIT_MSR_INPUT_CHAIN_2026-09-07.md).
 */
export function ltxMsrReferenceInputStem(outputPrefix: string, index: number): string {
  return `msr_ref_${index}_${outputPrefix.replace(/[^a-zA-Z0-9]+/g, "_")}`;
}

export interface LtxLaneParitySlotSpec {
  readonly name: string;
  readonly path: readonly (string | number)[];
  readonly type: "string" | "number";
}

/**
 * WHEN a slot participates, which is a different question from WHERE it lives.
 *
 *   always  every package binds it, on every submission
 *   sheet   only a package that conditions on a reference sheet
 *   timing  producer geometry and take length, bound when the caller supplies them
 *   craft   optional dials, bound only when the producer set one AND the package
 *           DECLARES the slot. All three shipped packages declare both since
 *           2026-08-18; the guard remains for a package that genuinely lacks one.
 */
/*
 * DEFINED IN `clip-dims.ts`, re-exported here so this lane's existing importers
 * keep working. It moved because the Shot panel needs the same number and cannot
 * import this module: the chain reaches `template-parity.ts` and `node:crypto`,
 * which webpack refuses in a client bundle.
 */
export { LTX_KEYFRAME_RESIZE_FLOOR };

type LaneSlotGroup = "always" | "sheet" | "msr" | "bridge" | "audio" | "adapter" | "timing" | "craft";

interface LaneSlotDeclaration {
  readonly name: string;
  /** Key into the selected package's `slotPaths`. Never a node id. */
  readonly pathKey: string;
  readonly type: "string" | "number";
  readonly group: LaneSlotGroup;
  readonly value: (input: {
    params: LtxReferenceParams;
    timing?: LtxReferenceTimingParams;
    craft?: LtxReferenceCraftParams;
  }) => unknown;
}

/**
 * ONE roster. Both the compiler and the verifier read it.
 *
 * These two lists used to be written out separately — `ltxReferenceSlots` built
 * what gets bound, `ltxLaneParityExpectation` built what a settled receipt must
 * contain, and a comment asked the next reader to keep them in step by hand.
 * That hand-sync is the same shape as all five handshake bugs this lane has
 * already suffered: a lane fact stated in more than one place, where the copies
 * drift and the throw lands AFTER the ComfyUI POST.
 *
 * Adding a slot is now one entry here plus a path in the package's table.
 *
 * ORDER IS CONTRACT. `canonicalJson` sorts object keys but preserves array order,
 * so the sequence these are emitted in feeds `stableJsonSha256` and therefore
 * every stored receipt's reconstruction. The two consumers legitimately emit
 * DIFFERENT orders — binding puts the sheet beside the other inputs, verification
 * groups producer geometry first — so each states its own group order below and
 * `tests/ltx-reference-lane-packages.test.mjs` freezes the resulting digests.
 */
const LANE_SLOTS: readonly LaneSlotDeclaration[] = Object.freeze([
  { name: "prompt", pathKey: "prompt", type: "string", group: "always",
    value: ({ params }) => params.prompt },
  { name: "negativePrompt", pathKey: "negativePrompt", type: "string", group: "always",
    // Always bound, including when empty: an empty negative must be a value the
    // producer chose and the receipt records, not a slot nobody wrote.
    value: ({ params }) => params.negativePrompt ?? "" },
  { name: "referenceImage", pathKey: "referenceImage", type: "string", group: "always",
    value: ({ params }) => params.referenceImageName },
  { name: "seed", pathKey: "seed", type: "number", group: "always",
    value: ({ params }) => params.seed },
  { name: "outputPrefix", pathKey: "outputPrefix", type: "string", group: "always",
    value: ({ params }) => params.outputPrefix },
  { name: "referenceSheet", pathKey: "referenceSheet", type: "string", group: "sheet",
    value: ({ params }) => params.referenceSheetName },
  { name: "msrReference1", pathKey: "msrReference1", type: "string", group: "msr",
    value: ({ params }) => params.msrReferenceNames?.[0] },
  { name: "msrReference2", pathKey: "msrReference2", type: "string", group: "msr",
    value: ({ params }) => params.msrReferenceNames?.[1] },
  { name: "width", pathKey: "width", type: "number", group: "timing",
    value: ({ timing }) => timing?.width },
  { name: "height", pathKey: "height", type: "number", group: "timing",
    value: ({ timing }) => timing?.height },
  { name: "fps", pathKey: "fps", type: "number", group: "timing",
    value: ({ timing }) => timing?.fps },
  { name: "durationSeconds", pathKey: "durationSeconds", type: "number", group: "timing",
    value: ({ timing }) => timing?.durationSeconds },
  /*
   * THE KEYFRAME RESIZE, DERIVED FROM THE RENDER RATHER THAN FROZEN.
   *
   * This was template-owned at the blueprint's 1536 and bound by nothing, so it
   * did not follow geometry. That was invisible while every render was 960x544.
   * It stopped being invisible on 2026-08-25, when a 1920x1088 budget arrived:
   *
   *   canvas 1536x864 -> resize to 1536 (a NO-OP) -> up to the 1920x1088 latent
   *   canvas 1920x1088 -> resize to 1536 (a DOWNSCALE) -> back up to 1920x1088
   *
   * So raising the canvas made the keyframe WORSE. The graph discarded exactly
   * the pixels the bigger canvas had just produced and then upscaled to replace
   * them. Measured on shot 1b, same shot and framing: identity_anchor 0.7181 at
   * the 1536 canvas against 0.2335 / 0.2257 / 0.2563 across three consecutive
   * takes at 1920 -- one good result against three bad ones, and the round trip
   * is the only difference.
   *
   * THE VENDOR SAYS DERIVE IT. The I2V guide: "The image is resized to the
   * configured resolution, so for best results use a source image that matches
   * your target aspect ratio." 1536 was never a constant of the model -- it is
   * the longest side of the blueprint's OWN default output (768x512 base, x2 ->
   * 1536x1024). We changed the output and kept their number.
   *
   * WHY max() AND NOT THE PLAIN LONGEST SIDE. Plain would drop ltx25-i2v from
   * 1536 to 960 at native geometry, changing the one lane qualified at n=7 to
   * chase a number no measurement here supports. The floor keeps that lane
   * byte-identical and fixes only the case that is provably harmful: resizing
   * the keyframe BELOW what the render will ask for, then upscaling back.
   */
  { name: "referenceLongestSide", pathKey: "referenceLongestSide", type: "number", group: "timing",
    value: ({ timing }) => (timing
      ? Math.max(LTX_KEYFRAME_RESIZE_FLOOR, timing.width, timing.height)
      : undefined) },
  /*
   * THE END FRAME. Its own group, gated on `bindsEndImage`, exactly as the sheet
   * and MSR slots are gated on theirs — so it is REQUIRED where the package
   * declares it and absent everywhere else. A craft-group slot would have been
   * wrong: craft slots are dropped silently when unset, and an unset end frame
   * must refuse rather than submit LoadImage#1200 with an empty filename.
   */
  { name: "endImage", pathKey: "endImage", type: "string", group: "bridge",
    value: ({ params }) => params.endImageName },
  /*
   * THE END FRAME'S RESIZE, bound to the SAME value as the start frame's.
   *
   * The template carries the vendor's 1536 on both resizes (nodes 1010 and
   * 1210) and the vendor's own flf2v graph treats the two images identically.
   * Only node 1010 was bound, so at the shipped budget the opening frame passed
   * through untouched while the frame the clip LANDS on was downsampled to
   * 1536, JPEG-simulated at that reduced size and upsampled back -- a visibly
   * softer last second on the one lane whose whole purpose is landing on a
   * known picture. Same expression as `referenceLongestSide`, deliberately: the
   * two must not be able to drift apart again.
   */
  { name: "endReferenceLongestSide", pathKey: "endReferenceLongestSide", type: "number", group: "bridge",
    /*
     * Never undefined, unlike its `timing`-group sibling. A bridge slot is
     * REQUIRED wherever the package declares it, and the binder throws on a
     * required slot with no value -- correctly, because a silently dropped slot
     * is the defect class this lane's comments already catalogue. Falling back
     * to the floor is exactly the template's own at-rest 1536, which is the
     * vendor's number on BOTH resizes, so a caller with no timing binds what the
     * graph already carried and nothing moves.
     */
    value: ({ timing }) => (timing
      ? Math.max(LTX_KEYFRAME_RESIZE_FLOOR, timing.width, timing.height)
      : LTX_KEYFRAME_RESIZE_FLOOR) },
  /*
   * THE SONG, and where in it this take starts. Their own group, gated on
   * `bindsAudio`, for the reason the end frame has one: both are REQUIRED where
   * the package declares them and absent everywhere else.
   *
   * Neither may be a craft slot, and the two fail differently if they were.
   * An unset craft slot is dropped silently, so a dropped `audioReference`
   * would leave LoadAudio#1300 empty and ComfyUI would open the input
   * DIRECTORY — loud, at least. A dropped `audioStartSeconds` would leave the
   * template's literal 0 and render a perfectly good clip against the WRONG
   * SECONDS of the song, with nothing thrown and nothing logged. That second
   * one is the dead-slot shape this repo has paid for four times.
   */
  { name: "audioReference", pathKey: "audioReference", type: "string", group: "audio",
    value: ({ params }) => params.audioReferenceName },
  { name: "audioStartSeconds", pathKey: "audioStartSeconds", type: "number", group: "audio",
    value: ({ params }) => params.audioStartSeconds },
  /*
   * THE TRAINED ADAPTER and its strength (2026-11-20). Their own group, gated on `bindsAdapter`, for the reason the
   * end frame and the song have theirs: REQUIRED where the package declares them and absent everywhere else. As craft
   * slots an unset adapter would be dropped silently and the graph would carry the template's
   * `cockpit/unbound.safetensors`, which names no file; as a required group a Run without one refuses at bind time.
   */
  { name: "adapter", pathKey: "adapter", type: "string", group: "adapter",
    value: ({ params }) => params.adapterLoraName },
  { name: "adapterStrength", pathKey: "adapterStrength", type: "number", group: "adapter",
    value: ({ params }) => params.adapterStrength },
  /* Optional like the other strengths: package-gated by path, dropped when unset. */
  { name: "endFrameStrength", pathKey: "endFrameStrength", type: "number", group: "craft",
    value: ({ craft }) => craft?.endFrameStrength },
  { name: "keyframeStrength", pathKey: "keyframeStrength", type: "number", group: "craft",
    value: ({ craft }) => craft?.keyframeStrength },
  /*
   * The craft GROUP is what makes this safe to add. `ltxLaneParityExpectation`
   * derives `optional` from exactly this group filtered by each package's
   * declared paths, so the receipt ceiling rises by the same one slot that a
   * submission can now carry. The 2026-09-19 MSR quarantine was the REQUIRED
   * side growing into a fixed ceiling, which is a different mechanism.
   */
  { name: "speed", pathKey: "speed", type: "number", group: "craft",
    value: ({ craft }) => craft?.speed },
  { name: "inputCompression", pathKey: "inputCompression", type: "number", group: "craft",
    value: ({ craft }) => craft?.inputCompression },
]);

/** Emission order when BINDING a submission. */
const BIND_GROUP_ORDER: readonly LaneSlotGroup[] = ["always", "sheet", "msr", "bridge", "audio", "adapter", "timing", "craft"];
/**
 * Emission order when stating what a settled receipt must CONTAIN.
 *
 * "msr" WAS MISSING HERE, and the omission was expensive rather than cosmetic.
 * The filter below reads `slot.group === "msr" ? entry.bindsMsrReferences : true`,
 * written to keep an MSR package's two reference slots in `required` -- but the
 * group was never in this list, so those slots never reached the filter. MSR's
 * required list came out as ten, excluding the very references the lane binds.
 *
 * `parsePreparedReceipt` bounds a receipt at `required.length + optional.length`.
 * So an MSR submission spent its OPTIONAL budget on its own required references:
 * 10 required + 2 MSR refs = 12, exactly the ceiling, passing by luck. Setting
 * either craft dial made 13, over the ceiling, and the run was admitted, SAMPLED
 * ON THE GPU, and only then quarantined -- the most expensive way to fail.
 *
 * MEASURED 2026-09-19: the same MSR two-shot completed cleanly with the dial
 * clear and quarantined with `ltxKeyframeStrength: 1.0`, nothing else changed.
 *
 * Non-MSR packages are unaffected: `bindsMsrReferences` is false for them, so the
 * filter drops these slots and their required list is what it always was.
 */
/* "adapter" is listed for the reason "msr" and "audio" are: a group missing here never reaches the filter below. */
const PARITY_REQUIRED_GROUP_ORDER: readonly LaneSlotGroup[] = ["always", "timing", "sheet", "msr", "bridge", "audio", "adapter"];

function laneSlotsInGroupOrder(
  order: readonly LaneSlotGroup[],
): readonly LaneSlotDeclaration[] {
  return order.flatMap((group) => LANE_SLOTS.filter((slot) => slot.group === group));
}

/**
 * The path this package publishes for a slot, or null when it declares none.
 *
 * NULL MEANS UNDECLARED, NOT ABSENT FROM THE GRAPH. Four comments in this file
 * used to read the null as proof that `ltx25-ingredients` lacked the craft
 * nodes; it carries both, at the same ids as `ltx25-i2v`. The manifest was the
 * gap. Check the package's declared slots before concluding anything about its
 * graph.
 */
function laneSlotPath(
  entry: { slotPaths: Readonly<Record<string, readonly (string | number)[]>> },
  slot: LaneSlotDeclaration,
): readonly (string | number)[] | null {
  return entry.slotPaths[slot.pathKey] ?? null;
}

/**
 * What a settled Run's prepared receipt must look like, per package.
 *
 * Terminal history parity was the FIFTH check to hardcode the sovereign lane: it
 * pinned `LTX25_I2V_SOURCE_SHA256` and a fixed 9+2 slot table, so an
 * `ltx25-ingredients` Run that ComfyUI executed perfectly parsed as `null` and
 * was sealed as an execution FAILURE — a status deliberately outside the
 * retryable hold set. The other four are in `1861e7a`.
 *
 * Derived from the PINNED package registry, never from the receipt being
 * checked. That distinction is the whole point: a verifier that reads its
 * expectations from its own input proves nothing. The registry is the same
 * authority the compiler bound against, so both sides reach this independently.
 *
 * Slot membership follows `ltxReferenceSlots` exactly, and for the same reasons:
 * the sheet is bound only by a package that conditions on one, and the craft
 * dials only by a package that DECLARES them. `ltx25-ingredients` declares both
 * since 2026-08-18; an earlier revision of this comment claimed its graph had
 * neither node, which was never true.
 */
export function ltxLaneParityExpectation(packageId: LtxPackageId): {
  expectedRawSha256: string;
  required: readonly LtxLaneParitySlotSpec[];
  optional: readonly LtxLaneParitySlotSpec[];
} {
  const entry = lanePackage(packageId);
  const spec = (slot: LaneSlotDeclaration): LtxLaneParitySlotSpec | null => {
    const path = laneSlotPath(entry, slot);
    return path ? { name: slot.name, path, type: slot.type } : null;
  };
  const required = laneSlotsInGroupOrder(PARITY_REQUIRED_GROUP_ORDER)
    // A sheet slot is required only where the package conditions on one; every
    // other required slot must resolve, and a missing path is a broken package.
    .filter((slot) => (slot.group === "sheet" ? entry.bindsReferenceSheet : true))
    .filter((slot) => (slot.group === "msr" ? entry.bindsMsrReferences : true))
    .filter((slot) => (slot.group === "bridge" ? entry.bindsEndImage : true))
    /* "audio" is in PARITY_REQUIRED_GROUP_ORDER above. If it were not, this
     * filter would never see these slots and the a2v required list would come
     * out without the song it binds -- the exact MSR mechanism recorded there. */
    .filter((slot) => (slot.group === "audio" ? entry.bindsAudio : true))
    .filter((slot) => (slot.group === "adapter" ? entry.bindsAdapter : true))
    .map(spec)
    .filter((slot): slot is LtxLaneParitySlotSpec => slot !== null);
  // Craft dials are optional precisely because a package may not have the node.
  const optional = LANE_SLOTS.filter((slot) => slot.group === "craft")
    .map(spec)
    .filter((slot): slot is LtxLaneParitySlotSpec => slot !== null);
  return { expectedRawSha256: entry.expectedRawSha256, required, optional };
}

export function ltxReferenceSlots(
  params: LtxReferenceParams,
  timing?: LtxReferenceTimingParams,
  craft?: LtxReferenceCraftParams,
  packageId: LtxPackageId = LTX_PACKAGE_ID,
): TemplateSlot[] {
  const entry = lanePackage(packageId);
  const input = { params, timing, craft };
  const slots: TemplateSlot[] = [];
  for (const slot of laneSlotsInGroupOrder(BIND_GROUP_ORDER)) {
    if (slot.group === "sheet" && !entry.bindsReferenceSheet) continue;
    if (slot.group === "msr" && !entry.bindsMsrReferences) continue;
    if (slot.group === "bridge" && !entry.bindsEndImage) continue;
    if (slot.group === "audio" && !entry.bindsAudio) continue;
    if (slot.group === "adapter" && !entry.bindsAdapter) continue;
    // Geometry and take length are bound only when the caller supplies them.
    if (slot.group === "timing" && !timing) continue;
    const path = laneSlotPath(entry, slot);
    // This versioned package has a sheet guide and no opening-image branch.
    if (!path && packageId === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID
      && (slot.name === "referenceImage" || slot.name === "referenceLongestSide")) continue;
    // Craft dials are bound only when the producer set one AND the package
    // DECLARES the slot, so a dial can never be written to a path the package
    // does not publish. The behaviour is right; the reason recorded here was
    // not. It claimed `ltx25-ingredients` had no LTXVImgToVideoInplace strength
    // or preprocess compression node — it has both, and the drop was silent:
    // no throw, no log, no receipt entry, so a shot set to 0.95 rendered at 0.7
    // and nothing said so. Fixed by declaring them, not by loosening this.
    if (slot.group === "craft" && !path) continue;
    const expected = slot.value(input);
    if (slot.group === "craft" && expected == null) continue;
    if (!path) {
      throw new TemplateParityError(
        `Package "${packageId}" declares no path for required slot "${slot.name}".`,
      );
    }
    if (expected === undefined) {
      // Declaring a slot and then not binding it is worse than not declaring it —
      // the compiler would leave `LoadImage.image` as "" and ComfyUI would try to
      // open the input DIRECTORY. Refuse instead of submitting that.
      throw new TemplateParityError(
        slot.group === "sheet"
          ? `Package "${packageId}" conditions on a reference sheet, but no sheet filename was supplied.`
          : `Package "${packageId}" requires slot "${slot.name}", but no value was supplied.`,
      );
    }
    slots.push({ name: slot.name, path: [...path], expected });
  }
  return slots;
}

/**
 * Compile the exact pinned graph for `packageId`. The caller supplies the parsed
 * workflow AND the SHA of its raw file bytes, so a structurally equivalent but
 * silently replaced source file cannot masquerade as the pinned baseline.
 */
export function buildLtxReference<T>(
  templateWorkflow: T,
  rawSourceSha256: string,
  params: LtxReferenceParams,
  timing?: LtxReferenceTimingParams,
  craft?: LtxReferenceCraftParams,
  packageId: LtxPackageId = LTX_PACKAGE_ID,
): GuardedTemplateCompilation<T> {
  return compileGuardedTemplate(templateWorkflow, {
    rawSourceSha256,
    expectedRawSourceSha256: lanePackage(packageId).expectedRawSha256,
    slots: ltxReferenceSlots(params, timing, craft, packageId),
  });
}

/**
 * Prove parity WITHOUT consulting mutable filesystem state: replace every bound
 * slot with the package's pinned source literal, and the result must reconstruct
 * that package's canonical source-graph hash.
 *
 * WHY THIS IS PACKAGE-PARAMETERISED NOW
 *
 * The previous version reached into node ids `2483`, `2004`, `4832`, `4852` by
 * hand — LTX 2.3's slots. On a 2.5 graph those nodes do not exist, so it threw
 * "Pinned LTX source slot structure is missing or malformed" from a bare
 * try/catch. That throw happened AFTER the POST, while writing the submission
 * receipt, so the worker recorded `submissionReceiptPending` and returned. Its
 * heartbeat died with it, the lease lapsed 30s later, a successor re-claimed and
 * repeated forever — `attempts` climbing, `last_error` null, the receipt frozen
 * at submitted-graph, and a perfectly good clip never adopted. EVERY 2.5 render
 * hit this.
 *
 * Driving the substitution off the SLOT LIST rather than hardcoded ids means a
 * package that renumbers its graph, or binds a different number of slots, cannot
 * silently fall off this check again.
 */
export function assertPinnedLtxReferenceParity(
  submittedWorkflow: unknown,
  slots: readonly TemplateSlot[],
  packageId: LtxPackageId = LTX_PACKAGE_ID,
): void {
  const pinned = lanePackage(packageId);
  const normalized = structuredClone(submittedWorkflow);
  for (const slot of slots) {
    if (!(slot.name in pinned.slotValues)) {
      throw new TemplateParityError(
        `The lane binds slot "${slot.name}" but pins no source literal for it.`,
      );
    }
    try {
      setAtExactPath(normalized, slot.path, pinned.slotValues[slot.name]);
    } catch {
      throw new TemplateParityError(
        `Pinned source slot structure is missing or malformed at ${slot.name} (${slot.path.join(".")}).`,
      );
    }
  }
  const normalizedSha256 = stableJsonSha256(normalized);
  if (normalizedSha256 !== pinned.graphSha256) {
    throw new TemplateParityError(
      `Submitted graph cannot reconstruct the pinned source graph: expected ${pinned.graphSha256}, received ${normalizedSha256}`,
    );
  }
  assertTemplateParity(normalized, submittedWorkflow, slots);
}
