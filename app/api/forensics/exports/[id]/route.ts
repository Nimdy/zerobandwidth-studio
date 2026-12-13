import { readExportBundle } from "@/lib/forensics/export";
import { forensicError, forensicId } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Downloads one forensic export package as a tar archive, verified against its recorded SHA-256 as it streams.
 * 404 for an unknown export. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = forensicId((await params).id);
    const opened = await readExportBundle(id);
    return new Response(opened.stream, { headers: {
      "content-type": "application/x-tar", "content-length": String(opened.byteLength),
      "content-disposition": `attachment; filename="forensics-${id}.tar"`,
      "x-content-sha256": opened.record.sha256, "cache-control": "no-store",
      "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox",
    } });
  } catch (error) { return forensicError(error); }
}
