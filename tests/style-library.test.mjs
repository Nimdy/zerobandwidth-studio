/**
 * THE STYLE LIBRARY (#81).
 *
 * A style catalog is only as good as the renders nobody did. Measured across 43
 * renders on 2026-08-31: "In the style of Arcane by Fortiche", alone, produced a
 * photograph indistinguishable from no style at all -- while reading as
 * completely authoritative. That is the failure this library is shaped around,
 * and most of what these tests hold is that shape.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "style-library-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/style-store");
const input = await import("@/lib/projects/style-input");
/* Loaded here, never between tests: a pause there let the runner finish and remove the sandbox under the tests still to come. */
const demo = await import("@/lib/projects/style-demo-server");
const STYLE_EXAMPLES = (await import("@/lib/projects/style-examples.json", { with: { type: "json" } })).default;

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const NUL = String.fromCharCode(0);
const make = (over = {}) => ({
  name: `Style ${randomUUID().slice(0, 6)}`,
  tags: ["Cyberpunk", "Neon Noir"],
  styleTags: ["heavy film grain", "lens flare"],
  note: "",
  ...over,
});

test("a style with no tags at all is refused, because it renders as no style", () => {
  /*
   * The control arm proved z-image's default is a photograph. An entry with no
   * tags composes to nothing and silently returns that default -- looking like
   * it worked. Refused at the door rather than discovered in a render.
   */
  assert.throws(
    () => input.parseStyleCreateInput({ name: "Empty", tags: [], styleTags: [] }),
    /at least one tag/,
  );
  /* Either list alone is enough; it is the empty PAIR that is meaningless. */
  assert.ok(input.parseStyleCreateInput({ name: "A", tags: ["Gouache"] }));
  assert.ok(input.parseStyleCreateInput({ name: "B", styleTags: ["visible brush marks"] }));
});

test("a comma string and an array normalise to ONE stored form", () => {
  /*
   * The playground sends one text field; an API caller sends a list. Two shapes
   * on disk would mean two parsers downstream, and the one without a test is
   * the one that drifts.
   */
  const fromString = input.parseStyleTags("Cyberpunk, Neon Noir , cyberpunk", "Tags");
  const fromArray = input.parseStyleTags(["Cyberpunk", " Neon Noir ", "CYBERPUNK"], "Tags");
  assert.deepEqual(fromString, ["Cyberpunk", "Neon Noir"]);
  assert.deepEqual(fromString, fromArray, "both inputs must produce identical stored tags");
});

test("NUL is refused by the writer, which is the one path every caller takes", () => {
  assert.throws(() => input.parseStyleCreateInput(make({ name: `bad${NUL}name` })), /NUL/);
  assert.throws(() => input.parseStyleCreateInput(make({ tags: [`neon${NUL}noir`] })), /NUL/);
});

test("the composer emits four sections, and drops an empty one rather than dangling", () => {
  const full = input.composeStylePrompt(
    { tags: ["Cyberpunk"], styleTags: ["lens flare"] }, "wide shot", "an alley at night");
  assert.deepEqual(full.split("\n"), [
    "[Tags]: Cyberpunk",
    "[Target]: wide shot",
    "[Design]: an alley at night",
    "[Style]: lens flare",
  ]);
  /*
   * A bare "[Style]:" is a label with nothing after it and the model reads the
   * label -- measured on the sketch lane, where a colour clause pointing at
   * "the palette above" with no palette above it produced grey.
   */
  const partial = input.composeStylePrompt(
    { tags: ["Gouache"], styleTags: [] }, "wide", "an alley");
  assert.ok(!partial.includes("[Style]"), "an empty section must be omitted entirely");
  assert.equal(partial.split("\n").length, 3);
});

test("an entry round-trips through the store and is readable by a different call", async () => {
  const created = await store.createStyle(make({ name: "Neon Street" }));
  assert.ok(created.id);
  assert.equal(created.proof, null, "a new entry has no proof yet");
  assert.equal(created.builtin, false);
  const read = await store.getStyle(created.id);
  assert.equal(read.name, "Neon Street");
  assert.deepEqual(read.tags, ["Cyberpunk", "Neon Noir"]);
});

test("the proof stores the PROMPT, not only the picture", async () => {
  /*
   * A proof whose prompt is unknown cannot be reproduced, re-judged, or checked
   * against what the entry now claims. The prompt is what makes the picture
   * evidence rather than decoration.
   */
  const style = await store.createStyle(make({ name: "Phosphor" }));
  const prompt = input.composeStylePrompt(style, "wide shot", "an alley");
  const withProof = await store.attachStyleProof(style.id, {
    ref: { filename: "a.png", subfolder: "style-library", type: "output" },
    prompt,
    seed: 77001,
  });
  assert.equal(withProof.proof.filename, "a.png");
  assert.equal(withProof.proofPrompt, prompt);
  assert.equal(withProof.proofSeed, 77001);
});

test("editing the tags marks the stored proof STALE, so it cannot pose as current", async () => {
  /*
   * The quiet failure: a producer locks a style in, edits its tags later, and
   * the picture beside it silently becomes a picture of the old style. This
   * does not repair anything -- it reports, so a surface can say so.
   */
  const style = await store.createStyle(make({ name: "Drifter" }));
  const prompt = input.composeStylePrompt(style, "wide", "an alley");
  const proofed = await store.attachStyleProof(style.id, {
    ref: { filename: "b.png", subfolder: "style-library", type: "output" },
    prompt, seed: 1,
  });
  assert.equal(store.styleProofIsStale(proofed), false, "untouched, the proof is current");

  const edited = await store.updateStyle(style.id, { tags: ["Gouache", "Editorial"] });
  assert.equal(store.styleProofIsStale(edited), true, "edited tags must invalidate the proof");

  /* An edit that does NOT touch the style sections leaves the proof valid. */
  const renamed = await store.updateStyle(style.id, { tags: ["Cyberpunk", "Neon Noir"] });
  assert.equal(store.styleProofIsStale(renamed), false, "restoring the tags restores the proof");

  /* And an entry with no proof at all is not "stale" -- it is simply unproven. */
  const unproven = await store.createStyle(make({ name: "Unproven" }));
  assert.equal(store.styleProofIsStale(unproven), false);
});

