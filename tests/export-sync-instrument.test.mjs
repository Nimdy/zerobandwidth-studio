/**
 * THE EXPORT SYNC INSTRUMENT (lib/qa/export_sync.py) PASSES ITS OWN SELF-TEST,
 * AND EVERY WAY OF BREAKING ITS TWO SEARCHES OR ITS VERDICT FAILS IT
 * (2026-11-23, lip-sync U3).
 *
 * It asks whether a speaking clip's line still sits on its mouth in the
 * export: where the clip's picture landed (a frame search within +-12), where
 * its line landed (audio_match.py's envelope search within +-0.5 s), and the
 * voice against the picture. Each part is removed in a scratch copy here, and
 * the self-test must name the check that catches it:
 *
 *   - the tie-break toward zero, in either search: a looping picture or line
 *     scores a whole period away within rounding of the truth, and the self-
 *     test's fixtures are drawn so that the first maximum IS a whole period
 *     away (+8 frames; -500 ms);
 *   - the width of either search: narrowed, a two-frame shift is not found;
 *   - the sign of the net offset: a cut that moves the picture and the voice
 *     together keeps them in sync, and a flipped sign calls it two frames off.
 *
 * Where the audio venv is absent the file says so and returns, as the
 * lip-sync instrument's test does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const QA = path.join(REPO, "lib/qa");
const BIN = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");
/* export_sync.py imports audio_match.py from its own directory. */
const SIBLINGS = ["export_sync.py", "audio_match.py"];

function selftest(dir) {
  try {
    return { ran: true, code: 0, body: JSON.parse(execFileSync(BIN, [path.join(dir, "export_sync.py"), "--selftest"], { encoding: "utf8", timeout: 120_000 })) };
  } catch (error) {
    if (error?.code === "ENOENT") return { ran: false };
    return { ran: true, code: error.status, body: JSON.parse(error.stdout || "{}") };
  }
}

test("export_sync.py passes its own self-test: picture shifts, a looping picture, line delays, a looping line, the verdict", () => {
  const result = selftest(QA);
  if (!result.ran) {
    console.log("    (no cockpit audio venv on this host; export_sync self-test not run)");
    return;
  }
  assert.equal(result.code, 0, `self-test failures: ${JSON.stringify(result.body.failures)}`);
  assert.equal(result.body.ok, true);
  assert.equal(result.body.checks, 5);
  assert.deepEqual(result.body.pictureShifts, { "-2": -2, "-1": -1, 0: 0, 1: 1, 2: 2 });
  assert.equal(result.body.looping, 0);
  assert.equal(result.body.loopingLineMs, 0);
});

const MUTATIONS = [
  {
    name: "the line search takes the first maximum (no tie-break toward zero)",
    file: "audio_match.py",
    from: "    best_lag = min((lag for lag, value in scored if value >= peak - TIE), key=abs)",
    to: "    best_lag = max(scored, key=lambda item: item[1])[0]",
    fails: "a looping line is read at its true place, not a whole period away",
  },
  {
    name: "the picture search takes the first maximum (no tie-break toward zero)",
    file: "export_sync.py",
    from: "    best = min((d for d, value in scored if value >= peak - TIE), key=abs)",
    to: "    best = max(scored, key=lambda item: item[1])[0]",
    fails: "a looping picture is read at its true place, not a whole cycle away",
  },
  {
    name: "the line search narrowed to 20 ms",
    file: "export_sync.py",
    from: "AUDIO_SEARCH_SECONDS = 0.5",
    to: "AUDIO_SEARCH_SECONDS = 0.02",
    fails: "a line delayed +2 frames is found at that delay",
  },
  {
    name: "the picture search narrowed to no shift at all",
    file: "export_sync.py",
    from: "VIDEO_SEARCH_FRAMES = 12",
    to: "VIDEO_SEARCH_FRAMES = 0",
    fails: "a picture shifted -2..+2 frames is found at that shift",
  },
  {
    name: "the net offset adds the picture's displacement instead of subtracting it",
    file: "export_sync.py",
    from: "    return audio_frames - video_frames",
    to: "    return audio_frames + video_frames",
    fails: "a voice two frames off its picture is out of sync, and a cut that moves both together is not",
  },
];

test("every way of breaking the two searches or the verdict fails the self-test at the check that names it", () => {
  const scratch = mkdtempSync(path.join(os.tmpdir(), "export-sync-mutation-"));
  try {
    for (const mutation of MUTATIONS) {
      for (const file of SIBLINGS) copyFileSync(path.join(QA, file), path.join(scratch, file));
      const source = readFileSync(path.join(QA, mutation.file), "utf8");
      assert.equal(source.split(mutation.from).length, 2, `the mutation "${mutation.name}" finds its line in ${mutation.file} exactly once`);
      writeFileSync(path.join(scratch, mutation.file), source.replace(mutation.from, mutation.to));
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
