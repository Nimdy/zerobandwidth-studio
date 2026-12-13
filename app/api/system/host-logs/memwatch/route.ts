import { NextResponse, type NextRequest } from "next/server";
import { HostLogImportRefusal } from "@/lib/system/host-log-import";
import {
  HOST_LOG_MAX_BYTES,
  importMemwatchLog,
  listHostLogImports,
  readMemwatchSamples,
} from "@/lib/system/host-log-import-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

/**
 * GET: the memwatch imports, newest first; with `?source=<file name>`, that
 * source's samples in UTC, oldest first. A read.
 */
export async function GET(request: NextRequest) {
  const refused = refuseBrowserRequest(request, { everyRequest: true });
  if (refused) return refused;
  const source = request.nextUrl.searchParams.get("source");
  if (source) return NextResponse.json({ source, samples: readMemwatchSamples(source) }, { headers: { "cache-control": "no-store" } });
  return NextResponse.json({ imports: listHostLogImports("memwatch") }, { headers: { "cache-control": "no-store" } });
}

/**
 * Imports one hand-run memwatch log (the text of `~/lab-memwatch.log` and
 * its kind, as the body, `content-type: text/plain`), before the sampler's
 * next run empties it. Query:
 *
 *   source     the file's own name (lab-memwatch.log)
 *   modified   its mtime in epoch seconds (`stat -c %Y`): the moment the last
 *              line was written, which dates the lines (they carry no date)
 *   timeZone   the host's IANA zone (`timedatectl`, for example Etc/UTC)
 *
 * 201 with what was written; 200 with `alreadyImported` when this exact text
 * was imported before (nothing written); 400 with the reason when the file
 * cannot be dated or read, or a query value is missing; 413 over 64 MiB.
 * Machine records: they stay in the
 * Cockpit database and are never exported.
 */
export async function POST(request: NextRequest) {
  /* Not behind proxy.ts (a log is text up to 64 MiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["text/plain"] });
  if (refused) return refused;
  const params = request.nextUrl.searchParams;
  const source = params.get("source") ?? "";
  const modified = Number(params.get("modified"));
  const timeZone = params.get("timeZone") ?? "";
  if (!source || !Number.isFinite(modified) || modified <= 0 || !timeZone) {
    return NextResponse.json({ error: "source, modified (epoch seconds, stat -c %Y) and timeZone (IANA) are required." }, { status: 400 });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > HOST_LOG_MAX_BYTES) return NextResponse.json({ error: `The log is larger than ${HOST_LOG_MAX_BYTES} bytes.` }, { status: 413 });
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > HOST_LOG_MAX_BYTES) return NextResponse.json({ error: `The log is larger than ${HOST_LOG_MAX_BYTES} bytes.` }, { status: 413 });
  try {
    const summary = importMemwatchLog({ sourceName: source, text, modifiedMs: modified * 1000, timeZone });
    return NextResponse.json(summary, { status: summary.alreadyImported ? 200 : 201 });
  } catch (error) {
    if (error instanceof HostLogImportRefusal) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
