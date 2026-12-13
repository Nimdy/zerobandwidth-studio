import { readWorkerPrismFacePreview } from "./prism-face-read-server";
import "server-only";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { decodeVerifiedPrismTinyTap, TINY_DECODER_MANIFEST_SHA256, type VerifiedPrismTinyInput } from "@/lib/lab/lab-prism-tiny-decoder-server";
import { LTX25_LAB_PRISM_PACKAGES } from "@/lib/comfy/ltx25-lab-prism-packages";
import { readLabRun } from "@/lib/lab/lab-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { readLabPrismLiveTap } from "@/lib/lab/lab-prism-taps-server";
import { asVideoLatent, latentRgb, parseSafetensors, PRISM_DERIVATION_VERSION } from "@/lib/lab/viz/prism-derive";
import { hasLabPrismPreview, type LabPrismPreview, type LabPrismPreviewImage } from "@/lib/lab/lab-prism-preview";
import { refusalText } from "@/lib/server/refusal-text";

const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
export interface LabPrismPreviewDependencies {
  readRun: typeof readLabRun; readReceipt: typeof readGenerationReceipt; readTap: typeof readLabPrismLiveTap;
  decodeTiny?: typeof decodeVerifiedPrismTinyTap;
  readWorkerPreview?: typeof readWorkerPrismFacePreview;
}
const defaults: LabPrismPreviewDependencies = { readRun: readLabRun, readReceipt: readGenerationReceipt, readTap: readLabPrismLiveTap };
const pngs = new Map<string, Pick<LabPrismPreviewImage, "png" | "latentFrames" | "latentShape">>();
const tinyPictures = new Map<string, { sourceKey: string; picture: Pick<LabPrismPreviewImage, "png" | "tiny"> }>();
let activeRgb: { runId: string; promise: Promise<LabPrismPreview> } | null = null;
type TinyFlight = { runId: string; key: string; controller: AbortController; consumers: Set<symbol>; promise: Promise<LabPrismPreview> };
let activeTiny: TinyFlight | null = null;

async function depictTiny(input: VerifiedPrismTinyInput, signal: AbortSignal | undefined, decode: typeof decodeVerifiedPrismTinyTap) {
  const sourceKey = JSON.stringify([input.runId, input.promptId, input.callbackIndex, input.tap.sha256, input.tap.packSha256, input.tap.indexSha256, TINY_DECODER_MANIFEST_SHA256]);
  const cached = [...tinyPictures.values()].find(entry => entry.sourceKey === sourceKey);
  if (cached) return { status: "available" as const, picture: { ...cached.picture, tiny: { ...cached.picture.tiny!, cached: true } } };
  if (signal?.aborted) return { status: "unavailable" as const, reason: "CPU preview was cancelled." };
  const result = await decode(input, { signal });
  if (result.status !== "available") return result;
  if (signal?.aborted) return { status: "unavailable" as const, reason: "CPU preview was cancelled." };
  const preview = result.preview;
  const png = await sharp({ create: { width: 960 * 3, height: 544, channels: 3, background: "#000" } }).composite(
    preview.frames.map((frame, index) => ({ input: Buffer.from(frame.png, "base64"), left: index * 960, top: 0 })),
  ).png().toBuffer();
  if (signal?.aborted) return { status: "unavailable" as const, reason: "CPU preview was cancelled." };
  const picture: Pick<LabPrismPreviewImage, "png" | "tiny"> = {
    png: `data:image/png;base64,${png.toString("base64")}`,
    tiny: { architecture: preview.architecture, manifestSha256: preview.manifestSha256, weightsSha256: preview.weightsSha256,
      runtime: preview.runtime, decodedShape: preview.decodedShape, outputFrames: preview.frames.map(frame => frame.frame),
      outputPngSha256: preview.frames.map(frame => frame.sha256), temporal: preview.temporal, cached: false },
  };
  // Cached provenance names the runtime that produced these pixels, never the
  // runtime installed today. No cross-platform byte-equivalence is implied.
  const runtimeHash = createHash("sha256").update(JSON.stringify(preview.runtime)).digest("hex");
  if (tinyPictures.size >= 4) tinyPictures.delete(tinyPictures.keys().next().value!);
  tinyPictures.set(`${sourceKey}:${runtimeHash}`, { sourceKey, picture });
  return { status: "available" as const, picture };
}

