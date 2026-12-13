import { NextResponse, type NextRequest } from "next/server";

import {
  StylePreviewContractError,
  parseStylePreviewRequest,
} from "@/lib/projects/style-preview-workflow-package-contract";
import {
  StylePreviewAdmissionError,
  admitStylePreview,
  projectStylePreview,
} from "@/lib/projects/style-preview-workflow-package-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST — admit one exact, receipted style preview Run.
 *
 * The whole GPU-safety contract lives in `admitStylePreview`: the active-Run
 * 409, the compare-and-swap claim, the durable `admitting` state that makes an
 * indeterminate store answer recoverable rather than lost, and the release on
 * every failure path. This route is the HTTP shape and nothing else, because a
 * second copy of any of that is a second thing to get wrong.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { id } = await params;
    const intent = parseStylePreviewRequest(await request.text());
    return NextResponse.json(await admitStylePreview({ styleId: id, intent }), { status: 202 });
  } catch (error) {
    if (error instanceof StylePreviewContractError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof StylePreviewAdmissionError) {
      return NextResponse.json(
        { ...(error.projection ?? {}), error: error.message },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Style preview Run admission failed", error);
    return NextResponse.json(
      { error: "Failed to admit the style preview Run." },
      { status: 500 },
    );
  }
}

/** GET — pure style/Run projection. Workers alone reconcile and settle. */
export async function GET(_request: NextRequest, { params }: Ctx) {
  const { id } = await params;
  const projection = await projectStylePreview(id);
  if (!projection) return NextResponse.json({ error: "Style not found." }, { status: 404 });
  return NextResponse.json(projection, { headers: { "Cache-Control": "no-store" } });
}
