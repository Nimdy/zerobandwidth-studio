import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}
const read = async (p) => fs.readFile(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * The readings were recorded on every render and shown nowhere a producer works.
 * `/studio/takes` showed them on a page of its own; that page was deleted on
 * 2026-08-25 as a second door onto data that belongs beside the clip.
 */
test("a shot with no take reads null, not an unmeasured verdict", async () => {
  const { readShotTake } = await import("@/lib/projects/shot-take-reading-server");
  assert.equal(
    readShotTake("no-such-shot"),
    null,
    "saying 'not measured' about a clip that does not exist is noise, not information",
  );
});

test("the panel renders the server's verdict and invents no number of its own", async () => {
  const card = stripComments(await read("components/shot-card.tsx"));
  assert.match(card, /getShotTakeReading\(project\.id, shot\.id\)/);
  assert.match(card, /takeReading\.verdict\.headline/);
  assert.match(card, /takeReading\.verdict\.lines\.map/);

  /*
   * The thresholds live in `readTake` and nowhere else. If the panel ever
   * compares a reading against a control itself, the two surfaces can disagree
   * -- and face similarity has misread FRAMING six times on this project, which
   * is exactly the mistake a second copy of the rule would reintroduce.
   */
  for (const control of ["0.343", "0.487", "JUDGEABLE_FACE_PIXELS", "82"]) {
    assert.ok(
      !card.includes(`takeReading`) || !new RegExp(`takeReading[^;]{0,200}${control}`).test(card),
      `the panel must not compare a reading against ${control} itself`,
    );
  }
});

test("the reader merges measurement events instead of replacing them", async () => {
  /*
   * A run carries FOUR measurement events and different instruments write into
   * different ones. Setting the map per event made the last one win, which handed
   * every take the media probe's duration and dropped identity, composition and
   * motion entirely: 50 takes read "unmeasured" while the readings sat one event
   * away. This pins the merge.
   */
  const server = stripComments(await read("lib/projects/shot-take-reading-server.ts"));
  assert.match(server, /merged\.push\(\.\.\./, "measurement entries must accumulate");
  assert.doesNotMatch(server, /merged\s*=\s*\[\s*\.\.\.\(?entries/, "never replace the set");
  assert.match(server, /readTake\(/, "the judgement stays in the kernel");
});

test("a continuation shot shows the frame it will actually open on", async () => {
  /*
   * The panel said "Opening frame authority: previous clip final frame" and then
   * displayed this shot's own keyframe -- the one image that is NOT the opening.
   * A producer read that as the handoff having failed, re-rendered the keyframe
   * twice trying to make it "pull" the frame, and got the same screen.
   *
   * The preview seeks the PREVIOUS clip to its end. It is not an artifact: the
   * lane re-extracts the real frame at admission on every attempt, deliberately,
   * so it cannot become a stale drift anchor. Copying it into `shot.keyframe`
   * would freeze it AND overwrite the planning target.
   */
  const card = stripComments(await read("components/shot-card.tsx"));
  const start = card.indexOf("Opening frame authority");
  assert.ok(start > 0, "the continuation disclosure must exist");
  const block = card.slice(start, start + 2400);

  assert.match(block, /previousSameSceneShot\?\.clip &&/, "gated on the previous clip existing");
  assert.match(block, /Opens on this frame/, "and labelled as the opening");
  assert.match(block, /viewUrl\(previousSameSceneShot\.clip\)/);
  assert.match(block, /video\.duration - 0\.05/, "seek before the end, not to it");

  // It must not claim the keyframe is required, and must say generating one is
  // optional -- that was the producer's actual question.
  assert.match(block, /generating one is optional/i);
});

test("an unmeasured reading is retried, because the semantic pass lands after the render", async () => {
  /*
   * Measured 2026-08-25 on shot 1d: the clip job finished at 22:04:26 and its
   * identity, composition and motion profiles were written at 22:04:50.
   *
   * The effect is keyed on `clipRunId`, which does not change when those arrive.
   * So a producer looking at a fresh take saw "Not measured" and would have kept
   * seeing it forever, on a take that was fully measured 24 seconds later. That
   * is the same defect class this whole surface exists to fix: the app knowing
   * something true and showing something else.
   */
  const card = stripComments(await read("components/shot-card.tsx"));
  const start = card.indexOf("getShotTakeReading(project.id, shot.id)");
  const block = card.slice(Math.max(0, start - 1200), start + 1200);

  assert.match(block, /verdict\.level !== "unmeasured"/, "it must know what unsettled means");
  assert.match(block, /setTimeout\(poll/, "and retry rather than believe it");
  assert.match(block, /attempt < \d/, "bounded: a genuinely unmeasured take is a real state");
  assert.match(block, /clearTimeout\(timer\)/, "and the retry must not outlive the card");
});

// ── two runs on one shot: the case the suite never had ──────────────────────

/*
 * Both halves of this were live until 2026-08-30 and neither had a test,
 * because every existing case has exactly one run per shot.
 *
 * 1. A RESTORED take was judged by the take it replaced. `restoreShotTake`
 *    moves clip, clipRunId and output together through `activeClipPatch`
 *    precisely so downstream readers follow; this reader took the newest video
 *    output for the shot instead, so the panel printed a reshoot verdict over a
 *    clip whose own run cleared every control.
 * 2. Measurements BLED between runs even with no restore. The merge accumulated
 *    every measurement event for every run, so in the window where a fresh
 *    reshoot has written only its duration, identity, composition and motion
 *    fell through to the previous take -- and the verdict then read settled, so
 *    the panel's poll stopped retrying and never corrected it.
 */

const { createHash } = await import("node:crypto");
const os = await import("node:os");
const path = await import("node:path");

const takeSandbox = await fs.mkdtemp(path.join(os.tmpdir(), "take-reading-"));
process.env.COCKPIT_DB_PATH = path.join(takeSandbox, "cockpit.db");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { readShotTake: readScoped } = await import("@/lib/projects/shot-take-reading-server");

/*
 * The fixture satisfies the ledger rather than bypassing it: a receipt event
 * needs its Run in cockpit_jobs, an integer schema_version, a non-empty
 * evidence_epoch and state, and a real 64-hex payload digest. What it stores is
 * therefore the shape the reader actually sees in production.
 */
function seedJob(runId, shotId) {
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, shot_id, stage, payload_json, result_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'gpu', 'succeeded', 'proj-take-reading', ?, 'clip', '{}', '{}', ?, ?)`,
  ).run(runId, shotId, "2026-08-30T00:00:00Z", "2026-08-30T00:00:00Z");
}

function putEvent(runId, sequence, link, payload) {
  const json = JSON.stringify(payload);
  cockpitDb().prepare(
    `INSERT INTO generation_receipt_events
       (schema_version, event_id, event_key, sequence, run_id, evidence_epoch, link, state, payload_sha256, payload_json, recorded_at)
     VALUES (1, ?, ?, ?, ?, 'generation-receipt-v4:take-reading-test:2026-08-30', ?, 'present', ?, ?, ?)`,
  ).run(
    createHash("sha256").update(`${runId}:${link}:${sequence}`).digest("hex"),
    `${sequence}:${link}`,
    sequence,
    runId,
    link,
    createHash("sha256").update(json).digest("hex"),
    json,
    "2026-08-30T00:00:00Z",
  );
}

function seedRun({ shotId, runId, seq, durationSeconds, anchorLast, anchorFirst, faceFrac, height }) {
  seedJob(runId, shotId);
  cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (id, job_id, shot_id, kind, status, created_at, updated_at)
     VALUES (?, ?, ?, 'clip', 'succeeded', ?, ?)`,
  ).run(`attempt-${runId}`, runId, shotId, "2026-08-30T00:00:00Z", "2026-08-30T00:00:00Z");
  putEvent(runId, seq, "output-artifact", { mediaKind: "video" });
  putEvent(runId, seq + 1, "measurements", {
    measurements: [
      { name: "durationSeconds", value: durationSeconds },
      { name: "identityProfile", value: { anchorFirst, anchorLast, selfFirstLast: anchorLast, anchorFaceFound: true } },
      { name: "compositionProfile", value: { medianFaceHeightFrac: faceFrac } },
      { name: "motionProfile", value: { height, motionMean: 6, deadSeconds: 0 } },
    ],
  });
}

/*
 * `verdict.lines` are OBJECTS, not strings. A first version of this test joined
 * them and matched a regex, which silently produced "[object Object]" and could
 * not fail -- it stayed green with the bug fully restored. Read the fields.
 */
const readingText = (reading) =>
  [reading.verdict.headline, ...reading.verdict.lines.flatMap((l) => [l.label, l.reading ?? "", l.because])]
    .join(" | ");

test("a restored take is judged by ITS OWN run, not by the newest one", () => {
  const shotId = "shot-restore";
  seedRun({ shotId, runId: "run-good", seq: 100, durationSeconds: 6.04,
    anchorFirst: 0.72, anchorLast: 0.6346, faceFrac: 0.26, height: 1088 });
  seedRun({ shotId, runId: "run-bad", seq: 200, durationSeconds: 9.04,
    anchorFirst: 0.21, anchorLast: 0.12, faceFrac: 0.30, height: 1088 });

  const unscoped = readScoped(shotId);
  assert.equal(unscoped.runId, "run-bad", "with no run given, the newest is still the answer");

  const restored = readScoped(shotId, "run-good");
  assert.equal(restored.runId, "run-good", "the reading must follow shot.clipRunId");
  assert.equal(restored.durationSeconds, 6.04, "and carry that run's own duration");
  assert.notEqual(
    restored.verdict.headline,
    unscoped.verdict.headline,
    "the fixture must produce different verdicts, or this proves nothing",
  );
  assert.match(readingText(restored), /0\.63/, "the restored take's OWN identity must be shown");
  assert.doesNotMatch(readingText(restored), /0\.12/, "the discarded reshoot's identity must not");
});

test("a fresh reshoot never borrows the previous take's identity, framing or motion", () => {
  const shotId = "shot-window";
  seedRun({ shotId, runId: "run-old", seq: 300, durationSeconds: 6.04,
    anchorFirst: 0.72, anchorLast: 0.6346, faceFrac: 0.26, height: 1088 });

  // The window a reshoot sits in: its output exists and only its duration has
  // been measured. Everything else must read as ABSENT, not as the old take's.
  seedJob("run-new", shotId);
  cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (id, job_id, shot_id, kind, status, created_at, updated_at)
     VALUES (?, ?, ?, 'clip', 'succeeded', ?, ?)`,
  ).run("attempt-run-new", "run-new", shotId, "2026-08-30T01:00:00Z", "2026-08-30T01:00:00Z");
  putEvent("run-new", 400, "output-artifact", { mediaKind: "video" });
  putEvent("run-new", 401, "measurements", { measurements: [{ name: "durationSeconds", value: 9.04 }] });

  /*
   * BOTH PATHS. Passing the run narrows the SQL, so that half is covered by the
   * query; the UNSCOPED read is where the in-memory filter is the only defence,
   * and it is the path a caller with no clipRunId yet actually takes.
   */
  for (const scope of ["run-new", null]) {
    const reading = readScoped(shotId, scope);
    assert.equal(reading.runId, "run-new", `scope=${scope}: the newest run is the take on screen`);
    assert.equal(reading.durationSeconds, 9.04, `scope=${scope}: its own duration, all it has`);
    const text = readingText(reading);
    assert.doesNotMatch(
      text,
      /0\.63|26%|1088/,
      `scope=${scope}: the previous take's numbers reached a take nothing measured: ${text}`,
    );
    assert.notEqual(
      reading.verdict.headline,
      "Clears every control",
      `scope=${scope}: an unmeasured take must not inherit a passing verdict`,
    );
  }
});