test("a producer's own entries outrank the shipped seeds in the listing", async () => {
  /*
   * The owner's requirement: a shared catalog everyone draws from is a pipeline
   * for sameness. Seeds are seeds, so they sort last and the producer's own
   * work is what they see first.
   */
  await store.createStyle(make({ name: "Seeded" }), { builtin: true });
  const mine = await store.createStyle(make({ name: "Mine" }));
  const listed = await store.listStyles();
  const builtinAt = listed.findIndex((entry) => entry.builtin);
  const mineAt = listed.findIndex((entry) => entry.id === mine.id);
  assert.ok(mineAt < builtinAt, "an authored entry must sort above every builtin");
});

test("delete removes exactly one entry and reports a miss honestly", async () => {
  const a = await store.createStyle(make({ name: "Doomed" }));
  const before = (await store.listStyles()).length;
  assert.equal(await store.deleteStyle(a.id), true);
  assert.equal((await store.listStyles()).length, before - 1);
  assert.equal(await store.deleteStyle(a.id), false, "a second delete is not a success");
  assert.equal(await store.getStyle(a.id), null);
});

/* -------------------------------------------------------------------------- *
 * Pasting a whole prompt, and saying which tag is too long.
 *
 * Both come from one report: the owner pasted a four-section prompt into a tag
 * box, was refused, and the message said "Style tags is 234 characters; the
 * limit is 60" -- which reads as a limit on the BOX. It is per tag, and it
 * never named the offending one. Their actual tag list was well inside it.
 * -------------------------------------------------------------------------- */

test("a whole four-section prompt splits back into the two tag fields", () => {
  const pasted = [
    "[Tags]: Cyberpunk, Space Noir, Orbital Night",
    "[Target]: medium wide shot, figure centred and small in frame",
    "[Design]: A woman in a heavy coat stands on an open catwalk at the edge of a",
    "rain-slick orbital docking ring at night.",
    "[Style]: saturated magenta and cyan neon against deep space blacks, anamorphic flare",
  ].join("\n");

  const parsed = input.parseStylePromptSections(pasted);
  assert.ok(parsed);
  assert.equal(parsed.tags, "Cyberpunk, Space Noir, Orbital Night");
  assert.match(parsed.styleTags, /^saturated magenta and cyan neon against deep space blacks/);
  /*
   * ALL FOUR SECTIONS ARE KEPT. They were recognised-and-discarded while the
   * subject was hardcoded; that stopped being right the moment the scene became
   * the producer's, and a paste that silently threw away half of what it was
   * given would be the worse bug.
   */
  assert.match(parsed.target, /^medium wide shot/);
  assert.match(parsed.design, /open catwalk/);

  /* And both halves survive the writer that would have refused the raw paste. */
  assert.deepEqual(
    input.parseStyleTags(parsed.tags, "Tags"),
    ["Cyberpunk", "Space Noir", "Orbital Night"],
  );
});

test("ordinary text is NOT treated as a pasted prompt", () => {
  /*
   * The absorber runs on every keystroke, so a false positive would rewrite a
   * producer's fields while they typed. Only a section LABEL triggers it.
   */
  assert.equal(input.parseStylePromptSections("Cyberpunk, Neon Noir"), null);
  assert.equal(input.parseStylePromptSections("a [bracketed] aside, and more"), null);
  assert.equal(input.parseStylePromptSections(""), null);
});

test("the too-long-tag refusal names the tag and says the limit is PER TAG", () => {
  const long = "x".repeat(input.STYLE_TAG_MAX + 1);
  assert.throws(
    () => input.parseStyleTags(`fine, ${long}`, "Style tags"),
    (error) => {
      assert.match(error.message, /PER TAG/, "it must say the limit is per tag, not per box");
      assert.match(error.message, /xxx/, "and quote the offending tag so it can be found");
      return true;
    },
  );
  /* The owner's real list is comfortably inside it and must stay accepted. */
  const theirs = "saturated magenta and cyan neon against deep space blacks, anamorphic "
    + "flare, nebula glow bleed, starfield depth, wet metal and glass reflections, "
    + "volumetric vent haze, high-contrast cinematic lighting";
  assert.equal(input.parseStyleTags(theirs, "Style tags").length, 7);
});

