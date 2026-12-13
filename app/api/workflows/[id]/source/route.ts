import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";

import {
  WorkflowCatalogReadError,
  readWorkflowCatalogSource,
} from "@/lib/comfy/workflow-catalog";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Stream the registered artifact's exact bytes; never reserialize its JSON. */
export async function GET(_request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const source = await readWorkflowCatalogSource(id);
    const filename = path.posix.basename(source.manifest.relativePath);
    const exactBytes = new Uint8Array(source.rawBytes.byteLength);
    exactBytes.set(source.rawBytes);
    return new Response(exactBytes.buffer, {
      status: 200,
      headers: {
        "cache-control": "no-store",
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "content-length": String(source.rawBytes.byteLength),
        "content-type": "application/json; charset=utf-8",
        etag: `"${source.rawSha256}"`,
        "x-workflow-format": source.format,
        "x-workflow-raw-sha256": source.rawSha256,
        "x-workflow-revision-id": `${source.manifest.id}@sha256:${source.rawSha256}`,
        "x-workflow-structural-sha256": source.structuralSha256,
      },
    });
  } catch (error) {
    if (error instanceof WorkflowCatalogReadError) {
      const status = error.code === "invalid-manifest-entry" ? 404 : 409;
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status },
      );
    }
    throw error;
  }
}