/** CPU only, three time cells. A hash cache never bypasses the live file's bounded verified read. */
async function depict(bytes: Uint8Array, sha256: string) {
  // The generic parser accepts broad tensor files. Bound its allocation before invoking it.
  if (bytes.byteLength < 8 || bytes.byteLength > 64 * 1024 * 1024) throw new Error("Callback file size is outside the preview bound.");
  const headerBytes = Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0, true));
  if (!Number.isSafeInteger(headerBytes) || headerBytes < 2 || headerBytes > 64 * 1024 || headerBytes + 8 > bytes.byteLength) throw new Error("Callback header is outside the preview bound.");
  const header = object(JSON.parse(new TextDecoder().decode(bytes.subarray(8, headerBytes + 8))));
  const entries = Object.entries(header ?? {}).filter(([name]) => name !== "__metadata__");
  if (!header || entries.length > 8 || entries.reduce((sum, [, entry]) => {
    const shape = object(entry)?.shape;
    if (!Array.isArray(shape) || shape.length > 5 || shape.some((n) => !Number.isSafeInteger(n) || n < 1)) return Number.POSITIVE_INFINITY;
    return sum + shape.reduce((count: number, n: number) => count * n, 1);
  }, 0) > 16_777_216) throw new Error("Callback tensor allocation exceeds the preview bound.");
  const key = `${PRISM_DERIVATION_VERSION}:${sha256}`;
  const cached = pngs.get(key); if (cached) return cached;
  const tensor = parseSafetensors(bytes).get("x0/video");
  if (!tensor) throw new Error("Callback has no x0/video tensor; raw predictions and final samples are not substituted.");
  const latent = asVideoLatent(tensor);
  if (latent.channels !== 128 || latent.frames < 1 || latent.height < 1 || latent.width < 1 || latent.frames > 128 || latent.height > 128 || latent.width > 128 || tensor.data.length > 8_388_608
    || !tensor.data.every(Number.isFinite)) throw new Error("Callback tensor exceeds the finite bounded LTXAV depiction contract.");
  const latentFrames = [...new Set([0, Math.floor(latent.frames / 2), latent.frames - 1])];
  // Select before projecting: only these three cells incur the RGB matrix multiplication.
  const pixels = latent.height * latent.width, selected = new Float32Array(128 * latentFrames.length * pixels);
  for (let c = 0; c < 128; c++) for (let t = 0; t < latentFrames.length; t++) selected.set(latent.data.subarray((c * latent.frames + latentFrames[t]) * pixels, (c * latent.frames + latentFrames[t] + 1) * pixels), (c * latentFrames.length + t) * pixels);
  const rgb = latentRgb({ ...latent, frames: latentFrames.length, data: selected });
  const strip = Buffer.alloc(pixels * latentFrames.length * 3);
  for (let t = 0; t < latentFrames.length; t++) for (let y = 0; y < latent.height; y++) Buffer.from(rgb.subarray((t * pixels + y * latent.width) * 3, (t * pixels + (y + 1) * latent.width) * 3)).copy(strip, (y * latent.width * latentFrames.length + t * latent.width) * 3);
  const png = await sharp(strip, { raw: { width: latent.width * latentFrames.length, height: latent.height, channels: 3 } }).png().toBuffer();
  const value = { png: `data:image/png;base64,${png.toString("base64")}`, latentFrames, latentShape: [...tensor.shape] };
  if (pngs.size >= 4) pngs.delete(pngs.keys().next().value!); pngs.set(key, value); return value;
}

