import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

/**
 * The Director's operational watchers.
 *
 * Each of these covers a failure this app has actually suffered and could not
 * previously see: a GPU slot held by a dead run, a take longer than anything
 * measured on the rig, and a clip adopted without an execution receipt. They are
 * driven here against a real SQLite file rather than a stub, because what they
 * assert about — job state, the lock row, receipt presence — IS the database.
 */

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "director-ops-watch-"));
const dbPath = path.join(tmp, "cockpit.db");
process.env.COCKPIT_DB_PATH = dbPath;

const {
  checkHeavySlotOrphaned,
  checkTakeHeadroom,
  checkReceiptCompleteness,
} = await import("@/lib/director/service");
const { LTX25_UNMEASURED_WARN_SECONDS, LTX25_MEASURED_SAFE_SECONDS, LTX25_MAX_SECONDS } = await import(
  "@/lib/comfy/ltx-timing"
);
// Setup writes through the app's own migrator rather than hand-rolled DDL. A
// hand-written cockpit_jobs table is a fiction that drifts from the real one,
// and these watchers read production columns — the point is to exercise the
// schema the app actually has.
const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  await fs.rm(tmp, { recursive: true, force: true });
});

const LOCK_KEY = "ltx-slot";
const setSlot = (value) => {
  if (value === null) {
    db.prepare(`DELETE FROM cockpit_kv WHERE key = ?`).run(LOCK_KEY);
    return;
  }
  db.prepare(
    `INSERT INTO cockpit_kv (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(LOCK_KEY, JSON.stringify(value), "2026-08-15T00:00:00.000Z");
};
const setJob = (id, status, attempts, lastError) => {
  db.prepare(`DELETE FROM cockpit_jobs WHERE id = ?`).run(id);
  db.prepare(
    `INSERT INTO cockpit_jobs
       (id, kind, job_class, status, project_id, attempts, last_error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    "render-stage",
    "heavy",
    status,
    "p1",
    attempts,
    lastError,
    "2026-08-15T00:00:00.000Z",
    "2026-08-15T00:00:00.000Z",
  );
};

const project = (shots) => ({ id: "p1", name: "Test", shots });

// ── the heavy GPU slot ───────────────────────────────────────────────────────

test("an idle slot and a live render are both silent", async () => {
  setSlot(null);
  assert.deepEqual(await checkHeavySlotOrphaned(project([])), []);

  setSlot({ promptId: "run-live", label: "shot 1 clip" });
  setJob("run-live", "running", 1, null);
  assert.deepEqual(
    await checkHeavySlotOrphaned(project([])),
    [],
    "a slot held by a running job is the normal case, not a finding",
  );
});

test("a slot held by a terminal run blocks, and names the silent failure", async () => {
  setSlot({ promptId: "run-dead", label: "shot 1 clip" });
  // Exactly the shape that wedged a render 59 times: stopped, many attempts,
  // and NO last_error — the worker died without reporting.
  setJob("run-dead", "stopped", 59, null);

  const [finding] = await checkHeavySlotOrphaned(project([]));
  assert.ok(finding, "an orphaned slot must produce a finding");
  assert.equal(finding.severity, "block", "nothing heavy can render until it clears");
  assert.equal(finding.where, "system");
  assert.match(finding.title, /heavy GPU slot is held by a stopped run/);
  assert.ok(
    finding.evidence.some((e) => e.includes("run-dead")),
    "the evidence must name the holder so it can be released",
  );
  assert.ok(
    finding.evidence.some((e) => /none recorded/.test(e)),
    "a null last_error is reported as a silent failure, not as 'no error'",
  );
});

test("the orphaned-slot finding id is stable per holder and status", async () => {
  setSlot({ promptId: "run-dead", label: "shot 1 clip" });
  setJob("run-dead", "stopped", 59, null);
  const [first] = await checkHeavySlotOrphaned(project([]));
  const [again] = await checkHeavySlotOrphaned(project([]));
  assert.equal(first.id, again.id, "re-review must update the row, not spam a new one");

  setJob("run-dead", "failed", 60, "cuda oom");
  const [changed] = await checkHeavySlotOrphaned(project([]));
  assert.notEqual(changed.id, first.id, "a different terminal status is a different fact");
});

// ── the VRAM envelope ────────────────────────────────────────────────────────

test("takes inside the measured envelope are silent", async () => {
  const shots = [
    mkShot({ id: "a", durationSeconds: 6 }),
    mkShot({ id: "b", durationSeconds: LTX25_MEASURED_SAFE_SECONDS }),
    mkShot({ id: "c", durationSeconds: LTX25_UNMEASURED_WARN_SECONDS }),
  ];
  assert.deepEqual(
    await checkTakeHeadroom(project(shots)),
    [],
    "the threshold is exclusive — a take AT the warn mark is still measured-adjacent, not past it",
  );
});

test("a take past the measured envelope warns without forbidding it", async () => {
  /*
   * Derived from the constant, not hard-coded. These were literal 16 and 13,
   * chosen when the warn mark was 12 -- and when five measured takes moved it to
   * 17 on 2026-08-23 both values silently fell INSIDE the envelope and this test
   * failed for a reason that had nothing to do with the Director. A fixture that
   * encodes "past the threshold" as a number has to be edited every time the
   * threshold moves, which is exactly when nobody is thinking about it.
   */
  const past = LTX25_UNMEASURED_WARN_SECONDS + 1;
  const alsoPast = LTX25_UNMEASURED_WARN_SECONDS + 0.5;
  assert.ok(past <= LTX25_MAX_SECONDS, "the fixture must stay inside what validate.ts admits");
  const shots = [
    mkShot({ id: "a", durationSeconds: 6 }),
    mkShot({ id: "b", label: "Long one", durationSeconds: past }),
    mkShot({ id: "c", durationSeconds: alsoPast }),
  ];
  const [finding] = await checkTakeHeadroom(project(shots));
  assert.ok(finding);
  assert.equal(
    finding.severity,
    "warn",
    "a long take is a producer's choice on unproven ground, not an error",
  );
  assert.equal(finding.shotId, "b", "the finding points at the LONGEST take, the one to try first");
  assert.match(finding.title, /2 shot\(s\) request a take longer than/);
  assert.ok(
    finding.recommendation.includes("restart ComfyUI"),
    "an OOM here corrupts the allocator — the remedy has to say so",
  );
});

// ── receipt completeness ─────────────────────────────────────────────────────

test("a clip with no run id is a draft, not a missing receipt", async () => {
  const shots = [mkShot({ id: "a", clip: "shot-a.mp4" })];
  assert.deepEqual(
    await checkReceiptCompleteness(project(shots)),
    [],
    "only an adopted clip that NAMES a run can be missing that run's receipt",
  );
});

test("an adopted clip whose run has no receipt is reported as unprovable", async () => {
  const shots = [
    mkShot({ id: "a", clip: "shot-a.mp4", clipRunId: "run-ghost" }),
    mkShot({ id: "b" }),
  ];
  const [finding] = await checkReceiptCompleteness(project(shots));
  assert.ok(finding);
  assert.equal(finding.severity, "warn");
  assert.equal(finding.shotId, "a");
  assert.ok(
    finding.evidence.some((e) => e.includes("run-ghost")),
    "the evidence names the run that cannot be reconstructed",
  );
  assert.match(
    finding.thought,
    /unprovable/,
    "the claim is that provenance is missing — NOT that the clip is wrong",
  );
});

// ── casting, and the difference between "not yet" and "wrong" ────────────────

const { checkCharacter } = await import("@/lib/director/service");

test("a project with nobody cast warns once, it does not block every shot", async () => {
  // `includeCharacter` defaults to true on every new shot, so this check fired
  // at BLOCK severity on every shot of every brand-new project, before the
  // producer had done anything. Making the most severe level the resting state
  // of a fresh project teaches people that block means nothing.
  const shots = [
    mkShot({ id: "a", label: "One", includeCharacter: true, prompt: "A woman in a dark raincoat stands on the roof." }),
    mkShot({ id: "b", label: "Two", includeCharacter: true, prompt: "A woman in a dark raincoat looks at the city." }),
  ];
  const [finding] = await checkCharacter({ id: "p1", name: "Fresh", shots, character: null });

  assert.ok(finding, "an uncast project whose shots ask for a person should still say something");
  assert.equal(finding.severity, "warn", "nobody cast yet is not an error, it is a state");
  assert.equal(finding.title, "No character is cast yet, and 2 of 2 shot(s) ask for a person");
  assert.match(finding.thought, /The same words and seed give the same person again; another seed or other words give someone else/);
  assert.ok(finding.evidence.includes("shots whose words ask for a person: 2 of 2"), "the count it rests on");
  assert.match(finding.recommendation, /For a test or a one-off, nothing to act on/, "a test project must be told it can ignore this");
});

/*
 * SAID ONLY WHEN A SHOT ASKS FOR A PERSON (2026-11-12 audit of the owner's A/B project). It fired on every project with
 * no cast, whatever its shots said, and claimed each render invents a fresh stranger; two keyframes from the same words
 * and seed showed the same woman. Break-tested 2026-11-12, seen red, reverted: the person test removed (red).
 */
test("a project with nobody cast and no shot asking for a person says nothing", async () => {
  const shots = [
    mkShot({ id: "a", label: "Rooftop", prompt: "An empty rooftop in the rain, city lights below." }),
    mkShot({ id: "b", label: "Street", prompt: "A neon street at night, puddles reflecting the signs." }),
  ];
  assert.deepEqual(await checkCharacter({ id: "p2", name: "Places", shots, character: null }), []);
});

test("a project that HAS cast someone still blocks the shots that resolve nobody", async () => {
  // This is the failure the check was built for: a consistent face through a
  // scene, and one shot in the middle rendering a stranger. Cast has one owner
  // (#58): a shot is cast iff its own list says so.
  /* The uncast shot must ASK for a person, which is what makes it render a
   * stranger. A place-only shot that casts nobody is correct, not a failure --
   * see the place-only test below. */
  const shots = [
    mkShot({ id: "a", label: "Covered", castMemberIds: ["c1"], prompt: "A woman stands in the hall." }),
    mkShot({ id: "b", label: "Uncovered", prompt: "A woman turns to face the window." }),
  ];
  const project = mkProject(shots, {
    castDescriptors: { c1: { name: "Lead", description: "a woman with short dark hair", image: null } },
  });
  const findings = await checkCharacter({ ...project, id: "p1", name: "Cast" });
  const block = findings.find((f) => f.severity === "block" && /cast nobody/.test(f.title));
  assert.ok(block, `the uncast shot must be blocked: ${JSON.stringify(findings.map((f) => f.title))}`);
  assert.equal(block.shotId, "b");
  assert.ok(!findings.some((f) => /No character is cast yet/.test(f.title)), "somebody IS cast");
});

test("an uncovered shot blocks once the project has cast someone", async () => {
  // The real wiring bug: a consistent face through a scene, and one shot in the
  // middle that resolves nobody and renders a stranger. `castMemberIds: []` is
  // the explicit "no cast on this shot" state, so shot B opts OUT of the lead.
  // castMemberIds is not one of mkShot's overridable fields, so it is set after.
  const covered = { ...mkShot({ id: "a", label: "Covered", includeCharacter: true, prompt: "A woman stands in the hall." }), castMemberIds: ["char-1"] };
  const uncovered = mkShot({ id: "b", label: "Uncovered", includeCharacter: true, prompt: "A woman turns to face the window." });
  const findings = await checkCharacter({
    id: "p1",
    name: "Cast",
    shots: [covered, uncovered],
    character: null,
  });
  const blocker = findings.find((f) => /cast nobody/.test(f.title));
  assert.ok(blocker, `expected an uncovered-shot finding; got ${findings.map((f) => f.title).join(" | ")}`);
  assert.equal(blocker.severity, "block", "an inconsistent cast mid-project is the real failure");
});

// ── identity coverage ────────────────────────────────────────────────────────

const { checkIdentityCoverage } = await import("@/lib/director/service");

test("a project with no cast raises no identity finding", async () => {
  const shots = [mkShot({ id: "a", includeCharacter: false })];
  assert.deepEqual(await checkIdentityCoverage({ id: "p1", name: "None", shots }), []);
});

test("cast shots that cannot be image-conditioned are reported with the reason SHAPE", async () => {
  // The ordinary narrative case: two characters in one shot. The conditioned
  // keyframe lane refuses more than one, so the face cannot be held — and
  // nothing said so until now, by which point the shots were rendered.
  //
  // The shot used to carry `locationId: "rooftop"` too, and the finding counted
  // a "location" reason beside "cast-count". Location left the Shot with #57 —
  // a place is prompt words — so the lane has no location refusal to report.
  //
  // And the reason moved again with #69: two characters are no longer refused
  // for being two. What refuses THIS shot is that neither Zero nor Bandwidth has
  // a frozen, hash-bound Source Artifact to condition on — `castDescriptors` is
  // empty — which is a real gap the producer can close by settling each
  // character in the library. The positive half is asserted below: give both a
  // bound artifact and the finding goes away.
  //
  // The COUNTED-BY-CAUSE property is what this test is for and is unchanged:
  // one fact to act on beats forty identical findings.
  const two = {
    ...mkShot({ id: "a", label: "Two in a shot", sceneNumber: 1 }),
    castMemberIds: ["zero", "bandwidth"],
  };
  const project = {
    id: "p1",
    name: "Film",
    shots: [two],
    keyframeEngine: "qwen-edit",
    castDescriptors: {},
  };

  const [finding] = await checkIdentityCoverage(project);
  assert.ok(finding, "a cast shot that cannot be conditioned must be reported");
  assert.equal(finding.severity, "warn", "the shots still render; the producer must simply know");
  assert.match(finding.title, /1 of 1 cast shot\(s\) cannot hold the character's face/);

  // Counted by cause, not listed by shot: "every shot has a location" is one
  // fact to act on, where forty identical findings are noise.
  assert.ok(
    finding.evidence.some((e) => /^cast-snapshot: refuses \d+ shot\(s\)$/.test(e)),
    `expected a counted cast-snapshot reason; got ${JSON.stringify(finding.evidence)}`,
  );
  assert.ok(
    finding.evidence.some((e) => /eligible for image-conditioned identity: 0\/1/.test(e)),
    "the ratio must be stated so partial coverage is visible",
  );
});

/*
 * THE POSITIVE HALF OF #69, and the reason the refusal above is now about
 * SETTLEMENT rather than about counting.
 *
 * Two characters in one shot used to be unconditionable by construction. Give
 * each of them a frozen, hash-bound Source Artifact and the two-character
 * Recipe carries both, so the Director has nothing to warn about.
 */
test("two settled characters in one shot no longer trip the identity watch", async () => {
  const boundArtifact = (seed) => {
    const artifactSha256 = seed.repeat(64).slice(0, 64);
    return {
      ref: ref(`${seed}-front.png`, "character-library"),
      artifactId: `sha256:${artifactSha256}`,
      artifactSha256,
      byteLength: 12_345,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-08-26T12:00:00.000Z",
    };
  };
  const descriptor = (id, seed) => ({
    characterId: id,
    name: id,
    description: `the exact frozen ${id} description`,
    image: ref(`${seed}-front.png`, "character-library"),
    sourceArtifact: boundArtifact(seed),
  });

  const shot = {
    ...mkShot({ id: "a", label: "Two in a shot", sceneNumber: 1 }),
    castMemberIds: ["zero", "bandwidth"],
  };
  const project = {
    id: "p1",
    name: "Film",
    shots: [shot],
    keyframeEngine: "qwen-edit",
    castDescriptors: {
      zero: descriptor("zero", "a"),
      bandwidth: descriptor("bandwidth", "b"),
    },
  };

  const findings = await checkIdentityCoverage(project);
  assert.deepEqual(
    findings,
    [],
    `two settled characters must be conditionable; got ${JSON.stringify(findings)}`,
  );
});

test("the identity finding is stable per shot set and reason mix", async () => {
  const shot = {
    ...mkShot({ id: "a", sceneNumber: 1 }),
    castMemberIds: ["zero", "bandwidth"],
    locationId: "rooftop",
  };
  const project = { id: "p1", name: "Film", shots: [shot], keyframeEngine: "qwen-edit", castDescriptors: {} };
  const [first] = await checkIdentityCoverage(project);
  const [again] = await checkIdentityCoverage(project);
  assert.equal(first.id, again.id, "re-review must update the row, not spam a new one");
});

// ── scene cast drift ─────────────────────────────────────────────────────────

const { checkSceneCastDrift } = await import("@/lib/director/service");

const castShot = (id, sceneNumber, castMemberIds) => ({
  ...mkShot({ id, label: `Shot ${id}`, sceneNumber }),
  castMemberIds,
});

test("a scene whose shots all cast the same people raises nothing", async () => {
  const project = {
    id: "p1",
    name: "Steady",
    shots: [
      castShot("a", 1, ["zero"]),
      castShot("b", 1, ["zero"]),
      castShot("c", 2, ["bandwidth"]),
    ],
  };
  assert.deepEqual(await checkSceneCastDrift(project), []);
});

test("a scene that casts two different people across its shots is reported, with both groups counted", async () => {
  /*
   * The real case this was written for. Asked whether scene 2's cast was
   * consistent, the live Director said yes -- and scene 2's three shots carried
   * two different character ids, plainly visible in its own context pack. A 4B
   * model will not reliably cross-reference ids, and a confident wrong answer
   * about WHO IS IN A SHOT is the worst kind in this app.
   */
  const project = {
    id: "p1",
    name: "Drifting",
    shots: [
      castShot("a", 2, ["6fbabb14-d6a8-44d1-a8ce-8c05f180e728"]),
      castShot("b", 2, ["6fbabb14-d6a8-44d1-a8ce-8c05f180e728"]),
      castShot("c", 2, ["9a6b262a-ad36-45b5-8ffc-a89feea276cd"]),
    ],
  };
  const findings = await checkSceneCastDrift(project);
  assert.equal(findings.length, 1, "one finding per drifting scene, not one per shot");
  const [finding] = findings;
  assert.equal(finding.sceneNumber, 2);
  assert.equal(finding.severity, "warn", "two people across a scene is coverage, not a defect");
  assert.match(finding.title, /Scene 2 casts 2 different sets of people/);

  // Counted by group and ordered largest first, so the producer reads the
  // majority cast and then the exception -- which is the shot to check.
  assert.equal(finding.evidence.length, 2);
  assert.match(finding.evidence[0], /^2 shot\(s\) cast ~80e728: /);
  assert.match(finding.evidence[1], /^1 shot\(s\) cast ~a276cd: /);
});

test("uncast shots in a scene never make it look like drift", async () => {
  // An establishing wide with nobody in it sits in the same scene as its
  // coverage all the time. Counting "no cast" as a distinct set would fire on
  // almost every real board and the finding would stop being read.
  const project = {
    id: "p1",
    name: "Mixed",
    shots: [
      castShot("a", 1, ["zero"]),
      { ...mkShot({ id: "b", sceneNumber: 1 }), castMemberIds: [] },
      { ...mkShot({ id: "c", sceneNumber: 1, includeCharacter: false }) },
    ],
  };
  assert.deepEqual(await checkSceneCastDrift(project), []);
});

test("a shot with no scene number cannot drift against anything", async () => {
  // `sceneNumber: null` must be set AFTER mkShot: the helper defaults it to 1
  // (`o.sceneNumber ?? 1`), so passing null through it produced two scene-1
  // shots with different cast -- which correctly fired, and the first version of
  // this test read that as a bug in the validator rather than in its own fixture.
  const ungrouped = (id, castMemberIds) => ({
    ...mkShot({ id }),
    sceneNumber: null,
    castMemberIds,
  });
  const project = {
    id: "p1",
    name: "Ungrouped",
    shots: [ungrouped("a", ["zero"]), ungrouped("b", ["bandwidth"])],
  };
  assert.deepEqual(await checkSceneCastDrift(project), []);
});

test("a deliberate place-only shot that casts nobody is not a finding", async () => {
  /*
   * Reported by the owner 2026-09-17, from the Director's own glass box: a
   * twelve-shot scene was BLOCKED over its establishing shot ("Empty, with
   * nothing in it but drifting light") and its closing shot (two distant points
   * of light receding). Both cast nobody deliberately, both are written as
   * places, and neither can render a stranger because neither asks for a person.
   *
   * The check's reasoning -- a cast-less shot renders a stranger mid-scene -- is
   * right, and only right when the words ask for somebody. `promptDescribesPerson`
   * is the same test the still-direction lane refuses on, so the Director now
   * blocks exactly what the product itself would refuse.
   */
  const shots = [
    { ...mkShot({ id: "a", label: "Her", prompt: "A woman stands in the hall." }), castMemberIds: ["c1"] },
    mkShot({ id: "b", label: "The void", prompt: "A vast black void, empty, with nothing in it but drifting light." }),
    mkShot({ id: "c", label: "Gone", prompt: "Two distant points of light receding into the deep." }),
  ];
  const project = mkProject(shots, {
    castDescriptors: { c1: { name: "Lead", description: "a woman with short dark hair", image: null } },
  });
  const findings = await checkCharacter({ ...project, id: "p1", name: "Cast" });
  assert.ok(
    !findings.some((f) => /cast nobody/.test(f.title)),
    `place-only shots must not be flagged; got ${JSON.stringify(findings.map((f) => f.title))}`,
  );
});