test("A RANGE STRIP NEEDS TWO SUBJECTS, or it claims range that was never shown", () => {
  /*
   * The card shows one picture, so a style LOOKS like that picture -- nobody
   * can tell the treatment from the subject in a single frame. Showing the same
   * style on two or three scenes is what makes "this is a treatment" evident
   * rather than asserted.
   *
   * But three renders of ONE scene is worse than no strip at all: it uses the
   * producer's own GPU time as evidence for a claim it does not support. So
   * below two distinct subjects this returns nothing and the card shows nothing.
   */
  const ref = (n) => ({ filename: `${n}.png`, subfolder: "", type: "output" });
  const preview = (n, target, design) => ({
    runId: n, ref: ref(n), prompt: "p", seed: 1, createdAt: `2026-08-31T0${n}:00:00Z`,
    subject: { target, design },
  });

  const oneScene = { previews: [
    preview("a", "wide", "a rail depot"),
    preview("b", "wide", "a rail depot"),
    preview("c", "wide", "a rail depot"),
  ] };
  assert.deepEqual(input.styleRangeRenders(oneScene), [], "one subject three times is not range");

  const two = { previews: [
    preview("a", "wide", "a rail depot"),
    preview("b", "wide", "a kitchen at noon"),
  ] };
  assert.equal(input.styleRangeRenders(two).length, 2);

  /*
   * FRAMING COUNTS AS A SUBJECT. The same scene shot wide and shot close is two
   * tests of a style -- treating them as one would hide exactly the range this
   * exists to show.
   */
  const framings = { previews: [
    preview("a", "wide", "a rail depot"),
    preview("b", "close on the hands", "a rail depot"),
  ] };
  assert.equal(input.styleRangeRenders(framings).length, 2);

  /* Newest per subject wins, and the list is stored newest-first. */
  const dupes = { previews: [
    preview("new", "wide", "a rail depot"),
    preview("old", "wide", "a rail depot"),
    preview("other", "wide", "a kitchen at noon"),
  ] };
  const picked = input.styleRangeRenders(dupes);
  assert.equal(picked.length, 2);
  assert.equal(picked[0].runId, "new");

  /* And it is capped, so a style with nine subjects does not fill the card. */
  const many = { previews: Array.from({ length: 9 }, (_, i) => preview(`s${i}`, "wide", `scene ${i}`)) };
  assert.equal(input.styleRangeRenders(many).length, 3);
});

/* -------------------------------------------------------------------------- *
 * The shipped examples. A fresh install should not open an empty library, and
 * an existing one should never be vandalised by a default.
 * -------------------------------------------------------------------------- */

test("THE SEED PLANTS ONCE, AND NEVER INTO A LIBRARY SOMEBODY ALREADY HAS", () => {
  /*
   * Three states, three answers, and the middle one is the important one.
   *
   * A fresh install should not open an empty library -- an empty style shelf
   * teaches nothing and the whole point of the measured examples is that a
   * producer can see what works before writing anything.
   *
   * But every machine that has been used already has styles, and planting two
   * dozen more into somebody's library is not a helpful default. So a non-empty
   * library is marked seeded and left exactly as it was.
   *
   * And once marked, never again: a producer who deletes an example keeps it
   * deleted. A library that re-plants what somebody threw away fights them.
   */
  assert.equal(input.styleSeedPlan({ styleCount: 0 }), "seed");
  assert.equal(input.styleSeedPlan({ styleCount: 29 }), "mark-only");
  assert.equal(input.styleSeedPlan({ styleCount: 1 }), "mark-only");
  assert.equal(input.styleSeedPlan({ styleCount: 0, seededAt: "2026-09-01T00:00:00Z" }), "skip");
  assert.equal(input.styleSeedPlan({ styleCount: 29, seededAt: "2026-09-01T00:00:00Z" }), "skip");
  /* An emptied library that WAS seeded stays empty -- that is a producer who
   * deleted everything, not a fresh install. */
  assert.equal(input.styleSeedPlan({ styleCount: 0, seededAt: "2026-09-01T00:00:00Z" }), "skip");
});

test("every shipped example carries the evidence that earned it", async () => {
  const examples = (await import("@/lib/projects/style-examples.json", { with: { type: "json" } })).default;
  assert.ok(examples.length > 0, "the curated library starts with completed examples");
  for (const e of examples) {
    assert.ok(e.name && e.tags.length > 0, `${e.name}: a tagless example renders the photoreal default`);
    /*
     * A SHIPPED path, never a ComfyRef. A fresh install has no ComfyUI output,
     * so an example pointing into it renders a broken image at the one moment
     * somebody looks -- which is the failure this whole shape exists to avoid.
     */
    assert.ok(e.proof?.shipped?.startsWith("style-examples/"), `${e.name}: proof is not a shipped asset`);
    /*
     * AND THE FILE IS THERE. A path is a promise; after the 2026-09-01 reset the
     * curation script could have written a seed whose paths pointed at files
     * nobody had copied, and a fresh install would have seeded broken images.
     * Asserted here rather than eyeballed.
     */
    assert.ok(existsSync(path.join("public", e.proof.shipped)), `${e.name}: shipped proof ${e.proof.shipped} is not on disk`);
    assert.ok(e.proofPrompt, `${e.name}: a picture whose prompt is unknown cannot be re-judged`);
    assert.ok(e.demo, `${e.name}: a shipped example needs a completed animation`);
    if (e.demo) {
      assert.ok(e.demo.ref?.shipped?.endsWith(".mp4"), `${e.name}: demo is not a shipped clip`);
      assert.ok(existsSync(path.join("public", e.demo.ref.shipped)), `${e.name}: shipped demo ${e.demo.ref.shipped} is not on disk`);
      assert.ok(e.demo.motionPrompt, `${e.name}: a clip's behaviour is half the prompt's doing`);
    }
    /*
     * KIND DECIDES WHETHER A VERDICT IS EVEN MEANINGFUL, and this is stricter
     * than the rule it replaced rather than looser.
     *
     * `behaviour` answers "what does this do to a picture", and only a rendering
     * style does anything to one -- a framing or an influence does not "arrive
     * as an object". So a style must carry a judged verdict (an overlay must not
     * pose as a treatment) and a shot or artist must carry NONE, because an
     * invented verdict on an axis where the question does not apply is a fact
     * that lies.
     */
    assert.ok(["style", "shot", "artist"].includes(e.kind), `${e.name}: no axis`);
    if (e.kind === "style") {
      assert.ok(
        ["treatment", "overlay", "device"].includes(e.behaviour),
        `${e.name}: unjudged behaviour`,
      );
    } else {
      assert.equal(
        e.behaviour ?? null, null,
        `${e.name} is a ${e.kind}; "what it does to a picture" does not apply to it`,
      );
    }
  }

  // Authoring supports all three axes. Curation includes only examples with
  // completed motion evidence; it does not fill categories with untested art.
});

