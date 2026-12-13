import "server-only";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { identifyLocalArtifact, readExactLocalArtifactBytes } from "./local-artifact-identity";
import { probeTimelineEditSource } from "./timeline-edit-media";
import type { EditPictureSize, EditSource } from "./edit-sequence";
import { EditSequenceRefusalError, type EditSourceCandidate } from "./edit-sequence-state";

const execFileP = promisify(execFile);
/** Video timing retains the existing full-decode owner; audio frames are decoded PCM samples. */
export async function probeEditSequenceSource(candidate: EditSourceCandidate, id: string): Promise<EditSource> {
  const identity = await identifyLocalArtifact(candidate.ref);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-edit-source-"));
  try {
    const input = path.join(directory, "source");
    await fs.writeFile(input, (await readExactLocalArtifactBytes(candidate.ref, identity)).bytes, { flag: "wx", mode: 0o600 });
    const bin = await resolveFfmpeg();
    let hasAudio = true;
    let metadata: { frameCount: number; fpsNumerator: number; fpsDenominator: number };
    if (candidate.kind === "video") {
      metadata = await probeTimelineEditSource(candidate.ref, candidate.takeRunId);
      let banner = "";
      try { await execFileP(bin, ["-hide_banner", "-nostdin", "-i", input], { timeout: 10000, maxBuffer: 1024 * 1024 }); }
      catch (error) { banner = (error as { stderr?: string }).stderr ?? ""; }
      hasAudio = /Stream #\d+:\d+.*Audio:/.test(banner);
    } else {
      const { stderr } = await execFileP(bin, ["-hide_banner", "-nostdin", "-loglevel", "info", "-xerror", "-err_detect", "explode", "-threads", "2", "-i", input,
        "-map", "0:a:0", "-vn", "-sn", "-dn", "-af", "asetpts=N/SR/TB,ashowinfo", "-filter_threads", "1", "-f", "null", "-"],
      { timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
      const frames = [...stderr.matchAll(/\brate:(\d+)\s+nb_samples:(\d+)/g)];
      const rate = Number(frames[0]?.[1]);
      const count = frames.reduce((sum, frame) => sum + Number(frame[2]), 0);
      if (!Number.isSafeInteger(rate) || rate <= 0 || !Number.isSafeInteger(count) || count <= 0 || frames.some(frame => Number(frame[1]) !== rate)) {
        throw new EditSequenceRefusalError("The audio source has no stable decoded sample rate or samples.");
      }
      metadata = { frameCount: count, fpsNumerator: rate, fpsDenominator: 1 };
    }
    const after = await identifyLocalArtifact(candidate.ref);
    if (after.sha256 !== identity.sha256 || after.byteLength !== identity.byteLength) throw new EditSequenceRefusalError("The edit source changed while it was being verified.");
    return { id, label: candidate.label, kind: candidate.kind, shotId: candidate.shotId, hasAudio, ref: candidate.ref,
      clipRunId: candidate.takeRunId, ...identity, frameCount: metadata.frameCount, fpsNumerator: metadata.fpsNumerator, fpsDenominator: metadata.fpsDenominator };
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}
export async function verifyEditSequenceSource(source: EditSource): Promise<void> {
  const observed = await probeEditSequenceSource({ key: source.id, label: source.label, kind: source.kind, shotId: source.shotId, takeRunId: source.clipRunId, ref: source.ref }, source.id);
  if (JSON.stringify(observed) !== JSON.stringify(source)) {
    // Object property order is not media authority.
    for (const key of ["sha256", "byteLength", "frameCount", "fpsNumerator", "fpsDenominator", "hasAudio"] as const) {
      if (observed[key] !== source[key]) throw new EditSequenceRefusalError("The media no longer matches its frozen sequence source.");
    }
  }
}
/**
 * A PICTURE'S PIXEL SIZE, as ffmpeg names it for the file the master's graph is about to decode (a private copy of a take's
 * exact bytes, or the draft's proxy), so the graph fits that picture by the shared rule (`editPictureFit`). Null when the
 * banner names no size: the picture is then contained, the safe half.
 */
export async function probeEditPictureSize(file: string): Promise<EditPictureSize | null> {
  const bin = await resolveFfmpeg();
  let banner = "";
  try { await execFileP(bin, ["-hide_banner", "-nostdin", "-i", file], { timeout: 10000, maxBuffer: 1024 * 1024 }); }
  catch (error) { banner = (error as { stderr?: string }).stderr ?? ""; }
  const line = banner.split("\n").find(row => /Stream #\d+:\d+.*: Video:/.test(row));
  const size = line ? /[,\s](\d{2,5})x(\d{2,5})[,\s]/.exec(line) : null;
  return size ? { width: Number(size[1]), height: Number(size[2]) } : null;
}
export async function verifyEditSequenceSourceBytes(source: EditSource): Promise<void> {
  const identity = await identifyLocalArtifact(source.ref);
  if (identity.sha256 !== source.sha256 || identity.byteLength !== source.byteLength) throw new EditSequenceRefusalError("The media bytes no longer match their frozen sequence source.");
}
