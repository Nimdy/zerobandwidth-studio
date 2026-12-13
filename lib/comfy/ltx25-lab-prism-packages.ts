import { isLabAttentionPackageId } from "@/lib/lab/lab-attention-slots";
import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import { LTX25_I2V_TWO_STAGE_MODEL_MANIFEST } from "./ltx25-i2v-two-stage-package";
import { LTX25_A2V_DECLARED_ARTIFACTS, LTX25_A2V_DECLARED_SLOTS, LTX25_A2V_MODEL_MANIFEST } from "./ltx25-a2v-package";
import {
  LTX25_LAB_I2V_DECLARED_ARTIFACTS,
  LTX25_LAB_I2V_DECLARED_SLOTS,
  LTX25_LAB_I2V_PACKAGE_ID,
  LTX25_LAB_T2V_PACKAGE_ID,
  LTX25_LAB_T2V_DECLARED_ARTIFACTS,
  LTX25_LAB_T2V_DECLARED_SLOTS,
  type Ltx25LabPackage,
} from "./ltx25-lab-packages";

import { LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS, LTX25_LAB_ADAPTER_SLOTS } from "./ltx25-lab-adapter-packages";

/**
 * THE COUNTERFACTUAL PRISM'S PACKAGES (2026-09-27, Visualize v2 #1).
 *
 * The owner approved "installing cockpit-taps (code running inside ComfyUI)
 * and adding two Lab-only packages". These are those packages: the house
 * image-to-video Lab fork and the audio-to-video lane, each with its two
 * CFGGuiders swapped for cockpit-taps' observers, plus each one's break-test
 * twin, which that lane's parity gate needs in order to be able to fail.
 *
 *   ltx25-lab-prism-i2v-two-stage             the Lab fork (ltx25-lab-i2v-two-stage), observed
 *   ltx25-lab-prism-i2v-two-stage-breaktest   the same, with the real pass batched on purpose
 *   ltx25-lab-prism-a2v                       ltx25-a2v, observed (the song is a fixed input)
 *   ltx25-lab-prism-a2v-breaktest             the same, with the real pass batched on purpose
 *
 * ONE GATE PER LANE (2026-09-27, the review): the a2v graph is not the i2v
 * fork's where parity could differ (the song pinned by SetLatentNoiseMask,
 * a different latent, the song through TrimAudioDuration), so a PASS for one
 * lane says nothing about the other. `LAB_PRISM_GATES` names each prism's
 * twin and break-test, `scripts/lab-prism-parity.py --lane` runs exactly
 * that trio, and every receipt's `observational` label names its own lane.
 *
 * WHAT THE SURGERY IS. Written by `scripts/derive-lab-prism-templates.mjs`
 * from the pinned parents and never hand-edited: CockpitObservingGuider in
 * place of CFGGuider at 1022 and 1110 (same model, positive, negative and
 * cfg 1), a CockpitLatentTap wrapping each, five arm switches, an empty-text
 * conditioning for UNPROMPTED, and a CockpitTapManifest after stage 2.
 * `tests/lab-prism-graph-parity.test.mjs` compiles each prism at its
 * parent's values and holds the node-by-node difference to exactly that list;
 * `comfy-nodes/tests/test_prism_templates.py` validates each template with
 * ComfyUI v0.34.0's own `validate_prompt` and the pack loaded.
 *
 * WHAT A HOUSE PRISM TAKE IS. With every arm off, the observers compute the
 * real prediction by production's own call, alone, return that very tensor
 * and record it; the take should decode to its parent's pixels at the same
 * seeds. SHOULD: nothing here is called observational until the parity gate
 * (`scripts/lab-prism-parity.py`) has shown a tapped take decode to the same
 * planes as its untapped twin on the Spark, and the break-test's take NOT to,
 * and then only for the streams the verdict's `scope` names: the gate compares
 * audio only where the twin's own Reproduce reproduces it, which on the first
 * i2v run it did not (MEASURED_REFERENCE §8ce), so a PASS may cover video alone
 * (`labPrismTapsLimits` in lib/lab/lab-prism-taps-server.ts, per stream). On
 * the a2v lane the clip's audio is the song itself, never the sampler's
 * (`clipAudioFromSampler` below), so its gate covers video only, always.
 *
 * THE ARMS. One integer slot per arm, 0 off and 1 on, driving the same arm
 * on both stages. Each arm is a ONE-STEP counterfactual on the real
 * trajectory: at every step it sees the real x, runs once, is recorded, and
 * never feeds back. DEAF (a2v cross-attention off), MUTE (v2a off) and PROBE
 * (STG on block 29, the vendor's default) are interventions on the model;
 * UNPROMPTED (empty text) and NEGATIVE (the bound negative as the prompt)
 * change its input, and sit outside the cfg-1 use the distilled model was
 * trained for. On the i2v lane DEAF means deaf to the soundtrack the model is
 * INVENTING (node 1019 starts it empty); only the a2v lane hears the song.
 *
 * NOT A SHOT LANE, like every Lab package: none of these ids is in
 * `LTX_PACKAGE_IDS`, the shot resolver, `CANDIDATE_RECIPES` or
 * `ACCEPTED_LTX_PACKAGE_IDS` (tests/lab-package-not-shot-selectable.test.mjs).
 * The three registries a Lab package needs are the catalog (`sovereign`,
 * lib/comfy/workflow-catalog-manifest.ts), the Lab's mode registry
 * (lib/lab/lab-modes.ts) and the host scope (workflow-hosts.json, DGX Spark
 * only); `tests/lab-prism-packages.test.mjs` checks all three.
 *
 * All hashes were produced by `scripts/hash-workflow-package.mjs` and must never
 * be hand-edited:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-lab-prism-i2v-two-stage
 */

