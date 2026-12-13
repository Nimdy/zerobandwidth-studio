import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { promises as fs } from "node:fs";
import { inputPath } from "@/lib/comfy/comfy-io";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import type { SampleClip } from "@/lib/signal/types";

const execFileP = promisify(execFile);
const PUBLIC_DIR = path.join(process.cwd(), "public");
const AUDIO_EXT = /\.(wav|mp3|m4a|flac|ogg|aiff?)$/i;

/** Resolve a SampleClip source to an absolute path — traversal-safe. */
export function resolveSamplePath(source: SampleClip["source"]): string | null {
  if (source.kind === "public") {
    const abs = path.resolve(PUBLIC_DIR, source.path.replace(/^\/+/, ""));
    if (!abs.startsWith(PUBLIC_DIR + path.sep)) return null;
    if (!AUDIO_EXT.test(abs)) return null;
    return abs;
  }
  const file = source.filename.split(/[\\/]+/).pop() ?? "";
  if (!file || !AUDIO_EXT.test(file)) return null;
  return inputPath(file);
}

/**
 * Decode any audio file to 44.1kHz stereo Float32 via ffmpeg (raw f32le
 * pipe). A 6-minute stem is ~120MB of PCM — bounded by the 8-sample cap.
 */
export async function decodeSample(
  absPath: string,
): Promise<{ left: Float32Array; right: Float32Array }> {
  const bin = await resolveFfmpeg();
  const { stdout } = await execFileP(
    bin,
    ["-hide_banner", "-nostdin", "-i", absPath, "-f", "f32le", "-ac", "2", "-ar", "44100", "-"],
    { encoding: "buffer", maxBuffer: 1 << 30, timeout: 300_000 },
  );
  const raw = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4));
  const frames = Math.floor(raw.length / 2);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    left[i] = raw[i * 2];
    right[i] = raw[i * 2 + 1];
  }
  return { left, right };
}

/** Load all of a spec's sample layers for a render. Missing files are skipped. */
export async function loadSampleBuffers(
  samples: SampleClip[] | undefined,
): Promise<Record<string, { left: Float32Array; right: Float32Array }>> {
  const out: Record<string, { left: Float32Array; right: Float32Array }> = {};
  for (const clip of (samples ?? []).slice(0, 8)) {
    if (clip.muted) continue;
    const abs = resolveSamplePath(clip.source);
    if (!abs) continue;
    try {
      await fs.access(abs);
      out[clip.id] = await decodeSample(abs);
    } catch {
      /* missing/broken file → layer silently skipped, render proceeds */
    }
  }
  return out;
}

/** Browse audio files under public/ (the user's stem folders). */
export async function listPublicAudio(): Promise<{ path: string; name: string; sizeMB: number }[]> {
  const out: { path: string; name: string; sizeMB: number }[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 3 || out.length >= 200) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) await walk(abs, depth + 1);
      else if (AUDIO_EXT.test(e.name)) {
        const st = await fs.stat(abs);
        out.push({
          path: path.relative(PUBLIC_DIR, abs),
          name: e.name.replace(AUDIO_EXT, ""),
          sizeMB: Math.round((st.size / 1048576) * 10) / 10,
        });
      }
    }
  }
  await walk(PUBLIC_DIR, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
