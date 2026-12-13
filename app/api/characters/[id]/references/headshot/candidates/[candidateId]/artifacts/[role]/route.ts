import {
  CharacterHeadshotCandidateMediaError,
  readCharacterHeadshotCandidateMedia,
  type CharacterHeadshotCandidateMediaRole,
} from "@/lib/projects/character-managed-reference-candidate-media-server";
import { readRegisteredCharacterManagedReferenceCandidateMedia, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string; candidateId: string; role: string }>;
};

async function literalGET(_request: Request, context: RouteContext) {
  const { id, candidateId, role } = await context.params;
  if (role !== "source" && role !== "target") {
    return Response.json(
      { error: "Unknown candidate artifact role." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const media = await readCharacterHeadshotCandidateMedia(
      id,
      candidateId,
      role as CharacterHeadshotCandidateMediaRole,
    );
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
    if (error instanceof CharacterHeadshotCandidateMediaError) {
      return Response.json(
        { error: error.message, code: error.code },
        {
          status: error.status,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    return Response.json(
      { error: "Character Headshot candidate media could not be read." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

/**
 * Serves one image a Headshot candidate binds, only when its bytes match the candidate's recorded digest.
 * Path `role`: `source` or `target` on the literal lane (the registered lifecycle also serves `supporting`, with
 * query `supportingIndex` 0 to 2); another role is 404.
 * Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag. Writes nothing.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("headshot", literalGET, readRegisteredCharacterManagedReferenceCandidateMedia);