export const LTX25_LAB_PRISM_I2V_PACKAGE_ID = "ltx25-lab-prism-i2v-two-stage" as const;
export const LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID = "ltx25-lab-prism-i2v-two-stage-breaktest" as const;
export const LTX25_LAB_PRISM_A2V_PACKAGE_ID = "ltx25-lab-prism-a2v" as const;
export const LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID = "ltx25-lab-prism-a2v-breaktest" as const;

export const LTX25_LAB_PRISM_I2V_SOURCE_SHA256 =
  "4907ff40dfe393d62df216b1a7ff858d3a7186bfd15be6bde1eb0f7f5373dfb1";
export const LTX25_LAB_PRISM_I2V_SOURCE_GRAPH_SHA256 =
  "332ebb00f728089e3a922f60b13f677c5540d33ae8c398b5b089e55b38c66636";
export const LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_SHA256 =
  "e27ebde0ee8a60cfe781cdc289c484e62eca966d2c51953cf48bd431fca3308a";
export const LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_GRAPH_SHA256 =
  "c3d81ddff8ba2afd7441c50792da477cce0b64a55a337abb145e6d2ad417b56c";
export const LTX25_LAB_PRISM_A2V_SOURCE_SHA256 =
  "52d9b7f3b831983c60e757d8f8d3ac215ddaf39ad3667d6d40a02a03a4904667";
export const LTX25_LAB_PRISM_A2V_SOURCE_GRAPH_SHA256 =
  "7382721e10e436070fc51c9ec419fedc5a6b01185ee882703f34c6c2618f4d4e";
export const LTX25_LAB_PRISM_A2V_BREAKTEST_SOURCE_SHA256 =
  "61cdc11333accd02b0e75416e1713cfac2aa477b1768b71aeb9ec0e07e04e540";
export const LTX25_LAB_PRISM_A2V_BREAKTEST_SOURCE_GRAPH_SHA256 =
  "f10799270343f98859ff44c920d31557168ec2699418c4ed7f380ff04627215b";

export const LTX25_LAB_PRISM_T2V_PACKAGE_ID = "ltx25-lab-prism-t2v-two-stage" as const;
export const LTX25_LAB_PRISM_T2V_SOURCE_SHA256 =
  "b29c86415a3cd2232273dc00e79c3004b37ccac5ddbae5393004dd3be16608cb";
