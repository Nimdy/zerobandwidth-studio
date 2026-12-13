import { NextResponse, type NextRequest } from "next/server";
import { readTrainingSetAuditImage, trainingSetAuditErrorResponse } from "@/lib/training/training-set-audit-server";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ setId: string; sha256: string; itemId: string }> };

/** The exact trainer-size pixels an immutable inspection measured, re-hashed before serving. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { setId, sha256, itemId } = await params;
  try {
    const image = await readTrainingSetAuditImage(setId, sha256, itemId);
    return new NextResponse(new Uint8Array(image.bytes), { headers: {
      "content-type": "image/png", "content-length": String(image.bytes.length),
      "cache-control": "private, max-age=31536000, immutable", etag: `"${image.sha256}"`,
      "x-training-provenance": "CPU trainer-bucket inspection; no generated image and no quality verdict",
    } });
  } catch (error) {
    const failed = trainingSetAuditErrorResponse(error);
    return NextResponse.json(failed.body, { status: failed.status });
  }
}
