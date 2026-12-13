import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { emitCode } from "@/lib/signal/emit";
import { midiToStepEvents, parseMidi } from "@/lib/signal/midi-import";
import { setPattern } from "@/lib/signal/edit";
import { getTrack, updateTrack } from "@/lib/signal/store-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

/**
 * Import a .mid into one lane: notes quantize to the 16th grid and spread
 * across the track's sections from bar 0; the lane auto-locks. Drum-channel
 * files map GM notes back to our kit. Multipart form: "midi" file + "laneId".
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (its body is a multipart file, not JSON), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data"] });
  if (refused) return refused;
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Expected multipart form data." }, { status: 400 });
  }
  const file = form.get("midi");
  const laneId = String(form.get("laneId") ?? "");
  const lane = track.spec.lanes.find((l) => l.id === laneId);
  if (!(file instanceof File) || file.size > 2_000_000) {
    return NextResponse.json({ error: "A .mid file (≤2MB) is required." }, { status: 400 });
  }
  if (!lane) return NextResponse.json({ error: "Unknown lane." }, { status: 400 });

  const parsed = parseMidi(new Uint8Array(await file.arrayBuffer()));
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const placed = midiToStepEvents(parsed, lane.kind);
  if (placed.length === 0) {
    return NextResponse.json(
      { error: lane.kind === "drums" ? "No GM drum notes found." : "No tonal notes found (drum-channel only?)." },
      { status: 400 },
    );
  }

  // Spread absolute steps across sections; notes beyond the track are dropped.
  let spec = track.spec;
  let imported = 0;
  for (const section of spec.sections) {
    const start = section.startBar * spec.stepsPerBar;
    const steps = section.bars * spec.stepsPerBar;
    const events = placed
      .filter((p) => p.step >= start && p.step < start + steps)
      .map((p) => ({ ...p.ev, step: p.step - start }));
    if (events.length === 0) continue;
    imported += events.length;
    spec = setPattern(spec, lane.id, section.id, events);
  }
  if (imported === 0) {
    return NextResponse.json({ error: "All notes fell outside the track length." }, { status: 400 });
  }
  try {
    compileSpec(spec);
  } catch (e) {
    const msg = e instanceof CompileError ? e.message : "Imported pattern failed to compile.";
    return NextResponse.json({ error: msg }, { status: 422 });
  }
  const updated = await updateTrack(trackId, { spec, code: emitCode(spec), render: null });
  return NextResponse.json({ track: updated, imported, dropped: placed.length - imported });
}
