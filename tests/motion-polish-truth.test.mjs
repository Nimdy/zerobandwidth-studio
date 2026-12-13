/**
 * Motion Polish must not read as a choice that ships, and the master must not
 * report an fps nobody chose.
 *
 * TWO SEPARATE LIES, one resolved each way.
 *
 * The shot card offered "raw 24fps" beside "✨ motion polished 48fps" -- the
 * shape of a delivery choice. But `Shot.enhancedClip` is documented in types.ts
 * as a per-shot PREVIEW, and `exportClips` reads `s.clip`, the raw take, for
 * every shot in the master. The export DOES smooth by default, at its own fps
 * across the whole timeline, so a master is not unsmoothed -- what does not
 * survive is the per-shot fps chosen on the card.
 *
 * Resolved by making the label honest rather than by changing the export,
 * because the type's own comment records "preview" as the intent, and changing
 * what a master CONTAINS is a product decision rather than a copy fix. That
 * option is written down where someone would take it.
 *
 * The second was a plain error: the final cut card hard-coded "smoothed 32fps"
 * while the export panel offers 32, 48 and 60. A producer who chose 60 was told
 * their master was 32.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

const read = (f) => fs.readFile(path.join(process.cwd(), f), "utf8");

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("the per-shot polish is presented as a preview, because that is what it is", async () => {
  const card = stripComments(await read("components/shot-card.tsx"));

  assert.match(
    card,
    /polished \{shot\.enhancedClip\.fps\}fps preview/,
    "the pill must say preview",
  );
  assert.doesNotMatch(
    card,
    /✨ motion polished \{shot\.enhancedClip\.fps\}fps\s*$/m,
    "the unqualified delivery-shaped label must not return",
  );

  const types = await read("lib/projects/types.ts");
  assert.match(
    types,
    /Per-shot Motion Polish PREVIEW/,
    "the type must still document it as a preview; if that intent changes, the label should change with it",
  );
});

test("the export still reads the raw take, which is what makes 'preview' true", async () => {
  /*
   * Pinned so the label and the behaviour cannot drift apart. If export ever
   * prefers enhancedClip, this fails and the pill must stop saying preview.
   */
  const { projectExportSource } = await import("@/lib/projects/export-source");
  const { mkProject, mkShot, ref } = await import("./helpers.mjs");
  const raw = ref("raw.mp4");
  const preview = ref("polished.mp4");
  const shot = { ...mkShot({ clip: raw }), enhancedClip: { ref: preview, fps: 48, createdAt: "before" } };
  const source = projectExportSource(mkProject([shot]));
  assert.deepEqual(source.plan.clips[0].ref, raw, "the master is assembled from the raw take");
  assert.notDeepEqual(source.plan.clips[0].ref, preview);
});

test("a master reports the smoothing fps it actually used", async () => {
  const cardSource = stripComments(await read("components/final-cut-card.tsx"));
  assert.match(
    cardSource,
    /cut\.enhancedFps/,
    "the label must read the recorded fps",
  );
  assert.doesNotMatch(
    cardSource,
    /smoothed 32fps/,
    "the hard-coded default must not return -- 48 and 60 are both selectable",
  );

  const exportServer = stripComments(await read("lib/projects/export-server.ts"));
  assert.match(
    exportServer,
    /enhancedFps: enhanceFps/,
    "and the export must record it, or the label has nothing true to read",
  );
});

test("a master written before the fps was recorded says smoothed without a number", async () => {
  /*
   * The graceful half. Older records carry no fps, and inventing one is the
   * exact defect being fixed.
   */
  const cardSource = stripComments(await read("components/final-cut-card.tsx"));
  assert.match(
    cardSource,
    /cut\.enhancedFps \?[\s\S]{0,120}?: " · smoothed"/,
    "an absent fps must degrade to 'smoothed', not to a guess",
  );

  const types = await read("lib/projects/types.ts");
  assert.match(
    types,
    /enhancedFps\?: number;/,
    "the field must stay OPTIONAL so pre-2026-08-23 records still parse",
  );
});
