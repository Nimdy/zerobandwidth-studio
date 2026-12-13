import { NextResponse, type NextRequest } from "next/server";
import { attachStyleProof, getStyle, styleProofIsStale } from "@/lib/projects/style-store";
import { fetchView } from "@/lib/comfy/client";

export const dynamic = "force-dynamic";

interface Ctx { params: Promise<{ id: string }> }

/** `..` in either segment, in any encoding the path layer would still resolve. */
function hasTraversal(value: string): boolean {
  const decoded = (() => {
    try { return decodeURIComponent(value); } catch { return value; }
  })();
  return /(^|[\\/])\.\.([\\/]|$)/.test(decoded) || decoded.includes("\0");
}

/**
 * POST — attach the render that earned this style, with the prompt that made it.
 *
 * ## Why the ref is verified against ComfyUI rather than trusted
 *
 * A stored proof is the whole point of this library: a style with a picture
 * beside it is evidence, and a style without one is a claim. A ref that does not
 * resolve gives the WORST of both -- the entry looks proven in every listing and
 * renders a broken image at the one moment somebody looks. So the ref is fetched
 * before it is stored, through the same path the browser will use to display it.
 * If that fetch fails the attach fails, loudly, rather than writing a lie.
 *
 * ## Why this is `planning-inventory` and not `active-package`
 *
 * It queues nothing. It renders nothing, takes no GPU slot, holds no lock and
 * writes no receipt -- it records that an image which ALREADY EXISTS is this
 * style's proof. The render that produced the image was admitted, guarded and
 * receipted by whichever lane made it.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const style = await getStyle(id);
  if (!style) return NextResponse.json({ error: "Style not found." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as {
    filename?: unknown;
    subfolder?: unknown;
    type?: unknown;
    prompt?: unknown;
    seed?: unknown;
  } | null;

  const filename = typeof body?.filename === "string" ? body.filename.trim() : "";
  const subfolder = typeof body?.subfolder === "string" ? body.subfolder : "";
  const type = typeof body?.type === "string" ? body.type : "output";
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  const seed = typeof body?.seed === "number" && Number.isSafeInteger(body.seed)
    ? body.seed
    : null;

  if (!filename) {
    return NextResponse.json({ error: "filename is required." }, { status: 400 });
  }
  if (hasTraversal(filename) || hasTraversal(subfolder)) {
    return NextResponse.json({ error: "Invalid path." }, { status: 400 });
  }
  if (!["output", "input", "temp"].includes(type)) {
    return NextResponse.json({ error: "Invalid type." }, { status: 400 });
  }
  /*
   * The PROMPT is required, not optional. A picture whose prompt is unknown
   * cannot be reproduced, re-judged, or checked against what the entry later
   * claims -- and the staleness rule that warns a producer their proof predates
   * their edits reads exactly this field. Storing a proof without it would
   * silently disable that warning for that entry.
   */
  if (!prompt) {
    return NextResponse.json(
      { error: "The prompt that produced this render is required; a proof without it cannot be checked." },
      { status: 400 },
    );
  }
  if (seed == null) {
    return NextResponse.json({ error: "seed must be an integer." }, { status: 400 });
  }

  const ref = { filename, subfolder, type } as const;
  try {
    const probe = await fetchView(ref);
    if (!probe.ok) {
      return NextResponse.json(
        { error: `That render could not be read back (HTTP ${probe.status}); refusing to store a proof that will not display.` },
        { status: 400 },
      );
    }
    /* Drain rather than leak the body: this is a existence check, not a download. */
    await probe.arrayBuffer().catch(() => undefined);
  } catch {
    return NextResponse.json(
      { error: "ComfyUI could not be reached to verify the render." },
      { status: 502 },
    );
  }

  const updated = await attachStyleProof(id, { ref, prompt, seed });
  if (!updated) return NextResponse.json({ error: "Style not found." }, { status: 404 });
  return NextResponse.json({
    style: { ...updated, proofStale: styleProofIsStale(updated) },
  });
}
