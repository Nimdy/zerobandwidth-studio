import {
  editArchiveReading, editExportFileResponse, editExportReading, editExportResponse, EditExportError,
  writeEditInterchange, writeEditPreview, writeProjectArchive,
} from "@/lib/projects/edit-export-server";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;
type Ctx = { params: Promise<{ projectId: string }> };

/**
 * THE CUT'S EXPORTS (P8, spec §4.8): the draft preview, the interchange bundle and the project archive, each written into
 * the project's own export area by one labelled press, as bounded CPU work, never touching the project. The master stays
 * `POST …/edit-sequence {action: "export"}`; a new aspect is `{action: "aspect-version"}` there.
 *
 *  - GET: the finished exports, what is being written, and what each press would write for the cut as it stands.
 *  - GET ?archive=plan: the archive's contents and size, before the press (read-only, sizes from the file system).
 *  - GET ?file=<exportId>: an export's file (byte ranges answered, for the preview's player).
 */
export async function GET(request: Request, { params }: Ctx) {
  const { projectId } = await params, url = new URL(request.url), file = url.searchParams.get("file");
  if (file !== null) {
    try { return await editExportFileResponse(request, projectId, file); }
    catch (error) {
      if (error instanceof EditExportError) return Response.json({ error: error.message }, { status: error.status });
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
      console.error("Reading an edit export file failed", error);
      return Response.json({ error: "The export could not be read." }, { status: 422 });
    }
  }
  if (url.searchParams.get("archive") === "plan") return editExportResponse(() => editArchiveReading(projectId));
  return editExportResponse(() => editExportReading(projectId));
}

/**
 * Writes one export of the cut into the project's own export area, as bounded CPU work that never
 * touches the project (no GPU job, no ledger row).
 *  - POST {kind: "preview" | "interchange", entryId}: refused when the cut has moved past `entryId`.
 *  - POST {kind: "archive"}.
 * Any other body is refused (400). Returns `{ record }`, the finished export with its file's SHA-256.
 * 404 when the project is missing; 409 while another export is being written (one at a time, never
 * queued), when the cut has moved or holds no footage; 413 when an interchange take is over 1 GiB; 422 when the
 * saved sequence history is invalid; 507 when an archive would leave under 1 GB free.
 */
export async function POST(request: Request, { params }: Ctx) {
  const { projectId } = await params, body = await request.json().catch(() => null) as Record<string, unknown> | null;
  return editExportResponse(async () => {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new EditExportError(400, "Say which export to write.");
    const keys = Object.keys(body);
    if (body.kind === "preview" && keys.every(key => key === "kind" || key === "entryId")) return { record: await writeEditPreview(projectId, body.entryId) };
    if (body.kind === "interchange" && keys.every(key => key === "kind" || key === "entryId")) return { record: await writeEditInterchange(projectId, body.entryId) };
    if (body.kind === "archive" && keys.every(key => key === "kind")) return { record: await writeProjectArchive(projectId) };
    throw new EditExportError(400, "Write a preview, an interchange or a project archive.");
  });
}
