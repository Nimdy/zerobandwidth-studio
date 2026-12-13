/**
 * THE TAKE BROWSER'S KEYS: THE MAP, WHO OWNS A KEY, AND THAT NO KEY RENDERS.
 *
 * The map is held key by key; a text field owns every key and a focused button
 * its Space, Enter and arrows; Ctrl, Meta and Alt are the browser's (⌘K stays
 * the palette); the picker leaves curation and hand-offs alone. And every
 * printable key, with and without Shift, on every surface, maps to nothing that
 * admits GPU work: Reproduce, New seed, Use as input, Animate, Upscale, Video →
 * Video and a ladder are buttons only. Break-test: bind `r` to Reproduce; the
 * enumeration goes red.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { labTakeKeyAction, LAB_TAKE_KEY_SHEET } = await import("@/lib/lab/lab-take-keys");

const body = { tagName: "BODY" };
const on = (key, surface = "browser", extra = {}) => labTakeKeyAction({ key, target: body, ...extra }, surface);

/* Anything that would reach an admission route. None of these may ever be a key's action. */
const ADMITTING = new Set(["reproduce", "new-seed", "use-as-input", "animate", "upscale", "v2v", "video-to-video", "ladder", "render", "admit"]);

test("the browser's map, key by key", () => {
  assert.deepEqual(on("/"), { kind: "focus-search" });
  assert.deepEqual(on("Escape"), { kind: "escape" });
  assert.deepEqual(on("ArrowRight"), { kind: "move", dx: 1, dy: 0, extend: false });
  assert.deepEqual(on("ArrowUp", "browser", { shiftKey: true }), { kind: "move", dx: 0, dy: -1, extend: true });
  assert.deepEqual(on("PageDown"), { kind: "page", direction: 1 });
  assert.deepEqual(on("Home"), { kind: "edge", to: "home" });
  assert.deepEqual(on("End"), { kind: "edge", to: "end" });
  assert.deepEqual(on("["), { kind: "day", direction: -1 });
  assert.deepEqual(on("]"), { kind: "day", direction: 1 });
  assert.deepEqual(on("Enter"), { kind: "open" });
  assert.deepEqual(on(" "), { kind: "quick-look" });
  assert.deepEqual(on("x"), { kind: "toggle-select" });
  assert.deepEqual(on("s"), { kind: "star" });
  assert.deepEqual(on("S", "browser", { shiftKey: true }), { kind: "star" });
  assert.deepEqual(on("t"), { kind: "tag" });
  assert.deepEqual(on("n"), { kind: "note" });
  assert.deepEqual(on("c"), { kind: "compare" });
  assert.deepEqual(on("v"), { kind: "visualize" });
  assert.deepEqual(on("o"), { kind: "receipt" });
  assert.deepEqual(on(","), { kind: "scrub", direction: -1 });
  assert.deepEqual(on("."), { kind: "scrub", direction: 1 });
  assert.deepEqual(["1", "2", "3", "4"].map((key) => on(key).density), ["S", "M", "L", "List"]);
  assert.deepEqual(on("?", "browser", { shiftKey: true }), { kind: "help" });
  assert.equal(on("r"), null);
  assert.equal(on("k"), null, "K is Quick look's");
  /* Delete only asks (the dialog); it never deletes by itself, and a picker deletes nothing. */
  assert.deepEqual(on("Delete"), { kind: "delete" });
  assert.deepEqual(on("Backspace"), { kind: "delete" });
  assert.equal(on("Delete", "picker"), null);
  assert.equal(on("Delete", "quicklook"), null);
});

test("Quick look's own keys", () => {
  assert.deepEqual(on(" ", "quicklook"), { kind: "close" });
  assert.deepEqual(on("Escape", "quicklook"), { kind: "close" });
  assert.deepEqual(on("ArrowLeft", "quicklook"), { kind: "neighbour", direction: -1 });
  assert.deepEqual(on(".", "quicklook"), { kind: "scrub", direction: 1 });
  assert.deepEqual(on("K", "quicklook", { shiftKey: true }), { kind: "play" });
  assert.deepEqual(on("f", "quicklook"), { kind: "fit" });
  assert.deepEqual(on("Enter", "quicklook"), { kind: "open" });
  assert.equal(on("s", "quicklook"), null);
});

test("a text field owns every key, a focused button its Space, Enter and arrows, and a modifier is the browser's", () => {
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    for (const key of ["/", "s", "x", " ", "Enter", "ArrowDown", "1", "?", "Escape"]) assert.equal(labTakeKeyAction({ key, target: { tagName } }, "browser"), null, `${tagName} owns ${key}`);
  }
  assert.equal(labTakeKeyAction({ key: "s", target: { tagName: "DIV", isContentEditable: true } }, "browser"), null);
  for (const key of [" ", "Enter", "ArrowLeft", "Home"]) assert.equal(labTakeKeyAction({ key, target: { tagName: "BUTTON" } }, "browser"), null, `a button owns ${key}`);
  assert.deepEqual(labTakeKeyAction({ key: "s", target: { tagName: "BUTTON" } }, "browser"), { kind: "star" }, "but not s");
  assert.equal(labTakeKeyAction({ key: "ArrowDown", target: { tagName: "DIV", role: "radio" } }, "browser"), null);
  for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
    assert.equal(on("k", "browser", { [modifier]: true }), null, `${modifier}+K is the palette's`);
    assert.equal(on("s", "browser", { [modifier]: true }), null);
  }
});

test("the picker leaves curation and hand-offs alone", () => {
  for (const key of ["s", "t", "n", "c", "v", "o", "Delete", "Backspace"]) assert.equal(on(key, "picker"), null, `${key} is off in a picker`);
  assert.deepEqual(on("Enter", "picker"), { kind: "open" });
  assert.deepEqual(on("x", "picker"), { kind: "toggle-select" });
  assert.deepEqual(on(" ", "picker"), { kind: "quick-look" });
});

test("no key, with or without Shift, on any surface, admits GPU work", () => {
  const keys = [];
  for (let code = 32; code < 127; code += 1) keys.push(String.fromCharCode(code));
  keys.push("Enter", "Escape", "Tab", "Backspace", "Delete", "Insert", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "F1", "F5", "Spacebar");
  let checked = 0;
  for (const surface of ["browser", "picker", "quicklook"]) {
    for (const key of keys) {
      for (const shiftKey of [false, true]) {
        const action = labTakeKeyAction({ key, shiftKey, target: body }, surface);
        checked += 1;
        if (action) assert.ok(!ADMITTING.has(action.kind), `${surface}: ${JSON.stringify(key)} maps to ${action.kind}`);
      }
    }
  }
  assert.ok(checked > 600);
  assert.ok(LAB_TAKE_KEY_SHEET.every((entry) => !/reproduce|new seed|animate|upscale|ladder/i.test(entry.does)), "and the sheet names none");
});
