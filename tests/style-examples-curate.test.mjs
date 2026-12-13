/**
 * THE SEED IS MERGED INTO, NEVER REBUILT.
 *
 * `scripts/style-examples-curate.mjs` turns the live library into the shipped
 * seed. Its first version rebuilt the seed from whatever it could resolve in
 * ComfyUI output on the run -- which after the 2026-09-01 store reset was nine
 * files, while all 56 live proofs were `{ shipped }` paths with no ComfyUI
 * file behind them. A rerun would have shipped eight examples instead of
 * fifty-six, with every command exiting 0.
 *
 * These pin the additive contract: a shipped proof is carried through untouched
 * without consulting ComfyUI output, only a fresh ComfyRef is encoded, the
 * result never shrinks, and every shipped path must exist before anything is
 * written.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { mergeStyleSeed, assertSeedIntegrity } from "../scripts/style-examples-curate.mjs";

const shipped = (name, extra = {}) => ({
  name, tags: [name], styleTags: ["x"], note: "", behaviour: "treatment",
  proof: { shipped: `style-examples/${name.toLowerCase()}.jpg` },
  kind: "style", proofPrompt: `[Style]: ${name}`, proofSeed: 1,
  demo: { ref: { shipped: `style-examples/${name.toLowerCase()}.mp4` }, motionPrompt: "Hold the frame.", seconds: 16 }, ...extra,
});
const comfy = (name) => ({ filename: `${name}_00001_.png`, subfolder: `style-preview/${name}`, type: "output" });
const identity = { sha256: "a".repeat(64), byteLength: 123 };
const completed = name => ({ ref: { ...comfy(name), filename: `${name}.mp4` }, runId: `run-${name}`,
  review: { ...identity, motionPrompt: "The subject turns.", seconds: 16 }, motionPrompt: "The subject turns.", seconds: 16 });

function fakeEncoders() {
  const stills = [];
  const clips = [];
  return {
    stills, clips,
    identifyStill: () => identity,
    encodeStill: (s, ref) => { stills.push([s.name, ref]); return `style-examples/${s.name.toLowerCase()}.jpg`; },
    encodeClip: (s, ref) => { clips.push([s.name, ref]); return `style-examples/${s.name.toLowerCase()}.mp4`; },
  };
}

test("a shipped proof is carried through untouched, and ComfyUI output is never consulted for it", () => {
  const existing = [shipped("A"), shipped("B", { demo: { ref: { shipped: "style-examples/b.mp4" }, motionPrompt: "m", seconds: 16 } }), shipped("C")];
  const live = [
    /* A's live words changed with no re-render: the seed keeps the picture AND the words that made it. */
    { ...shipped("A"), tags: ["A", "edited later"] },
    shipped("B", { demo: { ref: { shipped: "style-examples/b.mp4" }, motionPrompt: "m", seconds: 16 } }),
    /* C was re-rendered and its new render adopted as the proof. */
    { ...shipped("C"), proof: comfy("C"), proofPrompt: "[Style]: C, reworded", proofSeed: 9, demo: completed("C") },
    /* D is new, on the shot axis, with an adopted render. */
    { name: "D", kind: "shot", tags: ["D"], styleTags: ["y"], note: "", proof: comfy("D"), proofPrompt: "[Target]: D", proofSeed: 4, demo: completed("D"), previews: [] },
  ];
  const enc = fakeEncoders();
  const { entries, summary } = mergeStyleSeed({
    existing, live, ship: { A: "treatment", B: "treatment", C: "overlay", D: null }, ...enc,
  });

  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0], existing[0], "A must be carried through byte-for-byte");
  assert.deepEqual(entries[1], existing[1], "B and its clip must be carried through byte-for-byte");
  assert.equal(entries[2].name, "C");
  assert.deepEqual(entries[2].proof, { shipped: "style-examples/c.jpg" });
  assert.equal(entries[2].proofPrompt, "[Style]: C, reworded");
  assert.equal(entries[2].behaviour, "overlay", "a fresh render takes the fresh verdict");
  assert.equal(entries[3].name, "D");
  assert.equal(entries[3].kind, "shot");
  assert.equal(entries[3].behaviour, null);
  assert.deepEqual(enc.stills.map(([name]) => name), ["C", "D"], "only fresh ComfyRefs are encoded");
  assert.deepEqual(enc.clips.map(([name]) => name), ["C", "D"]);
  assert.deepEqual(summary, { carried: 2, fresh: 2, skipped: 0 });
});

