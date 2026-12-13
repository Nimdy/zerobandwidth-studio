import "server-only";

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { verifyGenerationReceiptEventRecord, type GenerationReceiptEventRecord } from "@/lib/receipts/integrity";
import { readGenerationReceipt, readGenerationReceiptRunAuthority } from "@/lib/receipts/read";
import type { GenerationReceiptProjection } from "@/lib/receipts/types";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import type { ComfyRef, Project } from "@/lib/projects/types";
import { filmCutPlan, type FilmCutPlan } from "@/lib/film/soundtrack-store-server";
import {
  FILM_ARRIVAL_EVENT_KEY,
  bridgeGraphFacts,
  isArrivalPackage,
  parseArrivalPayload,
  type FilmArrivalMeasurement,
  type FilmBridgeGraph,
} from "@/lib/film/arrival-model";

/**
 * WHAT THE ARRIVAL MAP READS (Visualize v2, #3). Server-only, read-only.
 *
 *   - which clips are bridges: the package the Run's RECEIPT says executed
 *     (a shot's own `ltxPackageId` names the lane it was asked for, and film
 *     5e658fe5's bridges executed its CRF 12 twin);
 *   - the exact frames each bridge was conditioned on: the executed graph,
 *     followed BY LINK from each sampler's latent to its in-place image nodes
 *     and on to the LoadImage each image came from (a file in ComfyUI's input
 *     tree, frozen at admission); the opening's sha is receipt-bound (its
 *     input artifact), the landing's is hashed when measured, because the
 *     bridge package records no end-frame artifact;
 *   - the measurement: one `measurements:arrival:v1` on the clip Run, bound to
 *     its output's sha256, and the maps under `film/arrival/<output sha>/`,
 *     each named in that event by its own sha256.
 * The runner (soundtrack-runner-server.ts) writes; nothing here does.
 */

export const FILM_ARRIVAL_ROOT = "film/arrival";

export function filmArrivalDir(): string {
  return path.join(OUTPUT_DIR, FILM_ARRIVAL_ROOT);
}

const SHA256 = /^[a-f0-9]{64}$/;

