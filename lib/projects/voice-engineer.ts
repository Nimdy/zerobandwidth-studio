import "server-only";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import os from "node:os";
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import type { ComfyRef } from "./types";
import { probeClipSeconds, refToPath, resolveFfmpeg } from "../comfy/ffmpeg";

const execFileP = promisify(execFile);

/**
 * Voice Studio's engineering rack — pure DSP over the bundled ffmpeg (its
 * build ships the rubberband filter, validated on this rig), so it is CPU-only
 * and never touches the GPU guardian. The rack's knobs are SEPARABLE, which
 * plain resampling can't do:
 *  - pitchSemis: pitch shift with formants PRESERVED (same person, deeper/higher)
 *  - formantSemis: formant-ONLY shift at constant pitch (changes the apparent
 *    size/age/gender of the speaker — the "engineer it into another voice" knob).
 *    Trick: asetrate shifts pitch+formants together, then rubberband corrects
 *    the pitch back with formants preserved — the formant shift remains.
 *  - speed: tempo without pitch change
 *  - tiltDb: spectral tilt (negative = darker, positive = brighter)
 *  - cleanup: highpass rumble cut + loudness normalize to -18 LUFS
 */
export interface VoiceRackParams {
  pitchSemis?: number; // -12..12
  formantSemis?: number; // -6..6
  speed?: number; // 0.5..2
  tiltDb?: number; // -8..8
  cleanup?: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const semisToRatio = (s: number) => Math.pow(2, s / 12);

export function buildRackFilter(params: VoiceRackParams, sampleRate = 44100): string {
  // Uploaded takes and browser recordings have their own sample rates. Give
  // asetrate the declared processing rate before it changes formants, or an
  // 8 kHz take is sped up as though its existing samples arrived at 44.1 kHz.
  const chain: string[] = [`aresample=${sampleRate}`];
  const pitch = clamp(params.pitchSemis ?? 0, -12, 12);
  const formant = clamp(params.formantSemis ?? 0, -6, 6);
  const speed = clamp(params.speed ?? 1, 0.5, 2);
  const tilt = clamp(params.tiltDb ?? 0, -8, 8);
  if (params.cleanup !== false) chain.push("highpass=f=60");
  if (Math.abs(formant) > 0.01) {
    const k = semisToRatio(formant);
    const ki = semisToRatio(-formant);
    chain.push(
      `asetrate=${sampleRate}*${k.toFixed(6)}`,
      `aresample=${sampleRate}`,
      `atempo=${ki.toFixed(6)}`,
      `rubberband=pitch=${ki.toFixed(6)}:formant=preserved`,
    );
  }
  if (Math.abs(pitch) > 0.01) chain.push(`rubberband=pitch=${semisToRatio(pitch).toFixed(6)}:formant=preserved`);
  if (Math.abs(speed - 1) > 0.005) chain.push(`rubberband=tempo=${speed.toFixed(4)}`);
  if (Math.abs(tilt) > 0.05) chain.push(`treble=g=${tilt.toFixed(1)}`, `bass=g=${(-tilt * 0.6).toFixed(1)}`);
  if (params.cleanup !== false) chain.push("loudnorm=I=-18:TP=-1.5");
  chain.push(`aresample=${sampleRate}`);
  return chain.join(",");
}

/** Run the rack over a library take → a new WAV in ComfyUI's voices folder. */
export async function engineerVoice(
  source: ComfyRef,
  params: VoiceRackParams,
): Promise<{ ref: ComfyRef; durationSec: number }> {
  const bin = await resolveFfmpeg();
  const ref: ComfyRef = {
    filename: `engineered_${randomUUID()}.wav`,
    subfolder: "audio/voices",
    type: "output",
  };
  const out = refToPath(ref);
  await fs.mkdir(path.dirname(out), { recursive: true });
  await execFileP(bin, ["-y", "-i", refToPath(source), "-af", buildRackFilter(params), "-ac", "1", out], {
    timeout: 120_000,
  });
  let durationSec = await probeClipSeconds(ref).catch(() => 0);
  if (!durationSec) {
    // ffprobe-less fallback: ffmpeg prints the Duration header on stderr
    const probe = await execFileP(bin, ["-i", out, "-f", "null", "-"], { timeout: 30_000 }).catch(
      (e) => e as { stderr?: string },
    );
    const m = /Duration:\s*(\d+):(\d+):(\d+\.\d+)/.exec(String((probe as { stderr?: string }).stderr ?? ""));
    if (m) durationSec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return { ref, durationSec };
}


/**
 * Suno-ready export: the selected takes concatenated to ONE clean mono WAV,
 * capped at 60s (Suno's upload sweet spot is 30-60s of continuous voice).
 */
export async function exportVoicePack(sources: ComfyRef[]): Promise<{ path: string; seconds: number }> {
  if (!sources.length) throw new Error("No takes selected.");
  const bin = await resolveFfmpeg();
  const tmp = path.join(os.tmpdir(), `voice-pack-${randomUUID()}.wav`);
  const inputs = sources.flatMap((s) => ["-i", refToPath(s)]);
  const n = sources.length;
  const filter = `${sources.map((_, i) => `[${i}:a]`).join("")}concat=n=${n}:v=0:a=1,aresample=44100,loudnorm=I=-16:TP=-1.5[out]`;
  await execFileP(
    bin,
    [...inputs, "-filter_complex", filter, "-map", "[out]", "-t", "60", "-ac", "1", "-y", tmp],
    { timeout: 120_000 },
  );
  // -f null probe: ffmpeg prints the Duration header even without ffprobe
  const probe = await execFileP(bin, ["-i", tmp, "-f", "null", "-"], { timeout: 30_000 }).catch((e) => e as { stderr?: string });
  const m = /Duration:\s*(\d+):(\d+):(\d+\.\d+)/.exec(String((probe as { stderr?: string }).stderr ?? ""));
  const seconds = m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  return { path: tmp, seconds };
}
