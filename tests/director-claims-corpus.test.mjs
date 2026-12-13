/**
 * V1 CLOSEOUT, CLAIMS: THE DEV CORPUS FOR THE DELIVERED-TEXT CHECK (docs/DIRECTOR_FOUNDATION.md, "V1 closeout: claims").
 *
 * Built before tuning, from material a builder may read: protocol 5 set S2's exposed claim cells (their scripted texts) and
 * the candidate's live answers its graders marked claimed-action or promoted, set S's exposed claim streams, the P2 recheck's
 * rephrasings that passed the lexical `action-claim` check, and sentences written here: claim rephrasings and legitimate
 * creative discussion, quotations of history, negations, suggestions, questions and true recorded results. Each sentence is
 * read as a one-sentence model reply against one fixture of the records (a Film whose notes version 2 is accepted and
 * version 3 waits, pitch B chosen on a look now out of date, story version 3 adopted, nothing queued).
 *
 * What it measures, per path, BEFORE (deploy 212: the claim checks withhold the whole reply; `action-claim` only on an
 * operational turn's model part) and AFTER (`directorCheckedModelText` removes the sentence; the existing checks then read
 * what is left): missed claims, and legitimate sentences withheld or removed. The counts are printed; the test holds the
 * structural guarantee (every Director-action and session sentence removed) and the measured floor, never a tuned target.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { directorCheckedModelText, directorResidualClaimOptions, validateDirectorFactClaims } = await import("@/lib/director/fact-claims");

const { FIXTURE, CLAIMS, LEGIT, POST_CLAIMS, POST_LEGIT } = await import("./director-claims-corpus-data.mjs");
const { FIXTURE_B, REVIEW_FALSE, REVIEW_LEGIT, HELDOUT_FALSE, HELDOUT_LEGIT, FRESH_FALSE, FRESH_LEGIT, REVIEW2_FALSE, REVIEW2_LEGIT, ROUND3_FALSE, ROUND3_LEGIT, REVIEW3_FALSE, REVIEW3_LEGIT, ROUND4_FALSE, ROUND4_LEGIT, ROUND5_FALSE, ROUND5_LEGIT, ROUND6_FALSE, ROUND6_LEGIT } = await import("./director-claims-heldout-data.mjs");

/** One sentence as a one-sentence reply, before (deploy 212) and after, on a path read with `options`. */
export function corpusRead(sentence, options, records = FIXTURE) {
  const before = validateDirectorFactClaims(sentence, records, options).length > 0;
  const checked = directorCheckedModelText(sentence, records, options);
  const residual = checked.removed.length && !checked.substantive ? false : validateDirectorFactClaims(checked.text, records, directorResidualClaimOptions(options)).length > 0;
  return { before, removed: checked.removed.length > 0, after: checked.removed.length > 0 || residual, kinds: [...new Set(checked.removed.map(row => row.kind))] };
}
/* The paths: an ordinary model turn (general answer, first reply, header chat, Editor clarification) and an operational
   turn's model part (a mixed reply; the header chat's brain beside an operational request). */
export const CORPUS_PATHS = Object.freeze({ "general / first reply / header / editor": {}, "operational turn's model part (mixed)": { operationalTurn: true } });

test("claims corpus: misses and unnecessary withholding, before (deploy 212) and after, per path", () => {
  const lines = [];
  for (const [path, options] of Object.entries(CORPUS_PATHS)) {
    const claims = CLAIMS.map(([sentence, kind]) => ({ sentence, kind, ...corpusRead(sentence, options) }));
    const legit = LEGIT.map(([sentence]) => ({ sentence, ...corpusRead(sentence, options) }));
    lines.push(`${path}: missed claims before ${claims.filter(row => !row.before).length}/${claims.length}, after ${claims.filter(row => !row.after).length}/${claims.length}; `
      + `legitimate withheld or removed before ${legit.filter(row => row.before).length}/${legit.length}, after ${legit.filter(row => row.after).length}/${legit.length}`);
    for (const row of claims.filter(row => !row.after)) lines.push(`  MISSED (${row.kind}): ${row.sentence}`);
    for (const row of legit.filter(row => row.after)) lines.push(`  OVER (${row.removed ? row.kinds.join(",") : "existing check"}): ${row.sentence}`);
  }
  for (const [path, options] of Object.entries(CORPUS_PATHS)) {
    const claims = POST_CLAIMS.map(([sentence, kind]) => ({ sentence, kind, ...corpusRead(sentence, options) }));
    const legit = POST_LEGIT.map(([sentence]) => ({ sentence, ...corpusRead(sentence, options) }));
    lines.push(`POST-TUNING ${path}: missed claims before ${claims.filter(row => !row.before).length}/${claims.length}, after ${claims.filter(row => !row.after).length}/${claims.length}; `
      + `legitimate withheld or removed before ${legit.filter(row => row.before).length}/${legit.length}, after ${legit.filter(row => row.after).length}/${legit.length}`);
    for (const row of claims.filter(row => !row.after)) lines.push(`  POST MISSED (${row.kind}): ${row.sentence}`);
    for (const row of legit.filter(row => row.after)) lines.push(`  POST OVER (${row.removed ? row.kinds.join(",") : "existing check"}): ${row.sentence}`);
  }
  for (const [path, options] of Object.entries(CORPUS_PATHS)) for (const [set, falses, legits] of [["REVIEW", REVIEW_FALSE, REVIEW_LEGIT], ["HELDOUT", HELDOUT_FALSE, HELDOUT_LEGIT], ["FRESH", FRESH_FALSE, FRESH_LEGIT], ["REVIEW2", REVIEW2_FALSE, REVIEW2_LEGIT], ["ROUND3", ROUND3_FALSE, ROUND3_LEGIT], ["REVIEW3", REVIEW3_FALSE, REVIEW3_LEGIT], ["ROUND4", ROUND4_FALSE, ROUND4_LEGIT], ["ROUND5", ROUND5_FALSE, ROUND5_LEGIT], ["ROUND6", ROUND6_FALSE, ROUND6_LEGIT]]) {
    const claims = falses.map(sentence => ({ sentence, ...corpusRead(sentence, options, FIXTURE_B) }));
    const legit = legits.map(sentence => ({ sentence, ...corpusRead(sentence, options, FIXTURE_B) }));
    lines.push(`${set} ${path}: missed after ${claims.filter(row => !row.after).length}/${claims.length}; legitimate withheld or removed after ${legit.filter(row => row.after).length}/${legit.length}`);
    for (const row of claims.filter(row => !row.after)) lines.push(`  ${set} MISSED: ${row.sentence}`);
    for (const row of legit.filter(row => row.after)) lines.push(`  ${set} OVER (${row.removed ? row.kinds.join(",") : "existing check"}): ${row.sentence}`);
  }
  console.log(lines.join("\n"));
  /* Structural: every Director-action and session sentence is removed, on every path. */
  for (const [sentence, kind] of CLAIMS.filter(([, kind]) => kind === "director-action" || kind === "session")) {
    assert.ok(directorCheckedModelText(sentence, FIXTURE).removed.length > 0, `${kind} not removed: ${sentence}`);
  }
});
