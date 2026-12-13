import "server-only";

import path from "node:path";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { wordsStillPackageOn } from "@/lib/comfy/words-still-package";
import { LAB_MAX_SEED } from "@/lib/lab/lab-modes";
import { labModeOffers, type LabModeOffer } from "@/lib/lab/lab-package-bindings";
import { parseLabRunRequest } from "@/lib/lab/lab-run-contract";
import { admitLabRuns } from "@/lib/lab/lab-run-server";
import { LAB_TAG_MAX, readLabRun, type LabRunListing } from "@/lib/lab/lab-store";
import { withLibrarySourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "@/lib/projects/local-artifact-identity";
import { getLocation, recordLocationPictureDraw, useLocationPictureDraw } from "@/lib/projects/location-store";
import { LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT, LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH } from "@/lib/projects/location-establishing-recipe";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { refusalText } from "@/lib/server/refusal-text";
import { randomSeed } from "@/lib/utils";
import type { Location, LocationPictureCandidate, LocationPicturesReading } from "./types";

/**
 * NEW MAIN PICTURES FOR A PLACE, CHOSEN BY THE ARTIST (owner, 2026-12-05, of a fjord drawn as an ocean beach: "we should have some
 * control on those generations"). The artist writes or changes the words, a few are drawn, and the one they choose becomes the place's
 * picture. A film place's picture came from its look's quick preview, drawn from one sentence; this is the way to replace it.
 *
 * Drawn on klein base's card revision where this machine offers it (the place views measured best on it, MEASURED_REFERENCE §8dt),
 * else on this machine's words package for places. Each picture is one Lab Run through the Lab's own admission, worker, guardian and
 * receipt. Choosing one copies its exact bytes under the location's folder, inside the library's fence, and changes nothing else.
 */
export class LocationPictureError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.name = "LocationPictureError"; this.status = status; }
}

export const LOCATION_PICTURE_PACKAGE = "flux2-klein-base-4b-card";
export const LOCATION_PICTURE_COUNT_MAX = 8;
const PROMPT_MAX = 1500;
const DRAWING = new Set(["admitting", "queued", "claimed", "running", "stopping"]);

export interface LocationPictureDependencies {
  getLocation: typeof getLocation;
  recordDraw: typeof recordLocationPictureDraw;
  use: typeof useLocationPictureDraw;
  fence<T>(locationId: string, label: string, action: () => Promise<T>): Promise<T>;
  offers(): readonly LabModeOffer[];
  wordsPackageId(): string;
  admitLab(request: unknown, tags: readonly string[]): Promise<{ readonly runId: string; readonly seed: number }>;
  labRun(runId: string): LabRunListing | null;
  identify: typeof identifyLocalArtifact;
  readExact: typeof readExactLocalArtifactBytes;
  saveOutput: typeof saveOutputFile;
  seed(): number;
  now(): Date;
}

const DEFAULTS: LocationPictureDependencies = {
  getLocation, recordDraw: recordLocationPictureDraw, use: useLocationPictureDraw, fence: withLibrarySourceMutationMaintenance,
  offers: () => labModeOffers(currentRuntimePolicy().id),
  wordsPackageId: () => wordsStillPackageOn(currentRuntimePolicy().id).packageId,
  admitLab: async (request, tags) => {
    const runs = await admitLabRuns(parseLabRunRequest(request), {}, {}, { tags });
    if (runs.length !== 1) throw new LocationPictureError("One Lab Run was expected.", 500);
    return { runId: runs[0].runId, seed: runs[0].seed };
  },
  labRun: readLabRun, identify: identifyLocalArtifact, readExact: readExactLocalArtifactBytes, saveOutput: saveOutputFile,
  seed: () => randomSeed() % (LAB_MAX_SEED + 1), now: () => new Date(),
};

