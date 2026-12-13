/**
 * A CAST VARIANT'S MATCHING AND WORDS (lib/director/cast-variant.ts; owner, 2026-11-16: "make a drawn Bandwidth").
 *
 * Held here:
 *   1. an open need of a drawn look is the library character the story cast for it when that character's recorded
 *      form the medium cannot carry; a form it can carry, a character already cast and an ambiguous need are not;
 *   2. the bound words name the medium and the pose only: no camera equipment, no substrate, nothing her pictures show
 *      beyond keeping her face, hair and build; the grammar follows the recorded pronoun;
 *   3. the variant is "<name> (<family>)" in the medium's own cast form.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { castVariantEmbodiment, castVariantMatches, castVariantName, castVariantPoses, castVariantSourceOffer, castVariantTreatment } from "@/lib/director/cast-variant";

const drawn = (cast) => ({ medium: { family: "drawn", phrase: "Cel Animation, Glow Cel, Limited Palette" }, cast });
const woman = { embodiment: "human", form: "a woman", pronoun: "she" };
const bandwidth = { name: "Bandwidth", libraryId: "bw-1", castForm: woman };

test("an open need of a drawn look is the library character its words name, when the look cannot carry her recorded form", () => {
  const need = { needs: "human (a woman)", why: "Source requires Bandwidth's recorded human form; drawn medium does not support it." };
  assert.deepEqual(castVariantMatches(drawn([need]), [bandwidth]), [{ needIndex: 0, ...need, row: bandwidth }]);
  /* One need left and one such character is that character, whatever the need's words. */
  assert.equal(castVariantMatches(drawn([{ needs: "a drawn version of the lead", why: "the library holds her only as a photograph" }]), [bandwidth]).length, 1);
  /* A form the medium carries is cast, never drawn again. */
  assert.deepEqual(castVariantMatches(drawn([need]), [{ ...bandwidth, castForm: { ...woman, embodiment: "drawn" } }]), []);
  /* A photographic look carries her as she is. */
  assert.deepEqual(castVariantMatches({ medium: { family: "photographic", phrase: "digital sensor recording" }, cast: [need] }, [bandwidth]), []);
  /* Already cast by the look: nothing to draw. */
  assert.deepEqual(castVariantMatches(drawn([{ characterId: "bw-1", form: "a woman", why: "x" }, need]), [bandwidth]), []);
  /* No recorded form: nothing is guessed. */
  assert.deepEqual(castVariantMatches(drawn([need]), [{ ...bandwidth, castForm: null }]), []);
  /* Two needs, two such characters, neither named: nothing is guessed. */
  const zero = { name: "Zero", libraryId: "z-1", castForm: { embodiment: "human", form: "a man", pronoun: "he" } };
  assert.deepEqual(castVariantMatches(drawn([{ needs: "a drawn lead", why: "x" }, { needs: "a drawn rival", why: "y" }]), [bandwidth, zero]), []);
  /* Each named: each matched to its own need. */
  const named = castVariantMatches(drawn([{ needs: "drawn Zero", why: "x" }, { needs: "a drawn woman", why: "Bandwidth is photographed" }]), [bandwidth, zero]);
  assert.deepEqual(named.map((row) => [row.needIndex, row.row.libraryId]), [[0, "z-1"], [1, "bw-1"]]);
});

test("the three candidates' words name the medium and where she looks, nothing her pictures already show, and no camera equipment", () => {
  const poses = castVariantPoses({ medium: "Cel Animation, Glow Cel, Limited Palette", treatment: castVariantTreatment("clean linework over luminous fill, cyan-violet split, particle weather"), form: woman });
  assert.equal(poses.length, 3);
  assert.equal(poses[0].instruction, "Redraw the woman as Cel Animation, Glow Cel, Limited Palette, clean linework over luminous fill. Keep her face, hair and build. She stands facing forward, her whole figure in view from head to feet, arms relaxed at her sides. The background is plain and even.");
  assert.equal(poses[0].motion, "She turns her head toward the light and takes a slow breath.");
  assert.deepEqual(poses.map((pose) => pose.label), ["Facing you", "Looking aside", "Looking up"]);
  for (const pose of poses) {
    const words = `${pose.instruction} ${pose.motion}`;
    assert.doesNotMatch(words, /\b(?:tripod|dolly|crane|gimbal|camera|lens|paper|canvas|figure of|silhouette|reflection|Image \d|picture)\b/i, words);
    assert.doesNotMatch(words, /\b(?:curl|hoop|dress|sandal|skin|olive|black hair|eyelet)\b/i, "nothing her pictures already show is described");
    assert.match(pose.instruction, /whole figure in view from head to feet/);
    assert.doesNotMatch(pose.instruction, /\bto (?:her|his|their) (?:left|right)\b/, "a named side came back mirrored; no side is named");
  }
  /* The particle weather of the look's world is not drawn into her reference: only the capture's first phrase. */
  assert.doesNotMatch(poses.map((pose) => pose.instruction).join(" "), /particle|cyan/);
  const them = castVariantPoses({ medium: "Gouache Painting", form: { embodiment: "human", form: "a courier", pronoun: "they" } });
  assert.match(them[0].instruction, /^Redraw the courier as Gouache Painting\. Keep their face, hair and build\. They stand facing forward/);
  assert.match(them[1].instruction, /so they look off to one side, their body still facing forward/);
  assert.equal(them[2].motion, "They lower their gaze to look straight ahead and smile.");
});

test("the variant is the source's name in the medium's own cast form, drawn from her whole figure first", () => {
  assert.equal(castVariantName("Bandwidth", "drawn"), "Bandwidth (drawn)");
  assert.equal(castVariantName("x".repeat(80), "painted").length, 60);
  assert.equal(castVariantEmbodiment("drawn"), "drawn");
  assert.equal(castVariantEmbodiment("painted"), "drawn");
  assert.equal(castVariantEmbodiment("abstract"), "light-being");
  const offers = [{ view: "headshot", authority: "identity-source" }, { view: "side", authority: "upload" }, { view: "body", authority: "upload" }];
  assert.equal(castVariantSourceOffer(offers).view, "body");
  assert.equal(castVariantSourceOffer(offers.slice(0, 2)).view, "headshot");
  assert.equal(castVariantSourceOffer([{ view: "side", authority: "upload" }]), null);
  assert.equal(castVariantTreatment(null), null);
});