/**
 * THE BEHAVIOUR FORECAST, held against the exact phrases that produced it.
 *
 * Seven renders of one alley at seed 77001 on 2026-09-01, treatment field the
 * only variable. The SPAWNING phrases and the RESTYLING phrases below are both
 * verbatim from that run or from entries already in the library -- a forecast
 * tuned on invented examples would pass this file and mislead a producer.
 */
const SPAWNS = [
  ["glowing gas in glass tube", "tube"],
  ["dark transformer housings", "transformer"],
  ["translucent volumetric light panels floating in the space", "panels"],
  ["a neon sign above the door", "sign"],
];

const RESTYLES = [
  /* Measured non-spawners from the same run. */
  "bloom haloing every light source",
  "colour fringing at highlight edges",
  "magenta and cyan spill across wet brick",
  "long vertical reflections in standing water",
  "deep blacks with no grey",
  "visible brushwork",
  "pigment pooling at the edges",
  /* Phrases ALREADY in the library that must not trip it. A placeable word used
   * as a modifier names a process: screen print, CRT bloom, camera ID. */
  "visible screen mesh",
  "solid black holding the frame",
  "static noise in mid-frame",
  "saturated magenta and cyan neon against deep space blacks",
  "scanlines and CRT bloom",
  "green phosphor glow as the only light source",
  "low frame quality",
  /* Overlay intent beats the noun: measured as a caption, not as hardware. */
  "timecode and camera ID burned into the corner",
  "monospace readout text overlaid",
];

test("a treatment naming a placeable thing forecasts a device, and quotes it", () => {
  for (const [phrase, noun] of SPAWNS) {
    const f = input.styleBehaviourForecast([phrase]);
    assert.ok(f, `expected a device forecast for ${JSON.stringify(phrase)}`);
    assert.equal(f.behaviour, "device");
    assert.equal(f.noun, noun);
    assert.equal(f.phrase, phrase, "the advisory has to quote the producer's own words back");
  }
});

test("a treatment naming what light or pigment DOES stays quiet", () => {
  for (const phrase of RESTYLES) {
    assert.equal(
      input.styleBehaviourForecast([phrase]),
      null,
      `${JSON.stringify(phrase)} restyles the picture; forecasting a device would be a false alarm`,
    );
  }
});

test("the forecast reads every phrase, not just the first", () => {
  const f = input.styleBehaviourForecast(["visible brushwork", "dark transformer housings"]);
  assert.equal(f?.noun, "transformer");
});

test("the advisory says what will happen and what to write instead, and never refuses", () => {
  const text = input.styleBehaviourAdvisory(["glowing gas in glass tube"]);
  assert.ok(text, "a spawning treatment must produce advice");
  assert.match(text, /glowing gas in glass tube/, "it quotes the producer's phrase");
  assert.match(text, /as an object/i, "it names the outcome");
  assert.match(text, /bloom|spill|fringing/i, "it offers the other road");
  /* An advisory that scolds is a refusal wearing a hint's clothes. #81's whole
   * point is that building fixtures into a scene is a look worth having. */
  assert.doesNotMatch(text, /\b(cannot|must not|not allowed|invalid|forbidden|error)\b/i);
  assert.equal(input.styleBehaviourAdvisory(["visible brushwork"]), null);
});

test("behaviour is a judgement a patch can record, and a bad one is refused", () => {
  for (const value of ["treatment", "overlay", "device"]) {
    assert.equal(parse(value).behaviour, value);
  }
  assert.equal(parse(null).behaviour, null, "a judgement can be taken back");
  assert.throws(() => parse("style"), /treatment, overlay or device/);
  assert.throws(() => parse(7), /treatment, overlay or device/);
  /* Absent is not the same as null: a patch that says nothing about behaviour
   * must not erase one somebody recorded. */
  assert.ok(!Object.hasOwn(input.parseStylePatchInput({ name: "X" }), "behaviour"));
});

function parse(behaviour) {
  return input.parseStylePatchInput({ behaviour });
}

test("a recorded behaviour survives a round trip through the store", async () => {
  const made = await store.createStyle(make());
  assert.equal(made.behaviour, null, "an entry is born unjudged");
  const judged = await store.updateStyle(made.id, { behaviour: "device" });
  assert.equal(judged.behaviour, "device");
  const reread = await store.getStyle(made.id);
  assert.equal(reread.behaviour, "device", "the judgement has to reach disk");
  const renamed = await store.updateStyle(made.id, { name: "Renamed" });
  assert.equal(renamed.behaviour, "device", "an unrelated edit must not erase it");
});

/**
 * THE SHOWCASE SCENES.
 *
 * The control alley is what made the object-noun measurement possible and it is
 * the wrong default for showing a style off: forty-odd entries drawn on one wet
 * street differ in a way a producer has to squint at. These hold the properties
 * that make a rotation trustworthy -- stable per style, spread across the set,
 * and never silently the control.
 */
test("a style's showcase scene is stable, so a re-render compares with its own history", () => {
  for (const id of ["a", "56e6406c-5a48-49a4-90c6-d9c122dee027", "zzz"]) {
    assert.equal(input.styleShowcaseSubject(id).id, input.styleShowcaseSubject(id).id);
  }
});