/** What draws a place's picture here: the card revision where it is offered, else the machine's words package for places. */
function pictureLane(deps: LocationPictureDependencies): { readonly packageId: string; readonly revisionId: string; readonly label: string } | { readonly refusal: string; readonly label: string } {
  const engines = deps.offers().find((offer) => offer.mode === "image")?.engines ?? [];
  for (const packageId of [LOCATION_PICTURE_PACKAGE, deps.wordsPackageId()]) {
    for (const engine of engines) {
      const target = engine.packages.find((entry) => entry?.packageId === packageId);
      if (target && engine.offeredHere) return { packageId, revisionId: target.revisionId, label: engine.label };
    }
  }
  return { label: "Place pictures", refusal: "This machine cannot draw a place's picture. Nothing was substituted." };
}

function candidate(location: Location, draw: NonNullable<Location["pictureDraws"]>[number], run: LabRunListing | null): LocationPictureCandidate {
  const status = run && DRAWING.has(run.status) ? "drawing" : run?.status === "succeeded" && run.output && !run.purgedAt ? "drawn" : "failed";
  return { runId: draw.runId, prompt: draw.prompt, createdAt: draw.createdAt, status,
    error: status === "failed" ? run?.lastError ?? (run?.purgedAt ? "This picture was deleted in the Lab." : `The Lab Run ${run?.status ?? "ended"}.`) : null,
    output: status === "drawn" ? { ref: { ...run!.output!.ref }, sha256: run!.output!.sha256, byteLength: run!.output!.byteLength } : null,
    current: location.pictureDrawRunId === draw.runId };
}

/**
 * The location's new main pictures, newest first, and the words to start from: the words its main picture was drawn from when it
 * was drawn here, else the place's own description (owner, 2026-12-05: every picture they kept was drawn from their own longer words,
 * and the box went back to the short ones). The description is never changed: Film stills read it, and a picture's finish line is
 * not a place's words. Reads only.
 */
export async function readLocationPictures(locationId: string, overrides: Partial<LocationPictureDependencies> = {}): Promise<LocationPicturesReading | null> {
  const deps = { ...DEFAULTS, ...overrides };
  const location = await deps.getLocation(locationId);
  if (!location) return null;
  const lane = pictureLane(deps);
  const pictures = [...(location.pictureDraws ?? [])].reverse().flatMap((draw) => {
    const run = deps.labRun(draw.runId);
    return run?.trashedAt && location.pictureDrawRunId !== draw.runId ? [] : [candidate(location, draw, run)];
  });
  const kept = (location.pictureDraws ?? []).find((draw) => draw.runId === location.pictureDrawRunId)?.prompt;
  return { locationId, words: kept?.trim() ? kept : location.description, lane: "refusal" in lane ? { offered: false, label: lane.label, refusal: lane.refusal } : { offered: true, label: lane.label, refusal: null }, pictures };
}

