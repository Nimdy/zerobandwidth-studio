/**
 * A piece kind that cannot be built must not take the click.
 *
 * "Music video" was a full, selectable card. Choosing it set the piece kind and
 * THEN revealed a warm note explaining that the song lane does not exist — so a
 * producer told the app what they were making before it said it could not make
 * it. The kind's `deferred` declaration was right the whole time; the card
 * simply did not honour it.
 *
 * The song lane was deleted on 2026-08-18 along with `lib/audio/` and the
 * project song field. Its replacement shipped on 2026-09-02 (`Project.song`,
 * one measured file, no analysis) and the Music video door opened again.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const read = async (f) => fs.readFile(path.join(process.cwd(), f), "utf8");

/*
 * The first test here asserted that at least one kind was deferred and said
 * "if the song lane shipped, delete it". It shipped on 2026-09-02 (PR #89) and
 * the Music video door opened; the test is deleted as instructed. The three
 * below pin the MECHANISM -- a deferred kind cannot take the click, says why
 * on its face, and is never the default -- which must hold for the next kind
 * that needs deferring, with or without one today.
 */
test("a deferred kind cannot be selected", async () => {
  const view = stripComments(await read("components/studio/new-piece.tsx"));

  assert.match(
    view,
    /disabled=\{deferred\}/,
    "the card must be disabled, not merely styled as unavailable",
  );
  assert.match(
    view,
    /if \(deferred\) return;/,
    "and the handler must refuse too — a disabled attribute alone is a styling choice",
  );
  assert.match(
    view,
    /Coming soon/,
    "and it must say so on its face, before the click",
  );
});

test("the reason is shown on the card, not after the choice", async () => {
  /*
   * The specific fix. Previously the reason rendered BELOW the row, keyed on the
   * SELECTED kind — so it appeared only once the producer had already chosen the
   * thing that does not work.
   */
  const view = stripComments(await read("components/studio/new-piece.tsx"));
  assert.match(
    view,
    /\{deferred && \([\s\S]{0,200}?k\.deferred\?\.reason/,
    "the reason must render inside the card it explains",
  );
  assert.doesNotMatch(
    view,
    /\{kind\.deferred \?[\s\S]{0,120}?kind\.deferred\.reason/,
    "the post-selection banner must not return",
  );
});

test("the default kind is one that can actually be built", async () => {
  const view = stripComments(await read("components/studio/new-piece.tsx"));
  const { pieceKind } = await import("@/lib/studio/kernel/piece");

  const match = view.match(/useState<PieceKindId>\("([a-z-]+)"\)/);
  assert.ok(match, "the default piece kind must be readable from the view");
  assert.equal(
    pieceKind(match[1]).deferred ?? null,
    null,
    `the form opens on "${match[1]}", which is deferred — a producer would land on a kind they cannot build`,
  );
});