export async function readLabPrismPreview(runId: string, deps: LabPrismPreviewDependencies = defaults, options: { depiction?: "rgb" | "tiny"; callbackIndex?: 1 | 2; expectedSha256?: string; signal?: AbortSignal } = {}): Promise<LabPrismPreview> {
  const result: LabPrismPreview = { runId, promptId: null, status: "unavailable", reason: null, source: "live-unsealed-callback-x0", images: [] };
  const run = deps.readRun(runId);
  if (!run || !hasLabPrismPreview(run.packageId)) return { ...result, reason: "Live depiction is available only for supported observed Prism Lab lanes." };
  const receipt = deps.readReceipt(runId);
  const recorded = await (deps.readWorkerPreview ?? readWorkerPrismFacePreview)(run, receipt);
  if (recorded) return recorded;
  if (!["running", "stopping"].includes(run.status) || run.output) return { ...result, reason: "This Run is not awaiting a live picture; its recorded result remains authoritative." };
  const accepted = receipt.history.find((entry) => entry.eventKey === "submitted-graph:accepted" && entry.link === "submitted-graph" && entry.state === "present");
  const payload = object(accepted?.payload), graph = object(payload?.graph);
  const sampler = object(graph?.["1023"]), samplerInputs = object(sampler?.inputs), tap = object(graph?.["1201"]), tapInputs = object(tap?.inputs);
  const guider = object(graph?.["1022"]), guiderInputs = object(guider?.inputs);
  const supported = LTX25_LAB_PRISM_PACKAGES.find((entry) => entry.packageId === run.packageId);
  const pack = object(receipt.links["workflow-package"].latestEvent?.payload);
  if (receipt.status !== "available" || receipt.run?.id !== runId || receipt.run.promptId !== runId || payload?.promptId !== runId
    || !supported || pack?.packageId !== run.packageId || pack.revisionId !== `${supported.packageId}@sha256:${supported.sourceSha256}`
    || pack.rawSourceSha256 !== supported.sourceSha256 || pack.sourceGraphSha256 !== supported.sourceGraphSha256
    || sampler?.class_type !== "SamplerCustomAdvanced" || tap?.class_type !== "CockpitLatentTap"
    || tapInputs?.label !== "stage1" || JSON.stringify(samplerInputs?.guider) !== '["1201",0]'
    || JSON.stringify(tapInputs?.guider) !== '["1022",0]' || guider?.class_type !== "CockpitObservingGuider"
    || guiderInputs?.label !== "stage1" || guiderInputs?.real_pass !== "alone" || guiderInputs?.cfg !== 1) return { ...result, reason: "The accepted receipt does not establish this Run's stage-1 Prism callback." };
  result.promptId = runId;
  for (const callbackIndex of [1, 2] as const) {
    try {
      if (options.signal?.aborted) break;
      const tap = await deps.readTap(runId, runId, callbackIndex);
      if (!tap) continue;
      const image: LabPrismPreviewImage = { step: callbackIndex === 1 ? 2 : 3, callbackIndex, sha256: tap.sha256, packSha256: tap.packSha256, indexSha256: tap.indexSha256, ...await depict(tap.bytes, tap.sha256) };
      if (options.depiction === "tiny" && options.callbackIndex === callbackIndex) {
        if (tap.sha256 !== options.expectedSha256) { result.tinyReason = "Callback bytes changed since the displayed RGB depiction; no CPU decode was started."; result.images.push(image); continue; }
        try {
          const tiny = await depictTiny({ runId, promptId: runId, callbackIndex, tap }, options.signal, deps.decodeTiny ?? decodeVerifiedPrismTinyTap);
          if (tiny.status === "available") Object.assign(image, tiny.picture);
          else result.tinyReason = tiny.reason;
        } catch (error) { result.tinyReason = refusalText(error, "CPU decoding is unavailable; RGB depiction retained.", "Decoding a Prism preview on the CPU failed"); }
      }
      result.images.push(image);
    } catch (error) { result.reason = refusalText(error, "The callback could not be read.", "Reading a Prism preview callback failed"); }
  }
  // Rendering may finish while a CPU child is working. Do not publish a late
  // depiction over the accepted output, including to clients with stale listings.
  const latest = deps.readRun(runId);
  if (options.signal?.aborted || !latest || !["running", "stopping"].includes(latest.status) || latest.output) return { ...result, images: [], status: "unavailable", reason: options.signal?.aborted ? "Preview request was cancelled." : "This Run has settled; its recorded output is authoritative." };
  result.status = result.images.length ? "available" : result.reason ? "unavailable" : "waiting";
  result.reason ??= result.images.length === 2 ? null : "Step 2 or 3 has not been recorded, or its retained tensor is missing.";
  return result;
}

