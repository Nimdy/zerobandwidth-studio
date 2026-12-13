import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { renderSong } from "@/lib/signal/dsp";
import { getTrack } from "@/lib/signal/store-server";
import { toWav } from "@/lib/signal/wav-server";
import { saveInputFile } from "@/lib/comfy/comfy-io";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

/**
 * Per-lane stem export — the take-it-to-your-DAW path. Every audible lane
 * renders SOLO with skipMaster (natural in-mix balance, peak-safe, 24-bit),
 * so the stems drop onto DAW tracks and sum back to the mix; the master WAV
 * from /render is the reference. Vocals stay the artist's recorded layer —
 * these stems leave that space open.
 */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  try {
    const compiled = compileSpec(track.spec);
    const stems: { laneId: string; name: string; filename: string; seconds: number }[] = [];
    for (const lane of track.spec.lanes) {
      if (lane.muted) continue;
      const solo = {
        ...compiled,
        lanes: compiled.lanes.map((l) => ({ ...l, muted: l.id !== lane.id })),
      };
      if (solo.lanes.every((l) => l.muted)) continue;
      const hasEvents = compiled.lanes.some((l) => l.id === lane.id && l.events.length > 0);
      if (!hasEvents) continue;
      const pcm = renderSong(solo, { skipMaster: true });
      const filename = `signalstem_${trackId.slice(0, 8)}_${lane.id}.wav`;
      await saveInputFile(filename, new Uint8Array(toWav(pcm)));
      stems.push({
        laneId: lane.id,
        name: lane.name,
        filename,
        seconds: Math.round((pcm.left.length / pcm.sampleRate) * 10) / 10,
      });
    }
    return NextResponse.json({ stems });
  } catch (e) {
    if (e instanceof CompileError) return NextResponse.json({ error: e.message.slice(0, 300) }, { status: 422 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Exporting Signal stems failed", e);
    return NextResponse.json({ error: "Stem export failed." }, { status: 422 });
  }
}
