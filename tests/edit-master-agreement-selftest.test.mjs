/**
 * THE MASTER-AGREEMENT INSTRUMENT (lib/qa/edit_master_agreement.py) PASSES ITS OWN SELF-TEST, AND EVERY WAY OF BREAKING
 * IT MAKES THAT SELF-TEST FAIL AT THE CASE THAT NAMES IT.
 *
 * The self-test renders one small cut through the real master renderer (`scripts/edit-master-agreement-fixtures.mjs`
 * calls `renderEditSequence`): clean, and with one defect planted in each other render: a take read one native frame
 * late, a hard cut one frame late, music heard 10 ms late, A1 at -3 dB, a dissolve over 12 frames where the plan has 8,
 * and the takes contained with bars instead of covering the frame. The clean master must agree with its plan in every
 * check, and each planted defect must be found by the check made for it, at its size. A canvas case does the same for
 * PNGs captured from the Program canvas: the master's own frames agree, barred frames fail at their edges, frames one
 * behind are placed one late.
 *
 * Then each rule of the instrument is broken here, in a scratch copy, and the case that needs it must fail:
 *   - the position test switched off (a take read a frame late passes);
 *   - an edge never read as a bar (the pillarbox passes);
 *   - every cut read as planned;
 *   - every lag reported as none;
 *   - every gain compared with itself;
 *   - the dissolve's mix read from the clock instead of fitted to the picture (the arrival map's break-test);
 *   - the fit always contained (the clean, covering master then reads as wrong);
 *   - timing judged only in the fit asked for (the geometry that explains a frame is never found);
 *   - the canvas never compared with the master's neighbouring frames.
 *
 * Where the audio venv is absent the file says so and returns: a host fact, not a defect (the arrival map's rule).
 * CPU only; the renders and their ComfyUI folders live in one temporary folder, shared by every run here.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const BIN = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");
const FIXTURES = mkdtempSync(path.join(os.tmpdir(), "edit-master-agreement-fixtures-"));
after(() => rmSync(FIXTURES, { recursive: true, force: true }));

function selftest(dir, args = []) {
  try {
    const stdout = execFileSync(BIN, [path.join(dir, "edit_master_agreement.py"), "--selftest", "--repo", REPO, "--fixtures", FIXTURES, ...args],
      { encoding: "utf8", timeout: 900_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ZB_NODE: process.execPath } });
    return { ran: true, code: 0, body: JSON.parse(stdout) };
  } catch (error) {
    if (error?.code === "ENOENT") return { ran: false };
    return { ran: true, code: error.status, body: JSON.parse(error.stdout || "{}") };
  }
}

test("edit_master_agreement.py passes its own self-test: the clean master agrees, and each planted defect fails the check made for it", () => {
  const result = selftest(path.join(REPO, "lib/qa"));
  if (!result.ran) {
    console.log("    (no cockpit audio venv on this host; edit_master_agreement self-test not run)");
    return;
  }
  assert.equal(result.code, 0, `self-test failures: ${JSON.stringify(result.body.failures)}`);
  assert.equal(result.body.ok, true);
  assert.ok(result.body.checks >= 20, `expected at least 20 checks, got ${result.body.checks}`);
  for (const [name, row] of Object.entries(result.body.clean)) assert.equal(row.ok, true, `the clean master's ${name}`);
});

const MUTATIONS = [
  { name: "the position test switched off", fails: "in off by one",
    from: `positions.append({"frame": frame, "offset": best, "placed"`, to: `positions.append({"frame": frame, "offset": 0, "placed"` },
  { name: "an edge never read as a bar", fails: "contain not cover",
    from: "            if line.max() <= EDGE_BLACK_MAX and plan.mean() >= EDGE_PICTURE_MEAN:", to: "            if False:" },
  { name: "every cut read as planned", fails: "cut one frame late",
    from: "    off = [frame for frame in found if frame not in planned and not inside(frame)]", to: "    off = []" },
  { name: "every lag reported as none", fails: "audio 10 ms late",
    from: `"lagMs": round(lag * 1000, 3)`, to: `"lagMs": 0.0` },
  { name: "every gain compared with itself", fails: "gain -3 dB",
    from: `            error_db = 20 * math.log10(max(abs(value), 1e-9) / layer["gain"]) if value > 0 else -200.0`, to: "            error_db = 0.0" },
  { name: "the dissolve's mix read from the clock, not fitted to the picture", fails: "dissolve weight",
    from: "    weight = float(np.sum((got - a) * d) / np.sum(d * d))", to: `    weight = (frame - span["startFrame"]) / (span["endFrame"] - span["startFrame"])` },
  { name: "the fit always contained", fails: "clean",
    from: "    return abs(width / height - aspect) / aspect < COVER_ASPECT_TOLERANCE", to: "    return False" },
  { name: "timing judged only in the fit asked for", fails: "contain not cover",
    from: "        if geometries_differ(rows[frame], pictures) and mse(got, expected(frame, OTHER_FIT[fit])) < error:", to: "        if False:" },
  { name: "the canvas never compared with the master's neighbouring frames", fails: "canvas",
    from: "            if frame + offset in near and mse(near[frame + offset], near[frame]) > DISTINCT_MSE:", to: "            if False:" },
];

test("every way of breaking a position, an edge, a cut, a lag, a gain, a dissolve, the fit, the geometry or the canvas fails the self-test at the case that names it", () => {
  const source = readFileSync(path.join(REPO, "lib/qa/edit_master_agreement.py"), "utf8");
  const scratch = mkdtempSync(path.join(os.tmpdir(), "edit-master-agreement-mutation-"));
  try {
    for (const sibling of ["cut_times.py", "audio_match.py"]) copyFileSync(path.join(REPO, "lib/qa", sibling), path.join(scratch, sibling));
    for (const mutation of MUTATIONS) {
      assert.equal(source.split(mutation.from).length, 2, `the mutation "${mutation.name}" finds its line exactly once in edit_master_agreement.py`);
      writeFileSync(path.join(scratch, "edit_master_agreement.py"), source.replace(mutation.from, mutation.to));
      const result = selftest(scratch, ["--case", mutation.fails]);
      if (!result.ran) {
        console.log("    (no cockpit audio venv on this host; mutations not run)");
        return;
      }
      assert.notEqual(result.code, 0, `${mutation.name}: the self-test passed a broken instrument`);
      const failed = (result.body.failures ?? []).map(failure => failure.split(":")[0]);
      assert.ok(failed.includes(mutation.fails), `${mutation.name}: expected "${mutation.fails}" to fail, got ${JSON.stringify(result.body.failures)}`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
