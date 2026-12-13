import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_SHOT_SECONDS } from "@/lib/projects/presets";
import { LTX25_MAX_SECONDS } from "@/lib/comfy/ltx-timing";

/**
 * Take length is a DECLARED SLOT on LTX 2.5 — the graph turns it into frames.
 *
 * On 2.3 it was inert: the graph owned a fixed 121-frame take and ignored the
 * field, so a planner was free to store a tidy rounded integer and let the export
 * time-stretch the short clip to fill the real slot. That freedom is gone.
 * Rounding now silently changes what renders, and nothing tells the producer.
 *
 * ## What happened to the rest of this file
 *
 * Two tests here drove `snapShotsToBeats`, the beat-snapping planner, and
 * asserted that a snapped shot kept its sub-second span instead of rounding.
 * That planner was deleted on 2026-08-18 with the project music feature — there
 * is no beat grid to snap to any more, so the property has no subject.
 *
 * The CAP assertion survived that deletion and had to be re-homed rather than
 * dropped: `assert.equal(MAX_SHOT_SECONDS, 20)` was the only place in the suite
 * pinning that value. Everything else merely compares against it, so deleting
 * this file would have left the horizon unguarded — and a shrinking take ceiling
 * is precisely the residue this rebuild keeps finding (2.3's 5.04s lived on for
 * weeks after 2.3 was declared gone).
 */

test("the take ceiling is the model horizon, and nothing smaller", () => {
  // 20s is the temporal RoPE horizon: the checkpoint declares
  // `positional_embedding_max_pos: [20, ...]` in SECONDS, and past it the
  // fractional position exceeds 1.0 and aliases back onto earlier phase.
  assert.equal(MAX_SHOT_SECONDS, 20);

  // The planner ceiling and the engine horizon must be the same number. They
  // were not always: the planner once carried 2.3's fixed 5.04s take, which cut
  // scenes to satisfy a limit the engine did not have.
  assert.equal(
    MAX_SHOT_SECONDS,
    LTX25_MAX_SECONDS,
    "the shot cap must be the model's horizon, not an editorial guess",
  );
});
