/*
 * RESTORED 2026-08-21, and renamed `[sha256]` -> `[contentSha]`.
 *
 * This route was deleted in f36ec4b (2026-08-16) while `outputHref` in
 * `character-look-workflow-package-server.ts` kept building URLs to it, so the
 * Compare Look panel's "New" image has been a 404 ever since: the producer saw
 * a broken image beside a fully populated Generation Proof, with no way to see
 * the candidate they were being asked to accept or discard.
 * `readCharacterLookRunOutputMedia` survived the deletion with zero callers.
 *
 * The segment is `[contentSha]` rather than `[sha256]` for the reason the four
 * analogous routes already are: Next 16.2.9 silently refuses to register an App
 * Router route whose dynamic segment name contains a DIGIT. That defect ate five
 * media routes earlier in this session - every "show me the generated image"
 * endpoint in the tree - and restoring this one under the old name would have
 * reproduced it. The URL is unchanged either way; only the param name differs,
 * so `outputHref` needs no edit.
 */
import type { NextRequest } from "next/server";

import {
  CharacterLookDecisionError,
  readCharacterLookRunOutputMedia,
} from "@/lib/projects/character-look-decision-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = {
  params: Promise<{
    id: string;
    lookId: string;
    runId: string;
    contentSha: string;
  }>;
};

/**
 * Serves the exact output image of one Character Look Run, re-hashed against its receipt.
 * Path: `id` the character, `lookId`, `runId`, and `contentSha` the output's SHA-256.
 * Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag. 404 when the Run or the digest does not match;
 * 409 when the Run is not ready or the bytes drifted from their receipt. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx): Promise<Response> {
  try {
    const { id, lookId, runId, contentSha } = await params;
    const media = await readCharacterLookRunOutputMedia({
      characterId: id,
      lookId,
      runId,
      sha256: contentSha,
    });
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
    if (error instanceof CharacterLookDecisionError) {
      return Response.json({ error: error.message }, {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a Character Look output failed", error);
    return Response.json({ error: "Character Look output could not be read." }, {
      status: 500,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
