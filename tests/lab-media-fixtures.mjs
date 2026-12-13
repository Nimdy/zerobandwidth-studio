/**
 * Synthetic clips for the Lab tool tests, made by the real ffmpeg the Cockpit
 * resolves: a moving test pattern with (or without) a sine tone, written
 * under the isolated ComfyUI output root tests/setup.mjs gives every file.
 * Tiny sizes and a handful of frames, so a real 10-bit master of one takes
 * about a second on the CPU.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export async function ffmpegBinary() {
  const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
  return resolveFfmpeg();
}

/** Write a clip under the output root and return its ComfyRef, path and digest. `tone` is the sine's frequency in Hz. */
export async function writeClip({ subfolder, filename, width = 256, height = 144, frames = 25, fps = 24, audio = true, color = "testsrc2", pixelFormat = "yuv420p", tone = 440 }) {
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, subfolder);
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, filename);
  const seconds = (frames / fps).toFixed(6);
  await execFileP(await ffmpegBinary(), [
    "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `${color}=size=${width}x${height}:rate=${fps}`,
    ...(audio ? ["-f", "lavfi", "-t", seconds, "-i", `sine=frequency=${tone}:sample_rate=48000`] : []),
    "-frames:v", String(frames),
    "-map", "0:v:0", ...(audio ? ["-map", "1:a:0", "-c:a", "aac", "-b:a", "96k"] : ["-an"]),
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", pixelFormat,
    /* A 10-bit clip is H.264 High 10, as the x2 upscaler and a 10-bit ladder rung save it. */
    ...(pixelFormat === "yuv420p10le" ? ["-profile:v", "high10"] : []),
    file,
  ], { timeout: 60_000 });
  const bytes = await fs.readFile(file);
  return {
    ref: { filename, subfolder, type: "output" },
    path: file,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    byteLength: bytes.length,
  };
}

export async function fileSha256(file) {
  return createHash("sha256").update(await fs.readFile(file)).digest("hex");
}
