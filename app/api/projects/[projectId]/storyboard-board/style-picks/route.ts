import { NextResponse, type NextRequest } from "next/server";
import { brainChat } from "@/lib/brain/client";
import { getProject } from "@/lib/projects/store";
import { listStyles } from "@/lib/projects/style-store";
import { STYLE_PICKS_CONCEPT_MAX_CHARS, STYLE_PICKS_MAX_COUNT, pickStylesForConcept, styleEntriesForPicking, toStylePick } from "@/lib/projects/style-picks";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * STYLE PICKS: which library styles suit this piece, or the words the
 * artist typed. Reads the library and asks the brain to choose a spread;
 * writes nothing. `all: true` returns the whole pool instead, for "show me
 * everything", still without a render.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    concept?: unknown;
    count?: unknown;
    all?: unknown;
  } | null;
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });
  const entries = await listStyles();
  if (body?.all === true) {
    return NextResponse.json({ picks: styleEntriesForPicking(entries).map(toStylePick), matched: false, source: "fallback", all: true });
  }
  const concept = typeof body?.concept === "string" ? body.concept.trim() : "";
  if (!concept) return NextResponse.json({ error: "Say what the piece is, or describe the style you want." }, { status: 400 });
  /* Refused whole rather than read in part: nothing is stored, so the artist shortens and asks again. */
  if (concept.length > STYLE_PICKS_CONCEPT_MAX_CHARS) {
    return NextResponse.json({
      error: `Those words are ${concept.length.toLocaleString("en-US")} characters; picking a style reads at most `
        + `${STYLE_PICKS_CONCEPT_MAX_CHARS.toLocaleString("en-US")}. Describe the look in fewer words and ask again.`,
    }, { status: 400 });
  }
  const count = typeof body?.count === "number" && Number.isFinite(body.count)
    ? Math.max(1, Math.min(STYLE_PICKS_MAX_COUNT, Math.round(body.count)))
    : undefined;
  const result = await pickStylesForConcept({
    concept,
    entries,
    count,
    chat: (messages) => brainChat(messages, { json: true, temperature: 0.4, maxTokens: 160, timeoutMs: 120_000 }),
  });
  return NextResponse.json({ picks: result.picks, matched: result.matched, source: result.source, all: false });
}
