import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { emitCode } from "@/lib/signal/emit";
import { generateSpec, regenerateLane } from "@/lib/signal/generator";
import { directWithBrain } from "@/lib/signal/brain-composer";
import { getTrack, updateTrack } from "@/lib/signal/store-server";
import { validateControls } from "@/lib/signal/validate";
import type { SignalSpec } from "@/lib/signal/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ trackId: string }> };

/**
 * Director-style tweaks: "make the drop harder", "less melody, more pulse".
 * The brain maps the instruction to bounded control/lane ops; everything is
 * clamped, validated, and compile-checked before it lands — raw model output
 * never touches playback.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { trackId } = await params;
  const track = await getTrack(trackId);
  if (!track) return NextResponse.json({ error: "Track not found." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { instruction?: string } | null;
  const instruction = body?.instruction?.trim().slice(0, 300);
  if (!instruction) return NextResponse.json({ error: "Say what to change." }, { status: 400 });

  const ops = await directWithBrain(instruction, track);
  if (!ops) {
    return NextResponse.json(
      { error: "The brain is offline or couldn't parse that. Try the sliders, or start the brain (brain/brain-server.sh --start)." },
      { status: 503 },
    );
  }

  let controls = track.controls;
  let spec: SignalSpec = track.spec;
  const changedControls = Object.keys(ops.controls).length > 0;
  if (changedControls) {
    const validated = validateControls({ ...track.controls, ...ops.controls });
    if (!("error" in validated)) {
      controls = validated.controls;
      const fresh = generateSpec(controls);
      spec = {
        ...fresh,
        lanes: fresh.lanes.map((lane) => {
          const prev = track.spec.lanes.find((l) => l.id === lane.id);
          if (!prev) return lane;
          return {
            ...lane,
            patterns: prev.locked ? prev.patterns : lane.patterns,
            locked: prev.locked,
            muted: prev.muted,
            gain: prev.gain,
            pan: prev.pan,
          };
        }),
      };
    }
  }
  for (const op of ops.lanes) {
    if (op.regenerate) {
      spec = regenerateLane(controls, spec, op.id, (track.controls.seed + instruction.length) % 1e6);
    }
    spec = {
      ...spec,
      lanes: spec.lanes.map((lane) =>
        lane.id === op.id
          ? {
              ...lane,
              gain: op.gain ?? lane.gain,
              muted: op.muted ?? lane.muted,
            }
          : lane,
      ),
    };
  }

  try {
    compileSpec(spec);
  } catch (e) {
    const msg = e instanceof CompileError ? e.message : "The change didn't compile.";
    return NextResponse.json({ error: msg }, { status: 422 });
  }
  const updated = await updateTrack(trackId, {
    controls,
    spec,
    code: emitCode(spec),
    render: null,
  });
  return NextResponse.json({ track: updated, note: ops.note });
}
