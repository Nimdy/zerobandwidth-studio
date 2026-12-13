import type { WorkflowDeclaredArtifact, WorkflowDeclaredSlot } from "./workflow-catalog-types";
import {
  FLUX2_KLEIN_4B_DECLARED_SLOTS,
  FLUX2_KLEIN_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
} from "./flux2-klein-4b";

/**
 * FLUX.2 [klein] 4B multi-reference edit, distilled and base, one and two
 * images (#165): the still arm of the klein comparison. Written from the
 * official ComfyUI templates `image_flux2_klein_image_edit_4b_distilled` and
 * `image_flux2_klein_image_edit_4b_base` with their own settings: each image is
 * scaled to one megapixel, VAE-encoded and chained onto both the positive and
 * the negative conditioning with `ReferenceLatent`, Image 1 first. The output
 * raster is bound, not read from Image 1, so a still keeps the Shot's canvas.
 *
 * The slot ids and input roles are the Qwen project-keyframe fork's
 * (referenceImage / source-image, secondReferenceImage / second-source-image),
 * so an accepted still direction binds the same instruction and the same
 * ordered image bytes on either family; only the package differs. No text
 * lives in any graph. Node ids 70-72 match the text-to-image graphs, so the
 * model manifests are those graphs' manifests.
 *
 * DGX Spark only while the comparison runs; host-scoped for Doctor.
 */

export const FLUX2_KLEIN_EDIT_UPSTREAM_REVISION = "04f33569dad7a1d277429bda9f35209dfa4d91cf";
export const FLUX2_KLEIN_EDIT_UPSTREAM_URL =
  `https://github.com/Comfy-Org/workflow_templates/blob/${FLUX2_KLEIN_EDIT_UPSTREAM_REVISION}/templates/image_flux2_klein_image_edit_4b_distilled.json`;

export const FLUX2_KLEIN_4B_EDIT_PACKAGE_ID = "flux2-klein-4b-edit";
export const FLUX2_KLEIN_4B_EDIT_SOURCE_SHA256 =
  "28fd1d70c0f5f561012026ed357954c04239c56e774f0cf6b728903617a73503";
export const FLUX2_KLEIN_4B_EDIT_PACKAGE_REVISION = `${FLUX2_KLEIN_4B_EDIT_PACKAGE_ID}@sha256:${FLUX2_KLEIN_4B_EDIT_SOURCE_SHA256}`;

export const FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID = "flux2-klein-4b-edit-two-reference";
export const FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256 =
  "6f3b35e4dd131b067bb6caf0848a256fbc6f158816eb6569e13e164531274d58";
export const FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256}`;

/*
 * THREE references (2026-09-19). Added because the two-image ceiling was OURS,
 * not the model's: a raw-ComfyUI run of exactly this graph -- the vendor
 * two-reference workflow plus the same five nodes the vendor uses for each
 * reference -- carried a location plate AND two characters and beat the
 * two-reference pipeline on both faces (.804/.772 against .699/.598,
 * MEASURED_REFERENCE 8o). It cost 150-260s with 31 GB free on the Spark.
 *
 * A separate graph per image count is not duplication for its own sake: a
 * ComfyUI graph is static, so a graph wired for three ReferenceLatent pairs
 * cannot accept two, and the parity system requires every submission to hash
 * back to one pinned template with only its Declared Slots substituted.
 */
export const FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID = "flux2-klein-4b-edit-three-reference";
export const FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256 =
  "9ba12b57b2d8981d681cf892ebb8bc9db51a458fdb445307a6470b68f8c5de9a";
export const FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256}`;

export const FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID = "flux2-klein-base-4b-edit-three-reference";
export const FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256 =
  "b163829d54438fb86cd4c3dc3ce45a3173b2cb4fc774a48ad1eac2cbfb9f54a3";
export const FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_SOURCE_SHA256}`;

export const FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID = "flux2-klein-base-4b-edit";
export const FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256 =
  "aa1c16b97976feb30dbe0e67884a511fd332417bedf908050b62aa9577da95f9";
export const FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_SHA256}`;
/**
 * The pinned graph's structural identity (`stableJsonSha256` of the parsed
 * template), which a managed character view's candidate records beside the
 * raw bytes' hash (2026-09-28, the Spark's klein views). Held equal to the
 * catalog's own reading by tests/managed-reference-swimlanes.test.mjs.
 */
export const FLUX2_KLEIN_BASE_4B_EDIT_SOURCE_GRAPH_SHA256 =
  "cd2ff34f67307573d40cbd7a75608a8dcec5b90c28ef4cc8b71c23460622c287";

export const FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID = "flux2-klein-base-4b-edit-two-reference";
export const FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256 =
  "f469b8e31e4490a55f991c5ecf9928afa89557c13a973625be23a83ad800c000";
