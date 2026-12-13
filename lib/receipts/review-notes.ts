import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";

/**
 * One human verdict, with the configuration it judged.
 *
 * `qualificationScope` is the axis that makes these comparable across models:
 * `ltx-2.5-i2v-candidate`, `ltx-2.5-ingredients-candidate` and
 * `ltx-2.5-i2v-two-stage-candidate` are deliberately DISTINCT strings so a take
 * from one lane can never read as evidence about another. A note inherits that
 * scoping for free, which is what a cross-model workbench needs.
 *
 * `evidenceEpoch` is NOT that axis and must not be read as one — it is the
 * receipt SCHEMA epoch (`generation-receipt-v1:…`) and is identical across every
 * package. Reported because it dates the record format, not the configuration.
 */
export interface ReviewNote {
  readonly runId: string;
  readonly verdict: string;
  readonly note: string | null;
  readonly actor: string;
  readonly artifactSha256: string;
  readonly recordedAt: string;
  /** The package this Run bound, when the receipt recorded one. */
  readonly packageId: string | null;
  readonly recipeId: string | null;
  /** The per-lane qualification scope — the axis notes are comparable along. */
  readonly qualificationScope: string | null;
  /** Receipt SCHEMA epoch. Dates the record format, not the configuration. */
  readonly evidenceEpoch: string | null;
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Every recorded verdict, newest first.
 *
 * Reads the RECEIPT rather than any projection: `telemetry_*` tables are
 * diagnostic and a verdict is evidence. The intent event is joined per run to
 * recover which lane was judged — without it a note says a take was good and not
 * what produced it, which is the failure mode this whole surface exists to avoid.
 */
export function listReviewNotes(): readonly ReviewNote[] {
  const db = cockpitDb();
  const rows = db.prepare(`
    SELECT run_id, payload_json, recorded_at, evidence_epoch
    FROM generation_receipt_events
    WHERE link = 'human-verdict' AND state = 'present'
    ORDER BY recorded_at DESC
  `).all() as { run_id: string; payload_json: string; recorded_at: string; evidence_epoch: string | null }[];

  const intent = db.prepare(`
    SELECT payload_json FROM generation_receipt_events
    WHERE run_id = ? AND link = 'intent' AND state = 'present'
    LIMIT 1
  `);

  const notes: ReviewNote[] = [];
  for (const row of rows) {
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(row.payload_json) as Record<string, unknown>; } catch { continue; }

    let packageId: string | null = null;
    let recipeId: string | null = null;
    let qualificationScope: string | null = null;
    try {
      const raw = intent.get(row.run_id) as { payload_json: string } | undefined;
      if (raw) {
        const evidence = (JSON.parse(raw.payload_json) as {
          runEvidence?: {
            recipeIdentity?: { id?: unknown };
            recipeQualification?: { scope?: unknown };
            currentInputs?: { workflowPackage?: { artifactId?: unknown } };
          };
        }).runEvidence;
        packageId = textOrNull(evidence?.currentInputs?.workflowPackage?.artifactId);
        recipeId = textOrNull(evidence?.recipeIdentity?.id);
        qualificationScope = textOrNull(evidence?.recipeQualification?.scope);
      }
    } catch {
      // A receipt whose intent cannot be parsed still has a real verdict; report
      // the note with a null configuration rather than dropping the observation.
    }

    notes.push({
      runId: row.run_id,
      verdict: String(payload.verdict ?? "unknown"),
      note: textOrNull(payload.note),
      actor: String(payload.actor ?? "unknown"),
      artifactSha256: String(payload.artifactSha256 ?? ""),
      recordedAt: row.recorded_at,
      packageId,
      recipeId,
      qualificationScope,
      evidenceEpoch: textOrNull(row.evidence_epoch),
    });
  }
  return notes;
}