test("fresh curation refuses unfinished demos and a previous clip beside new opening bytes", () => {
  const existing = [shipped("A")];
  const enc = fakeEncoders();
  const fresh = { ...shipped("A"), proof: comfy("A") };
  for (const demo of [null, existing[0].demo, { ...completed("A"), review: { ...identity, sha256: "b".repeat(64) } }]) {
    assert.throws(() => mergeStyleSeed({ existing, live: [{ ...fresh, demo }], ship: { A: "treatment" }, ...enc }), /completed Run|reviewed opening/);
  }
  assert.deepEqual(enc.stills, [], "refusal precedes replacing the shipped picture");
  assert.deepEqual(enc.clips, []);
});

test("the seed refuses an example without a completed animation", () => {
  assert.throws(() => assertSeedIntegrity([shipped("A", { demo: null })], { before: [], fileExists: () => true }), /completed animation/);
});

test("the seed never shrinks, even when the live library resolves nothing", () => {
  const existing = [shipped("A"), shipped("B"), shipped("C")];
  const enc = fakeEncoders();
  /* Post-reset shape: every live proof shipped, nothing fresh. */
  const { entries } = mergeStyleSeed({ existing, live: existing, ship: { A: "treatment", B: "treatment", C: "treatment" }, ...enc });
  assert.equal(entries.length, 3);
  assert.deepEqual(entries, existing);
  assert.equal(enc.stills.length, 0, "a shipped proof must not be looked up in ComfyUI output");

  /* And an empty live library drops nothing either. */
  assert.equal(mergeStyleSeed({ existing, live: [], ship: {}, ...enc }).entries.length, 3);

  assert.throws(
    () => assertSeedIntegrity([shipped("A")], { before: existing, fileExists: () => true }),
    /SHRINK from 3 to 1/,
  );
  assert.throws(
    () => assertSeedIntegrity([shipped("A"), shipped("B"), shipped("X")], { before: existing, fileExists: () => true }),
    /C would be dropped/,
  );
});

test("every shipped path must resolve to a file on disk before anything is written", () => {
  const before = [shipped("A")];
  const ok = [shipped("A"), shipped("B", { demo: { ref: { shipped: "style-examples/b.mp4" }, motionPrompt: "m", seconds: 16 } })];
  assert.deepEqual(assertSeedIntegrity(ok, { before, fileExists: () => true }), { count: 2, added: 1 });
  assert.throws(
    () => assertSeedIntegrity(ok, { before, fileExists: (file) => !file.endsWith("b.jpg") }),
    /B: shipped proof style-examples\/b.jpg is not on disk/,
  );
  assert.throws(
    () => assertSeedIntegrity(ok, { before, fileExists: (file) => !file.endsWith("b.mp4") }),
    /B: shipped demo style-examples\/b.mp4 is not on disk/,
  );
  assert.throws(
    () => assertSeedIntegrity([shipped("A", { proof: comfy("A") })], { before, fileExists: () => true }),
    /A: proof is not a shipped asset/,
  );
});

test("a shot or artist ships with no verdict, and a style must carry a judged one", () => {
  const enc = fakeEncoders();
  const shot = { name: "S", kind: "shot", tags: ["S"], styleTags: [], note: "", proof: comfy("S"), proofPrompt: "p", proofSeed: 1, demo: null };
  assert.throws(
    () => mergeStyleSeed({ existing: [], live: [shot], ship: { S: "treatment" }, ...enc }),
    /S is a shot; a behaviour verdict does not apply/,
  );
  const style = { ...shot, name: "T", kind: "style" };
  assert.throws(
    () => mergeStyleSeed({ existing: [], live: [style], ship: { T: null }, ...enc }),
    /T is a style and ships with no judged behaviour/,
  );
  assert.throws(
    () => assertSeedIntegrity([shipped("U", { kind: "artist", behaviour: "device" })], { before: [], fileExists: () => true }),
    /U: behaviour "device" is wrong for a artist/,
  );
});
