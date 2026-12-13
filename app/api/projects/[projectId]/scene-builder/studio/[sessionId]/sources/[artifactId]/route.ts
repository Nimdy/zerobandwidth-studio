import type { NextRequest } from "next/server";
import { getProject } from "@/lib/projects/store";
import { readSceneBuilderSource } from "@/lib/projects/scene-builder-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string; sessionId: string; artifactId: string }> };

/**
 * Returns the bytes of one Reference Pack source image of a Scene Builder Studio session.
 * `artifactId` is the source's content-addressed id. Answers the image with its media type and an
 * immutable `sha256-` ETag; 404 when the project, session or source is missing or its bytes are
 * unavailable. Writes nothing.
 */
export async function GET(_request: NextRequest, { params }: Ctx): Promise<Response> {
  const { projectId, sessionId, artifactId } = await params;
  const project = await getProject(projectId);
  const session = project?.sceneBuilderStudio?.sessions.find((value) => value.id === sessionId);
  const source = session?.sources.find((value) => value.artifactId === artifactId);
  if (!source) return Response.json({ error: "Reference Pack source not found." }, { status: 404 });
  const extension = source.mediaType === "image/png" ? "png" : source.mediaType === "image/webp" ? "webp" : "jpg";
  try {
    const bytes = await readSceneBuilderSource(projectId, artifactId, extension);
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new Response(body, {
      headers: {
        "Cache-Control": "private, max-age=31536000, immutable",
        "Content-Length": String(bytes.byteLength),
        "Content-Type": source.mediaType,
        ETag: `"sha256-${source.sha256}"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return Response.json({ error: "Reference Pack source bytes are unavailable." }, { status: 404 });
  }
}
