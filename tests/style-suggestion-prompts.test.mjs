/**
 * Optional inspiration helps a blank style request explore. Explicit artist
 * choices, including photography, take priority; old tests enforced a ban
 * derived from one measured style comparison rather than this contract.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const P = await import("@/lib/brain/prompts");

const systemOf = (messages) => messages.find((m) => m.role === "system").content;
const userOf = (messages) => messages.find((m) => m.role === "user").content;

test("blank style requests retain a varied pool of optional inspiration", () => {
  assert.ok(P.STYLE_FORMAT_FAMILIES.length >= 8);
  assert.ok(P.STYLE_FORMAT_FAMILIES.every(family => typeof family === "string" && family.trim()));
  assert.equal(new Set(P.STYLE_FORMAT_FAMILIES).size, P.STYLE_FORMAT_FAMILIES.length);
});

test("an explicit photographic style remains a valid suggestion request", () => {
  const messages = P.styleTagsMessages({ note: "cinematic photography", current: "photorealistic" });
  assert.match(systemOf(messages), /Photorealistic and cinematic treatments are valid choices/);
  assert.match(userOf(messages), /cinematic photography/);
  assert.match(userOf(messages), /photorealistic/);
  assert.doesNotMatch(systemOf(messages), /BANNED/);
});

test("a sampled format is optional and reusable style tags stay separate from shot movement", () => {
  const messages = P.styleTagsMessages({ family: "Woodcut, Risograph, spot black" });
  assert.match(userOf(messages), /Optional inspiration.*Woodcut, Risograph, spot black/);
  assert.match(systemOf(messages), /not a required prefix/);
  assert.match(systemOf(messages), /actual tags, not category headings/);
  assert.match(systemOf(messages), /shot's movement and framing separate from a reusable style/);
});

test("a family the library already has is not assigned while a fresh one exists", () => {
  const first = P.STYLE_FORMAT_FAMILIES[0].split(",")[0].trim();
  /*
   * Deterministic roll, so this asserts the FILTER rather than sampling luck.
   * Rolling 0 would pick the first family; with that one taken, the first of
   * what remains must be something else.
   */
  const picked = P.pickStyleFormatFamily(first, () => 0);
  assert.notEqual(picked.split(",")[0].trim(), first);

  /* Everything taken falls back to the whole set rather than refusing: at that
   * point a variation on a known format is the honest next suggestion. */
  const allTaken = P.STYLE_FORMAT_FAMILIES.map((f) => f.split(",")[0].trim()).join(", ");
  assert.ok(P.pickStyleFormatFamily(allTaken, () => 0).length > 0);

  /* And with nothing taken, the roll is free. */
  assert.equal(P.pickStyleFormatFamily(undefined, () => 0), P.STYLE_FORMAT_FAMILIES[0]);
});

test("a current style test scene remains the starting point instead of being replaced for variety", () => {
  const current = "A woman in a heavy coat stands at the end of a rain-wet alley at night.";
  const messages = P.styleSubjectMessages({ world: "a bright interior in full daylight", current });
  assert.ok(userOf(messages).includes(current));
  assert.doesNotMatch(userOf(messages), /a bright interior in full daylight/);
  assert.match(systemOf(messages), /Preserve the current scene except for the changes the artist requests/);
  assert.doesNotMatch(systemOf(messages), /CHANGE WHO IS THERE|Avoid: rain-wet|Give the figure something to be DOING/);
});

test("the worlds are genuinely different places, not one place reworded", () => {
  assert.ok(P.STYLE_SUBJECT_WORLDS.length >= 8);
  /*
   * The reference scene's own ingredients must not be the menu. A world list
   * full of wet night streets would assign the default under another name.
   */
  const all = P.STYLE_SUBJECT_WORLDS.join(" ").toLowerCase();
  assert.ok(!all.includes("alley"), "an alley is the scene these exist to escape");
  assert.ok(all.includes("daylight"), "at least one world must be in daylight");
  /*
   * WORD BOUNDARIES, and the first version did not have them: `/night|rain/`
   * matched "t-RAIN- carriage" and reported a perfectly good world as a wet
   * night. That is the substring trap this repo already records against "red"
   * inside "reduce" -- and it was the TEST that was wrong, not the list.
   *
   * The two that legitimately match say "no night, no rain" and "NOT rain":
   * they mention the default in order to forbid it.
   */
  const wetNight = P.STYLE_SUBJECT_WORLDS.filter((w) => /\b(night|rain)\b/i.test(w));
  assert.ok(
    wetNight.every((w) => /\bno\b|\bNOT\b/.test(w)),
    `these worlds ask for night or rain rather than forbidding it: ${wetNight.join(" | ")}`,
  );
});

