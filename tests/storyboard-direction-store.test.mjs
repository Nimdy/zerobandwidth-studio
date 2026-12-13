import { test } from "node:test";
import assert from "node:assert/strict";

import { parseStoryboard } from "@/lib/projects/storyboard";
import { readShotDirectionV1 } from "@/lib/projects/shot-direction";

/**
 * THE DIRECTION BOUNDARY, tested where it lives.
 *
 * These two tests used to drive `createShotsFromStoryboard` and read the stored
 * shot back. That writer is DELETED -- it was the second door into a project's
 * shot list and enforced none of the board processor's gates -- and a pasted
 * storyboard now becomes PANELS, which carry no planning Direction Intent.
 *
 * The properties themselves were never about the store. Both are
 * `readShotDirectionV1`, which is pure: a parsed direction must round-trip, and
 * a shape this version does not understand must go INERT rather than reach a
 * Shot half-read. Testing the boundary directly is what the store tests were
 * reaching through, and it no longer needs a writer to exist.
 *
 * `Shot.direction` stays a parsed planning record on the Shot. Its Scene Builder
 * writer went with #61 (2026-09-01): adopt writes panels onto the board now, and
 * Build is the one writer of shots.
 */
const SOURCE = `
## 0:00-0:05 - Crossing
She crosses the wet pier.
Camera: lateral drift behind her
Mood: restrained tension
`;

test("a parsed storyboard beat produces a readable planning Direction", () => {
  const parsed = parseStoryboard(SOURCE);
  assert.equal(parsed.shots.length, 1);

  const direction = parsed.shots[0].direction;
  assert.ok(direction, "the parser must produce a direction for a Camera:/Mood: block");
  assert.deepEqual(
    readShotDirectionV1(direction), direction,
    "and it must survive the boundary unchanged, which is what persistence relied on",
  );

  /*
   * The distinction the original test existed for: imported direction is a note
   * the producer reads, never a control the render binds. `cameraMove` stays
   * empty, and `StoryboardShot.cameraMove` is documented as deliberately so.
   */
  assert.equal(parsed.shots[0].cameraMove, "");
});

test("a direction shape this version does not understand goes INERT, not half-read", () => {
  const parsed = parseStoryboard(SOURCE);
  const future = { ...parsed.shots[0].direction, version: 2 };
  assert.equal(
    readShotDirectionV1(future), null,
    "an unknown version must read as null rather than being partially accepted",
  );

  for (const junk of [undefined, null, "a string", 42, [], { version: 1 }]) {
    const read = readShotDirectionV1(junk);
    assert.ok(
      read === null || (typeof read === "object" && read.version === 1),
      `${JSON.stringify(junk)} must read as null or a valid v1, never something else`,
    );
  }
});
