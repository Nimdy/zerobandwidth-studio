/**
 * THE ZOOM OPENS ON TOP OF THE DIALOG IT WAS OPENED FROM (2026-09-29).
 *
 * The owner, in the location studio: clicking the picture to zoom opened the
 * zoom UNDER the dialog. The lightbox and the shared Modal both sat on
 * z-[90], and the Modal is portaled to the end of the page, so it painted
 * over the zoom. Asserted on the VALUES the two files carry, not on prose:
 * the lightbox's layer must be above the Modal's, and Escape in the zoom must
 * stop there, so it closes the zoom and leaves the dialog open beneath.
 *
 * Break-tested 2026-09-29: with the lightbox back on z-[90] the first test
 * fails; without the stopPropagation the second does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const layer = (source, anchor) => {
  const at = source.indexOf(anchor);
  assert.ok(at >= 0, `${anchor} is still there`);
  const match = /z-\[(\d+)\]/.exec(source.slice(at, at + 400));
  assert.ok(match, `${anchor} carries a z-[n] layer`);
  return Number(match[1]);
};

test("the zoom's layer is above the shared dialog's", () => {
  const lightbox = layer(read("components/image-lightbox.tsx"), "if (!img) return null;");
  const modal = layer(read("components/ui/overlay.tsx"), "<Portal>");
  assert.ok(lightbox > modal, `the zoom (z-[${lightbox}]) must paint above a dialog (z-[${modal}])`);
});

/*
 * A REFUSAL SAID WHILE A DIALOG STAYS OPEN IS SEEN (2026-11-16). The Canvas character card is the shared Modal, and
 * its Regenerate keeps the card open on a refusal, which the studio says as a toast. At z-[60] the toast painted
 * under the dialog's backdrop. Break-tested 2026-11-16: with the toast back on z-[60] this fails.
 */
test("a toast paints above the shared dialog", () => {
  const toast = layer(read("components/toast.tsx"), "if (toasts.length === 0) return null;");
  const modal = layer(read("components/ui/overlay.tsx"), "<Portal>");
  assert.ok(toast > modal, `a toast (z-[${toast}]) must paint above a dialog (z-[${modal}])`);
});

test("Escape in the zoom closes the zoom alone", () => {
  const source = read("components/image-lightbox.tsx");
  const handler = source.slice(source.indexOf("function onKey"), source.indexOf("document.addEventListener(\"keydown\", onKey)"));
  assert.match(handler, /if \(e\.key === "Escape"\) \{ e\.stopPropagation\(\); setShots\(\[\]\); return; \}/);
  /* And the dialog listens where a document-level stop reaches it first: on the window. */
  assert.match(read("components/ui/overlay.tsx"), /window\.addEventListener\("keydown", onKey\)/);
});
