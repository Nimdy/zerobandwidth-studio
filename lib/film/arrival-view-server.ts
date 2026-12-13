import "server-only";

import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { Project } from "@/lib/projects/types";
import { filmSoundtrackRunnerStatus } from "@/lib/film/soundtrack-runner-server";
import { decodeGreyPng } from "@/lib/film/arrival-png";
import {
  FILM_ARRIVAL_KNOWN_ANSWERS,
  arrivalSpread,
  outputCounter,
  type FilmArrivalFilmView,
  type FilmArrivalKnownAnswer,
  type FilmArrivalMapKind,
  type FilmArrivalReference,
  type FilmArrivalShotView,
  type FilmArrivalState,
  type FilmSetPieceView,
} from "@/lib/film/arrival-model";
import {
  arrivalMapDir,
  arrivalSourceSha256,
  filmBridgePlans,
  loadImageRef,
  readBridgeReceiptFacts,
  type BridgeReceiptFacts,
  type FilmBridgePlan,
} from "@/lib/film/arrival-store-server";

/**
 * THE ARRIVAL MAP'S READ (`GET /api/projects/[projectId]/film/arrival`).
 * Server-only; nothing here writes.
 *
 * The film's set pieces (its bridges, found by what their Runs' receipts say
 * executed), each with the trail its measurement recorded; one set piece in
 * full (its opening and landing as the exact frames the bridge loaded, the
 * edit lineage, the seed and output counter read off its receipt, what its
 * executed graph says about its guides); and a map's samples, served only
 * when the file on disk is the one its receipt event names by sha256. The
 * owner's four known answers are read from their own Runs' receipts: on a
 * host without those Runs they say so.
 */

function measurementState(facts: BridgeReceiptFacts): { state: FilmArrivalState; reason: string | null } {
  if (!facts.outputSha256) return { state: "no receipt", reason: "No receipt-bound output for this clip, so nothing can be measured against its bytes." };
  if (!facts.measurement) return { state: "not measured", reason: facts.measurementError ?? "The arrival map has not run on this bridge." };
  if (facts.measurement.outputSha256 !== facts.outputSha256) return { state: "output changed", reason: "The measurement names other bytes than the receipt's output." };
  return { state: facts.measurement.state, reason: facts.measurement.refusal };
}

function pieceView(bridge: FilmBridgePlan): FilmSetPieceView {
  const { plan, landing, facts } = bridge;
  const { state, reason } = measurementState(facts);
  const m = state === "measured" || state === "refused" ? facts.measurement : null;
  return {
    shotId: plan.shot.id,
    index: plan.shot.index,
    label: plan.shot.label,
    start: plan.start,
    end: plan.end,
    packageId: facts.packageId,
    runId: plan.shot.clipRunId!,
    landing: landing ? { shotId: landing.shot.id, index: landing.shot.index, label: landing.shot.label } : null,
    state,
    reason,
    summary: m
      ? {
          frames: m.clip.frames,
          fps: m.clip.fps,
          cut: m.cut,
          arc: m.ends.shape?.arc ?? null,
          spread: arrivalSpread(m.ends),
          eventShare: m.stills.eventShare,
          floor: m.stills.floor.share,
          cameraMoved: Boolean(m.camera?.moved),
        }
      : null,
    trail: m ? m.ends.trail : null,
  };
}

function referenceView(known: FilmArrivalKnownAnswer): FilmArrivalReference {
  const base = { runId: known.runId, shot: known.shot, kind: known.kind, answer: known.answer };
  const facts = readBridgeReceiptFacts(known.runId);
  if (facts.receipt.status !== "available") {
    return { ...base, state: "no receipt", reason: `Run ${known.runId} is not on this host (${facts.receipt.unavailableReason ?? facts.receipt.status}).`, cameraMoved: false, cut: null, arc: { ends: null, stills: null }, trails: null };
  }
  const { state, reason } = measurementState(facts);
  const m = state === "measured" || state === "refused" ? facts.measurement : null;
  return {
    ...base,
    state,
    reason: state === "not measured" ? `Not measured on this host: a pass over project ${known.projectId} measures it.` : reason,
    cameraMoved: Boolean(m?.camera?.moved),
    cut: m?.cut ?? null,
    arc: { ends: m?.ends.shape?.arc ?? null, stills: m?.stills.shape?.arc ?? null },
    trails: m ? { ends: m.ends.trail, stills: m.stills.trail } : null,
  };
}

export function filmArrivalReferences(): FilmArrivalReference[] {
  return FILM_ARRIVAL_KNOWN_ANSWERS.map(referenceView);
}

export async function filmArrivalFilmView(projectId: string): Promise<FilmArrivalFilmView | null> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return null;
  return {
    projectId: project.id,
    fps: project.fps > 0 ? project.fps : 24,
    setPieces: filmBridgePlans(project).map(pieceView),
    references: filmArrivalReferences(),
    runner: filmSoundtrackRunnerStatus(),
  };
}

function outputShaOf(runId: string | null | undefined): string | null {
  if (!runId) return null;
  const receipt = readGenerationReceipt(runId);
  const output = receipt.links?.["output-artifact"];
  const sha = output?.state === "present" ? (output.latestEvent?.payload as { sha256?: unknown } | null)?.sha256 : null;
  return typeof sha === "string" ? sha : null;
}

async function findBridge(projectId: string, shotId: string): Promise<{ project: Project; bridge: FilmBridgePlan } | { error: string; status: number }> {
  const project = await getProjectReadOnly(projectId);
  if (!project) return { error: "Project not found.", status: 404 };
  const bridge = filmBridgePlans(project).find((candidate) => candidate.plan.shot.id === shotId);
  if (!bridge) return { error: "That shot is not a bridge of this film: its Run's receipt does not name a bridge package, or its graph loads no end frame.", status: 404 };
  return { project, bridge };
}