/** Where one bridge's maps live: named by the clip's output sha, so a file can never describe other bytes. */
export function arrivalMapDir(outputSha256: string): string {
  if (!SHA256.test(outputSha256)) throw new Error("An arrival map is named by a sha256.");
  return path.join(filmArrivalDir(), outputSha256);
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** A LoadImage's `image` value ("sub/dir/file.png" or "file.png") as the input-tree ref ComfyUI resolved. */
export function loadImageRef(file: string): ComfyRef {
  const parts = file.split("/").filter((part) => part.length > 0);
  const filename = parts.pop() ?? file;
  return { filename, subfolder: parts.join("/"), type: "input" };
}

export interface BridgeReceiptFacts {
  readonly receipt: GenerationReceiptProjection;
  readonly packageId: string | null;
  readonly bridge: boolean;
  readonly outputSha256: string | null;
  readonly outputFilename: string | null;
  readonly evidenceEpoch: string | null;
  readonly graph: Record<string, unknown> | null;
  readonly graphSha256: string | null;
  readonly graphFacts: FilmBridgeGraph | null;
  /** The start and end frames the executed graph loaded (stage 1's two images, by link). */
  readonly frames: { readonly opening: string | null; readonly landing: string | null };
  /** The receipt's own sha for the opening file: its input artifact of that name. */
  readonly openingSha256: string | null;
  readonly measurement: FilmArrivalMeasurement | null;
  readonly measurementError: string | null;
  /** The bridge's hashed snapshot: which shot, and which live keyframe, its end frame was frozen from. */
  readonly endSource: { readonly shotId: string; readonly keyframe: ComfyRef } | null;
}

function latestPresent(receipt: GenerationReceiptProjection, link: keyof GenerationReceiptProjection["links"]): Record<string, unknown> | null {
  const entry = receipt.links?.[link];
  return entry?.state === "present" ? object(entry.latestEvent?.payload) : null;
}

/** One clip Run's receipt, read and checked against its own hashes (the receipt page's reader), for the arrival map. */
export function readBridgeReceiptFacts(runId: string): BridgeReceiptFacts {
  const receipt = readGenerationReceipt(runId);
  const packagePayload = latestPresent(receipt, "workflow-package");
  const packageId = typeof packagePayload?.packageId === "string" ? packagePayload.packageId : null;
  const output = latestPresent(receipt, "output-artifact");
  const outputSha = typeof output?.sha256 === "string" && SHA256.test(output.sha256) ? output.sha256 : null;
  const outputEvent = receipt.links?.["output-artifact"]?.latestEvent ?? null;
  const executed = latestPresent(receipt, "executed-graph");
  const graph = object(executed?.graph);
  const graphFacts = bridgeGraphFacts(graph);
  const stage1 = graphFacts?.guides.find((guide) => guide.stage === 1) ?? null;
  const opening = stage1?.images.find((image) => image.latentIndex === 0)?.file ?? null;
  const landing = stage1?.images.find((image) => image.latentIndex !== null && image.latentIndex < 0)?.file ?? null;
  let openingSha: string | null = null;
  if (opening) {
    const want = loadImageRef(opening);
    for (const input of receipt.artifacts?.inputs ?? []) {
      const identity = input.state === "present" ? input.identity : null;
      const locator = object(identity?.locator);
      if (identity && locator?.filename === want.filename && (locator.subfolder ?? "") === want.subfolder && SHA256.test(identity.sha256)) openingSha = identity.sha256;
    }
  }
  let measurement: FilmArrivalMeasurement | null = null;
  let measurementError: string | null = receipt.status === "available" ? null : receipt.message ?? receipt.unavailableReason ?? "The receipt could not be read.";
  for (const event of receipt.history ?? []) {
    if (event.eventKey !== FILM_ARRIVAL_EVENT_KEY || event.state !== "present") continue;
    measurement = parseArrivalPayload(runId, event.payload, event.recordedAt);
    if (!measurement) measurementError = "The arrival event is not one this build can read.";
  }
  const authority = readGenerationReceiptRunAuthority(runId);
  const endSource = object(authority?.referenceSnapshot?.bridgeEndSource);
  const endKeyframe = object(endSource?.keyframe);
  return {
    receipt,
    packageId,
    bridge: isArrivalPackage(packageId) && Boolean(opening && landing),
    outputSha256: outputSha,
    outputFilename: typeof object(output?.locator)?.filename === "string" ? (object(output?.locator)!.filename as string) : null,
    evidenceEpoch: outputEvent?.evidenceEpoch ?? receipt.evidenceEpoch ?? null,
    graph,
    graphSha256: typeof executed?.graphSha256 === "string" ? executed.graphSha256 : null,
    graphFacts,
    frames: { opening, landing },
    openingSha256: openingSha,
    measurement,
    measurementError,
    endSource: typeof endSource?.shotId === "string" && typeof endKeyframe?.filename === "string"
      ? { shotId: endSource.shotId, keyframe: { filename: endKeyframe.filename, subfolder: typeof endKeyframe.subfolder === "string" ? endKeyframe.subfolder : "", type: endKeyframe.type === "input" || endKeyframe.type === "temp" ? endKeyframe.type : "output" } }
      : null,
  };
}

export interface FilmBridgePlan {
  readonly plan: FilmCutPlan;
  /** The shot the bridge lands on: the next in cut order. */
  readonly landing: FilmCutPlan | null;
  readonly facts: BridgeReceiptFacts;
}

/**
 * The package each Run's receipt says it executed, in one read-only query
 * (each row checked against its own hashes): the cheap pass before any whole
 * receipt is read.
 */
export function readExecutedPackages(runIds: readonly string[]): Map<string, string> {
  const ids = [...new Set(runIds.filter((id) => typeof id === "string" && id.length > 0))];
  const packages = new Map<string, string>();
  if (ids.length === 0) return packages;
  const rows = readExistingCockpitDb((db) => db
    .prepare(
      `SELECT sequence, schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
              payload_sha256, payload_json, recorded_at
         FROM generation_receipt_events
        WHERE run_id IN (${ids.map(() => "?").join(", ")}) AND link = 'workflow-package' AND state = 'present'
        ORDER BY sequence ASC`,
    )
    .all(...ids) as unknown as GenerationReceiptEventRecord[]) ?? [];
  for (const row of rows) {
    try {
      const packageId = object(verifyGenerationReceiptEventRecord(row, row.run_id).payload)?.packageId;
      if (typeof packageId === "string") packages.set(row.run_id, packageId);
    } catch {
      /* A row that fails its own hash is not evidence of a package; the whole receipt read says why. */
    }
  }
  return packages;
}

/**
 * The film's bridges in cut order: every clip whose Run's receipt says it
 * executed a bridge package and whose executed graph loads a start and an
 * end frame. The shot's own `ltxPackageId` is never consulted: it names the
 * lane asked for, and a shot re-pinned after its clip rendered would lie.
 */
export function filmBridgePlans(project: Project): FilmBridgePlan[] {
  const plans = filmCutPlan(project);
  const packages = readExecutedPackages(plans.map((plan) => plan.shot.clipRunId ?? ""));
  const bridges: FilmBridgePlan[] = [];
  plans.forEach((plan, index) => {
    const runId = plan.shot.clipRunId;
    if (!plan.shot.clip || !runId || !isArrivalPackage(packages.get(runId))) return;
    const facts = readBridgeReceiptFacts(runId);
    if (!facts.bridge) return;
    bridges.push({ plan, landing: plans[index + 1] ?? null, facts });
  });
  return bridges;
}

let arrivalSource: { key: string; sha256: string } | null = null;

/** The sha256 of lib/qa/arrival_map.py as this build carries it, remembered against its size and mtime. */
export function arrivalSourceSha256(file = path.join(process.cwd(), "lib", "qa", "arrival_map.py")): string {
  try {
    const stat = statSync(file);
    const key = `${file}:${stat.size}:${stat.mtimeMs}`;
    if (arrivalSource?.key !== key) arrivalSource = { key, sha256: createHash("sha256").update(readFileSync(file)).digest("hex") };
    return arrivalSource.sha256;
  } catch {
    return "unreadable";
  }
}