/** Shared requests may detach independently. Only the last subscriber cancels
 * its child; release of the CPU slot waits for the existing process owner. */
export async function labPrismPreviewResponse(runId: string, options: { depiction?: "rgb" | "tiny"; callbackIndex?: 1 | 2; expectedSha256?: string; signal?: AbortSignal } = {}, deps: LabPrismPreviewDependencies = defaults): Promise<Response> {
  const headers = { "Cache-Control": "no-store" };
  if (!/^[a-f0-9-]{36}$/.test(runId)) return Response.json({ error: "Invalid Run id." }, { status: 400, headers });
  if (options.signal?.aborted) return Response.json({ error: "Preview request was cancelled." }, { status: 499, headers });
  // Immutable listing intent routes opted-in requests before either process-local decoder/cache owner.
  if (deps.readRun(runId)?.earlyFaceObservation?.requested) {
    try { return Response.json(await readLabPrismPreview(runId,deps),{headers}); }
    catch { return Response.json({error:"Recorded worker observation is unavailable."},{status:503,headers}); }
  }
  if (options.depiction !== "tiny") {
    if (activeRgb && activeRgb.runId !== runId) return Response.json({ error: "Another RGB depiction is being read." }, { status: 503, headers });
    if (!activeRgb) activeRgb = { runId, promise: readLabPrismPreview(runId, deps) };
    const pending = activeRgb;
    try { return Response.json(await pending.promise, { headers }); }
    catch { return Response.json({ error: "Live depiction is unavailable." }, { status: 503, headers }); }
    finally { if (activeRgb === pending) activeRgb = null; }
  }
  if (![1, 2].includes(options.callbackIndex ?? 0) || !/^[a-f0-9]{64}$/.test(options.expectedSha256 ?? "")) return Response.json({ error: "CPU preview requires one exact displayed callback and source SHA." }, { status: 400, headers });
  const requestKey = `${runId}:${options.callbackIndex}:${options.expectedSha256}`;
  if (activeTiny && (activeTiny.key !== requestKey || activeTiny.controller.signal.aborted)) {
    const rgb = await readLabPrismPreview(runId, deps);
    return Response.json({ ...rgb, tinyReason: "Another CPU preview is finishing; RGB depiction retained." }, { headers });
  }
  if (!activeTiny) {
    const controller = new AbortController();
    const flight: TinyFlight = { runId, key: requestKey, controller, consumers: new Set(), promise: Promise.resolve(null as unknown as LabPrismPreview) };
    // Defer until the first subscriber exists, so even an already-aborted
    // request cannot start an unowned child.
    flight.promise = Promise.resolve().then(() => readLabPrismPreview(runId, deps, { depiction: "tiny", callbackIndex: options.callbackIndex, expectedSha256: options.expectedSha256, signal: controller.signal }))
      .finally(() => { if (activeTiny === flight) activeTiny = null; });
    activeTiny = flight;
  }
  const flight = activeTiny, token = Symbol(runId);
  flight.consumers.add(token);
  let rejectAbort: ((error: Error) => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const detach = () => {
    flight.consumers.delete(token);
    if (!flight.consumers.size) flight.controller.abort();
    rejectAbort?.(new Error("Preview request was cancelled."));
  };
  options.signal?.addEventListener("abort", detach, { once: true });
  if (options.signal?.aborted) detach();
  try { return Response.json(await Promise.race([flight.promise, aborted]), { headers }); }
  catch (error) {
    if (options.signal?.aborted) return Response.json({ error: "Preview request was cancelled." }, { status: 499, headers });
    /* A typed refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    return Response.json({ error: refusalText(error, "CPU preview is unavailable.", "A Prism CPU preview failed") }, { status: 503, headers });
  }
  finally {
    options.signal?.removeEventListener("abort", detach);
    flight.consumers.delete(token);
    if (!flight.consumers.size) flight.controller.abort();
  }
}
