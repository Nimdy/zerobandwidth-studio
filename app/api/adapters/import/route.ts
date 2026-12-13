import { NextResponse, type NextRequest } from "next/server";
import { AdapterImportError, importAdapter, parseAdapterImportRequest } from "@/lib/adapters/adapter-import-server";

export const dynamic = "force-dynamic";

/**
 * POST: register a LoRA file as an adapter (lib/adapters/adapter-import-server.ts).
 * The body names the file by its path under the trainers directory, who it
 * is of, the trigger its captions carried, its engine family and the
 * transformer it was trained on, plus what is known of its training run.
 * The route hashes the file, reads its safetensors header, runs ComfyUI's own
 * LoRA key mapping of it against every base transformer present, copies it
 * to its content-addressed locator and inserts a `candidate` row. 201 with the
 * row; 200 with the existing row when these bytes are already registered the
 * same way. A refusal names its reason and registers nothing.
 */
export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "The import request must be JSON.", code: "invalid-request" }, { status: 400 });
  }
  try {
    const result = await importAdapter(parseAdapterImportRequest(body));
    return NextResponse.json(result, { status: result.alreadyRegistered ? 200 : 201 });
  } catch (error) {
    if (error instanceof AdapterImportError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Importing an adapter failed", error);
    return NextResponse.json({ error: "The adapter could not be imported.", code: "internal" }, { status: 500 });
  }
}
