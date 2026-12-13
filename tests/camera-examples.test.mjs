/**
 * THE CAMERA EXAMPLES TABLE MUST AGREE WITH ITS OWN NUMBERS.
 *
 * This exists because of a specific near-miss on 2026-09-20. The table is
 * generated from twenty-four measured runs, and the first version of the
 * generator graded a move by asking only whether the face got bigger or
 * smaller. That scored `lateral-tracking` — a SIDEWAYS track that in fact
 * retreated straight backwards down the tunnel — as a success, because it moved
 * outward and outward was not forbidden. It reported 9 of 11 options executing
 * on data that says 3, and it was one commit from the R&D page.
 *
 * The measurements were correct. The grader was wrong. No amount of re-checking
 * the renders would have caught it, because the renders were not the problem.
 *
 * So the expectation each phrase sets is stored beside its runs, and these tests
 * re-derive every verdict from the numbers and refuse a table that disagrees
 * with itself. A generator bug now fails here instead of shipping.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const {
  CAMERA_EXAMPLES,
  cameraExampleTally,
  cameraRunMeetsExpectation,
  derivedCameraVerdict,
} = await import("@/lib/rnd/camera-examples");

test("every verdict is the one this example's own measurements support", () => {
  for (const example of CAMERA_EXAMPLES) {
    assert.equal(
      example.verdict,
      derivedCameraVerdict(example),
      `${example.moveId}: the table claims "${example.verdict}" but its runs say ` +
        `"${derivedCameraVerdict(example)}" (house ${example.house?.ratio}, tight ${example.tight?.ratio})`,
    );
  }
});

test("a direction test alone cannot grade these, which is the bug this file exists for", () => {
  /*
   * The exact mistake, pinned so it cannot come back: a move that should hold
   * its framing and instead shrank the face to a fifth of its size is NOT a
   * success, even though "smaller" was never forbidden. Asserted against the
   * real measured cell rather than a made-up one.
   */
  const lateral = CAMERA_EXAMPLES.find((e) => e.moveId === "lateral-tracking");
  assert.ok(lateral, "the lateral tracking row is the one that caught this");
  assert.equal(lateral.expects, "unchanged", "a sideways track should not resize the subject");
  assert.equal(lateral.verdict, "collapsed");
  for (const run of [lateral.house, lateral.tight]) {
    if (!run || run.ratio === null) continue;
    assert.ok(run.ratio < 0.5, "the measured cells really did shrink the face");
    assert.equal(
      cameraRunMeetsExpectation("unchanged", run.ratio),
      false,
      "and that must not satisfy an unchanged-framing expectation",
    );
    assert.equal(
      cameraRunMeetsExpectation("smaller", run.ratio),
      true,
      "while a pure direction test would have passed it — which is the bug",
    );
  }
});

test("the expectation bands do not overlap where it matters", () => {
  /*
   * "slightly" is the band for a move whose sentence says it STOPS partway. It
   * has to exclude a full pull-back, or "a short pull-back that stops, the
   * subject a little smaller" arriving at 0.21x would grade as a success — and
   * §8an turned on that cell landing identically to the full pull-back.
   */
  assert.equal(cameraRunMeetsExpectation("slightly", 0.8), true);
  assert.equal(cameraRunMeetsExpectation("slightly", 0.21), false, "a full pull-back is not a short one");
  assert.equal(cameraRunMeetsExpectation("smaller", 0.21), true, "though it IS smaller");
  assert.equal(cameraRunMeetsExpectation("unchanged", 1.0), true);
  assert.equal(cameraRunMeetsExpectation("larger", 1.0), false);
});

test("every run links to a real clip and reads first-to-last consistently", () => {
  for (const example of CAMERA_EXAMPLES) {
    for (const run of [example.house, example.tight]) {
      if (!run) continue;
      assert.ok(run.clip.filename.length > 0, `${example.moveId}: a run with no clip to open`);
      assert.ok(run.firstFace > 0);
      if (run.ratio === null) {
        assert.equal(run.lastFace, null, "a null ratio means the face was not measurable at the end");
      } else {
        assert.ok(run.lastFace !== null);
        assert.ok(
          Math.abs(run.ratio - run.lastFace / run.firstFace) < 0.01,
          `${example.moveId}: the stored ratio does not match its own endpoints`,
        );
      }
    }
  }
});

test("the tally counts what the page claims", () => {
  const tally = cameraExampleTally();
  const graded = CAMERA_EXAMPLES.filter((e) => e.verdict !== "control");
  assert.equal(tally.total, graded.length);
  assert.equal(tally.executes + tally.collapsed + tally.lost, tally.total);
  assert.equal(tally.tightPending, CAMERA_EXAMPLES.some((e) => e.tight === null));
});

/*
 * THE CLIPS ARE THE DEVELOPMENT MACHINE'S (UI review, 2026-12-12). A clean install has none of them, and every row
 * linked to a 404. The table now says it is a development record and reads, once, whether each clip is here: a clip the
 * file server answers 404 for is named "not on this machine" and not linked; one it serves stays a link; one it cannot
 * answer for stays a link (nobody can say). Break-test: the "gone" branch dropped; the 404 clips are links again.
 */
test("a clip that is not on this machine is named, not linked; the table says it is a development record", async () => {
  const { componentRuntime, renderedNodes, renderedText } = await import("./component-runtime.mjs");
  const runs = CAMERA_EXAMPLES.flatMap((row) => [row.house, row.tight]).filter(Boolean);
  const here = runs[0].clip.filename, silent = runs[1].clip.filename;
  const oldFetch = globalThis.fetch, asked = [];
  globalThis.fetch = async (url, init = {}) => {
    asked.push({ url: String(url), init });
    const name = new URL(String(url), "http://x").searchParams.get("filename");
    if (name === here) return new Response("x", { status: 206 });
    if (name === silent) return new Response("ComfyUI did not answer", { status: 502 });
    return new Response("Clip not found in ComfyUI output.", { status: 404 });
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/rnd-camera-examples"] });
  try {
    const { RndCameraExamples } = await runtime.load("@/components/rnd/rnd-camera-examples");
    runtime.render(RndCameraExamples, {});
    await runtime.flushEffects();
    for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    const tree = runtime.render(RndCameraExamples, {});
    assert.equal(asked.length, runs.length, "each clip is asked for once");
    assert.ok(asked.every((call) => (call.init.method ?? "GET") === "GET" && call.init.headers.Range === "bytes=0-0"), "a read of its first byte");
    const links = renderedNodes(tree, (node) => node.type === "a" && node.props["data-camera-clip"] !== undefined);
    assert.deepEqual(links.map((node) => node.props["data-camera-clip"]).sort(), ["here", "unknown"], "only the clips that may be here are links");
    const gone = renderedNodes(tree, (node) => node.props?.["data-camera-clip"] === "gone");
    assert.equal(gone.length, runs.length - 2);
    assert.ok(gone.every((node) => node.type === "span" && /clip not on this machine/.test(renderedText(node))));
    const [record] = renderedNodes(tree, (node) => node.props?.["data-camera-record"] !== undefined);
    assert.match(renderedText(record).replace(/\s+/g, " "), new RegExp(`A development record: .* ${runs.length - 2} of the clips are not on this machine, so they are named, not linked\\.`));
  } finally {
    runtime.dispose();
    globalThis.fetch = oldFetch;
  }
});
