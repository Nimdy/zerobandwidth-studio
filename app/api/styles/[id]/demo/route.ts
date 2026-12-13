import { NextResponse, type NextRequest } from "next/server";

import {
  StyleDemoError,
  admitReviewedStyleDemo,
  previewStyleDemo,
  projectStyleDemo,
  settleReviewedStyleDemo,
} from "@/lib/projects/style-demo-server";
import { forgetStyleDemo } from "@/lib/projects/style-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Returns the style's demo clip state: the style (with `proofStale`), its demo Run's projection, the
 * opening images a demo may start from, and the clip length.
 * Returns `{ style, run, openings, seconds }`. Reads the exact durable Run; never queues, retries,
 * advances or attaches work. 404 when the style is missing.
 */
export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    return NextResponse.json(await projectStyleDemo((await params).id));
  } catch (error) {
    if (error instanceof StyleDemoError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a style demo Run failed", error);
    return NextResponse.json({ error: "Could not read the demo Run." }, { status: 500 });
  }
}

/**
 * POST — admit one demo clip for this style, in two steps.
 * `{ action: "preview", openingId, motionPrompt }` returns `{ review }`, the exact request, and queues nothing;
 * `{ action: "generate", review }` admits that reviewed request (202). Any other body is 400.
 *
 * The orchestration is in `style-demo-server`, not here, for the reason
 * `style-adoption.ts` records: a route module cannot be imported by the test
 * harness, so a rule written inline in one cannot be tested. This route is the
 * HTTP shape.
 *
 * IT QUEUES A HEAVY GPU RENDER, and does so through the ordinary shot lane
 * rather than around it -- the same admission, the same receipted Run, the same
 * start-frame aspect refusal. A demo lane that skipped those would be cheaper
 * than the thing it imitates, which is how a surface ends up lying.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { action?: unknown; openingId?: unknown; motionPrompt?: unknown; review?: unknown } | null;
    if (body?.action === "preview") {
      return NextResponse.json(await previewStyleDemo(id, body));
    }
    if (body?.action === "generate") {
      return NextResponse.json(await admitReviewedStyleDemo(id, body.review), { status: 202 });
    }
    throw new StyleDemoError("Unchecked demo generation is unavailable. Preview an explicit opening image and exact motion, then generate that reviewed request.", 400);
  } catch (error) {
    if (error instanceof StyleDemoError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Style demo clip admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit the demo clip." },
      { status: 500 },
    );
  }
}

/**
 * PUT `{ runId }` — attach the finished clip of that exact completed demo Run to the style.
 * 400 without a runId; 409 unless it names the style's completed demo Run; 404 when the style is missing.
 *
 * Takes no ref. The clip is read off the SHOT the guarded lane wrote, so a
 * style cannot be handed a video it did not produce — the same reasoning that
 * makes the proof route re-fetch an image before storing it.
 */
export async function PUT(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => null) as { runId?: unknown } | null;
    const style = await settleReviewedStyleDemo(id, body?.runId);
    if (!style) return NextResponse.json({ error: "Style not found." }, { status: 404 });
    return NextResponse.json({ style });
  } catch (error) {
    if (error instanceof StyleDemoError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Attaching a style demo clip failed", error);
    return NextResponse.json(
      { error: "Failed to attach the demo clip." },
      { status: 500 },
    );
  }
}

/**
 * DELETE — drop the demo clip.
 *
 * A style whose video is of the wrong thing should be able to lose the video
 * without losing the style. The mp4 stays on disk: nothing here has ever
 * deleted a render's bytes, and a clip costs minutes to re-earn.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const style = await forgetStyleDemo(id);
  if (!style) return NextResponse.json({ error: "Style not found." }, { status: 404 });
  return NextResponse.json({ style });
}