test("the showcase scenes spread across the library rather than clumping", () => {
  const ids = Array.from({ length: 240 }, () => randomUUID());
  const seen = new Set(ids.map((id) => input.styleShowcaseSubject(id).id));
  /* The whole complaint this fixes is a library of one scene. A rotation that
   * reached only half the set would be a quieter version of the same bug. */
  assert.equal(
    seen.size,
    input.STYLE_SHOWCASE_SUBJECTS.length,
    `only ${seen.size} of ${input.STYLE_SHOWCASE_SUBJECTS.length} scenes are reachable`,
  );
});

test("the control scene is never handed out as a showcase", () => {
  for (const subject of input.STYLE_SHOWCASE_SUBJECTS) {
    assert.ok(
      !input.styleSubjectIsReference(subject),
      `${subject.id} IS the control; a scene that is both the control and a showcase is neither`,
    );
  }
  for (let i = 0; i < 200; i += 1) {
    assert.ok(!input.styleSubjectIsReference(input.styleShowcaseSubject(randomUUID())));
  }
});

test("every showcase scene is a different picture, fully specified", () => {
  const designs = new Set();
  const names = new Set();
  for (const subject of input.STYLE_SHOWCASE_SUBJECTS) {
    assert.ok(subject.design.trim().length > 40, `${subject.id} has no scene to render`);
    assert.ok(subject.target.trim().length > 20, `${subject.id} has no framing`);
    assert.ok(subject.name.trim(), `${subject.id} has nothing to call itself on a card`);
    designs.add(subject.design.trim());
    names.add(subject.name.trim());
  }
  assert.equal(designs.size, input.STYLE_SHOWCASE_SUBJECTS.length, "two scenes are the same scene");
  assert.equal(names.size, input.STYLE_SHOWCASE_SUBJECTS.length, "two scenes share a label");
});

test("a requested scene wins per field, and the fallback is the style's own, not the control", () => {
  const id = randomUUID();
  const showcase = input.styleShowcaseSubject(id);

  assert.deepEqual(input.resolveStyleSubjectFor(id, null), {
    target: showcase.target,
    design: showcase.design,
  });

  /* Per field, for the same reason `resolveStyleSubject` is: rewriting the scene
   * and leaving the framing means "this scene, framed the usual way". */
  const half = input.resolveStyleSubjectFor(id, { design: "A lighthouse in fog." });
  assert.equal(half.design, "A lighthouse in fog.");
  assert.equal(half.target, showcase.target, "the untouched half falls back to this style's own");
  assert.notEqual(half.target, input.STYLE_REFERENCE_SUBJECT.target);

  /* Blank is absent, not a scene. An empty box must not render an empty prompt. */
  assert.equal(input.resolveStyleSubjectFor(id, { design: "   " }).design, showcase.design);
});

test("a preview says which scene it was drawn in, by name", () => {
  assert.equal(input.styleSubjectName(input.STYLE_REFERENCE_SUBJECT), "the control scene");
  const showcase = input.STYLE_SHOWCASE_SUBJECTS[0];
  assert.equal(input.styleSubjectName(showcase), showcase.name);
  assert.equal(
    input.styleSubjectName({ target: "wide", design: "A lighthouse in fog." }),
    "a custom scene",
  );
});

/**
 * WHAT A STYLE DOES OVER TIME.
 *
 * The demo lane's motion text is deliberately dull so two styles compared
 * through it are compared on the style. That is right for the CAMERA and wrong
 * for the closing claim it used to make -- that the treatment "stays consistent
 * from first frame to last" -- which is false for any treatment whose identity
 * is temporal. Signal Fade is Datamosh, inter-frame melting by definition, and
 * it rendered sixteen seconds under that assertion with a dog drifting toward a
 * cat. These hold the narrow fix: one clause, and only when a style asks.
 */

test("a style that says nothing about time keeps the dull default", () => {
  const motion = demo.defaultStyleDemoMotion({ name: "Gouache", motionBias: "" });
  assert.match(motion, /stays consistent from first frame to last/);
  assert.match(motion, /Gouache/, "the default names the style it is describing");
});

test("a style that moves replaces the stability claim, and only that", () => {
  const bias = "Let edges bleed and smear between frames.";
  const motion = demo.defaultStyleDemoMotion({ name: "Signal Fade", motionBias: bias });

  assert.match(motion, /Let edges bleed and smear between frames\./);
  /* The false claim is GONE, not merely followed by a contradiction. A clip
   * told both to hold still and to melt is the exact collision this fixes. */
  assert.doesNotMatch(motion, /stays consistent/);
  /* And the fixed half survives: the drift and the scene's own movement are
   * what make two demos comparable, so a style may not rewrite them. */
  assert.match(motion, /A slow, steady drift forward\./);
  assert.match(motion, /keeps its own gentle movement/);
});

test("whitespace is not a motion bias", () => {
  const motion = demo.defaultStyleDemoMotion({ name: "Gouache", motionBias: "   \n  " });
  assert.match(motion, /stays consistent from first frame to last/);
});

test("a motion bias round-trips and survives an unrelated edit", async () => {
  const made = await store.createStyle(make());
  assert.equal(made.motionBias, "", "empty is the honest default: nothing to add");

  const moved = await store.updateStyle(made.id, { motionBias: "Let the grain crawl." });
  assert.equal(moved.motionBias, "Let the grain crawl.");
  assert.equal((await store.getStyle(made.id)).motionBias, "Let the grain crawl.");

  const renamed = await store.updateStyle(made.id, { name: "Renamed" });
  assert.equal(renamed.motionBias, "Let the grain crawl.", "an unrelated edit must not blank it");

  const cleared = await store.updateStyle(made.id, { motionBias: "" });
  assert.equal(cleared.motionBias, "", "and it can be taken back");
});

