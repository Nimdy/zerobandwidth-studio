import {
  CharacterSideProfileCandidateMediaError,
  readCharacterSideProfileCandidateMedia,
  type CharacterSideProfileCandidateMediaRole,
} from "@/lib/projects/character-side-profile-candidate-media-server";
import { readRegisteredCharacterManagedReferenceCandidateMedia, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string; candidateId: string; role: string }>;
};

/** Serve only bytes whose digest matches the immutable candidate evidence. */
async function literalGET(_request: Request, context: RouteContext) {
  const { id, candidateId, role } = await context.params;
  if (role !== "source" && role !== "supporting" && role !== "target") {
    return Response.json(
      { error: "Unknown candidate artifact role." },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const media = await readCharacterSideProfileCandidateMedia(
      id,
      candidateId,
      role as CharacterSideProfileCandidateMediaRole,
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
    if (error instanceof CharacterSideProfileCandidateMediaError) {
      return Response.json(
        { error: error.message, code: error.code },
        {
          status: error.status,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    return Response.json(
      { error: "Character Side candidate media could not be read." },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}

/**
 * Serves one image a Side candidate binds, only when its bytes match the candidate's recorded digest.
 * Path `role`: `source`, `supporting` or `target` (the registered lifecycle also reads query `supportingIndex` 0
 * to 2); another role is 404.
 * Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag. Writes nothing.
 * On the 5090 this is the literal Qwen Side lane; on a machine whose managed views are not Qwen (the DGX Spark's
 * klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("side", literalGET, readRegisteredCharacterManagedReferenceCandidateMedia);
