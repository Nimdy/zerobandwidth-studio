import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { renderSong } from "@/lib/signal/dsp";
import { setTrackRender, getTrack } from "@/lib/signal/store-server";
import { toWav } from "@/lib/signal/wav-server";
import { saveInputFile, removeInputFile } from "@/lib/comfy/comfy-io";
import { loadSampleBuffers } from "@/lib/signal/sample-server";
import { computeWaveData } from "@/lib/signal/peaks";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

/**
 * Render the track to a WAV in ComfyUI's input dir (same home as uploaded
 * songs, so slicing/analysis/radio all work unchanged). Pure CPU math at
 * ~230x realtime — a 5-minute song lands in about a second, so this runs
 * inline rather than through the GPU job queue.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  const body = (await req.json().catch(() => null)) as { loudness?: "streaming" | "club" } | null;
  const loudness = body?.loudness === "club" ? "club" : "streaming";

  try {
    const compiled = compileSpec(track.spec);
    const sampleBuffers = await loadSampleBuffers(track.spec.samples);
    const pcm = renderSong(compiled, { loudness, sampleBuffers });
    const wav = toWav(pcm);
    const filename = `signal_${trackId.slice(0, 8)}_${track.controls.seed}${loudness === "club" ? "_club" : ""}.wav`;
    if (track.render && track.render.filename !== filename) {
      await removeInputFile({ filename: track.render.filename, subfolder: "", type: "input" }).catch(() => {});
    }
    await saveInputFile(filename, new Uint8Array(wav));
    // Frequency-colored waveform data (overview + scrolling detail) rides
    // the render — file-mode preview can't decode a 120MB WAV in-browser.
    const wave = computeWaveData(pcm.left, pcm.right, pcm.sampleRate);
    const updated = await setTrackRender(trackId, {
      filename,
      durationSeconds: Math.round((pcm.left.length / pcm.sampleRate) * 10) / 10,
      sampleRate: pcm.sampleRate,
      renderedAt: new Date().toISOString(),
      peaks: wave.peaks,
      bands: wave.bands,
      bandsLow: wave.bandsLow,
      detail: wave.detail,
    });
    return NextResponse.json({ track: updated, warnings: compiled.warnings });
  } catch (e) {
    if (e instanceof CompileError) return NextResponse.json({ error: e.message.slice(0, 300) }, { status: 422 });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Rendering a Signal track failed", e);
    return NextResponse.json({ error: "Render failed." }, { status: 422 });
  }
}
