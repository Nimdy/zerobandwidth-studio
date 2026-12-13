import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  directorFindingId,
  directorReviewIsCurrent,
  directorShotCharacterCovered,
  currentShotGateVerdict,
  projectPipeline,
} from "@/lib/director/service";
import { DIRECTOR_EVIDENCE_EPOCH } from "@/lib/director/authority";
import { mkProject, mkShot, ref } from "./helpers.mjs";

test("finding identity includes the evidence epoch instead of colliding with legacy status", () => {
  const parts = ["gate-coverage", "p", "s1:frame.png"];
  const legacy = createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
  const current = createHash("sha256")
    .update([DIRECTOR_EVIDENCE_EPOCH, ...parts].join("|"))
    .digest("hex")
    .slice(0, 24);
  assert.equal(directorFindingId(...parts), current);
  assert.notEqual(current, legacy);
});

test("Director coverage follows per-shot character and location declarations", () => {
  const shot = { ...mkShot({ id: "s1" }), castMemberIds: ["char-2"], locationId: "loc-2" };
  const project = mkProject([shot], {
    character: null,
    sceneCharacters: {},
    locationDescriptors: { "loc-2": { name: "Roof", description: "rainy rooftop" } },
  });
  assert.equal(directorShotCharacterCovered(project, shot), true);
  // `directorShotLocationCovered` went with #57: there is no location to cover.
  assert.equal(projectPipeline(project, []).find((stage) => stage.id === "design")?.state, "done");
});

test("pipeline reports export complete from the stored final-cut artifact", () => {
  const project = mkProject([], {
    kind: "visual",
    finalCut: {
      ref: ref("final.mp4", "final"),
      createdAt: "2026-07-13T00:00:00.000Z",
      enhanced: false,
      clipCount: 0,
    },
  });
  assert.equal(projectPipeline(project, []).find((stage) => stage.id === "export")?.state, "done");
});

test("a Director review becomes stale as soon as project state is newer", () => {
  assert.equal(
    directorReviewIsCurrent(
      "2026-07-13T11:00:00.000Z",
      "2026-07-13T11:00:00.000Z",
    ),
    true,
  );
  assert.equal(
    directorReviewIsCurrent(
      "2026-07-13T11:00:01.000Z",
      "2026-07-13T11:00:00.000Z",
    ),
    false,
  );
  assert.equal(directorReviewIsCurrent("not-a-date", "also-not-a-date"), false);
});

test("gate state requires the current contract, exact artifact, and perceptual hash", () => {
  const baseQa = {
    verdict: "pass",
    score: 1,
    reasons: [],
    retries: 0,
    measured: { sharpness: 30, contrast: 20, faceHeightRatio: 0.3, textAreaRatio: 0 },
    at: "2026-07-13T11:00:00.000Z",
    gateVersion: "2026-07-13-clean-evidence-v1",
    keyframeFilename: "current.png",
    phash: "abc123",
  };
  const current = { ...mkShot({ keyframe: ref("current.png") }), qa: baseQa };
  assert.equal(currentShotGateVerdict(current), "pass");
  assert.equal(
    currentShotGateVerdict({ ...current, qa: { ...baseQa, verdict: "fail" } }),
    "fail",
  );
  assert.equal(
    currentShotGateVerdict({ ...current, qa: { ...baseQa, gateVersion: "legacy" } }),
    null,
  );
  assert.equal(
    currentShotGateVerdict({ ...current, qa: { ...baseQa, keyframeFilename: "old.png" } }),
    null,
  );
  assert.equal(currentShotGateVerdict({ ...current, qa: { ...baseQa, phash: null } }), null);
});

test("the legacy gate does not count Film stills; a Film still's people count that differs is its own warning", async () => {
  const { gateCoverageShots, filmStillPeopleFindings } = await import("@/lib/director/service");
  const film = { ...mkShot({ id: "f1", index: 0 }), film: { version: 1 }, keyframe: ref("f1.png"), keyframeRunId: "run-f1" };
  const film2 = { ...mkShot({ id: "f2", index: 1 }), film: { version: 1 }, keyframe: ref("f2.png"), keyframeRunId: "run-f2" };
  const plain = { ...mkShot({ id: "s1", index: 2 }), keyframe: ref("s1.png") };
  const project = mkProject([film, film2, plain]);
  assert.deepEqual(gateCoverageShots(project).map((shot) => shot.id), ["s1"]);

  const read = (shotId, keyframeRunId, people) => ({ shotId, keyframeRunId, expected: 1, state: "read", people, where: [], error: null, readAt: "2026-12-07T00:00:00.000Z" });
  assert.deepEqual(filmStillPeopleFindings(project, { f1: read("f1", "run-f1", 1), f2: read("f2", "run-f2", 1) }), []);
  /* A count about an OLDER still says nothing about the current one. */
  assert.deepEqual(filmStillPeopleFindings(project, { f2: read("f2", "run-old", 2) }), []);
  const [finding, ...rest] = filmStillPeopleFindings(project, { f1: read("f1", "run-f1", 1), f2: read("f2", "run-f2", 2) });
  assert.equal(rest.length, 0);
  assert.equal(finding.severity, "warn");
  assert.equal(finding.shotId, "f2");
  assert.equal(finding.title, "1 Film still: the picture reader counted different people than the shot plans");
  assert.deepEqual(finding.evidence, ["The picture reader counted 2 people in Shot 2's still; the shot plans 1 person."]);
});
