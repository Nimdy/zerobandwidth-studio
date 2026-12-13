import "server-only";

import { createHash } from "node:crypto";
import { constants, createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { OUTPUT_DIR } from "@/lib/comfy/comfy-io";
import { labPrismGateFor } from "@/lib/comfy/ltx25-lab-prism-packages";
import { readGenerationReceipt } from "@/lib/receipts/read";
import type { GenerationReceiptJsonObject, JsonValue } from "@/lib/receipts/types";

/**
 * THE PRISM'S TENSORS, ADOPTED INTO THE RUN'S RECEIPT AND SERVED BACK
 * (2026-09-27, Visualize v2 #1).
 *
 * cockpit-taps (comfy-nodes/cockpit-taps) writes, inside ComfyUI, one folder
 * per prompt: `<ComfyUI output>/cockpit-taps/<prompt id>/<label>/<stream>/
 * <name>.safetensors`, an `index.json` per stream, and a `manifest.json` its
 * CockpitTapManifest node re-hashes from disk once stage 2 has sampled. A
 * Workflow Package Run's ComfyUI prompt id IS its Run id, so the folder is
 * `cockpit-taps/<runId>`.
 *
 * ADOPTION (`adoptLabPrismTaps`, called by the Lab adapter before it settles
 * the Run). The cockpit does not trust the manifest: it re-reads every file
 * the manifest names, checks it is a regular file inside that folder, and
 * hashes it again. The result goes into the Run's Generation Receipt as ONE
 * measurements event (`measurements:cockpit-taps:v1`) bound to the take's own
 * output SHA: the manifest file's SHA and every tensor file's SHA, size,
 * stream, step and arm. The receipt is therefore a hash binding of every
 * tensor byte the Prism will ever draw. A manifest that is missing, from
 * another prompt, or whose bytes do not re-hash is recorded as what it is
 * (`cockpitVerified: false` with the problems by name), never repaired.
 *
 * Not an output-artifact binding: a Lab package declares exactly one output
 * (lib/lab/lab-package-bindings.ts) and the runtime checkpoint refuses an
 * undeclared one (lib/receipts/workflow-package-runtime.ts), so the tensors
 * are evidence ABOUT the take, filed where evidence about a take goes.
 *
 * WHERE THEY LIVE, AND FOR HOW LONG. The files stay where ComfyUI wrote them,
 * under the output root the cockpit already reads (OUTPUT_DIR), and are
 * served from there by `GET /api/lab/runs/[id]/pixels?kind=taps|tap` only
 * after their bytes re-hash to the receipt's SHA. Retention is the pack's own
 * rule (taps.py `prune_sessions`): when a new tapped prompt opens its folder,
 * the oldest folders are deleted until the whole tree fits
 * `COCKPIT_TAPS_MAX_BYTES` (default 32 GiB), never the running one. Plan
 * sizes: about 42 MB of guesses per arm per 5 s 1080p take in bf16, about
 * twice that in fp32 (the sampler's own dtype), estimated from the latent
 * shapes and unmeasured. The budget the pack ran under is recorded in the
 * receipt; a pruned file answers 410 with that reason, and its hash stays.
 */

export const LAB_PRISM_TAPS_EVENT_KEY = "measurements:cockpit-taps:v1" as const;
export const LAB_PRISM_TAPS_INSTRUMENT = Object.freeze({ id: "cockpit-taps", version: "1" });
export const LAB_PRISM_TAPS_SUBFOLDER = "cockpit-taps" as const;
const SCHEMA = "cockpit-taps/v1";
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export function labPrismTapsRoot(outputDir: string = OUTPUT_DIR): string {
  return path.join(outputDir, LAB_PRISM_TAPS_SUBFOLDER);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

async function fileSha256(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

/**
 * A manifest path as the pack writes it (`<session>/<label>/<stream>/<name>.safetensors`),
 * or null. Every segment is a plain name: no `..`, no absolute path, no
 * separator games, and it must sit inside this Run's own session folder.
 */
export function labPrismTapPath(value: unknown, session: string): string | null {
  if (typeof value !== "string") return null;
  const segments = value.split("/");
  if (segments.length !== 4 || segments[0] !== session) return null;
  if (!segments.every((segment) => SAFE_SEGMENT.test(segment) && segment !== "." && segment !== "..")) return null;
  if (!segments[3].endsWith(".safetensors")) return null;
  return value;
}

export interface LabPrismTapFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly label: string;
  readonly stream: string;
  readonly step: number | null;
  readonly eval: number | null;
  readonly sigma: number | null;
  readonly arm: string | null;
  readonly tensors: GenerationReceiptJsonObject;
}

export interface LabPrismTapsAdoption {
  readonly value: GenerationReceiptJsonObject;
  readonly cockpitVerified: boolean;
  readonly problems: readonly string[];
}

const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The stream facts a reader needs, without the per-file lists the files carry anyway. */
function streamSummary(stream: Record<string, unknown>): GenerationReceiptJsonObject {
  const keep = ["label", "stream", "kind", "arm", "armKind", "armMeaning", "complete", "fileCount", "evals", "realPass",
    "breakTestForwardBatchSizes", "seed", "samplerNode", "sigmas", "cfg", "arms", "probeBlocks", "oneStep", "meaning", "options"];
  const out: GenerationReceiptJsonObject = {};
  for (const key of keep) {
    if (Object.hasOwn(stream, key) && stream[key] !== undefined) out[key] = stream[key] as JsonValue;
  }
  return out;
}

/**
 * Read, re-hash and describe the tap folder cockpit-taps wrote for this Run.
 * Never throws for a problem with the folder: every problem is named in the
 * result, because a Prism take whose tensors cannot be proven is itself a
 * fact the receipt must say.
 */
export async function readLabPrismTaps(runId: string, outputDir: string = OUTPUT_DIR): Promise<LabPrismTapsAdoption> {
  const root = labPrismTapsRoot(outputDir);
  const session = runId;
  const problems: string[] = [];
  const folder = path.join(root, session);
  const manifestPath = path.join(folder, "manifest.json");
  let raw: Buffer | null = null;
  try {
    const info = await fs.lstat(manifestPath);
    if (!info.isFile()) problems.push("manifest.json is not a regular file");
    else raw = await fs.readFile(manifestPath);
  } catch {
    problems.push(`no manifest.json under ${LAB_PRISM_TAPS_SUBFOLDER}/${session}: the pack did not run in this prompt (not loaded in ComfyUI, or its sampler was served from ComfyUI's cache)`);
  }
  let manifest: Record<string, unknown> | null = null;
  if (raw) {
    try {
      manifest = record(JSON.parse(raw.toString("utf8")));
      if (!manifest) problems.push("manifest.json is not a JSON object");
    } catch {
      problems.push("manifest.json is not valid JSON");
    }
  }
  if (manifest) {
    if (manifest.schema !== SCHEMA) problems.push(`manifest schema is ${JSON.stringify(manifest.schema)}, not ${SCHEMA}`);
    if (manifest.promptId !== runId) problems.push(`manifest names prompt ${JSON.stringify(manifest.promptId)}, not this Run`);
    if (manifest.session !== session) problems.push(`manifest names session ${JSON.stringify(manifest.session)}, not ${session}`);
  }
  const files: LabPrismTapFile[] = [];
  const listed = Array.isArray(manifest?.files) ? manifest!.files as unknown[] : [];
  if (manifest && !Array.isArray(manifest.files)) problems.push("manifest has no file list");
  const seen = new Set<string>();
  for (const [index, candidate] of listed.entries()) {
    const entry = record(candidate);
    const relative = labPrismTapPath(entry?.path, session);
    if (!entry || !relative) {
      problems.push(`file ${index + 1} names a path outside this Run's tap folder`);
      continue;
    }
    if (seen.has(relative)) {
      problems.push(`${relative} is listed twice`);
      continue;
    }
    seen.add(relative);
    const expectedSha = typeof entry.sha256 === "string" && SHA256.test(entry.sha256) ? entry.sha256 : null;
    const expectedBytes = Number.isSafeInteger(entry.bytes) ? entry.bytes as number : null;
    if (!expectedSha || expectedBytes === null) {
      problems.push(`${relative} carries no sha256 or size`);
      continue;
    }
    const absolute = path.join(root, ...relative.split("/"));
    try {
      const info = await fs.lstat(absolute);
      if (!info.isFile()) {
        problems.push(`${relative} is not a regular file`);
        continue;
      }
      if (info.size !== expectedBytes) problems.push(`${relative} is ${info.size} bytes, the manifest says ${expectedBytes}`);
      else if (await fileSha256(absolute) !== expectedSha) problems.push(`${relative} does not re-hash to its manifest sha256`);
    } catch {
      problems.push(`${relative} is missing`);
      continue;
    }
    files.push(Object.freeze({
      path: relative,
      sha256: expectedSha,
      bytes: expectedBytes,
      label: stringOrNull(entry.label) ?? relative.split("/")[1],
      stream: stringOrNull(entry.stream) ?? relative.split("/")[2],
      step: numberOrNull(entry.step),
      eval: numberOrNull(entry.eval),
      sigma: numberOrNull(entry.sigma),
      arm: stringOrNull(entry.arm),
      tensors: (record(entry.tensors) ?? {}) as GenerationReceiptJsonObject,
    }));
  }
  if (manifest && listed.length === 0) problems.push("the manifest lists no tensor file");
  const streams = Array.isArray(manifest?.streams)
    ? (manifest!.streams as unknown[]).map((stream) => record(stream)).filter((stream): stream is Record<string, unknown> => stream !== null)
    : [];
  const arms = [...new Set(streams.map((stream) => stream.arm).filter((arm): arm is string => typeof arm === "string" && arm !== "real"))].sort();
  const packProblems = Array.isArray(manifest?.problems) ? (manifest!.problems as unknown[]).filter((problem): problem is string => typeof problem === "string") : [];
  const cockpitVerified = manifest !== null && problems.length === 0;
  const value: GenerationReceiptJsonObject = {
    schema: SCHEMA,
    session,
    manifest: raw
      ? { path: `${session}/manifest.json`, sha256: createHash("sha256").update(raw).digest("hex"), bytes: raw.length }
      : null,
    pack: (record(manifest?.pack) ?? null) as JsonValue,
    comfyuiSources: (record(manifest?.comfyuiSources) ?? null) as JsonValue,
    retentionMaxBytes: numberOrNull(manifest?.retentionMaxBytes),
    packVerified: manifest?.verified === true,
    packProblems,
    cockpitVerified,
    cockpitProblems: problems,
    arms,
    streams: streams.map(streamSummary),
    files: files.map((file) => ({ ...file }) as unknown as JsonValue),
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
  };
  return Object.freeze({ value, cockpitVerified, problems: Object.freeze(problems) });
}

/**
 * WHAT A PARITY VERDICT COVERS, BY STREAM (prism-parity/v3, 2026-09-27). The
 * harness writes one of these as its verdict's `scope`, and a PASS covers
 * exactly those streams. It compares a stream only where the untapped twin
 * reproduces it (its Reproduce decodes to the same bytes), and on the Spark's
 * first i2v gate the twin's AUDIO did not: every take's video decoded to one
 * set of planes and every take's audio, the Reproduce included, to different
 * bytes (docs/MEASURED_REFERENCE.md §8ce). So a PASS may cover video alone,
 * and nothing here may read a video-only PASS as covering the audio latents.
 * "video+audio" also needs the lane's clip to carry the SAMPLER's audio (not
 * the a2v lane, whose clip carries the song: `clipAudioFromSampler`) and the
 * break-test's audio to differ from the twin's, so the audio comparison is
 * shown able to see a mistake. tests/lab-prism-parity-harness.test.mjs holds
 * these equal to the harness's SCOPE_VIDEO and SCOPE_VIDEO_AUDIO.
 */
export const LAB_PRISM_PARITY_SCOPES = Object.freeze({ video: "video", videoAndAudio: "video+audio" } as const);

/**
 * WHAT A PRISM TAKE'S MEASUREMENT SAYS IT CAN AND CANNOT SHOW, for THIS
 * package (2026-09-27, the review). The parity gate is per lane: a PASS for
 * the i2v fork says nothing about the a2v lane, whose graph differs exactly
 * where parity could (the song pinned by SetLatentNoiseMask, another latent).
 * So `observational` names the package's own lane, twin and break-test, and
 * says a verdict for any other covers nothing here. It is PER STREAM too
 * (prism-parity/v3): every tap file of these audio-video takes holds a
 * `…/video` and a `…/audio` tensor for each latent (taps.py `_parts`), and
 * `observationalStreams` names, for each, the verdict scopes that could cover
 * it, so the audio tensors are never covered by a PASS scoped to video alone.
 * On a lane whose clip carries the input song rather than the sampler's audio
 * (the a2v lane, `clipAudioFromSampler` false) NO scope covers the audio
 * tensors: the gate's audio digest there compares the song with itself, which
 * the taps cannot reach, so a PASS on that lane is a video claim whatever it
 * says. The receipt holds no verdict: it is written by the harness on the
 * Spark (scripts/lab-prism-parity.py), which names exactly the packages and
 * streams it certified. Deterministic per package, so a crash replay of
 * adoption appends nothing new.
 */
export function labPrismTapsLimits(packageId: string): GenerationReceiptJsonObject {
  const gate = labPrismGateFor(packageId);
  const certifiable = gate !== null && gate.breakTest !== packageId;
  const { video, videoAndAudio } = LAB_PRISM_PARITY_SCOPES;
  /* Where the clip's audio is the input song, no digest of it can see the taps: no scope covers the audio tensors. */
  const songPassthrough = `the ${gate?.lane} lane's clip carries its input song (LoadAudio, TrimAudioDuration, CreateVideo) and no node decodes the sampled audio latent, so the gate's audio digest compares the song with itself and cannot see what the taps do to the audio stream`;
  const audioSampled = gate?.clipAudioFromSampler === true;
  const streamsClause = audioSampled
    ? `And then only for the streams the verdict's scope names: a PASS scoped "${video}" covers the video tensors alone and says NOTHING about the audio tensors, which stay not observational until a PASS scoped "${videoAndAudio}" (it needs the twin's own audio to reproduce run to run, and the break-test's audio to differ from it, first).`
    : `And then only for the video tensors: NO verdict of this gate covers the audio tensors, whatever its scope, because ${songPassthrough}.`;
  const observational = !gate
    ? `Not observational: ${packageId} belongs to no Prism parity gate, so nothing can certify it.`
    : gate.breakTest === packageId
      ? `Never observational: ${packageId} is the ${gate.lane} lane's parity-gate break-test, which batches the real pass with an arm on purpose. Its take must NOT decode to the planes of its twin ${gate.twin}; it is never a result.`
      : `Not observational until the ${gate.lane} lane's own parity gate (scripts/lab-prism-parity.py --lane ${gate.lane}) has shown a tapped take of ${gate.prism} decode to the same planes as its untapped twin ${gate.twin} at the same seeds, and the take of its break-test ${gate.breakTest} not to. A verdict for another lane or package covers nothing here. ${streamsClause}`;
  const stream = (name: "video" | "audio", scopes: readonly string[]): GenerationReceiptJsonObject => ({
    tensors: `every tensor keyed …/${name} in the tap files (x0, x, samples and each arm's pred)`,
    coveredByScopes: certifiable ? [...scopes] : [],
    meaning: !certifiable
      ? "No verdict covers it: see observational."
      : scopes.includes(video)
        ? `Covered by a PASS of this lane's gate scoped "${video}" or "${videoAndAudio}".`
        : scopes.includes(videoAndAudio)
          ? `Covered ONLY by a PASS scoped "${videoAndAudio}". A PASS scoped "${video}" says nothing about it (that scope means no tapped audio could be judged: the twin's own audio did not reproduce, the takes had no audio stream, or the break-test's audio did not differ from the twin's): not observational under it.`
          : `No verdict covers it, whatever its scope: ${songPassthrough}. Not observational.`,
  });
  return {
    oneStep: "Every arm is a one-step counterfactual on the real take: at each step it sees the real x, runs once, is recorded, and never feeds back.",
    interventions: ["deaf", "mute", "probe"],
    counterfactualInputs: ["unprompted", "negative"],
    distilledCfg: "The distilled model is trained for cfg 1; the unprompted and negative arms sit outside how it was trained to be used.",
    observational,
    observationalStreams: {
      video: stream("video", [video, videoAndAudio]),
      audio: stream("audio", audioSampled ? [videoAndAudio] : []),
    },
    gate: gate ? { lane: gate.lane, twin: gate.twin, prism: gate.prism, breakTest: gate.breakTest, package: packageId } : null,
    latentSpace: "x0, x and every prediction are latents in the sampler's space, before any decode; the production decoder is a diffusion decoder, so a decoded guess paints texture.",
    privacy: "The text arms carry the meaning of the prompt and the negative; tap tensors never go into an export.",
    retention: "The files are pruned oldest-first by the node pack past retentionMaxBytes; these hashes outlive them.",
  };
}

/** The receipt's own record of this Run's taps, or null when it has none. */
export function labPrismTapsFromReceipt(runId: string): { readonly artifactSha256: string; readonly value: GenerationReceiptJsonObject } | null {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") return null;
  const event = receipt.history.find((candidate) => candidate.eventKey === LAB_PRISM_TAPS_EVENT_KEY && candidate.state === "present");
  const payload = record(event?.payload);
  const measurement = Array.isArray(payload?.measurements) ? record(payload!.measurements[0]) : null;
  const value = record(measurement?.value);
  if (!payload || typeof payload.artifactSha256 !== "string" || !value) return null;
  return { artifactSha256: payload.artifactSha256, value: value as GenerationReceiptJsonObject };
}

export type LabPrismTapsKind = "taps" | "tap";

export function labPrismTapsKind(value: string | null): LabPrismTapsKind | null {
  return value === "taps" || value === "tap" ? value : null;
}

export interface LabPrismTapsResponseDependencies {
  readTaps: typeof labPrismTapsFromReceipt;
  outputDir: string;
}

/**
 * `kind=taps`: the receipt's record, each file marked on disk or pruned (by
 * size, not re-hashed, so the listing stays a cheap read). `kind=tap&path=`:
 * one tensor file's bytes, served only when the path is one the receipt lists
 * and the bytes re-hash to the receipt's SHA (409 when they do not, 410 when
 * retention removed them). The SHA is the ETag. A read: nothing is written.
 */
export async function labPrismTapsResponse(
  runId: string,
  kind: LabPrismTapsKind,
  requestedPath: string | null,
  ifNoneMatch: string | null,
  overrides: Partial<LabPrismTapsResponseDependencies> = {},
): Promise<Response> {
  const d: LabPrismTapsResponseDependencies = { readTaps: labPrismTapsFromReceipt, outputDir: OUTPUT_DIR, ...overrides };
  const taps = d.readTaps(runId);
  if (!taps) return Response.json({ error: "That Lab Run's receipt holds no Prism taps." }, { status: 404 });
  const root = labPrismTapsRoot(d.outputDir);
  const files = Array.isArray(taps.value.files) ? taps.value.files.map((file) => record(file)).filter((file): file is Record<string, unknown> => file !== null) : [];
  if (kind === "taps") {
    const listed = await Promise.all(files.map(async (file) => {
      const relative = labPrismTapPath(file.path, runId);
      let onDisk = false;
      if (relative) {
        try {
          const info = await fs.lstat(path.join(root, ...relative.split("/")));
          onDisk = info.isFile() && info.size === file.bytes;
        } catch {
          onDisk = false;
        }
      }
      return { ...file, onDisk };
    }));
    return Response.json({ runId, artifactSha256: taps.artifactSha256, ...taps.value, files: listed }, { headers: { "cache-control": "no-store" } });
  }
  const listedFile = labPrismListedTap(taps.value, runId, requestedPath);
  if (!listedFile) {
    return Response.json({ error: "path must be one of the tensor files this Run's receipt lists." }, { status: 400 });
  }
  const etag = `"${listedFile.sha256}"`;
  const headers = { ETag: etag, "Cache-Control": "private, max-age=31536000, immutable" };
  if (ifNoneMatch && ifNoneMatch.split(",").map((entry) => entry.trim()).includes(etag)) return new Response(null, { status: 304, headers });
  const read = await readLabPrismTapBytes(taps.value, runId, listedFile.path, d.outputDir);
  if (!read.ok) return Response.json({ error: read.error }, { status: read.status });
  return new Response(new Uint8Array(read.bytes), {
    headers: { ...headers, "Content-Type": "application/octet-stream", "X-Tap-Sha256": read.sha256 },
  });
}

/** A tensor file the receipt lists for this Run, by its manifest path, with the SHA-256 the receipt holds; null for any other path. */
export function labPrismListedTap(
  value: GenerationReceiptJsonObject,
  runId: string,
  requestedPath: unknown,
): { readonly path: string; readonly sha256: string; readonly bytes: number } | null {
  const relative = labPrismTapPath(requestedPath, runId);
  if (!relative) return null;
  const files = Array.isArray(value.files) ? value.files.map((file) => record(file)).filter((file): file is Record<string, unknown> => file !== null) : [];
  const listed = files.find((file) => file.path === relative);
  if (!listed || typeof listed.sha256 !== "string" || !SHA256.test(listed.sha256)) return null;
  return { path: relative, sha256: listed.sha256, bytes: typeof listed.bytes === "number" ? listed.bytes : -1 };
}

/**
 * A file as the reader found it: a cached derivation holds while these still
 * match (lib/lab/lab-prism-derive-server.ts). The mtime alone is not enough:
 * utime, `touch -r` and `cp -p` set it back after the bytes changed. The
 * inode's change time cannot be set from user space and moves on every write
 * AND every utime, and the device and inode number catch a file replaced by
 * another. All in nanoseconds, as decimal strings, from a bigint stat.
 */
export interface LabPrismTapStamp {
  readonly path: string;
  readonly size: number;
  readonly mtimeNs: string;
  readonly ctimeNs: string;
  readonly ino: string;
  readonly dev: string;
}

function stampOf(relative: string, info: import("node:fs").BigIntStats): LabPrismTapStamp {
  return { path: relative, size: Number(info.size), mtimeNs: String(info.mtimeNs), ctimeNs: String(info.ctimeNs), ino: String(info.ino), dev: String(info.dev) };
}

/** Whether a file still is what the reader found: the same size, mtime, change time, inode and device. */
export function labPrismTapStampHolds(then: LabPrismTapStamp, now: LabPrismTapStamp | null): boolean {
  return Boolean(now && now.size === then.size && now.mtimeNs === then.mtimeNs && now.ctimeNs === then.ctimeNs && now.ino === then.ino && now.dev === then.dev);
}

/** The stamp of a listed tap file now, or null when it is gone or not a regular file. Reads no bytes. */
export async function labPrismTapStampNow(relative: string, outputDir: string = OUTPUT_DIR): Promise<LabPrismTapStamp | null> {
  try {
    const info = await fs.lstat(path.join(labPrismTapsRoot(outputDir), ...relative.split("/")), { bigint: true });
    return info.isFile() ? stampOf(relative, info) : null;
  } catch {
    return null;
  }
}

export type LabPrismTapRead =
  | { readonly ok: true; readonly path: string; readonly sha256: string; readonly bytes: Buffer; readonly stamp: LabPrismTapStamp }
  | { readonly ok: false; readonly status: 400 | 409 | 410; readonly error: string };

/**
 * THE ONE READER OF A TAP FILE'S BYTES. Every consumer (the byte route here,
 * the Prism's derivation in lib/lab/lab-prism-derive-server.ts) reads through
 * it, so no tensor is ever used whose bytes do not re-hash to the SHA-256 the
 * Run's receipt records: 400 for a path the receipt does not list, 410 when
 * retention removed the file, 409 when its bytes changed. Never throws.
 */
export async function readLabPrismTapBytes(
  value: GenerationReceiptJsonObject,
  runId: string,
  requestedPath: string,
  outputDir: string = OUTPUT_DIR,
  limits: { readonly maxBytes?: number } = {},
): Promise<LabPrismTapRead> {
  const listedFile = labPrismListedTap(value, runId, requestedPath);
  if (!listedFile) return { ok: false, status: 400, error: "path must be one of the tensor files this Run's receipt lists." };
  const cap = limits.maxBytes ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isSafeInteger(listedFile.bytes) || listedFile.bytes < 0 || !Number.isSafeInteger(cap) || cap < 0 || listedFile.bytes > cap) return { ok: false, status: 409, error: "The recorded tap size exceeds this reader's byte limit." };
  const root = labPrismTapsRoot(outputDir), absolute = path.join(root, ...listedFile.path.split("/"));
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null;
  try {
    const [realRoot, realPath, lexical] = await Promise.all([fs.realpath(root), fs.realpath(absolute), fs.lstat(absolute, { bigint: true })]);
    const relative = path.relative(realRoot, realPath);
    if (relative.startsWith("..") || path.isAbsolute(relative) || lexical.isSymbolicLink() || !lexical.isFile() || lexical.nlink !== BigInt(1) || lexical.size !== BigInt(listedFile.bytes)) return { ok: false, status: 409, error: "The tap is not the recorded bounded regular file." };
    handle = await fs.open(realPath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.nlink !== BigInt(1) || before.size !== BigInt(listedFile.bytes) || before.ino !== lexical.ino || before.dev !== lexical.dev) return { ok: false, status: 409, error: "The tap changed before its bounded read." };
    const stamp = stampOf(listedFile.path, before);
    // Allocate only the receipt's validated size. Growth after open cannot enlarge this buffer.
    const bytes = Buffer.alloc(listedFile.bytes);
    for (let offset = 0; offset < bytes.length;) {
      const read = await handle.read(bytes, offset, Math.min(1024 * 1024, bytes.length - offset), offset);
      if (read.bytesRead === 0) return { ok: false, status: 409, error: "The tap shortened while being read." };
      offset += read.bytesRead;
    }
    const [after, finalPath, finalReal] = await Promise.all([handle.stat({ bigint: true }), fs.lstat(absolute, { bigint: true }), fs.realpath(absolute)]);
    if (finalReal !== realPath || !finalPath.isFile() || finalPath.isSymbolicLink() || finalPath.nlink !== BigInt(1) || after.nlink !== BigInt(1) || !labPrismTapStampHolds(stamp, stampOf(listedFile.path, after)) || !labPrismTapStampHolds(stamp, stampOf(listedFile.path, finalPath))) return { ok: false, status: 409, error: "The tap changed during its bounded read." };
    if (createHash("sha256").update(bytes).digest("hex") !== listedFile.sha256) return { ok: false, status: 409, error: `${listedFile.path} no longer re-hashes to its receipt.` };
    return { ok: true, path: listedFile.path, sha256: listedFile.sha256, bytes, stamp };
  } catch {
    return { ok: false, status: 410, error: `${listedFile.path} is unavailable. cockpit-taps prunes the oldest tap folders past its budget (${String(value.retentionMaxBytes ?? "unknown")} bytes); its recorded hash stays in the receipt.` };
  } finally { await handle?.close().catch(() => undefined); }
}


/** A bounded live read shares the tap-file owner but has NO terminal receipt authority. */
export async function readLabPrismLiveTap(runId: string, promptId: string, step: 1 | 2, outputDir: string = OUTPUT_DIR): Promise<{
  bytes: Buffer; sha256: string; packSha256: string; indexSha256: string;
} | null> {
  if (!/^[a-f0-9-]{36}$/.test(runId) || promptId !== runId) throw new Error("Live taps require this Lab Run's accepted prompt.");
  const root = await fs.realpath(outputDir);
  const segments = [LAB_PRISM_TAPS_SUBFOLDER, runId, "stage1", "tap"];
  const folder = path.join(root, ...segments);
  async function regular(name: string, cap: number): Promise<Buffer> {
    let parent = root;
    for (const segment of segments) {
      parent = path.join(parent, segment);
      if (!(await fs.lstat(parent)).isDirectory()) throw new Error("A live tap ancestor is not a regular directory.");
    }
    const file = path.join(folder, name);
    if (await fs.realpath(file) !== file) throw new Error("A live tap path leaves its Run folder.");
    const named = await fs.lstat(file);
    if (!named.isFile() || named.size <= 0 || named.size > cap) throw new Error("Live tap exceeds its bounded regular-file contract.");
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.ino !== named.ino || before.dev !== named.dev || before.size <= 0 || before.size > cap) throw new Error("Live tap exceeds its bounded regular-file contract.");
      const bytes = Buffer.alloc(before.size + 1);
      let used = 0;
      while (used < bytes.length) { const got = await handle.read(bytes, used, bytes.length - used, used); if (!got.bytesRead) break; used += got.bytesRead; }
      const after = await handle.stat();
      if (used !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs
        || await fs.realpath(file) !== file) throw new Error("Live tap changed during its read.");
      return bytes.subarray(0, used);
    } finally { await handle.close(); }
  }
  try {
    const rawIndex = await regular("index.json", 256 * 1024);
    const index = record(JSON.parse(rawIndex.toString("utf8")));
    if (!index || index.schema !== SCHEMA || index.promptId !== promptId || index.label !== "stage1" || index.stream !== "tap"
      || index.kind !== "tap" || String(index.samplerNode) !== "1023" || typeof index.pack !== "string" || !SHA256.test(index.pack)
      || !Array.isArray(index.files)) throw new Error("Live tap index does not identify this Run's stage-1 sampler callback.");
    const name = `step-${String(step).padStart(3, "0")}`;
    const relative = `${runId}/stage1/tap/${name}.safetensors`;
    const matches = index.files.map(record).filter((entry) => entry?.name === name);
    if (matches.length === 0) return null;
    const entry = matches[0];
    if (matches.length !== 1 || !entry || entry.path !== relative || entry.step !== step || typeof entry.sha256 !== "string"
      || !SHA256.test(entry.sha256) || !Number.isSafeInteger(entry.bytes)) throw new Error("Live callback identity is malformed.");
    const bytes = await regular(`${name}.safetensors`, 64 * 1024 * 1024);
    if (bytes.length !== entry.bytes || createHash("sha256").update(bytes).digest("hex") !== entry.sha256) throw new Error("Live callback bytes do not match the atomic index.");
    if (bytes.length < 8) throw new Error("Live callback has no tensor header.");
    const headerBytes = Number(bytes.readBigUInt64LE(0));
    if (!Number.isSafeInteger(headerBytes) || headerBytes < 2 || headerBytes > 64 * 1024 || headerBytes + 8 > bytes.length) throw new Error("Live callback header is outside its bound.");
    const header = record(JSON.parse(bytes.subarray(8, headerBytes + 8).toString("utf8"))), metadata = record(header?.__metadata__);
    if (metadata?.schema !== SCHEMA || metadata.pack !== index.pack || metadata.label !== "stage1" || metadata.stream !== "tap" || metadata.step !== String(step)) throw new Error("Live callback metadata disagrees with its index.");
    return { bytes, sha256: entry.sha256, packSha256: index.pack, indexSha256: createHash("sha256").update(rawIndex).digest("hex") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Exact metadata paths written by the tap owner; this read grants no Run authority. */
export async function readLabPrismMetadataBytes(
  runId: string,
  relative: string,
  outputDir: string = OUTPUT_DIR,
  expected: {sha256:string;bytes:number}|null = null,
): Promise<LabPrismTapRead> {
  const allowed = new Set([
    `${runId}/manifest.json`,
    ...(["stage1", "stage2"] as const).map(stage => `${runId}/${stage}/picture-text-v1/index.json`),
    `${runId}/instrumentation/attention-declaration-v1/index.json`,
    `${runId}/instrumentation/attention-declaration-failure-v1/index.json`,
  ]);
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runId) || !allowed.has(relative))
    return {ok:false,status:400,error:"Metadata path must name this Run's exact attention index or manifest."};
  const cap=2*1024*1024;
  if(expected&&(!SHA256.test(expected.sha256)||!Number.isSafeInteger(expected.bytes)||expected.bytes<1||expected.bytes>cap))
    return {ok:false,status:409,error:"Recorded metadata exceeds its bounded byte contract."};
  let handle: Awaited<ReturnType<typeof fs.open>>|null=null;
  try {
    const root=await fs.realpath(labPrismTapsRoot(outputDir));
    const segments=relative.split('/');let parent=root;
    for(const segment of segments.slice(0,-1)){
      parent=path.join(parent,segment);const info=await fs.lstat(parent);
      if(!info.isDirectory()||info.isSymbolicLink())return {ok:false,status:409,error:"Attention metadata ancestor is not a regular directory."};
    }
    const absolute=path.join(root,...segments),real=await fs.realpath(absolute),named=await fs.lstat(absolute,{bigint:true});
    if(real!==absolute||!named.isFile()||named.isSymbolicLink()||named.nlink!==BigInt(1)||named.size<BigInt(1)||named.size>BigInt(cap)||(expected&&named.size!==BigInt(expected.bytes)))
      return {ok:false,status:409,error:"Attention metadata is not the recorded bounded regular file."};
    handle=await fs.open(absolute,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
    const before=await handle.stat({bigint:true}),stamp=stampOf(relative,before);
    if(!before.isFile()||before.nlink!==BigInt(1)||!labPrismTapStampHolds(stamp,stampOf(relative,named)))
      return {ok:false,status:409,error:"Attention metadata changed before read."};
    const bytes=Buffer.alloc(Number(before.size));
    for(let offset=0;offset<bytes.length;){const read=await handle.read(bytes,offset,Math.min(65536,bytes.length-offset),offset);if(read.bytesRead===0)return {ok:false,status:409,error:"Attention metadata shortened during read."};offset+=read.bytesRead;}
    const[after,finalPath,finalReal]=await Promise.all([handle.stat({bigint:true}),fs.lstat(absolute,{bigint:true}),fs.realpath(absolute)]);
    if(finalReal!==absolute||!finalPath.isFile()||finalPath.isSymbolicLink()||finalPath.nlink!==BigInt(1)||after.nlink!==BigInt(1)||!labPrismTapStampHolds(stamp,stampOf(relative,after))||!labPrismTapStampHolds(stamp,stampOf(relative,finalPath)))
      return {ok:false,status:409,error:"Attention metadata changed during read."};
    const sha256=createHash('sha256').update(bytes).digest('hex');
    if(expected&&sha256!==expected.sha256)return {ok:false,status:409,error:"Attention metadata differs from its recorded hash."};
    return {ok:true,path:relative,sha256,bytes,stamp};
  }catch{return {ok:false,status:410,error:"Attention metadata is unavailable; retention may have removed this Run's files."};}
  finally{await handle?.close().catch(()=>undefined);}
}