test("blank scene requests offer varied optional subjects including nonhuman and empty scenes", () => {
  /*
   * Ten worlds were assigned and ten scenes came back, every one of them
   * "A woman in a <garment>". The world axis worked; the FIGURE axis did not
   * exist, so the model defaulted it ten times out of ten -- the same
   * convergence one level down from the one the world axis fixed.
   *
   * A style has to survive being asked to render a crowd, a machine, an animal
   * and nobody at all. A library tested only on one adult human standing in
   * shot knows one thing about itself.
   */
  const messages = P.styleSubjectMessages({
    world: "an enclosed machine space",
    figure: "a machine as the subject — a robot, a rig, an armature; no human in shot",
  });
  assert.match(userOf(messages), /Optional inspiration, not an assigned scene/);
  assert.match(userOf(messages), /a machine as the subject/);
  assert.match(systemOf(messages), /Empty, abstract, static and moving subjects are all valid/);

  assert.ok(P.STYLE_SUBJECT_FIGURES.length >= 8);
  /*
   * The list must not be ten flavours of one person. At least one entry with no
   * figure at all, and at least one non-human: a format that cannot hold an
   * empty room is a fact worth finding out early, and one that can only draw
   * humans is a format with a hole in it.
   */
  const all = P.STYLE_SUBJECT_FIGURES.join(" | ");
  assert.match(all, /NO figure at all/);
  assert.match(all, /animal|creature|machine|robot/i);
  assert.match(all, /crowd/i);
  assert.match(all, /child/i);
});

test("NO FORMAT FAMILY NAMES A PURE PROCESS, because those measured as doing nothing", () => {
  /*
   * Controlled test, 2026-09-01, one scene and one seed:
   *
   *   "Tintype, Cross-Process, Infrared Film"         -> a photograph. Nothing.
   *   "Datamosh, VHS Tracking, CRT Phosphor"          -> a photograph. Nothing.
   *   "Security Camera, Thermal Imaging, Depth Pass"  -> a photograph. Nothing.
   *
   *   "Wet Plate Collodion Photograph, Blackened Metal Plate" -> a wet-plate image.
   *   "Off-Screen Photograph, Photograph Of A CRT Television" -> a photo of a CRT.
   *
   * The rule is not medium-versus-process. It is whether the thing named can be
   * PHOTOGRAPHED: a process names a transformation of an image that already
   * existed, and text-to-image has no original for it to act on, so the model
   * falls back to its default -- which is a photograph.
   *
   * Three of the ten families were process names, so the suggester was proposing
   * exactly the phrasings that fail. This holds them out.
   */
  const PROCESS_ONLY = [
    "tintype", "cross-process", "datamosh", "vhs tracking", "thermal imaging",
    "depth pass", "infrared film", "expired stock",
  ];
  for (const family of P.STYLE_FORMAT_FAMILIES) {
    for (const process of PROCESS_ONLY) {
      assert.ok(
        !family.toLowerCase().includes(process),
        `the family "${family}" names the process "${process}", which measured as doing nothing`,
      );
    }
  }
});

test("device formats are kept APART from treatments, because they change the shot", () => {
  /*
   * `Photograph Of A CRT Television` and `Photograph Of A Thermal Camera Screen`
   * both LAND -- the first returns a real CRT set with curved glass and a bezel,
   * the second a hand holding the camera. Neither is a treatment of the
   * producer's scene: the scene ends up on a screen INSIDE the frame.
   *
   * A producer may want exactly that. Offering it in the same list as gouache
   * would be telling them it is the same kind of thing, which it is not.
   */
  assert.ok(P.STYLE_DEVICE_FORMATS.length >= 2);
  for (const device of P.STYLE_DEVICE_FORMATS) {
    assert.match(device, /Photograph Of/i, "a device format names the photograph, not the process");
    assert.ok(
      !P.STYLE_FORMAT_FAMILIES.includes(device),
      "a device format must not also be offered as a plain treatment",
    );
  }
  /* And the treatment list must not quietly grow one. */
  for (const family of P.STYLE_FORMAT_FAMILIES) {
    assert.ok(
      !/photograph of a/i.test(family),
      `"${family}" puts a device in the shot and belongs in STYLE_DEVICE_FORMATS`,
    );
  }
});