export const FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_SOURCE_SHA256}`;

/*
 * THE CARD REVISIONS OF THE BASE EDIT GRAPHS (2026-09-26): the model card's
 * sampler (50 steps, CFG 4, as `flux2-klein-base-4b-card`) AND the reference
 * resample the vendor's diffusers pipeline uses.
 *
 * Every graph above scales each reference to one megapixel with
 * `nearest-exact`, which is Comfy-Org's template value: a point sample with no
 * antialiasing. A 1216x1632 character source is decimated to about 0.71 of its
 * width by dropping pixels, which aliases lace and fine texture, and a 1024x576
 * place image is ENLARGED by duplicating them. The diffusers
 * `Flux2KleinPipeline` resizes with PIL LANCZOS. These graphs are byte-derived
 * from the pinned base edit graphs with nodes 82/92/102 set to `lanczos` and
 * nothing else about the references changed: still one megapixel, still
 * `resolution_steps` 1, so the conditioning stays inside what the model
 * expects and only the filter differs. (The pipeline also never ENLARGES a
 * reference under one megapixel; `ImageScaleToTotalPixels` always rescales, so
 * that half is not reproduced here.)
 *
 * The Cockpit never pre-resizes a reference: that would rewrite accepted input
 * bytes. The graph does it, from the hash-bound bytes, on every run.
 *
 * Same node ids, same slot ids, same input roles and the same weights as the
 * pinned base edit graphs, so the slot tables, artifacts and manifest are
 * theirs. Selected only by the `flux2-klein-base-card` still engine.
 */
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID = "flux2-klein-base-4b-card-edit";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_SOURCE_SHA256 =
  "1565d7b029789faa0eb86e9deb342d563558329f040834c7c09c4c4ef50dd226";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_CARD_EDIT_SOURCE_SHA256}`;

export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID = "flux2-klein-base-4b-card-edit-two-reference";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_SOURCE_SHA256 =
  "173fc1b731b29861bbc43a9a50444ee869fcea4eb2c848c9ca95cf756e832f9c";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_SOURCE_SHA256}`;

export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID = "flux2-klein-base-4b-card-edit-three-reference";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_SOURCE_SHA256 =
  "2ce491508224ca7497dbdbdd52d1ae6c9fe373ada1c431109a843ba71dc6574d";
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_REVISION = `${FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID}@sha256:${FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_SOURCE_SHA256}`;

export const FLUX2_KLEIN_4B_EDIT_MODEL_MANIFEST = FLUX2_KLEIN_4B_MODEL_MANIFEST;
export const FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST = FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST;
export const FLUX2_KLEIN_BASE_4B_CARD_EDIT_MODEL_MANIFEST = FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST;

const REFERENCE_IMAGE_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: "referenceImage",
  label: "Image 1",
  path: Object.freeze(["81", "inputs", "image"]),
  valueKind: "text" as const,
  description: "Exact ComfyUI input filename for the hash-bound Image 1 of the accepted still direction.",
});

const SECOND_REFERENCE_IMAGE_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: "secondReferenceImage",
  label: "Image 2",
  path: Object.freeze(["91", "inputs", "image"]),
  valueKind: "text" as const,
  description: "Exact ComfyUI input filename for the hash-bound Image 2 of the accepted still direction.",
});

export const FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  REFERENCE_IMAGE_SLOT,
  ...FLUX2_KLEIN_4B_DECLARED_SLOTS,
]);

export const FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...FLUX2_KLEIN_4B_EDIT_DECLARED_SLOTS,
  SECOND_REFERENCE_IMAGE_SLOT,
]);

const THIRD_REFERENCE_IMAGE_SLOT: WorkflowDeclaredSlot = Object.freeze({
  id: "thirdReferenceImage",
  label: "Image 3",
  path: Object.freeze(["101", "inputs", "image"]),
  valueKind: "text" as const,
  description: "Exact ComfyUI input filename for the hash-bound Image 3 of the accepted still direction.",
});

export const FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
  ...FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_SLOTS,
  THIRD_REFERENCE_IMAGE_SLOT,
]);

const SOURCE_IMAGE = Object.freeze({
  id: "source-image",
  direction: "input" as const,
  mediaKind: "image",
  cardinality: "one" as const,
  slotId: "referenceImage",
  description: "Hash-bound Image 1, conditioned onto the prompt with ReferenceLatent.",
});

const GENERATED_IMAGE = Object.freeze({
  id: "generated-image",
  direction: "output" as const,
  mediaKind: "image",
  cardinality: "one" as const,
  description: "One generated still emitted by the workflow.",
});

export const FLUX2_KLEIN_4B_EDIT_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  SOURCE_IMAGE,
  GENERATED_IMAGE,
]);

const SECOND_SOURCE_IMAGE = Object.freeze({
  id: "second-source-image",
  direction: "input" as const,
  mediaKind: "image",
  cardinality: "one" as const,
  slotId: "secondReferenceImage",
  description: "Hash-bound Image 2, conditioned after Image 1 with ReferenceLatent.",
});

export const FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  SOURCE_IMAGE,
  SECOND_SOURCE_IMAGE,
  Object.freeze({
    id: "third-source-image",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "thirdReferenceImage",
    description: "Hash-bound Image 3, conditioned after Image 2 with ReferenceLatent.",
  }),
  GENERATED_IMAGE,
]);

export const FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] = Object.freeze([
  SOURCE_IMAGE,
  Object.freeze({
    id: "second-source-image",
    direction: "input" as const,
    mediaKind: "image",
    cardinality: "one" as const,
    slotId: "secondReferenceImage",
    description: "Hash-bound Image 2, conditioned after Image 1 with ReferenceLatent.",
  }),
  GENERATED_IMAGE,
]);
