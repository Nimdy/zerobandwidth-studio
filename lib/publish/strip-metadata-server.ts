import "server-only";

import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import {
  findPublishLeaks,
  publishReportIsClean,
  publishSearchWindows,
  type PublishLeakReport,
} from "@/lib/publish/publish-words";

/**
 * STRIP A FILE FOR PUBLISHING, AND PROVE IT (Visualize v2, "before anything" 5).
 *
 * Every raw output file carries the artist's prompt: ComfyUI's SaveVideo
 * writes the whole prompt graph into the container's `prompt` tag unless it
 * runs with `--disable-metadata` (comfy_extras/nodes_video.py:185-190; the
 * Spark's argv has no such flag), and SaveImage writes `prompt` and
 * `workflow` text chunks into a PNG. So anything that leaves the Cockpit goes
 * through here first:
 *
 *   video  ffmpeg STREAM COPY of the video streams only (no audio unless the
 *          caller asks for it, no data, subtitle or attachment stream, no
 *          chapter), global and per-stream metadata dropped
 *          (`-map_metadata -1`), the muxer's own encoder tag suppressed
 *          (`-fflags +bitexact`). The packets are then hashed on both sides
 *          (ffmpeg's `streamhash` muxer): a copy whose packets differ from the
 *          source's is refused, so "stripped" can never mean "re-encoded".
 *   audio  LEFT OUT BY DEFAULT. An a2v take's track is the artist's song
 *          (MEASURED_REFERENCE §8br), and no word search can hear it. A caller
 *          that has checked the Run heard nothing (lib/publish/publish-audio.ts)
 *          may pass `audio: "keep"`; the copy then carries the source's audio
 *          packets byte for byte, hashed like the video's.
 *   png    every text and EXIF chunk (tEXt, zTXt, iTXt, eXIf) removed, every
 *          other chunk kept byte for byte; the image data (IDAT) is hashed on
 *          both sides and must match.
 *
 * Then the PROOF: the stripped bytes are searched for every three-word window
 * of the texts the caller names (a Run's graph and bindings: the artist's
 * words) and for the markers of a prompt graph. One find and the file is
 * deleted and the call refuses, naming the count and the byte offsets but
 * never the words. Nothing here reads or writes a Run, a receipt or a
 * project; it writes only the output path it is given.
 */

const execFileP = promisify(execFile);

export type PublishMediaKind = "video" | "png";

const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm"]);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Chunks that carry words or camera data, and nothing a picture needs. */
export const PNG_STRIPPED_CHUNKS: readonly string[] = Object.freeze(["tEXt", "zTXt", "iTXt", "eXIf"]);

export const PUBLISH_VIDEO_METHOD = "ffmpeg stream copy of the video only (-map 0:v -c copy; no audio track), -map_metadata -1, -map_chapters -1, -fflags +bitexact; packets hashed on both sides with streamhash";
export const PUBLISH_VIDEO_WITH_AUDIO_METHOD = "ffmpeg stream copy of video and audio only (-map 0:v -map 0:a? -c copy), -map_metadata -1, -map_chapters -1, -fflags +bitexact; packets hashed on both sides with streamhash";

/** What happens to a source's audio: left out (the default), or kept byte for byte on request. */
export type PublishAudioChoice = "drop" | "keep";
/** What the copy says about sound: the source's track was left out or kept, or the source had none. */
export type PublishAudioOutcome = "dropped" | "kept" | "none";
export const PUBLISH_PNG_METHOD = "PNG chunks tEXt, zTXt, iTXt and eXIf removed, every other chunk copied byte for byte; IDAT hashed on both sides";

export type PublishRefusalCode = "unsupported" | "tool-failed" | "streams-changed" | "metadata-kept" | "words-found";

export class PublishStripRefusal extends Error {
  readonly code: PublishRefusalCode;
  readonly report: PublishLeakReport | null;

  constructor(code: PublishRefusalCode, message: string, report: PublishLeakReport | null = null) {
    super(message);
    this.name = "PublishStripRefusal";
    this.code = code;
    this.report = report;
  }
}

export interface PublishStripResult {
  readonly kind: PublishMediaKind;
  readonly method: string;
  readonly inputSha256: string;
  readonly outputSha256: string;
  readonly outputBytes: number;
  /** Metadata keys (video) or chunk types (png) the source carried that the copy does not. Names only. */
  readonly removed: readonly string[];
  /** What the copy still carries (names only): proof of what was left, never a value. */
  readonly kept: readonly string[];
  /** Packet (video) or image-data (png) hashes, equal on both sides. */
  readonly contentHashes: readonly string[];
  /** The source's audio: left out of the copy, kept in it, or there was none (every PNG). */
  readonly audio: PublishAudioOutcome;
  readonly search: PublishLeakReport;
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function publishMediaKind(file: string, head: Uint8Array): PublishMediaKind | null {
  if (head.length >= 8 && Buffer.from(head.subarray(0, 8)).equals(PNG_SIGNATURE)) return "png";
  if (VIDEO_EXTENSIONS.has(path.extname(file).toLowerCase())) return "video";
  return null;
}

async function ffmpeg(args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await execFileP(await resolveFfmpeg(), ["-hide_banner", "-nostdin", "-loglevel", "error", ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 10 * 60_000,
    });
    return stdout;
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n").slice(0, 3).join(" ") : String(error);
    throw new PublishStripRefusal("tool-failed", `ffmpeg failed: ${detail}`);
  }
}