export const LTX25_LAB_PRISM_T2V_SOURCE_GRAPH_SHA256 =
  "48b5ee2635d846b6e471bc8feb24a6ee94fb4bf75d5edd8fc00b8fd107c76b0a";
export const LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID = "ltx25-lab-prism-t2v-two-stage-breaktest" as const;
export const LTX25_LAB_PRISM_T2V_BREAKTEST_SOURCE_SHA256 =
  "76bb33a89ef34b4f8a0ba69bea74654a98e43ee44ab5e3e8c015e8520c831e99";
export const LTX25_LAB_PRISM_T2V_BREAKTEST_SOURCE_GRAPH_SHA256 =
  "4144e2f595fa95f5c6ba738a585ba8898cfdbcac6a3f4e800c9d8c0313bc0e11";
export const LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID = "ltx25-lab-prism-t2v-two-stage-adapter" as const;
export const LTX25_LAB_PRISM_T2V_ADAPTER_SOURCE_SHA256 =
  "9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e";
export const LTX25_LAB_PRISM_T2V_ADAPTER_SOURCE_GRAPH_SHA256 =
  "79c5d0f7714c2da6340cd3f40a334f29556f819ef1b05b9efc1f8978d8c4842e";
export const LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID = "ltx25-lab-prism-t2v-two-stage-adapter-breaktest" as const;
export const LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_SOURCE_SHA256 =
  "319f15b2109f6fdd5a886d8503d8f3cb9512984855d16ac96bf5ebc38fcf5cff";
export const LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_SOURCE_GRAPH_SHA256 =
  "ea925bcc2404140ccd304841b723ce96d1dd9ba9402e7e5a9de71208959cca5d";

/** The arms, in cockpit-taps' order, with the slot and the switch node that selects each. */
export interface LabPrismArm {
  readonly arm: "deaf" | "mute" | "unprompted" | "negative" | "probe";
  readonly slotId: string;
  readonly label: string;
  /** "intervention" changes the model; "counterfactual-input" changes what it is given. */
  readonly kind: "intervention" | "counterfactual-input";
  readonly meaning: string;
  /** The PrimitiveInt whose value is the switch (the slot path is its `value`). */
  readonly switchNodeId: string;
}

export const LAB_PRISM_ARMS: readonly LabPrismArm[] = Object.freeze([
  Object.freeze({ arm: "deaf" as const, slotId: "prismArmDeaf", label: "Prism arm: DEAF", kind: "intervention" as const, meaning: "a2v cross-attention off: the picture cannot hear the audio stream", switchNodeId: "1210" }),
  Object.freeze({ arm: "mute" as const, slotId: "prismArmMute", label: "Prism arm: MUTE", kind: "intervention" as const, meaning: "v2a cross-attention off: the sound cannot see the picture", switchNodeId: "1211" }),
  Object.freeze({ arm: "unprompted" as const, slotId: "prismArmUnprompted", label: "Prism arm: UNPROMPTED", kind: "counterfactual-input" as const, meaning: "the empty-text conditioning in place of the prompt", switchNodeId: "1212" }),
  Object.freeze({ arm: "negative" as const, slotId: "prismArmNegative", label: "Prism arm: NEGATIVE as prompt", kind: "counterfactual-input" as const, meaning: "the bound negative used as the prompt", switchNodeId: "1213" }),
  Object.freeze({ arm: "probe" as const, slotId: "prismArmProbe", label: "Prism arm: PROBE (STG block 29)", kind: "intervention" as const, meaning: "the self-attention of block 29 degraded to a value passthrough (the vendor's STG)", switchNodeId: "1214" }),
]);

export const LAB_PRISM_ARM_SLOT_IDS: readonly string[] = Object.freeze(LAB_PRISM_ARMS.map((arm) => arm.slotId));

