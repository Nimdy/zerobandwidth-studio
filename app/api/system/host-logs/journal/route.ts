import { NextResponse, type NextRequest } from "next/server";
import { HostLogImportRefusal } from "@/lib/system/host-log-import";
import {
  HOST_LOG_MAX_BYTES,
  importJournalLines,
  listHostLogImports,
  readJournalEvents,
} from "@/lib/system/host-log-import-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

/**
 * GET: the journal imports, newest first; with `?events=1`, every kept line
 * in UTC, oldest first. A read.
 */
export async function GET(request: NextRequest) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  if (request.nextUrl.searchParams.get("events") === "1") {
    return NextResponse.json({ events: readJournalEvents() }, { headers: { "cache-control": "no-store" } });
  }
  return NextResponse.json({ imports: listHostLogImports("journal") }, { headers: { "cache-control": "no-store" } });
}

/**
 * Imports the kernel's OOM-kill lines and the ComfyUI unit's start,
 * stop, exit and resource lines from a `journalctl -o short-iso-precise`
 * dump (the body, `content-type: text/plain`). Only those kinds are kept;
 * every other line is dropped without being stored, whatever it holds, and
 * counted. Send only the kernel's lines and the ComfyUI unit's lines (`-k`, and `-u` with the unit) rather than the
 * whole journal. 201 with what
 * was written and how many of each kind; 200 with `alreadyImported` when the
 * same text was imported before. Machine records: they stay in the Cockpit
 * database and are never exported.
 * Query: optional `source`, the import's name (default "journal"). 413 over 64 MiB; 400 when the text
 * is refused by the importer.
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a dump is text up to 64 MiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["text/plain"] });
  if (refused) return refused;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > HOST_LOG_MAX_BYTES) return NextResponse.json({ error: `The dump is larger than ${HOST_LOG_MAX_BYTES} bytes: filter it with journalctl --grep first.` }, { status: 413 });
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > HOST_LOG_MAX_BYTES) return NextResponse.json({ error: `The dump is larger than ${HOST_LOG_MAX_BYTES} bytes: filter it with journalctl --grep first.` }, { status: 413 });
  try {
    const summary = importJournalLines({ sourceName: request.nextUrl.searchParams.get("source") ?? "journal", text });
    return NextResponse.json(summary, { status: summary.alreadyImported ? 200 : 201 });
  } catch (error) {
    if (error instanceof HostLogImportRefusal) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