/**
 * The metadata keys a container carries, global and per stream, names only
 * (`stream:<key>` for a stream's), lower-cased. Read from ffmpeg's own description of the
 * input (its stderr, which lists every `Metadata:` block), because the
 * ffmetadata muxer writes the global block alone and would miss a stream
 * title. The values are never kept: they are the artist's words.
 */
export function parseFfmpegMetadataKeys(stderr: string): string[] {
  const keys = new Set<string>();
  let scope: "global" | "stream" | null = null;
  let indent = -1;
  for (const line of stderr.split("\n")) {
    const lead = line.length - line.trimStart().length;
    const trimmed = line.trim();
    if (/^Input #\d+/.test(trimmed)) { scope = "global"; indent = -1; continue; }
    if (/^Stream #\d+:\d+/.test(trimmed)) { scope = "stream"; indent = -1; continue; }
    if (/^Output #\d+/.test(trimmed)) { scope = null; continue; }
    if (trimmed === "Metadata:" && scope) { indent = lead; continue; }
    if (indent >= 0 && scope && lead > indent) {
      const match = /^([^:]+?)\s*:\s?/.exec(trimmed);
      /* Lower-cased: Matroska writes and reads its tags upper-case (PROMPT), MP4 as given. */
      if (match) keys.add(scope === "stream" ? `stream:${match[1].toLowerCase()}` : match[1].toLowerCase());
      continue;
    }
    if (lead <= indent) indent = -1;
  }
  return [...keys].sort();
}

async function containerKeys(file: string): Promise<string[]> {
  let stderr = "";
  try {
    await execFileP(await resolveFfmpeg(), ["-hide_banner", "-nostdin", "-i", file], { maxBuffer: 16 * 1024 * 1024, timeout: 60_000 });
  } catch (error) {
    /* ffmpeg with an input and no output exits 1 after describing the input: that description is the answer. */
    stderr = typeof (error as { stderr?: unknown })?.stderr === "string" ? (error as { stderr: string }).stderr : "";
  }
  if (!/Input #0/.test(stderr)) throw new PublishStripRefusal("tool-failed", "ffmpeg could not describe the file's metadata.");
  return parseFfmpegMetadataKeys(stderr);
}

/** The streams a copy maps: the video, and the audio only when it is kept. */
function streamMaps(audio: PublishAudioChoice): string[] {
  return audio === "keep" ? ["-map", "0:v", "-map", "0:a?"] : ["-map", "0:v"];
}

/** Each copied stream's packets, hashed: `index,type,SHA256=...` per line. */
async function packetHashes(file: string, audio: PublishAudioChoice): Promise<string[]> {
  const text = await ffmpeg(["-i", file, ...streamMaps(audio), "-c", "copy", "-f", "streamhash", "-hash", "sha256", "-"]);
  return text.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

const AUDIO_PACKETS = /^\d+,a,/;

interface PngChunk { readonly type: string; readonly bytes: Buffer }

export function pngChunks(bytes: Buffer): PngChunk[] {
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new PublishStripRefusal("unsupported", "The file is not a PNG.");
  const chunks: PngChunk[] = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(at);
    const end = at + 12 + length;
    if (end > bytes.length) throw new PublishStripRefusal("unsupported", "The PNG is truncated.");
    const type = bytes.toString("latin1", at + 4, at + 8);
    chunks.push({ type, bytes: bytes.subarray(at, end) });
    at = end;
    if (type === "IEND") break;
  }
  return chunks;
}

function idatHash(chunks: readonly PngChunk[]): string {
  const hash = createHash("sha256");
  for (const chunk of chunks) if (chunk.type === "IDAT") hash.update(chunk.bytes.subarray(8, chunk.bytes.length - 4));
  return hash.digest("hex");
}

async function stripPng(input: Buffer, temporary: string): Promise<{ removed: string[]; kept: string[]; hashes: string[]; audio: PublishAudioOutcome }> {
  const chunks = pngChunks(input);
  const keep = chunks.filter((chunk) => !PNG_STRIPPED_CHUNKS.includes(chunk.type));
  const out = Buffer.concat([PNG_SIGNATURE, ...keep.map((chunk) => chunk.bytes)]);
  await writeFile(temporary, out, { flag: "wx" });
  const before = idatHash(chunks);
  const after = idatHash(pngChunks(out));
  if (before !== after) throw new PublishStripRefusal("streams-changed", "The PNG's image data changed while its text was removed.");
  return {
    removed: [...new Set(chunks.filter((chunk) => PNG_STRIPPED_CHUNKS.includes(chunk.type)).map((chunk) => chunk.type))].sort(),
    kept: [...new Set(keep.map((chunk) => chunk.type))],
    hashes: [`IDAT,SHA256=${after}`],
    audio: "none",
  };
}

async function stripVideo(input: string, temporary: string, audio: PublishAudioChoice): Promise<{ removed: string[]; kept: string[]; hashes: string[]; audio: PublishAudioOutcome }> {
  const before = await containerKeys(input);
  await ffmpeg([
    "-i", input,
    ...streamMaps(audio),
    "-c", "copy",
    "-map_metadata", "-1",
    "-map_chapters", "-1",
    "-fflags", "+bitexact",
    temporary,
  ]);
  /*
   * The copy's EVERY stream against the source's chosen streams, so a track
   * that was to be left out and came back anyway is a difference like any
   * re-encode, and is refused.
   */
  const [sourceAll, sourcePackets, copyPackets, after] = await Promise.all([
    packetHashes(input, "keep"), packetHashes(input, audio), packetHashes(temporary, "keep"), containerKeys(temporary),
  ]);
  if (sourcePackets.length === 0 || sourcePackets.join("\n") !== copyPackets.join("\n")) {
    throw new PublishStripRefusal("streams-changed", "The stripped copy's packets differ from the source's: it would not be the same take.");
  }
  const sourceHasAudio = sourceAll.some((line) => AUDIO_PACKETS.test(line));
  const graphTag = after.find((key) => /^(stream:)?(prompt|workflow)$/i.test(key));
  if (graphTag) throw new PublishStripRefusal("metadata-kept", `The stripped copy still carries a ${graphTag} tag.`);
  return {
    removed: before.filter((key) => !after.includes(key)),
    kept: after,
    hashes: copyPackets,
    audio: !sourceHasAudio ? "none" : audio === "keep" ? "kept" : "dropped",
  };
}

/**
 * Write a stripped copy of `input` to `output` (which must not exist), search
 * it for the words of `texts`, and return what was done. A video's audio is
 * left out unless `options.audio` is "keep", which the caller passes only for
 * a Run it has checked heard no sound (lib/publish/publish-audio.ts). Refuses,
 * leaving no output behind, when the file is of a kind it does not know, when
 * the copy's packets or image data differ from the source's, or when any
 * window of the words (or any prompt-graph marker) is still in its bytes.
 */
export async function stripForPublish(
  input: string,
  output: string,
  texts: readonly string[],
  options: { readonly audio?: PublishAudioChoice } = {},
): Promise<PublishStripResult> {
  const audio: PublishAudioChoice = options.audio === "keep" ? "keep" : "drop";
  if (await stat(output).then(() => true, () => false)) throw new PublishStripRefusal("unsupported", "The output path already exists; a stripped copy never replaces a file.");
  const source = await readFile(input);
  const kind = publishMediaKind(input, source.subarray(0, 8));
  if (!kind) throw new PublishStripRefusal("unsupported", `A ${path.extname(input) || "file with no extension"} is not a kind this can strip (video containers and PNG).`);
  const temporary = path.join(path.dirname(output), `.publish-${randomUUID()}${path.extname(output)}`);
  try {
    const stripped = kind === "png" ? await stripPng(source, temporary) : await stripVideo(input, temporary, audio);
    const bytes = await readFile(temporary);
    const search = findPublishLeaks(bytes, publishSearchWindows(texts));
    if (!publishReportIsClean(search)) {
      throw new PublishStripRefusal(
        "words-found",
        `The stripped copy still holds ${search.windowsFound} of ${search.windowsSearched} word windows${search.graphMarkers.length > 0 ? ` and the prompt-graph markers ${search.graphMarkers.join(", ")}` : ""} (first at byte ${search.offsets[0] ?? "n/a"}); it was deleted.`,
        search,
      );
    }
    await rename(temporary, output);
    return {
      kind,
      method: kind === "png" ? PUBLISH_PNG_METHOD : audio === "keep" ? PUBLISH_VIDEO_WITH_AUDIO_METHOD : PUBLISH_VIDEO_METHOD,
      inputSha256: sha256(source),
      outputSha256: sha256(bytes),
      outputBytes: bytes.byteLength,
      removed: stripped.removed,
      kept: stripped.kept,
      contentHashes: stripped.hashes,
      audio: stripped.audio,
      search,
    };
  } finally {
    await rm(temporary, { force: true });
  }
}
