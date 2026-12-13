import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CHARACTER_UPLOAD_VIEWS,
  CHARACTER_VIEWS,
  isCharacterUploadView,
  isCharacterView,
} from "@/lib/projects/character-config";

test("the five declared character slots are managed writes", () => {
  // `body` joined on 2026-08-16. It was writable inventory but NOT renderable,
  // so the Front Full-Body could only be produced by the ~30 GB Qwen lane. It
  // carries the same framing `front` always had — "full-body character
  // reference, standing front view … head to feet" — because before Qwen `front`
  // WAS the full-body front; the Studio renamed the producer-facing slot and
  // left the render path behind.
  assert.deepEqual(CHARACTER_VIEWS, ["front", "body", "side", "back", "headshot"]);
  for (const view of CHARACTER_VIEWS) assert.equal(isCharacterView(view), true);
  // The ¾ views remain unmanaged: no Ingredients role set names them and no
  // render path consumes them.
  for (const view of ["3q-left", "3q-right", "master", "", null]) {
    assert.equal(isCharacterView(view), false);
  }
});

test("the two baseline roles are writable inventory without reopening every preserved slot", () => {
  assert.deepEqual(CHARACTER_UPLOAD_VIEWS, [
    "front",
    "body",
    "side",
    "back",
    "headshot",
  ]);
  assert.equal(isCharacterUploadView("headshot"), true);
  assert.equal(isCharacterUploadView("body"), true);
  assert.equal(isCharacterUploadView("3q-left"), false);
  assert.equal(isCharacterUploadView("3q-right"), false);
});

test("the upload route accepts baseline uploads and rejects unsupported views before saving", () => {
  const route = readFileSync(
    new URL("../app/api/characters/[id]/upload/route.ts", import.meta.url),
    "utf8",
  );
  const validation = route.indexOf("!isCharacterUploadView(rawView)");
  const save = route.indexOf("saveOutputFile(");

  assert.ok(validation >= 0, "route must apply the exact managed-view guard");
  assert.ok(
    save > validation,
    "validation must happen before writing the upload",
  );
  assert.match(route, /status: 400/);
  assert.match(route, /Invalid character view/);
  assert.doesNotMatch(route, /view \? [\s\S]*: \{ image: ref/);
});
