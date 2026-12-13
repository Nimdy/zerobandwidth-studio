import { NextResponse, type NextRequest } from "next/server";
import { readTrainingSample } from "@/lib/training/training-live-server";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string; sha256: string }> };

/**
 * GET: one preview ai-toolkit's sampler drew inside a Training Run (Training
 * Studio B15), by the SHA-256 the supervisor recorded when it landed,
 * re-hashed now: 409 when the file no longer holds those bytes, else the
 * bytes with immutable cache headers. A preview is a depiction by the
 * trainer's sampler, not a Lab take, and it is not judged.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const { runId, sha256 } = await params;
  const sample = await readTrainingSample(runId, sha256);
  if (sample.status !== "ok") {
    return sample.status === "conflict"
      ? NextResponse.json({ error: sample.message, code: "training-sample-changed" }, { status: 409 })
      : NextResponse.json({ error: sample.message, code: "training-sample-missing" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(sample.bytes), {
    headers: {
      "content-type": sample.contentType,
      "content-length": String(sample.bytes.length),
      "cache-control": "public, max-age=31536000, immutable",
      etag: `"${sha256}"`,
      "x-training-provenance": "preview: the trainer's own sampler, not a Lab take, not judged",
    },
  });
}