test("an entry stored before motion existed reads as empty, not undefined", async () => {
  /*
   * A GENUINE LEGACY RECORD, written straight to the sandbox file.
   *
   * The first version of this went through `createStyle`, which always writes
   * the field -- so the fixture could never land on the boundary it claimed to
   * test, and blanking the hydration default did not fail it. Every entry in a
   * real library predates this field, and `defaultStyleDemoMotion` calls
   * `.trim()` on it, so an undefined here is a crash in the demo lane.
   */
  const file = path.join(dataDir, "styles.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const legacy = {
    id: randomUUID(),
    name: "Written before motion existed",
    tags: ["Cyberpunk"],
    styleTags: ["heavy film grain"],
    note: "",
    proof: null,
    proofPrompt: null,
    proofSeed: null,
    previews: [],
    previewRunId: null,
    previewError: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  assert.ok(!Object.hasOwn(legacy, "motionBias"), "the fixture must not carry the field");
  db.styles.push(legacy);
  await fs.writeFile(file, JSON.stringify(db));

  const listed = (await store.listStyles()).find((e) => e.id === legacy.id);
  assert.equal(listed.motionBias, "", "an absent field must hydrate as empty");
  assert.equal(typeof (await store.getStyle(legacy.id)).motionBias, "string");
  /* And the demo lane survives it, which is the reason the default exists. */
  assert.match(demo.defaultStyleDemoMotion(listed), /stays consistent/);
});

/**
 * THE TWO AXES (#81).
 *
 * "users might want cartoon level if this was a 3d animated cartoon but with an
 * artist style as influence… same with movie cinema styling." Format and
 * influence are separate choices and a flat list cannot express them. A shot is
 * a third thing again -- it says how the camera sees, not what the picture is
 * made of.
 *
 * The split is only worth having if it is MECHANICAL, so the load-bearing test
 * here is where each kind's words land. Measured 2026-09-01: the same word in
 * the leading and trailing slots gives opposite results, so a shot entry whose
 * lens language went into [Style] would spend the authoritative slot on
 * something that is not a medium and leave the medium with nothing.
 */
const SUBJECT_TARGET = "medium wide shot, figure centred";
const SUBJECT_DESIGN = "A woman in a heavy coat at the end of an alley.";
/* `[Style]: ` is name.length + 4 with the space, and a first version sliced +3 --
 * leaving a leading space that failed every equality against the real output.
 * Trimmed rather than counted, so the helper cannot be off by one again. */
const section = (prompt, name) => {
  const line = prompt.split("\n").find((l) => l.startsWith(`[${name}]:`));
  return line === undefined ? null : line.slice(name.length + 3).trim();
};

test("a style entry's treatment lands in the trailing slot, where the medium carries", () => {
  const prompt = input.composeStylePrompt(
    { kind: "style", tags: ["Gouache Painting"], styleTags: ["paper tooth", "pigment pooling"] },
    SUBJECT_TARGET,
    SUBJECT_DESIGN,
  );
  assert.equal(section(prompt, "Style"), "paper tooth, pigment pooling");
  assert.equal(section(prompt, "Tags"), "Gouache Painting");
  assert.equal(section(prompt, "Target"), SUBJECT_TARGET, "the subject's framing is untouched");
});

test("a shot entry's words land in [Target] and NOWHERE else", () => {
  const prompt = input.composeStylePrompt(
    { kind: "shot", tags: ["Low Angle"], styleTags: ["camera near ground", "subject looms"] },
    SUBJECT_TARGET,
    SUBJECT_DESIGN,
  );
  const target = section(prompt, "Target");
  assert.match(target, /camera near ground/);
  assert.match(target, /Low Angle/);
  /* The subject's own framing leads: the scene decides what is looked at and
   * the shot decides how. */
  assert.ok(target.startsWith(SUBJECT_TARGET), `framing must lead; got ${JSON.stringify(target)}`);
  /* And the medium slot is LEFT EMPTY rather than filled with camera language.
   * A bare "[Style]:" is omitted entirely — the model reads a dangling label. */
  assert.equal(section(prompt, "Style"), null, "a shot must not occupy the medium slot");
  assert.equal(section(prompt, "Tags"), null, "nor the taxonomy slot");
});

test("an artist entry composes exactly like a style, deliberately", () => {
  /*
   * Influence needs the authoritative slot to land at all, and inventing a
   * mechanical difference nobody has measured is how this project has shipped a
   * taxonomy that did nothing before. The difference between the kinds is what
   * a producer is CHOOSING, plus a reliability warning only influences carry.
   */
  const words = { tags: ["Ukiyo-e"], styleTags: ["flat colour areas", "keyblock outline"] };
  const asArtist = input.composeStylePrompt({ ...words, kind: "artist" }, SUBJECT_TARGET, SUBJECT_DESIGN);
  const asStyle = input.composeStylePrompt({ ...words, kind: "style" }, SUBJECT_TARGET, SUBJECT_DESIGN);
  assert.equal(asArtist, asStyle);
});

test("an entry with no kind composes as a style, because that is what the library was", () => {
  const words = { tags: ["Gouache"], styleTags: ["paper tooth"] };
  assert.equal(
    input.composeStylePrompt(words, SUBJECT_TARGET, SUBJECT_DESIGN),
    input.composeStylePrompt({ ...words, kind: "style" }, SUBJECT_TARGET, SUBJECT_DESIGN),
  );
});

test("kind is parsed, defaulted and refused", () => {
  for (const k of input.STYLE_KINDS) assert.equal(input.parseStyleKind(k), k);
  assert.equal(input.parseStyleKind(undefined), "style", "absent means the library's original kind");
  assert.equal(input.parseStyleKind(""), "style");
  assert.throws(() => input.parseStyleKind("influence"), /style, a shot or an artist/);
  assert.throws(() => input.parseStyleKind(3), /style, a shot or an artist/);
  assert.deepEqual([...input.STYLE_KINDS], ["style", "shot", "artist"]);
});

test("a kind round-trips, and an entry written before the axis existed reads as a style", async () => {
  const shot = await store.createStyle(make({ kind: "shot" }));
  assert.equal(shot.kind, "shot");
  assert.equal((await store.getStyle(shot.id)).kind, "shot");

  const moved = await store.updateStyle(shot.id, { kind: "artist" });
  assert.equal(moved.kind, "artist");
  assert.equal((await store.updateStyle(shot.id, { name: "Renamed" })).kind, "artist",
    "an unrelated edit must not move an entry between axes");

  /* A genuine legacy record, written straight to the store file — routing this
   * through createStyle could never reach the boundary, which is how the first
   * version of the motionBias equivalent passed while doing nothing. */
  const file = path.join(dataDir, "styles.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const legacy = {
    id: randomUUID(), name: "Written before the axes", tags: ["Cyberpunk"],
    styleTags: ["heavy film grain"], note: "", proof: null, proofPrompt: null,
    proofSeed: null, previews: [], previewRunId: null, previewError: null,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  assert.ok(!Object.hasOwn(legacy, "kind"), "the fixture must not carry the field");
  db.styles.push(legacy);
  await fs.writeFile(file, JSON.stringify(db));
  assert.equal((await store.listStyles()).find((e) => e.id === legacy.id).kind, "style");
});

test("the advisory fires on a shot entry too — the exemption was measured wrong", () => {
  /*
   * Found by running the first authored batch through the forecast before
   * creating any of it: five well-written shot entries tripped on the word
   * "camera" -- "the camera set far back from the subject". For a shot that is
   * the correct vocabulary AND the wrong slot, since the rule was measured
   * entirely on [Style] contents and a shot composes into [Target].
   *
   * An advisory that fires on every correct entry of a kind is one a producer
   * learns to dismiss, which costs more than the case it would have caught.
   */
  /*
   * MEASURED 2026-09-01, after this test asserted the opposite for one
   * afternoon. "camera close behind the figure at shoulder height" rendered a
   * man holding a DSLR, and tags "Whip Pan, Swish Pan" rendered a frying pan
   * with smoke. The slot does not decide; caption frequency does. "pan" is
   * overwhelmingly cookware, so the object won even from the leading slot.
   */
  const cameraWords = ["the camera set far back from the subject", "camera at shoulder height"];
  assert.ok(
    input.styleBehaviourAdvisory(cameraWords, "shot"),
    "a shot naming the apparatus must still be warned — it placed one",
  );

  /* Still fires everywhere it was measured. The default matters: every existing
   * caller passes no kind, and they are all styles. */
  assert.ok(input.styleBehaviourAdvisory(["glowing gas in glass tube"], "style"));
  assert.ok(input.styleBehaviourAdvisory(["glowing gas in glass tube"], "artist"));
  assert.ok(input.styleBehaviourAdvisory(["glowing gas in glass tube"]));

  /* And the raw forecast is unscoped on purpose: it answers "does this name a
   * placeable thing", which is true regardless of who is asking. The scoping
   * decision belongs to the advisory, in one place. */
  assert.ok(input.styleBehaviourForecast(cameraWords), "the forecast itself still sees the noun");
});

/**
 * RE-RENDER MUST REDRAW THE SAME PICTURE.
 *
 * It did not. The subject fell back to a showcase scene keyed on the entry's
 * ID, and ids are regenerated when a library is seeded — so after a reset,
 * re-rendering "Neon Street" drew three pears on a table, and the clip that
 * followed animated the pears. Nothing about the style had changed. The
 * producer's reading, that the renderer had broken, was the only reasonable one.
 *
 * The stability test passed the whole time, because it asserted the same ID
 * gives the same scene. That was true and was not the property that mattered.
 */
test("re-render redraws the CHOSEN picture, not the newest experiment", () => {
  /*
   * The first version of this preferred the newest preview, and that made the
   * bug permanent: the rotated scene had already been rendered, so "the scene
   * it was last drawn in" WAS the wrong one and every re-render reproduced it.
   * Neon Street redrew three pears three times while its proof said alley.
   *
   * A proof is a picture somebody chose — there is a button that says so.
   */
  const drifted = {
    previews: [{ subject: { target: "overhead", design: "Three pears on a table." } }],
    proofPrompt: "[Target]: wide shot\n[Design]: A rain-wet alley at night.",
  };
  assert.deepEqual(input.styleOwnSubject(drifted), {
    target: "wide shot",
    design: "A rain-wet alley at night.",
  }, "a stray render must not overwrite the chosen scene");

  /* With no proof yet, the newest render IS the only history there is. */
  const unadopted = {
    previews: [{ subject: { target: "overhead", design: "Three pears on a table." } }],
    proofPrompt: null,
  };
  assert.equal(input.styleOwnSubject(unadopted).design, "Three pears on a table.");
});

test("a shipped example recovers its scene from the prompt that made it", () => {
  const seeded = {
    previews: [],
    proofPrompt: "[Tags]: Neon Noir\n[Target]: medium wide shot\n[Design]: A rain-wet alley.\n[Style]: haze",
  };
  assert.deepEqual(input.styleOwnSubject(seeded), {
    target: "medium wide shot",
    design: "A rain-wet alley.",
  });
  /* Every shipped example must know its own scene, or seeding reintroduces the
   * bug for whichever entries do not. */
  const examples = STYLE_EXAMPLES;
  for (const e of examples) {
    assert.ok(input.styleOwnSubject(e), `${e.name} cannot recover the scene it was drawn in`);
  }
});

test("a style that has never been drawn has no scene of its own", () => {
  assert.equal(input.styleOwnSubject({ previews: [], proofPrompt: null }), null);
  /* A half-parsed prompt is not a scene: composing with an empty [Design] is
   * how a dangling label reaches the model. */
  assert.equal(input.styleOwnSubject({ previews: [], proofPrompt: "[Target]: wide" }), null);
  assert.equal(input.styleOwnSubject({ previews: [{ subject: { design: "x" } }], proofPrompt: null }), null);
});

test("the showcase fallback is keyed on the NAME, so a reseed cannot move it", () => {
  /* Ids are regenerated on seed; names are what a producer points at. */
  assert.equal(
    input.styleShowcaseSubject("Neon Street").id,
    input.styleShowcaseSubject("  neon street ").id,
    "trimmed and case-folded, or a rename in caps moves the scene",
  );
  assert.notEqual(
    input.styleShowcaseSubject("Neon Street").id === input.styleShowcaseSubject("Gouache").id
      && input.styleShowcaseSubject("Gouache").id === input.styleShowcaseSubject("Linocut Block").id,
    true,
    "different names must still spread across the set",
  );
});

test("an entry's own scene beats the showcase fallback, per field", () => {
  const own = { target: "wide shot", design: "A rain-wet alley." };
  assert.deepEqual(input.resolveStyleSubjectFor("Neon Street", own), own);
  /* And with nothing of its own, the fallback is the name's scene — not the
   * control, which is reserved for comparisons. */
  const fallback = input.resolveStyleSubjectFor("Neon Street", null);
  assert.equal(fallback.design, input.styleShowcaseSubject("Neon Street").design);
  assert.ok(!input.styleSubjectIsReference(fallback));
});

/**
 * FORGETTING A RENDER, and the one it must refuse.
 *
 * A style keeps every render it has produced, which is right for a producer
 * choosing between variants and wrong for renders nobody will ever want: a bug
 * that rotated the subject left three pictures of the wrong scene in one strip
 * with no way to drop them.
 *
 * The proof is protected, and the comparison is BY REF. A proof stores the
 * PICTURE, not the Run that made it, so a runId comparison would match nothing
 * on any stored entry — the marker would never appear and the guard would never
 * fire, which is this project's most expensive recurring shape.
 */
const previewRow = (n, file) => ({
  runId: `run-${n}`,
  ref: { filename: file ?? `f${n}.png`, subfolder: "style-library", type: "output" },
  prompt: "[Tags]: x\n[Target]: wide\n[Design]: y\n[Style]: z",
  seed: 77001,
  subject: { target: "wide", design: "y" },
  createdAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
});

async function styleWithRenders(rows, proofRef) {
  const made = await store.createStyle(make());
  const file = path.join(dataDir, "styles.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  const row = db.styles.find((e) => e.id === made.id);
  row.previews = rows;
  if (proofRef) { row.proof = proofRef; row.proofPrompt = "[Design]: y"; row.proofSeed = 77001; }
  await fs.writeFile(file, JSON.stringify(db));
  return made.id;
}

test("a render that is not the proof is forgotten, and only that one", async () => {
  const id = await styleWithRenders([previewRow(1), previewRow(2), previewRow(3)]);
  const result = await store.forgetStylePreview(id, "run-2");
  assert.equal(result.outcome, "removed");
  assert.deepEqual(result.style.previews.map((p) => p.runId), ["run-1", "run-3"]);
  assert.deepEqual(
    (await store.getStyle(id)).previews.map((p) => p.runId), ["run-1", "run-3"],
    "the removal has to reach disk",
  );
});

test("the render the library SHOWS is refused, by ref rather than by runId", async () => {
  /* The proof carries the picture and no runId at all — a guard comparing runIds
   * would find no match here and cheerfully delete the proof's own render. */
  const id = await styleWithRenders(
    [previewRow(1), previewRow(2)],
    { filename: "f2.png", subfolder: "style-library", type: "output" },
  );
  assert.equal((await store.forgetStylePreview(id, "run-2")).outcome, "is-proof");
  assert.equal((await store.getStyle(id)).previews.length, 2, "nothing was removed");
  /* Its neighbour still goes. */
  assert.equal((await store.forgetStylePreview(id, "run-1")).outcome, "removed");
});

test("a shipped proof protects nothing, because it is not one of the renders", async () => {
  const id = await styleWithRenders([previewRow(1)], { shipped: "style-examples/x.jpg" });
  assert.equal((await store.forgetStylePreview(id, "run-1")).outcome, "removed");
});

test("forgetting reports a miss instead of succeeding on nothing", async () => {
  const id = await styleWithRenders([previewRow(1)]);
  assert.equal((await store.forgetStylePreview(id, "run-9")).outcome, "missing");
  assert.equal((await store.forgetStylePreview(randomUUID(), "run-1")).outcome, "missing");
});

test("a clip can be dropped without touching the renders that made it", async () => {
  const id = await styleWithRenders([previewRow(1)]);
  const file = path.join(dataDir, "styles.json");
  const db = JSON.parse(await fs.readFile(file, "utf8"));
  db.styles.find((e) => e.id === id).demo = {
    ref: { filename: "c.mp4", subfolder: "video/style-demos", type: "output" },
    motionPrompt: "drift", seconds: 16, projectId: "p", shotId: "s",
    createdAt: new Date().toISOString(),
  };
  await fs.writeFile(file, JSON.stringify(db));

  const next = await store.forgetStyleDemo(id);
  assert.equal(next.demo, null);
  assert.equal(next.previews.length, 1, "the still it was animated from stays");
  assert.equal(await store.forgetStyleDemo(randomUUID()), null);
});