export async function filmArrivalShotView(projectId: string, shotId: string): Promise<FilmArrivalShotView | { error: string; status: number }> {
  const found = await findBridge(projectId, shotId);
  if ("error" in found) return found;
  const { bridge } = found;
  const { plan, landing, facts } = bridge;
  const measured = facts.measurement && facts.measurement.outputSha256 === facts.outputSha256 ? facts.measurement : null;
  const openingRef = loadImageRef(facts.frames.opening!);
  const landingRef = loadImageRef(facts.frames.landing!);
  const landingShot = landing?.shot ?? null;
  const direction = landingShot?.stillDirection?.inputs?.[0] ?? null;
  const lineageSha = typeof direction?.sha256 === "string" ? direction.sha256 : null;
  const landingKeyframeSha = outputShaOf(landingShot?.keyframeRunId);
  const seeds = facts.graphFacts?.seeds ?? [];
  return {
    projectId,
    piece: pieceView(bridge),
    opening: {
      /* Shown at 960 px (the view route's WebP thumbnail); the sha is the exact frame's. */
      url: labMediaUrl(openingRef, 960),
      sha256: facts.openingSha256,
      shaSource: "the Run's receipt: its input artifact, the frozen start frame the executed graph loaded",
      keyframeRunId: plan.shot.keyframeRunId ?? null,
    },
    landing: {
      url: labMediaUrl(landingRef, 960),
      sha256: measured?.inputs.landing.sha256 ?? null,
      shaSource: measured ? "the frozen end frame the executed graph loaded, hashed when the map was measured (the bridge package records no end-frame artifact)" : "not hashed until the map is measured",
      keyframeRunId: landingShot?.keyframeRunId ?? null,
      lineage: direction
        ? { kind: typeof direction.origin?.kind === "string" ? direction.origin.kind : null, sourceSha256: lineageSha, matchesOpening: Boolean(lineageSha && lineageSha === facts.openingSha256) }
        : null,
      sameAsEndFrame: measured && landingKeyframeSha ? landingKeyframeSha === measured.inputs.landing.sha256 : null,
    },
    bridge: {
      url: labMediaUrl(plan.shot.clip!),
      runId: plan.shot.clipRunId!,
      outputSha256: facts.outputSha256,
      packageId: facts.packageId,
      seed: { stage1: seeds.find((seed) => seed.stage === 1)?.value ?? null, stage2: seeds.find((seed) => seed.stage === 2)?.value ?? null },
      outputCounter: outputCounter(facts.outputFilename),
      graph: facts.graphFacts,
      graphSha256: facts.graphSha256,
    },
    measurement: measured,
    instrumentCurrent: measured ? measured.instrumentSourceSha256 === arrivalSourceSha256() : null,
    references: filmArrivalReferences(),
  };
}

/** Every `step`-th sample in both directions: a tile's map, exact values, a sixteenth of the bytes at step 4. */
function subsample(samples: Uint16Array, width: number, height: number, step: number): { samples: Uint16Array; width: number; height: number } {
  const w = Math.ceil(width / step);
  const h = Math.ceil(height / step);
  const out = new Uint16Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[y * w + x] = samples[y * step * width + x * step];
  return { samples: out, width: w, height: h };
}

export async function filmArrivalMapBytes(
  projectId: string,
  shotId: string,
  kind: FilmArrivalMapKind,
  tile: boolean,
): Promise<{ body: Uint8Array; headers: Record<string, string> } | { error: string; status: number }> {
  const found = await findBridge(projectId, shotId);
  if ("error" in found) return found;
  const measured = found.bridge.facts.measurement;
  if (!measured || measured.outputSha256 !== found.bridge.facts.outputSha256) return { error: "This bridge's arrival map has not been measured.", status: 404 };
  const file = measured.files[kind];
  if (!file) return { error: measured.state === "refused" ? `No map: ${measured.refusal}` : "This map was not written.", status: 404 };
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(path.join(arrivalMapDir(measured.outputSha256), path.basename(file.file)));
  } catch {
    return { error: "The map's file is missing.", status: 404 };
  }
  if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) return { error: "The map on disk is not the one its receipt names.", status: 409 };
  const etag = `"arrival-${file.sha256}${tile ? "-tile" : ""}"`;
  if (kind === "edit") {
    return { body: new Uint8Array(bytes), headers: { "content-type": "image/png", etag, "x-arrival-sha256": file.sha256 } };
  }
  const png = decodeGreyPng(bytes);
  if (png.depth !== 16) return { error: "The map is not a 16-bit PNG.", status: 409 };
  const full = { samples: png.samples as Uint16Array, width: png.width, height: png.height };
  const out = tile ? subsample(full.samples, full.width, full.height, 4) : full;
  const body = new Uint8Array(out.samples.length * 2);
  const view = new DataView(body.buffer);
  out.samples.forEach((value, index) => view.setUint16(index * 2, value, true));
  return {
    body,
    headers: {
      "content-type": "application/octet-stream",
      etag,
      "x-arrival-sha256": file.sha256,
      "x-arrival-width": String(out.width),
      "x-arrival-height": String(out.height),
      "x-arrival-frames": String(measured.clip.frames),
      "x-arrival-encoding": "uint16 little-endian, row-major: the frame each pixel arrived; 65534 outside the edit, 65535 never arrived",
    },
  };
}
