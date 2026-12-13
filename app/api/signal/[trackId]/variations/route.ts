import { NextResponse, type NextRequest } from "next/server";
import { compileSpec } from "@/lib/signal/compile";
import { renderSong } from "@/lib/signal/dsp";
import { auditionSeeds } from "@/lib/signal/score";
import { getTrack } from "@/lib/signal/store-server";
import { toWav } from "@/lib/signal/wav-server";
import { saveInputFile } from "@/lib/comfy/comfy-io";
import { ENERGY_LEVEL } from "@/lib/signal/presets";
import type { SignalSpec } from "@/lib/signal/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

function excerptSpec(spec: SignalSpec): SignalSpec {
  const hook = [...spec.sections].sort(
    (a, b) => ENERGY_LEVEL[b.energy] - ENERGY_LEVEL[a.energy],
  )[0];
  const bars = Math.min(8, hook.bars);
  const maxStep = bars * spec.stepsPerBar;
  return {
    ...spec,
    sections: [{ ...hook, startBar: 0, bars }],
    lanes: spec.lanes.map((lane) => ({
      ...lane,
      patterns: {
        [hook.id]: (lane.patterns[hook.id] ?? []).filter((ev) => ev.step < maxStep),
      },
    })),
  };
}

/**
 * Renders short excerpts of alternative seeds for a Signal track; the track itself is not changed.
 * Variation browser: structure filters can't rank taste, so render short
 * excerpts of candidate seeds and let ears decide. Each candidate's HOOKIEST
 * section (highest energy) is clipped to 8 bars and rendered (~0.3s each);
 * the UI plays them side by side and "keep" re-seeds the track exactly.
 * Body: optional `count` (2–6, default 4); the track's current seed is left out. Rendered on the CPU,
 * each excerpt is written as a WAV into ComfyUI's input folder (`signal_var_<track>_<seed>.wav`).
 * Returns `{ variations: [{ seed, filename, score, seconds }] }`; 404 when the track is missing.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { count?: number } | null;
  const count = Math.min(6, Math.max(2, Math.round(body?.count ?? 4)));

  // Candidate seeds: audition-ranked, current seed excluded (you have that one).
  const ranked = auditionSeeds(track.controls, count * 3).filter(
    (r) => r.seed !== track.controls.seed,
  );
  const picks = ranked.slice(0, count);
  const variations = [];
  for (const cand of picks) {
    const pcm = renderSong(compileSpec(excerptSpec(cand.spec)));
    const filename = `signal_var_${trackId.slice(0, 8)}_${cand.seed}.wav`;
    await saveInputFile(filename, new Uint8Array(toWav(pcm)));
    variations.push({
      seed: cand.seed,
      filename,
      score: Math.round(cand.score.total * 100) / 100,
      seconds: Math.round((pcm.left.length / pcm.sampleRate) * 10) / 10,
    });
  }
  return NextResponse.json({ variations });
}
