/**
 * WHAT THE ARTIST DECIDED ABOUT A FILM'S STYLE STAYS DECIDED ON THE BOARD (2026-11-16). The owner accepted a Film style with
 * three open blocks and a reason ("Accept anyway": the planning accept records `acknowledged: <note>` as the decision). The
 * board write then derived the style contract again, met the same S6/S7 refusals, and threw, so the accepted style never
 * reached the board and sketches, places and shots had nothing to draw from.
 *
 * A refusal no longer stands when
 *   - the accepted version was decided with an acknowledgement AND recorded a block or a gate of the same code; or
 *   - it is about the format words, and that version recorded the same code there as a note (2026-12-04: the words of the
 *     artist's own saved style, `filmStyleFinding`).
 * Anything the artist did not see and accept, and every cast refusal, still stops the write.
 */
export interface StyleRefusal { readonly code: string; readonly message: string; readonly scope?: { readonly kind: string; readonly id: string | null } }

export function filmStyleRefusalsStanding<T extends StyleRefusal>(
  refusals: readonly T[],
  artifact: { readonly decisionId: string | null; readonly findings: readonly unknown[] },
): T[] {
  const acknowledged = typeof artifact.decisionId === "string" && artifact.decisionId.startsWith("acknowledged:");
  const recorded = artifact.findings.flatMap((entry) => {
    const row = entry && typeof entry === "object" ? entry as { severity?: unknown; code?: unknown; path?: unknown } : null;
    return row && typeof row.code === "string" ? [{ code: row.code, severity: row.severity, path: row.path }] : [];
  });
  const blocked = new Set(acknowledged ? recorded.filter((row) => row.severity === "block" || row.severity === "gate").map((row) => row.code) : []);
  const ownWords = new Set(recorded.filter((row) => row.severity === "report" && row.path === "formatTags").map((row) => row.code));
  return refusals.filter((refusal) => refusal.code === "CAST" || !blocked.has(refusal.code) && !(refusal.scope?.id === "contract.tags" && ownWords.has(refusal.code)));
}
