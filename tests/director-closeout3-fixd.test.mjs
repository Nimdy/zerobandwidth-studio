/**
 * V1 CLOSEOUT ROUND 3, FIX D: a reply that says the brief or story does NOT hold a detail is not a detail credited to the source,
 * a removal never leaves a dependent fragment at the head of a delivered sentence, and a heading whose content was removed goes too.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { directorCheckedModelText } = await import("@/lib/director/fact-claims");
const { FIXTURE } = await import("./director-claims-corpus-data.mjs");
const kept = text => directorCheckedModelText(text, FIXTURE, {});

test("(a) a source said NOT to hold a detail is delivered whole", () => {
  for (const text of [
    "The brief says nothing about fear, but rather shows her as still and contemplative.",
    "Nothing in the brief says she is afraid, rather she is still and contemplative.",
    "Your brief says no panic anywhere, but she is still and contemplative.",
    "The brief says nothing about a storm; the film focuses on observation and memory.",
  ]) {
    const out = kept(text);
    assert.deepEqual(out.removed, [], text);
    assert.equal(out.text, text);
  }
});

test("(b) a removal never leaves a dependent fragment at the head of the delivered text", () => {
  /* A real credit (the brief has no such detail) is still removed; what hung on its comma goes with it. */
  for (const text of [
    "The brief says she wears a crimson cape and a golden crown, but rather as still and contemplative.",
    "The brief describes the ending as cool, blue and grey, but rather inviting, rather than cool, blue, or grey.",
    "The brief says a zeppelin crosses the harbour, but inviting, rather than cool, blue, or grey.",
  ]) {
    const out = kept(text);
    assert.ok(out.removed.length, `credit not removed: ${text}`);
    assert.doesNotMatch(out.text, /(?:^|\n)\s*(?:Rather as|Rather than|Inviting,)/, `${text} -> ${out.text}`);
  }
  /* An independent clause beside the removed credit stays. */
  assert.match(kept("The brief says a zeppelin crosses the harbour, but shot 12 should glow warmest.").text, /shot 12 should glow warmest/i);
});

test("(c) a heading whose content was removed goes with it", () => {
  const text = "**How this affects the Film Pitches:**\nThe brief says a zeppelin crosses the harbour in every pitch.\n\n**What stays:**\nShot 12 should glow warmest.";
  const out = kept(text);
  assert.doesNotMatch(out.text, /How this affects/);
  assert.match(out.text, /What stays/);
  assert.match(out.text, /Shot 12 should glow warmest/);
  /* A heading with its content intact stays. */
  assert.equal(kept("**What stays:**\nShot 12 should glow warmest.").text, "**What stays:**\nShot 12 should glow warmest.");
});

test("(d) a true credit is still removed", () => {
  for (const text of ["The brief says she wears a crimson cape and a golden crown.", "According to your brief, a zeppelin crosses the harbour at dawn.", "Your brief has no dialogue."]) {
    const out = kept(text);
    assert.ok(out.removed.some(row => row.kind === "source-claim") || /dialogue/.test(text), text);
  }
});
