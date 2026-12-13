import { createForensicCase, listForensicCases } from "@/lib/forensics/store";
import { assertForensicKeys, forensicError, forensicJson, forensicText, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";

/**
 * Lists every forensic case, as `{ cases }`. Writes nothing.
 */
export async function GET() {
  try { return forensicJson({ cases: listForensicCases() }); }
  catch (error) { return forensicError(error); }
}

/**
 * Creates an open forensic case.
 * Body: `{ title, description? }` (title up to 200 characters, description up to 16,000).
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * Writes the case and its case-created audit event; returns `{ case }` (201).
 */
export async function POST(request: Request) {
  try {
    const body = await readForensicJson(request);
    assertForensicKeys(body, ["title", "description"]);
    const item = createForensicCase({ title: forensicText(body.title, "Title"), description: forensicText(body.description, "Description", 16000, true) });
    return forensicJson({ case: item }, 201);
  } catch (error) { return forensicError(error); }
}
