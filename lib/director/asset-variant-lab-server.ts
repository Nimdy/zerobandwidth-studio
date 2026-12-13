import "server-only";
import { randomInt } from "node:crypto";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { labModeOffers, type LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { parseLabRunRequest } from "@/lib/lab/lab-run-contract";
import { admitLabRuns } from "@/lib/lab/lab-run-server";
import { readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import { storeLabImageFromRef } from "@/lib/lab/lab-inputs-server";
import { recordLabInputOrigin } from "@/lib/lab/lab-input-origins-store";
import { LAB_MAX_SEED } from "@/lib/lab/lab-modes";
import { labHouseImageToVideoRequest, type LabHouseVideoRequest } from "@/lib/lab/lab-house-video-request";
import type { LabMasterEncode } from "@/lib/lab/lab-video-presets";
import { createCharacter, getCharacter, replaceManagedCharacterReference, selectCharacterSourceArtifact, updateCharacter } from "@/lib/projects/character-store";
import { labCharacterReferenceOffers, storeLabCharacterReference } from "@/lib/projects/character-lab-picture-server";
import { readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { resolveCharacterSource } from "@/lib/projects/character-source";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { refusalText } from "@/lib/server/refusal-text";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { currentEncodeProfile } from "@/lib/system/hardware/encode-profile";
import type { Character, CharacterCastFormV1, CharacterDerivedFromV1, ComfyRef } from "@/lib/projects/types";
import type { DirectorAssetVariantLane } from "./asset-development-types";

/**
 * THE LANES A CAST VARIANT IS DRAWN AND BROUGHT TO LIFE IN, AS THEY ALREADY EXIST (2026-11-16).
 *
 * A drawn Bandwidth is an IMAGE EDIT of her own approved picture: the Lab's FLUX.2 klein base engine with one input,
 * `flux2-klein-base-4b-edit`, the package the Spark's managed Canvas views already draw with. Her clip is the Lab's
 * Image → Video at House: the production two-stage LTX lane, exactly the request the Lab page and Train's starter pack
 * send (`labHouseImageToVideoRequest`). Both are admitted by the Lab's one admission saga (`admitLabRuns`): the host
 * declaration, the pinned revision, the guarded worker and the residency guardian, in queue order. Nothing here submits
 * to ComfyUI, picks a different engine when one is missing, or changes a word the artist was shown.
 *
 * The library hands the Lab her picture (`storeLabCharacterReference`, the Canvas side's own route owner); the Lab
 * never reads the library. A picked candidate becomes her Canvas source the way a casting pick does
 * (`casting-official-server.ts`): its exact bytes copied into her inventory as the FRONT and selected as the Source
 * Artifact.
 */

/** The image-edit engine and its one-picture package. */
export const CAST_VARIANT_STILL_ENGINE = "flux2-klein-base";
export const CAST_VARIANT_STILL_PACKAGE = "flux2-klein-base-4b-edit";

export function castVariantOffers(): readonly LabModeOffer[] {
  return labModeOffers(currentRuntimePolicy().id);
}

/** The still lane on this machine, in plain words when it is not offered. */
export function castVariantStillLane(offers: readonly LabModeOffer[]): DirectorAssetVariantLane & { readonly revisionId: string | null } {
  const engine = offers.find((offer) => offer.mode === "image")?.engines.find((entry) => entry.id === CAST_VARIANT_STILL_ENGINE) ?? null;
  const target = engine?.packages[1] ?? null;
  if (!engine || !engine.offeredHere || !target || target.packageId !== CAST_VARIANT_STILL_PACKAGE) {
    return { offered: false, label: "FLUX.2 klein base image edit", packageId: null, revisionId: null,
      refusal: `This machine has no image-edit lane that can draw her from her own pictures${engine?.refusal ? `: ${engine.refusal}` : "."} Nothing was substituted.` };
  }
  return { offered: true, label: engine.label, packageId: target.packageId, revisionId: target.revisionId, refusal: null };
}

/** The clip lane on this machine: what the Lab's House Image → Video request would send, or why it cannot. */
export function castVariantClipRequest(offers: readonly LabModeOffer[], masterEncode: LabMasterEncode, start: { readonly sha256: string; readonly width: number; readonly height: number }, prompt: string, seed: number):
  { readonly refusal: string } | { readonly request: LabHouseVideoRequest; readonly label: string } {
  const offer = offers.find((entry) => entry.mode === "i2v") ?? null;
  if (!offer) return { refusal: "This machine offers no Image → Video lane, so she can only be seen in stills here." };
  const built = labHouseImageToVideoRequest({ offer, masterEncode, start, end: null, prompt, seed });
  if ("refusal" in built) return { refusal: `${built.refusal} She can only be seen in stills here.` };
  const engine = offer.engines.find((entry) => entry.packages.some((target) => target?.packageId === built.request.packageId)) ?? null;
  if (engine && !engine.offeredHere) return { refusal: `${engine.refusal ?? `${engine.label} is not offered on this machine.`} She can only be seen in stills here.` };
  return { request: built.request, label: engine?.label ?? built.request.packageId };
}

export function castVariantClipLane(offers: readonly LabModeOffer[], masterEncode: LabMasterEncode): DirectorAssetVariantLane {
  const probe = castVariantClipRequest(offers, masterEncode, { sha256: "0".repeat(64), width: 1216, height: 1632 }, "probe", 1);
  return "refusal" in probe ? { offered: false, label: "LTX 2.5 Image → Video", packageId: null, refusal: probe.refusal }
    : { offered: true, label: probe.label, packageId: probe.request.packageId, refusal: null };
}

export function castVariantMasterEncode(): LabMasterEncode {
  return currentEncodeProfile().masterClip;
}

export function castVariantSeed(): number {
  return randomInt(0, LAB_MAX_SEED);
}

/** Admit one Lab Run through the Lab's own admission saga; its curation tags reach the take's row only. */
export async function castVariantAdmit(request: unknown, tags: readonly string[]): Promise<{ readonly runId: string; readonly seed: number }> {
  const runs = await admitLabRuns(parseLabRunRequest(request), {}, {}, { tags });
  if (runs.length !== 1) throw new PlanningError("One Lab Run was expected.", 409);
  return { runId: runs[0].runId, seed: runs[0].seed };
}

export function castVariantRun(runId: string): LabRunListing | null {
  return readLabRun(runId);
}

/** Her approved picture, copied into the Lab's input store by its own digest (refused when its bytes changed). */
export async function castVariantStageReference(characterId: string, view: string, expectedSha256: string) {
  const { input } = await storeLabCharacterReference(characterId, view, { expectedSha256 });
  return { sha256: input.sha256, width: input.width ?? 0, height: input.height ?? 0 };
}

/** A finished candidate's own output, as a Lab input for its clip, with its origin recorded as "use as input" does. */
export async function castVariantStageOutput(run: LabRunListing) {
  if (run.status !== "succeeded" || !run.output) throw new PlanningError("That candidate has no finished picture yet.", 409);
  const input = await storeLabImageFromRef(run.output.ref, { sha256: run.output.sha256 });
  recordLabInputOrigin(input.sha256, { kind: "take-output", runId: run.runId, takeSha256: run.output.sha256 });
  return { sha256: input.sha256, width: input.width ?? 0, height: input.height ?? 0 };
}

export async function castVariantReferenceOffers(character: Character) {
  return labCharacterReferenceOffers(character);
}

/**
 * The picked candidate as a NEW official Canvas character: its exact bytes copied into her inventory as the front and
 * selected as her Source Artifact, her form recorded, and whom she was drawn from kept as provenance. The source
 * character is never written. Throws naming the record it created when a later step fails; nothing is deleted.
 */
export async function createCastVariantCharacter(input: {
  readonly name: string;
  readonly castForm: CharacterCastFormV1;
  readonly derivedFrom: CharacterDerivedFromV1;
  readonly output: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number };
}): Promise<{ readonly officialId: string }> {
  const exact = await readExactLocalArtifactBytes(input.output.ref, { sha256: input.output.sha256, byteLength: input.output.byteLength });
  const character = await createCharacter({ name: input.name, description: "", derivedFrom: input.derivedFrom });
  try {
    const ref = await saveOutputFile(`character-library/${character.id}`, `variant-front-${Date.now()}.png`, exact.bytes);
    if (!await replaceManagedCharacterReference(character.id, { view: "front", ref, expectedCurrent: null })) throw new PlanningError("The new character vanished before its picture was attached.", 409);
    if (!await selectCharacterSourceArtifact(character.id, { view: "front", expectedRef: ref, expectedSourceSha256: null })) throw new PlanningError("The new character vanished before its source was selected.", 409);
    await updateCharacter(character.id, { castForm: input.castForm });
    const source = resolveCharacterSource(await getCharacter(character.id));
    if (source.status !== "selected" || source.artifact.artifactSha256 !== input.output.sha256) throw new PlanningError("The new character's source differs from the picked picture.", 409);
  } catch (error) {
    /* The words reach the conversation: a typed refusal keeps its own, anything else is logged (P0 #18). */
    const reason = refusalText(error, "Making her official stopped.", "Making a cast variant official failed");
    throw new PlanningError(`${reason} Canvas record ${character.id} is preserved; nothing was deleted.`, 409);
  }
  return { officialId: character.id };
}
