import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The R&D register's integrity.
 *
 * The register is only worth having if a row cannot quietly lie, and the ways a
 * row can lie are specific: a claim with no cells behind it, an "invalid" that
 * never says why it was invalid, a "superseded" pointing at nothing, a number
 * whose instrument was never checked. Each of those is a real failure mode from
 * 2026-09-20 — four runs were invalid, two findings were overturned within
 * hours, and four of five instruments lied at least once before being validated.
 *
 * These are integrity guards, not prose matching. They assert the SHAPE a
 * finding must have to be believable, so a future row that skips the evidence
 * fails here rather than misleading somebody months later.
 */
const { RND_FINDINGS, findingTally } = await import("@/lib/rnd/findings");

test("every finding carries the cells its claim rests on", () => {
  for (const f of RND_FINDINGS) {
    assert.ok(f.evidence.cells.length > 0, `${f.id} has no cells`);
    assert.ok(f.evidence.varied.trim().length > 0, `${f.id} does not say what varied`);
    assert.ok(f.evidence.held.trim().length > 0, `${f.id} does not say what was held`);
  }
});

test("a claim is a sentence, not a topic", () => {
  for (const f of RND_FINDINGS) {
    /*
     * "Camera angles" is a topic and tells a reader nothing; "a small frame
     * rotation lands and a large one is ignored" is a claim they can act on or
     * disagree with. The register is skimmed for what is TRUE, so the headline
     * has to be the finding itself.
     */
    assert.ok(f.claim.split(/\s+/).length >= 4, `${f.id}: claim is too short to be a claim`);
    assert.ok(f.question.trim().endsWith("?"), `${f.id}: question is not a question`);
  }
});

test("an invalid test must say why it could not answer itself", () => {
  /*
   * The single most useful metadata produced on 2026-09-20. Four runs could not
   * speak — a size the clip could not fit, a colour negative on a keyframe that
   * supplied the colour, a colour-restoration effect given a colourful plate, a
   * framing control that never established the framing. An "invalid" row with no
   * reason is just a deleted result.
   */
  for (const f of RND_FINDINGS.filter((x) => x.verdict === "invalid")) {
    assert.ok(f.invalidBecause && f.invalidBecause.length > 20, `${f.id} is invalid with no reason`);
  }
});

test("a superseded finding points at the one that replaced it, and it exists", () => {
  const ids = new Set(RND_FINDINGS.map((f) => f.id));
  for (const f of RND_FINDINGS.filter((x) => x.verdict === "superseded")) {
    assert.ok(f.supersededBy, `${f.id} is superseded by nothing`);
    assert.ok(ids.has(f.supersededBy), `${f.id} points at a finding that does not exist`);
    assert.notEqual(f.supersededBy, f.id, `${f.id} supersedes itself`);
  }
});

test("nothing supersedes a finding that is itself superseded", () => {
  /* A chain means the register has two answers live at once, which is the thing
   * it exists to prevent. Point at the CURRENT finding, not the middle of a chain. */
  const byId = new Map(RND_FINDINGS.map((f) => [f.id, f]));
  for (const f of RND_FINDINGS.filter((x) => x.supersededBy)) {
    const target = byId.get(f.supersededBy);
    assert.notEqual(target?.verdict, "superseded", `${f.id} points at another superseded row`);
  }
});

test("ids are unique, because a duplicate silently hides a finding", () => {
  const ids = RND_FINDINGS.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("an unvalidated instrument is never dressed up as proven", () => {
  /*
   * Five instruments were built in one day and four lied at least once: mean
   * pixel difference failed a passing effect, Laplacian across resolutions
   * invented a 4x gain, Hough returned a false negative on the most important
   * cell in the matrix. A "proven" row resting on an instrument nobody checked
   * is exactly the 2026-09-17 mistake this repo already paid for.
   */
  for (const f of RND_FINDINGS.filter((x) => x.verdict === "proven")) {
    if (f.evidence.instrument) {
      assert.equal(
        f.evidence.instrument.validated,
        true,
        `${f.id} is proven on an unvalidated instrument`,
      );
    }
    assert.notEqual(
      f.evidence.judgedBy,
      "instrument-only",
      `${f.id} is proven and nobody looked at the picture`,
    );
    /*
     * `code` is the one way to be proven without opening a picture, because the
     * claim is about the SOURCE and no picture exists to open. It is kept from
     * becoming an escape hatch two ways: the row must cite file paths in its
     * cells, and it must not lean on an instrument \u2014 if a number decided it,
     * it is an instrument row and the rule above applies.
     */
    if (f.evidence.judgedBy === "code") {
      assert.ok(
        f.evidence.cells.some((c) => /\.(ts|tsx|mjs|py|json)\b/.test(c)),
        `${f.id} is judged from code and cites no source file`,
      );
      assert.equal(
        f.evidence.instrument,
        undefined,
        `${f.id} is judged from code yet leans on an instrument`,
      );
    }
  }
});

test("the tally counts what the register is for, not just how big it is", () => {
  const t = findingTally(RND_FINDINGS);
  assert.equal(t.total, RND_FINDINGS.length);
  assert.equal(
    t.proven + t.refuted + t.inconclusive + t.invalid + t.superseded,
    t.total,
    "a verdict is missing from the tally",
  );
  /* cashedIn + uncashed must account for every proven row: the backlog cannot
   * hide inside the total, which is the whole reason the number is on screen. */
  assert.equal(t.cashedIn + t.uncashed, t.proven);
  assert.ok(t.cashedIn > 0, "no finding has become a control — the loop is not closed");
});

test("the register actually carries the day's headline findings", () => {
  /* Cheap, and it fails loudly if a refactor drops rows on the floor. */
  const ids = new Set(RND_FINDINGS.map((f) => f.id));
  for (const id of [
    "image-numbers-motion-english",
    "negation-injects",
    "equipment-noun-renders",
    "face-protection",
    "negative-slot-dead",
    "identity-ladder",
  ]) {
    assert.ok(ids.has(id), `missing headline finding: ${id}`);
  }
});
