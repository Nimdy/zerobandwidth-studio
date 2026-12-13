import { NextResponse, type NextRequest } from "next/server";
import { compileSpec, CompileError } from "@/lib/signal/compile";
import { emitCode } from "@/lib/signal/emit";
import { generateSpec } from "@/lib/signal/generator";
import { auditionSeeds } from "@/lib/signal/score";
import { applySectionHints, composeControlsWithBrain } from "@/lib/signal/brain-composer";
import { blankSpec } from "@/lib/signal/edit";
import { createTrack, listTracks } from "@/lib/signal/store-server";
import { validateControls } from "@/lib/signal/validate";
import type { SignalControls } from "@/lib/signal/types";

export const dynamic = "force-dynamic";

/**
 * Lists every Signal track, most recently updated first.
 * Returns `{ tracks }`. Writes nothing.
 */
export async function GET() {
  return NextResponse.json({ tracks: await listTracks() });
}

/**
 * Compose a new Signal track. Controls are schema-validated, the
 * deterministic generator builds the spec, and the compiler dry-runs it
 * against event/voice budgets before anything persists.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as
    | { name?: string; controls?: Partial<SignalControls>; audition?: boolean; useBrain?: boolean; blank?: boolean }
    | null;
  const validated = validateControls(body?.controls);
  if ("error" in validated) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }
  // Seed audition (default on): roll 8 candidate seeds, score the specs
  // structurally, keep the winner — quality stops depending on seed luck.
  // Pass audition:false to reproduce an exact seed verbatim.
  const audition = body?.audition !== false;
  let controls = validated.controls;
  let brainName: string | null = null;
  let sectionHints: string[] = [];
  let composedBy: "deterministic" | "brain" = "deterministic";
  if (body?.useBrain && controls.prompt.trim()) {
    // The brain proposes; validateControls disposes. Offline → deterministic.
    const composed = await composeControlsWithBrain(controls.prompt, controls);
    if (composed) {
      controls = composed.controls;
      brainName = composed.name;
      sectionHints = composed.sectionHints;
      composedBy = "brain";
    }
  }
  let spec = generateSpec(controls);
  if (body?.blank) {
    // From-scratch mode: one empty 8-bar loop — the producer's blank canvas.
    spec = blankSpec(spec);
  }
  let auditionNote: string | null = null;
  if (!body?.blank && audition) {
    const ranked = auditionSeeds(controls, 8);
    const winner = ranked[0];
    if (winner.seed !== controls.seed) {
      controls = { ...controls, seed: winner.seed };
      spec = winner.spec;
    }
    auditionNote = `auditioned 8 seeds · picked ${winner.seed} (score ${winner.score.total.toFixed(2)})`;
  }
  spec = applySectionHints(spec, sectionHints);
  try {
    compileSpec(spec); // budget dry-run — never persist an uncompilable spec
  } catch (e) {
    const msg = e instanceof CompileError ? e.message : "Spec failed to compile.";
    return NextResponse.json({ error: msg }, { status: 422 });
  }
  const name =
    brainName ||
    (typeof body?.name === "string" && body.name.trim().slice(0, 120)) ||
    controls.prompt.slice(0, 60) ||
    `${controls.genre} ${controls.bpm}bpm`;
  const track = await createTrack({
    name,
    controls,
    spec,
    code: emitCode(spec),
    render: null,
    attachedProjectId: null,
    composedBy,
  });
  return NextResponse.json({ track, auditionNote });
}
