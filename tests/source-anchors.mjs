/**
 * Reading a slice of source safely, because the obvious spellings fail OPEN.
 *
 * WHAT WENT WRONG
 *
 * A mutation audit on 2026-08-23 found three source-reading idioms across this
 * suite that pass MORE easily when the code they guard is deleted:
 *
 *   source.slice(source.indexOf("export async function GET"))
 *     -> indexOf returns -1 when the handler is gone
 *     -> slice(-1) is the LAST CHARACTER of the file
 *     -> every assert.doesNotMatch on that "subject" passes, and
 *        assert.ok(subject.length > 0) passes too
 *
 *   assert.ok(body.indexOf(guard) < body.indexOf(dangerous))
 *     -> delete the guard and indexOf is -1
 *     -> -1 < anything is TRUE
 *     -> removing the guard makes the ordering assertion pass
 *
 *   assert.ok(a.indexOf(x) < 0 || a.indexOf(guard) < a.indexOf(x))
 *     -> same, with an explicit escape when the dangerous call is absent
 *
 * All three share one root: `indexOf` answers "not found" with a number that is
 * still valid arithmetic. The fix is not a cleverer regex, it is refusing to
 * proceed when an anchor is missing.
 *
 * These helpers assert PRESENCE first and fail with the anchor that was missing,
 * so a deleted function reads as a deleted function instead of as a pass.
 */

import assert from "node:assert/strict";

/**
 * The slice of `source` starting at `anchor`, failing if the anchor is absent.
 *
 * Pass `until` to bound the section; it is also required to exist once matched.
 */
export function sectionFrom(source, anchor, { until = null, label = "" } = {}) {
  const where = label ? ` (${label})` : "";
  const start = source.indexOf(anchor);
  assert.ok(
    start >= 0,
    `source anchor not found${where}: ${JSON.stringify(anchor)}. `
      + "The subject may have been renamed or deleted — this assertion cannot run.",
  );
  if (until === null) return source.slice(start);

  const end = source.indexOf(until, start + anchor.length);
  assert.ok(
    end >= 0,
    `section end anchor not found${where}: ${JSON.stringify(until)} after ${JSON.stringify(anchor)}.`,
  );
  return source.slice(start, end);
}

/** The body of a named exported function, failing if it is not there. */
export function exportedFunction(source, name, { label = "" } = {}) {
  const patterns = [
    `export async function ${name}`,
    `export function ${name}`,
    `export const ${name} =`,
  ];
  const anchor = patterns.find((candidate) => source.includes(candidate));
  assert.ok(
    anchor,
    `no exported ${name} found${label ? ` (${label})` : ""}. `
      + `Tried: ${patterns.join(", ")}.`,
  );
  const from = sectionFrom(source, anchor, { label });
  // Stop at the next top-level export so one handler's assertions cannot be
  // satisfied by the next handler's body.
  const next = from.indexOf("\nexport ", anchor.length);
  return next < 0 ? from : from.slice(0, next);
}

/**
 * Assert `names` appear in `source` IN THIS ORDER, and that each one appears.
 *
 * The presence check is the whole point: `indexOf(a) < indexOf(b)` is satisfied
 * by deleting `a`, which is the opposite of what an ordering guard is for.
 */
export function assertOrdered(source, names, { label = "" } = {}) {
  const where = label ? ` (${label})` : "";
  const positions = names.map((name) => {
    const at = source.indexOf(name);
    assert.ok(
      at >= 0,
      `ordering anchor missing${where}: ${JSON.stringify(name)}. `
        + "An absent anchor cannot be 'in order' — if the call was removed deliberately, remove it here too.",
    );
    return { name, at };
  });

  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(
      positions[i - 1].at < positions[i].at,
      `${where ? where.trim() + " " : ""}${JSON.stringify(positions[i - 1].name)} must come before `
        + `${JSON.stringify(positions[i].name)}, but it does not.`,
    );
  }
  return positions;
}