const ARM_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze(LAB_PRISM_ARMS.map((arm) => Object.freeze({
  id: arm.slotId,
  label: arm.label,
  path: Object.freeze([arm.switchNodeId, "inputs", "value"]),
  valueKind: "integer" as const,
  description: `PrimitiveInt#${arm.switchNodeId}, 0 off and 1 on, turned into the BOOLEAN of the same arm on BOTH CockpitObservingGuiders (1022, 1110) by ComfyMathExpression. On: every step also runs ${arm.meaning}, once, on the real x, recorded and never fed back (a one-step ${arm.kind === "intervention" ? "intervention" : "counterfactual input"}). The real prediction is computed first, alone, and returned unchanged; the parity gate, not this sentence, says whether the take is its twin.`,
})));

const observedClip = (base: WorkflowDeclaredArtifact, lane: string): WorkflowDeclaredArtifact => Object.freeze({
  ...base,
  description: `${base.description} Observed by cockpit-taps: both stages' guiders are CockpitObservingGuider (${lane}), every step's real prediction, x0 and x, and each selected arm's one-step prediction are written as tensor files the Run's receipt hashes (measurements:cockpit-taps:v1). Not observational until this lane's own parity gate passes (scripts/lab-prism-parity.py --lane).`,
});

export const LTX25_LAB_PRISM_I2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_LAB_I2V_DECLARED_SLOTS,
  ...ARM_SLOTS,
]);

export const LTX25_LAB_PRISM_A2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...LTX25_A2V_DECLARED_SLOTS,
  ...ARM_SLOTS,
]);

export const LTX25_LAB_PRISM_I2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze(
  LTX25_LAB_I2V_DECLARED_ARTIFACTS.map((artifact) =>
    artifact.direction === "output" ? observedClip(artifact, "the house i2v two-stage Lab fork") : artifact),
);

const breakTestClip = (base: WorkflowDeclaredArtifact): WorkflowDeclaredArtifact => Object.freeze({
  ...base,
  description: `${base.description} THE BREAK-TEST: both guiders compute the real prediction in ONE forward together with the NEGATIVE-as-prompt arm (real_pass "batched-with-first-text-arm (break-test)"), the mistake cockpit-taps exists to never make. This take must NOT decode to its untapped twin's pixels; if it does, the parity gate cannot see batching and proves nothing.`,
});

export const LTX25_LAB_PRISM_I2V_BREAKTEST_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze(
  LTX25_LAB_I2V_DECLARED_ARTIFACTS.map((artifact) => (artifact.direction === "output" ? breakTestClip(artifact) : artifact)),
);

export const LTX25_LAB_PRISM_A2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze(
  LTX25_A2V_DECLARED_ARTIFACTS.map((artifact) =>
    artifact.direction === "output" ? observedClip(artifact, "the audio-to-video lane, the song held fixed") : artifact),
);

export const LTX25_LAB_PRISM_A2V_BREAKTEST_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze(
  LTX25_A2V_DECLARED_ARTIFACTS.map((artifact) => (artifact.direction === "output" ? breakTestClip(artifact) : artifact)),
);

const PRISM_LABEL = (parentPackageId: string, breakTest: boolean): string =>
  `Repository-pinned API Fork of ${parentPackageId} for the R&D Lab's Counterfactual Prism, derived by scripts/derive-lab-prism-templates.mjs: CFGGuider 1022 and 1110 replaced by cockpit-taps' CockpitObservingGuider (same model, positive, negative, cfg 1), each wrapped in a CockpitLatentTap, five arm switches (PrimitiveInt -> ComfyMathExpression BOOL) as Declared Slots, an empty-text LTXVConditioning for UNPROMPTED, and a CockpitTapManifest after stage 2${breakTest ? "; BREAK-TEST: real_pass batched with the NEGATIVE arm, which is on" : ""}. Needs the cockpit-taps node pack (comfy-nodes/cockpit-taps) loaded in ComfyUI.`;