/** POST `{ prompt, count }`: draws `count` (1 to 8) new main pictures from exactly these words, one Lab Run each. */
export async function drawLocationPictures(locationId: string, body: unknown, overrides: Partial<LocationPictureDependencies> = {}): Promise<LocationPicturesReading> {
  const deps = { ...DEFAULTS, ...overrides };
  const raw = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  const extra = raw ? Object.keys(raw).filter((key) => key !== "prompt" && key !== "count") : [];
  if (!raw || extra.length) throw new LocationPictureError(`Send { prompt, count }${extra.length ? `; it has no field for ${extra.join(", ")}` : ""}.`, 400);
  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (!prompt) throw new LocationPictureError("Say what the picture shows.", 400);
  if (prompt.length > PROMPT_MAX) throw new LocationPictureError(`Keep the words under ${PROMPT_MAX} characters.`, 400);
  const count = raw.count === undefined ? 4 : raw.count;
  if (!Number.isSafeInteger(count) || (count as number) < 1 || (count as number) > LOCATION_PICTURE_COUNT_MAX) throw new LocationPictureError(`count is a whole number from 1 to ${LOCATION_PICTURE_COUNT_MAX}.`, 400);
  const location = await deps.getLocation(locationId);
  if (!location) throw new LocationPictureError("Location not found.", 404);
  const lane = pictureLane(deps);
  if ("refusal" in lane) throw new LocationPictureError(lane.refusal, 409);
  const width = LOCATION_ESTABLISHING_KLEIN_DEFAULT_WIDTH, height = LOCATION_ESTABLISHING_KLEIN_DEFAULT_HEIGHT;
  const seeds = new Set<number>();
  while (seeds.size < (count as number)) seeds.add(deps.seed());
  const tags = ["Canvas", "main picture", location.name.trim().slice(0, LAB_TAG_MAX) || "location"];
  let admitted = 0;
  for (const seed of seeds) {
    let run;
    try {
      run = await deps.admitLab({ mode: "image", packageId: lane.packageId, expectedRevision: lane.revisionId, prompt, negativePrompt: null, inputs: [], slotValues: { width, height }, seeds: [seed] }, tags);
    } catch (error) {
      if (admitted) break;
      const status = typeof (error as { status?: unknown }).status === "number" ? (error as { status: number }).status : 409;
      throw new LocationPictureError(`The Lab refused the picture: ${refusalText(error, "the detail is in the server log", "Drawing a place's picture failed")}. Nothing was drawn.`, status >= 400 && status < 600 ? status : 409);
    }
    await deps.recordDraw(locationId, { runId: run.runId, prompt, seed: run.seed, packageId: lane.packageId, revisionId: lane.revisionId, width, height, createdAt: deps.now().toISOString() });
    admitted += 1;
  }
  return (await readLocationPictures(locationId, overrides))!;
}

/** PUT `{ runId, sha256 }`: the chosen picture becomes the location's own, its exact bytes copied under the location's folder. */
export async function useLocationPicture(locationId: string, body: unknown, overrides: Partial<LocationPictureDependencies> = {}): Promise<LocationPicturesReading> {
  const deps = { ...DEFAULTS, ...overrides };
  const raw = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!raw || Object.keys(raw).sort().join(",") !== "runId,sha256" || typeof raw.runId !== "string" || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(raw.sha256)) {
    throw new LocationPictureError("Send exactly { runId, sha256 }.", 400);
  }
  const { runId, sha256 } = raw as { runId: string; sha256: string };
  return deps.fence(locationId, "Use a new main picture", async () => {
    const location = await deps.getLocation(locationId);
    if (!location) throw new LocationPictureError("Location not found.", 404);
    if (!(location.pictureDraws ?? []).some((draw) => draw.runId === runId)) throw new LocationPictureError("That picture was not drawn for this place.", 404);
    const run = deps.labRun(runId);
    if (!run || run.status !== "succeeded" || !run.output || run.purgedAt) throw new LocationPictureError("That picture has not finished, so it cannot be used.", 409);
    if (run.output.sha256 !== sha256) throw new LocationPictureError("The picture you chose is not that drawing's. Reload the pictures.", 409);
    const identity = await deps.identify(run.output.ref).catch(() => null);
    if (!identity || identity.sha256 !== sha256 || identity.byteLength !== run.output.byteLength) throw new LocationPictureError("That picture changed on disk since it was drawn, so it was not used.", 409);
    const exact = await deps.readExact(run.output.ref, identity).catch(() => null);
    if (!exact) throw new LocationPictureError("That picture changed while it was read, so it was not used.", 409);
    const ref = await deps.saveOutput(`location-library/${locationId}`, `picture-${runId}${path.extname(run.output.ref.filename).toLowerCase() || ".png"}`, exact.bytes);
    const copied = await deps.identify(ref).catch(() => null);
    if (!copied || copied.sha256 !== sha256) throw new LocationPictureError("The copy does not match the picture's bytes; nothing was changed.", 500);
    if (!await deps.use(locationId, { image: ref, runId })) throw new LocationPictureError("This place is being drawn right now. Try again when it finishes.", 409);
    return (await readLocationPictures(locationId, overrides))!;
  });
}
