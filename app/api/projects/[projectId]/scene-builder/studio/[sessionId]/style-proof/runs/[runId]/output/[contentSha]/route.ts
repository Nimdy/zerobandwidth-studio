import type { NextRequest } from "next/server";

import {
  readSceneBuilderStyleProofOutput,
  SceneBuilderStyleProofDecisionError,
} from "@/lib/projects/scene-builder-style-proof-decision-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; sessionId: string; runId: string; contentSha: string }> };

/**
 * Returns the output image of one finished Scene Builder Style Proof Run, re-read against its receipt.
 * `contentSha` must be the output's recorded SHA-256. Answers the bytes with `X-Content-SHA256`.
 * 404 when the Run, its session or that output is not found; 409 when the Run is not complete, its
 * payload is invalid, or the bytes no longer match the receipt. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx): Promise<Response> {
  try {
    const { projectId, sessionId, runId, contentSha: sha256 } = await params;
    const media = await readSceneBuilderStyleProofOutput({ projectId, sessionId, runId, sha256 });
    const body = media.bytes.buffer.slice(
      media.bytes.byteOffset,
      media.bytes.byteOffset + media.bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      headers: {
        "Cache-Control": "no-store",
        "Content-Length": String(media.byteLength),
        "Content-Type": media.contentType,
        ETag: `"sha256-${media.sha256}"`,
        "X-Content-SHA256": media.sha256,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof SceneBuilderStyleProofDecisionError) {
      return Response.json({ error: error.message }, {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a Style Proof output failed", error);
    return Response.json({ error: "Style Proof output could not be read." }, {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
