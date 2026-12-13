import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * An identity source that is a DOCUMENT is the one failure this lane could not
 * see.
 *
 * Every existing guard answers "are these the bytes we agreed on?" — hash-bound
 * artifact, matching source snapshot, exact payload contract, truthful receipt.
 * All of them passed on 2026-08-19 while a typeset character sheet sat bound as
 * a character's identity source, and four Full Body Runs (~15 GPU minutes)
 * faithfully reproduced the wrong PANEL of it: hair from the small turnaround
 * cell, a short dress where the sheet showed a maxi, bare feet where it showed
 * sandals.
 *
 * Measured on this rig with the same instrument the render gate uses
 * (`inspect_keyframe.py` via ~/cockpit-audio-venv):
 *
 *   the offending sheet       textAreaRatio 0.03464   22 regions
 *   a clean cropped headshot  textAreaRatio 0.0        0 regions
 *
 * against GATE.maxTextArea = 0.003.
 */

const src = (p) => readFileSync(p, "utf8");
const code = (s) =>
  s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("binding an identity source probes it, and never fails on the probe", () => {
  const probe = code(src("lib/projects/identity-source-legibility.ts"));
  const route = code(src("app/api/characters/[id]/source/route.ts"));

  // It reuses the calibrated constant rather than inventing a threshold.
  assert.match(probe, /GATE\.maxTextArea/);
  // And the instrument, rather than hand-rolling OCR — the repo's standing rule.
  assert.match(probe, /inspectKeyframe/);

  // Advisory: a probe failure must return null, never throw. A selection the
  // producer explicitly asked for cannot fail because an optional instrument
  // was cold, slow or absent.
  assert.match(probe, /catch\s*\{\s*return null;?\s*\}/);

  // The route calls it and carries the result to the producer.
  assert.match(route, /inspectIdentitySourceLegibility/);
  assert.match(route, /warning/);
});

test("the probe's warning reaches a human", () => {
  const api = code(src("lib/api-client.ts"));
  const library = code(src("components/character-library.tsx"));

  // The client must surface the warning, not drop it on the floor.
  assert.match(api, /warning: body\.warning \?\? null/);
  // One selection path since 2026-09-05: the explicit chooser. The Easy-mode
  // auto-bind that PUT the source before opening a workbench is gone (it
  // bumped the revision and staled every candidate on the record).
  assert.equal(
    (library.match(/if \(warning\) toast\(warning, "warn"\)/g) ?? []).length,
    1,
    "every selectCharacterSource caller must surface the advisory",
  );
  assert.equal(
    (library.match(/selectCharacterSource\(/g) ?? []).length,
    1,
    "exactly one caller of selectCharacterSource: the artist's chooser",
  );
  const opener = library.match(/async function openManagedReferenceWorkbench\([\s\S]*?\n  \}\n/)?.[0] ?? "";
  assert.ok(opener.length > 0, "the opener is present");
  assert.doesNotMatch(opener, /selectCharacterSource\(/, "the workbench opener never PUTs a source");
});

test("Easy mode can see and change which image identity is bound to", () => {
  const library = code(src("components/character-library.tsx"));

  // The chooser used to live only behind studioMode === "advanced", so an Easy
  // producer who bound the wrong image had no path back. The baseline card now
  // takes the bound view and a rebind callback.
  assert.match(library, /sourceView: CharacterSourceView \| null;/);
  assert.match(library, /onChooseSource: \(view: CharacterSourceView, ref: ComfyRef\) => void;/);
  assert.match(library, /Bind identity to the Front Headshot/);

  // It must be conditional, not permanent chrome: nothing is shown when the
  // headshot is already bound, which is the ordinary case.
  assert.match(library, /if \(!sourceView \|\| sourceView === "headshot"\) return null;/);
});
