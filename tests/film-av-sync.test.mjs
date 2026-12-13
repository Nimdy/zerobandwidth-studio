/**
 * THE SOUNDTRACK'S INSTRUMENT (lib/qa/av_sync.py) PASSES ITS OWN SELF-TEST,
 * AND EVERY WAY OF BREAKING ITS NULL MAKES THAT SELF-TEST FAIL.
 *
 * The needles Film mode draws are percentiles inside a null built by
 * shuffling. The first two nulls written for it looked right and let a scene
 * arc (the §8br trap: a rising motion meeting a denser sound, no event lined
 * up) read as synchronisation 21.5% of the time. So the self-test builds that
 * arc, and this file breaks the instrument six ways, each in a scratch copy,
 * and requires the self-test to catch each one at the check it names:
 *
 *   - the plan's own break-test: the null built from OTHER shots' motion
 *     against this sound, where the arc must pass falsely;
 *   - the near null made of circular shifts across the take (a wrap moves the
 *     dense end of a rising sound to its start, so the arc is gone from every
 *     copy);
 *   - "beyond chance" read off the other-sounds null alone;
 *   - no two-frame lag window;
 *   - onset times left as onset_times.py reports them (31 ms early);
 *   - the spectrogram normalised to its loudest moment (review, 2026-09-27:
 *     the regression §8ca says happened, a -53 dBFS hiss drawn as loud as the
 *     song; the first self-test's only signal was a full-scale sine, for which
 *     normalising changes nothing, so it passed this mutation 14 of 14).
 *
 * Where the audio venv is absent the file says so and returns: a host fact,
 * not a defect (the same rule as the beat tracker's self-test).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const BIN = process.env.COCKPIT_PYTHON ?? path.join(process.env.HOME ?? "", "cockpit-audio-venv", "bin", "python");

function selftest(dir) {
  try {
    return { ran: true, code: 0, body: JSON.parse(execFileSync(BIN, [path.join(dir, "av_sync.py"), "--selftest"], { encoding: "utf8", timeout: 300_000 })) };
  } catch (error) {
    if (error?.code === "ENOENT") return { ran: false };
    return { ran: true, code: error.status, body: JSON.parse(error.stdout || "{}") };
  }
}

test("av_sync.py passes its own self-test: onsets, silence, flashes, the arc, a steady beat, levels, an absolute spectrogram", () => {
  const result = selftest(path.join(REPO, "lib/qa"));
  if (!result.ran) {
    console.log("    (no cockpit audio venv on this host; av_sync self-test not run)");
    return;
  }
  assert.equal(result.code, 0, `self-test failures: ${JSON.stringify(result.body.failures)}`);
  assert.equal(result.body.ok, true);
  assert.ok(result.body.checks >= 14, `expected at least 14 checks, got ${result.body.checks}`);
});

const MUTATIONS = [
  {
    name: "the null built from other shots' motion (the plan's break-test)",
    from: "    other = [co_occurrence(motion, np.resize(sound, frames))[0] for sound in others if sound.size > 0]\n    return other, near_null(motion, own, fps)",
    to: "    rng = np.random.default_rng(7)\n    other = [co_occurrence(np.concatenate([[np.nan], rng.normal(1.0, 0.3, frames - 1)]), own)[0] for sound in others if sound.size > 0]\n    return other, [co_occurrence(np.concatenate([[np.nan], rng.normal(1.0, 0.3, frames - 1)]), own)[0] for _ in range(26)]",
    fails: "arc inside the production null",
  },
  {
    name: "a near null of circular shifts across the take",
    from: "    return [co_occurrence(motion, reflected_shift(sound, k))[0] for k in near_shifts(sound.size, fps)]",
    to: "    return [co_occurrence(motion, np.roll(sound, sound.size // 3 + 4 * k))[0] for k in near_shifts(sound.size, fps)]",
    fails: "arc inside the production null",
  },
  {
    name: "beyond chance read off the other-sounds null alone",
    from: '        "beyond": bool(pct is not None and enough and pct >= BEYOND_PERCENTILE),',
    to: '        "beyond": bool(pct_other is not None and enough and pct_other >= BEYOND_PERCENTILE),',
    fails: "arc inside the production null",
  },
  {
    name: "no lag window",
    from: "    for k in range(-lag, lag + 1):",
    to: "    for k in range(0, 1):",
    fails: "lag window",
  },
  {
    name: "onset times left 31 ms early",
    from: "ONSET_CENTRE_SECONDS = 0.031",
    to: "ONSET_CENTRE_SECONDS = 0.0",
    fails: "onset timing",
  },
  {
    name: "the spectrogram normalised to its loudest moment",
    from: "    amplitude = np.abs(np.fft.rfft(frames * window, axis=1)) * 2.0 / float(window.sum())\n",
    to: "    amplitude = np.abs(np.fft.rfft(frames * window, axis=1)) * 2.0 / float(window.sum())\n    amplitude = amplitude / max(float(amplitude.max()), 1e-12)\n",
    fails: "absolute spectrogram",
  },
];

test("every way of breaking the instrument's null or its clock fails the self-test at the check that names it", () => {
  const source = readFileSync(path.join(REPO, "lib/qa/av_sync.py"), "utf8");
  const scratch = mkdtempSync(path.join(os.tmpdir(), "av-sync-mutation-"));
  try {
    copyFileSync(path.join(REPO, "lib/qa/onset_times.py"), path.join(scratch, "onset_times.py"));
    copyFileSync(path.join(REPO, "lib/qa/motion_rate.py"), path.join(scratch, "motion_rate.py"));
    for (const mutation of MUTATIONS) {
      assert.ok(source.includes(mutation.from), `the mutation "${mutation.name}" still finds its line in av_sync.py`);
      writeFileSync(path.join(scratch, "av_sync.py"), source.replace(mutation.from, mutation.to));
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
