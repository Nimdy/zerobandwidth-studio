/**
 * THE ARRIVAL MAP'S INSTRUMENT (lib/qa/arrival_map.py) PASSES ITS OWN
 * SELF-TEST, AND EVERY WAY OF BREAKING IT MAKES THAT SELF-TEST FAIL AT THE
 * CHECK THAT NAMES IT.
 *
 * The map paints each pixel of a bridge's event by the frame it arrived, and
 * the blend plane says whether the frames between were a mix of the two ends
 * or neither. Each rule below was chosen for a reason a synthetic film can
 * show, so each is broken here, in a scratch copy, and the self-test must
 * catch it:
 *
 *   - the plan's own break-test: the per-frame mix fit replaced by frame/N,
 *     which follows the clock instead of the picture (a dissolve held until
 *     frame 36 then reads as mixed from frame 0);
 *   - arrival as the FIRST crossing of halfway instead of staying past it
 *     (water that shimmers to its landing colour early would paint early);
 *   - no three-frame median (a one-frame dip after arriving moves the pixel);
 *   - the floor measured as any move away from the opening colour, where a
 *     pixel outside the event that follows its own small change is not a
 *     false arrival (the first version counted 70% of one bridge's outside);
 *   - the camera gate switched off (a pan paints every pixel);
 *   - the plane read against the stills only (the dissolve between two
 *     renditions sits on the ends' error, which is why the plane is read
 *     against the clip's own first and last frames).
 *
 * Where the audio venv is absent the file says so and returns: a host fact,
 * not a defect (the same rule as av_sync's and the beat tracker's self-test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const BIN = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");

function selftest(dir) {
  try {
    return { ran: true, code: 0, body: JSON.parse(execFileSync(BIN, [path.join(dir, "arrival_map.py"), "--selftest"], { encoding: "utf8", timeout: 300_000 })) };
  } catch (error) {
    if (error?.code === "ENOENT") return { ran: false };
    return { ran: true, code: error.status, body: JSON.parse(error.stdout || "{}") };
  }
}

test("arrival_map.py passes its own self-test: a cut, a crossfade, a dissolve in a window, a wipe, a morph, the arrival rule, the floor, the camera, the PNG", () => {
  const result = selftest(path.join(REPO, "lib/qa"));
  if (!result.ran) {
    console.log("    (no cockpit audio venv on this host; arrival_map self-test not run)");
    return;
  }
  assert.equal(result.code, 0, `self-test failures: ${JSON.stringify(result.body.failures)}`);
  assert.equal(result.body.ok, true);
  assert.ok(result.body.checks >= 15, `expected at least 15 checks, got ${result.body.checks}`);
});

const MUTATIONS = [
  {
    name: "the mix fitted as frame/N instead of per frame (the plan's break-test)",
    from: "            alpha = float(dot.sum() / self.d2_total)",
    to: "            alpha = float(t / 88.0)",
    fails: "dissolve in a window (stills)",
  },
  {
    name: "arrival at the first crossing of halfway",
    from: "        self.last_below[value < self.threshold] = index",
    to: "        self.last_below[(value < self.threshold) & (self.last_below == index - 1)] = index",
    fails: "shimmer and dip",
  },
  {
    name: "no median over three frames",
    from: "            self._settle(n - 2, median3(a, b, c))",
    to: "            self._settle(n - 2, b)",
    fails: "shimmer and dip",
  },
  {
    name: "the floor counted as any move away from the opening colour",
    from: "            away = np.sqrt(((moved - along[:, None] * self.d_out) ** 2).sum(axis=1))",
    to: "            away = np.sqrt((moved ** 2).sum(axis=1))",
    fails: "false-arrival floor",
  },
  {
    name: "the camera gate switched off",
    from: "        moved = self.worst_shift > limit or self.worst_zoom > CAMERA_MAX_SCALE",
    to: "        moved = False",
    fails: "camera move refuses",
  },
  {
    name: "the plane read against the stills in place of the clip's own ends",
    from: "    ends = Arrival(first, last)",
    to: "    ends = Arrival(opening, landing)",
    fails: "own ends remove the ends' error",
  },
];

test("every way of breaking the fit, the arrival rule, the floor, the camera or the plane fails the self-test at the check that names it", () => {
  const source = readFileSync(path.join(REPO, "lib/qa/arrival_map.py"), "utf8");
  const scratch = mkdtempSync(path.join(os.tmpdir(), "arrival-map-mutation-"));
  try {
    for (const mutation of MUTATIONS) {
      assert.equal(source.split(mutation.from).length, 2, `the mutation "${mutation.name}" finds its line exactly once in arrival_map.py`);
      writeFileSync(path.join(scratch, "arrival_map.py"), source.replace(mutation.from, mutation.to));
      const result = selftest(scratch);
      if (!result.ran) {
        console.log("    (no cockpit audio venv on this host; mutations not run)");
        return;
      }
      assert.notEqual(result.code, 0, `${mutation.name}: the self-test passed a broken instrument`);
      const failed = (result.body.failures ?? []).map((failure) => failure.split(":")[0]);
      assert.ok(failed.includes(mutation.fails), `${mutation.name}: expected "${mutation.fails}" to fail, got ${JSON.stringify(failed)}`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