export const LTX25_LAB_PRISM_PACKAGES: readonly Ltx25LabPackage[] = Object.freeze([
  Object.freeze({
    packageId: LTX25_LAB_PRISM_T2V_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_PACKAGE_ID,
    displayName: "R&D Lab · Prism · LTX 2.5 text to video (Spark)",
    relativePath: "ltx25-lab-prism-t2v-two-stage.json",
    sourceSha256: LTX25_LAB_PRISM_T2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_T2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: Object.freeze([...LTX25_LAB_T2V_DECLARED_SLOTS, ...ARM_SLOTS]),
    declaredArtifacts: Object.freeze(LTX25_LAB_T2V_DECLARED_ARTIFACTS.map(artifact => artifact.direction === "output" ? observedClip(artifact, "text to video") : artifact)),
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-lab-t2v-two-stage", false),
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_PACKAGE_ID,
    displayName: "R&D Lab · Prism break-test · LTX 2.5 text to video (Spark)",
    relativePath: "ltx25-lab-prism-t2v-two-stage-breaktest.json",
    sourceSha256: LTX25_LAB_PRISM_T2V_BREAKTEST_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_T2V_BREAKTEST_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: Object.freeze([...LTX25_LAB_T2V_DECLARED_SLOTS, ...ARM_SLOTS]),
    declaredArtifacts: Object.freeze(LTX25_LAB_T2V_DECLARED_ARTIFACTS.map(artifact => artifact.direction === "output" ? breakTestClip(artifact) : artifact)),
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-lab-t2v-two-stage", true),
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
    displayName: "R&D Lab · Prism · LTX 2.5 text to video with adapter (Spark)",
    relativePath: "ltx25-lab-prism-t2v-two-stage-adapter.json",
    sourceSha256: LTX25_LAB_PRISM_T2V_ADAPTER_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_T2V_ADAPTER_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: Object.freeze([...LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS, ...ARM_SLOTS]),
    declaredArtifacts: Object.freeze(LTX25_LAB_T2V_DECLARED_ARTIFACTS.map(artifact => artifact.direction === "output" ? observedClip(artifact, "text to video with a registered adapter") : artifact)),
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-lab-t2v-two-stage-adapter", false),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID,
    parentPackageId: LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
    displayName: "R&D Lab · Prism break-test · LTX 2.5 text to video with adapter (Spark)",
    relativePath: "ltx25-lab-prism-t2v-two-stage-adapter-breaktest.json",
    sourceSha256: LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: Object.freeze([...LTX25_LAB_T2V_ADAPTER_DECLARED_SLOTS, ...ARM_SLOTS]),
    declaredArtifacts: Object.freeze(LTX25_LAB_T2V_DECLARED_ARTIFACTS.map(artifact => artifact.direction === "output" ? breakTestClip(artifact) : artifact)),
    precision: "int8" as const,
    textToVideo: true,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-lab-t2v-two-stage-adapter", true),
    adapterSlots: LTX25_LAB_ADAPTER_SLOTS,
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_I2V_PACKAGE_ID,
    parentPackageId: LTX25_LAB_I2V_PACKAGE_ID,
    displayName: "R&D Lab · Prism · LTX 2.5 image to video, two-stage INT8, observed (Spark)",
    relativePath: `${LTX25_LAB_PRISM_I2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_PRISM_I2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_I2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_PRISM_I2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_PRISM_I2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL(LTX25_LAB_I2V_PACKAGE_ID, false),
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID,
    parentPackageId: LTX25_LAB_I2V_PACKAGE_ID,
    displayName: "R&D Lab · Prism break-test · the real pass batched on purpose (Spark)",
    relativePath: `${LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_PRISM_I2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_PRISM_I2V_BREAKTEST_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL(LTX25_LAB_I2V_PACKAGE_ID, true),
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_A2V_PACKAGE_ID,
    parentPackageId: "ltx25-a2v",
    displayName: "R&D Lab · Prism · LTX 2.5 audio to video, observed (Spark)",
    relativePath: `${LTX25_LAB_PRISM_A2V_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_PRISM_A2V_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_A2V_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_PRISM_A2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_PRISM_A2V_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-a2v", false),
  }),
  Object.freeze({
    packageId: LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID,
    parentPackageId: "ltx25-a2v",
    displayName: "R&D Lab · Prism break-test · audio to video, the real pass batched on purpose (Spark)",
    relativePath: `${LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID}.json`,
    sourceSha256: LTX25_LAB_PRISM_A2V_BREAKTEST_SOURCE_SHA256,
    sourceGraphSha256: LTX25_LAB_PRISM_A2V_BREAKTEST_SOURCE_GRAPH_SHA256,
    modelManifest: LTX25_A2V_MODEL_MANIFEST,
    declaredSlots: LTX25_LAB_PRISM_A2V_DECLARED_SLOTS,
    declaredArtifacts: LTX25_LAB_PRISM_A2V_BREAKTEST_DECLARED_ARTIFACTS,
    precision: "int8" as const,
    textToVideo: false,
    transformer: "distilled" as const,
    provenanceLabel: PRISM_LABEL("ltx25-a2v", true),
  }),
]);

export const LTX25_LAB_PRISM_PACKAGE_IDS: readonly string[] = Object.freeze(LTX25_LAB_PRISM_PACKAGES.map((entry) => entry.packageId));

export function isLabPrismPackageId(value: unknown): boolean {
  // The attention sidecar delegates the frozen parent tap manifest, but has no inherited parity gate.
  return typeof value === "string" && (LTX25_LAB_PRISM_PACKAGE_IDS.includes(value) || isLabAttentionPackageId(value));
}

/**
 * EACH PRISM'S OWN PARITY GATE: the lane `scripts/lab-prism-parity.py --lane`
 * runs for it, the untapped twin it must decode to, and the break-test that
 * must not. The observed package and its break-test belong to the same lane.
 * A verdict certifies the packages it names, and no other.
 */
export interface LabPrismGate {
  readonly lane: "i2v" | "a2v" | "t2v" | "t2v-adapter";
  readonly twin: string;
  readonly prism: string;
  readonly breakTest: string;
  /**
   * Whether the take's clip carries the SAMPLER's audio: true when CreateVideo's
   * audio is LTXVAudioVAEDecode of LTXVSeparateAVLatent's audio output (the i2v
   * fork, which invents its soundtrack); false when it is the input song passed
   * straight through (LoadAudio, TrimAudioDuration, CreateVideo: the a2v lane,
   * where the sampled audio latent is pinned by SetLatentNoiseMask and decoded
   * by no node). Only when it is true can the gate's audio digest see anything
   * the taps do to the audio stream; when it is false the digest compares the
   * song with itself, so the gate makes no audio claim and no receipt's audio
   * taps are covered by any verdict. Read off the graphs, not assumed:
   * tests/lab-prism-packages.test.mjs traces it by link in all three of each
   * gate's templates, and tests/lab-prism-parity-harness.test.mjs holds the
   * harness's LANES equal to this.
   */
  readonly clipAudioFromSampler: boolean;
}

export const LAB_PRISM_GATES: readonly LabPrismGate[] = Object.freeze([
  Object.freeze({ lane: "i2v" as const, twin: LTX25_LAB_I2V_PACKAGE_ID, prism: LTX25_LAB_PRISM_I2V_PACKAGE_ID, breakTest: LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, clipAudioFromSampler: true }),
  Object.freeze({ lane: "a2v" as const, twin: "ltx25-a2v", prism: LTX25_LAB_PRISM_A2V_PACKAGE_ID, breakTest: LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID, clipAudioFromSampler: false }),
  Object.freeze({ lane: "t2v" as const, twin: LTX25_LAB_T2V_PACKAGE_ID, prism: LTX25_LAB_PRISM_T2V_PACKAGE_ID, breakTest: LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID, clipAudioFromSampler: true }),
  Object.freeze({ lane: "t2v-adapter" as const, twin: LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, prism: LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID, breakTest: LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID, clipAudioFromSampler: true }),
]);

/** The gate a prism package (observed or break-test) belongs to, or null. */
export function labPrismGateFor(packageId: string): LabPrismGate | null {
  return LAB_PRISM_GATES.find((gate) => gate.prism === packageId || gate.breakTest === packageId) ?? null;
}
