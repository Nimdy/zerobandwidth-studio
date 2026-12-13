import { assertOrdinaryInvestigatorNote } from "@/lib/forensics/investigator-server";
import { assertOrdinarySceneViewNote } from "@/lib/forensics/scene-source-server";
import { randomUUID } from "node:crypto";
import { appendForensicAudit, getForensicCase, listCaseAudit } from "@/lib/forensics/store";
import { assertForensicKeys, ForensicHttpError, forensicError, forensicId, forensicJson, forensicText, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Appends an analyst note, or a note superseding an earlier one, to a forensic case's audit log.
 * Body: `{ note }` (up to 8,000 characters) and optional `supersedes` (an earlier note's id).
 * Same-origin JSON only (403, 415; 413 past 32 KiB).
 * 404 for an unknown case; 400 for a structured investigator record or a saved scene view (each has its own route); 409 when `supersedes`
 * is not a note of this case or names a governed investigator record.
 * Returns `{ event }` (201). Sealed evidence is never rewritten.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await readForensicJson(request); assertForensicKeys(body, ["note", "supersedes"]);
    const caseId = forensicId((await params).id);
    if (!getForensicCase(caseId)) throw new ForensicHttpError("Case not found.", 404);
    const note = forensicText(body.note, "Note", 8000);
    const supersedes = body.supersedes === undefined ? null : forensicId(body.supersedes);
    assertOrdinaryInvestigatorNote(caseId, note, supersedes);
    assertOrdinarySceneViewNote(note);
    if (supersedes && !listCaseAudit(caseId).some((entry) => entry.id === supersedes && ["human-note", "supersession"].includes(entry.kind))) {
      throw new ForensicHttpError("The superseded note does not belong to this case.", 409);
    }
    const event = appendForensicAudit({
      id: randomUUID(), caseId, kind: supersedes ? "supersession" : "human-note", actor: "local-analyst",
      at: new Date().toISOString(), subjectId: supersedes ?? caseId, details: { note, supersedes },
    });
    return forensicJson({ event }, 201);
  } catch (error) { return forensicError(error); }
}
