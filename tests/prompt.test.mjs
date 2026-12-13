import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { composeShotPrompt, stripReferenceFraming, stripScreenGraphics } from "@/lib/projects/prompt";
import { mkAsset, mkProject, mkShot, ref } from "./helpers.mjs";

const LOC = { description: "neon city street", image: ref(), locationId: "loc-1" };
const LOOK = {
  locationId: "loc-1",
  lookId: "lk-1",
  label: "Golden hour",
  description: "warm low golden-hour sunlight, long soft shadows",
  image: null,
};

test("stripReferenceFraming removes studio-portrait framing, keeps identity", () => {
  const desc =
    "A slim woman with long black curly hair, wearing a black satin slip dress and an oversized black blazer, standing against a white background, looking directly at the camera with a cool and composed expression.";
  const out = stripReferenceFraming(desc);
  // Identity + wardrobe + demeanour survive.
  assert.match(out, /long black curly hair/);
  assert.match(out, /black satin slip dress/);
  assert.match(out, /cool and composed expression/);
  // The scene-toxic framing is gone.
  assert.doesNotMatch(out, /white background/i);
  assert.doesNotMatch(out, /looking directly at the camera/i);
  assert.doesNotMatch(out, /against a/i);
  // Stacked adjective backdrops are consumed whole (no "plain seamless" leftover).
  const sheet = stripReferenceFraming(
    "full-body character reference, front-facing, plain seamless off-white studio background, neutral relaxed pose, looking at camera",
  );
  assert.doesNotMatch(sheet, /background|backdrop|front-facing|neutral relaxed pose|looking at camera|plain seamless/i);
});

test("stripReferenceFraming leaves real scene language alone", () => {
  const scene = "a rugged man with a grey beard against a stormy sky, gazing into the distance";
  assert.equal(stripReferenceFraming(scene), scene); // "stormy sky" + "into the distance" are not framing
});

test("composeShotPrompt strips the character's reference framing so it weaves into the scene", () => {
  const project = mkProject([], {
    character: {
      description:
        "A slim woman with long black curly hair, standing against a white background, looking directly at the camera",
      image: ref(),
      characterId: "c1",
      promptId: null,
    },
  });
  /* Cast has one owner (#58): the shot names its cast, the project holds the frozen descriptor. */
  const p = composeShotPrompt(project, mkShot({ prompt: "towering ancient redwoods, god-rays through mist", castMemberIds: ["c1"] }));
  assert.match(p, /long black curly hair/); // identity kept
  assert.match(p, /towering ancient redwoods/); // scene kept
  assert.doesNotMatch(p, /white background/i); // studio-panel trigger gone
  assert.doesNotMatch(p, /looking directly at the camera/i);
});

test("palette lock: colorWorld+mood grade every non-blank prompt", () => {
  const project = mkProject([], {
    colorWorld: "deep ocean blues, neon reflections",
    mood: "hypnotic restraint",
  });
  const p = composeShotPrompt(project, mkShot({ prompt: "wet beach lights" }));
  assert.match(p, /Grade: deep ocean blues, neon reflections; hypnotic restraint/);
});

test("a stored lipsync Shot composes exactly what a motion Shot composes", () => {
  // The lip-sync framing branch is DELETED with its lane (AGENTS.md section 10).
  // Its `method` still PARSES so a stored Shot fails closed at admission rather
  // than rendering as something else -- but the composer must no longer treat
  // it as a live method, so the two compose the same bytes.
  const project = mkProject([]);
  const stored = composeShotPrompt(project, mkShot({ prompt: "wet beach lights", method: "lipsync" }));
  const live = composeShotPrompt(project, mkShot({ prompt: "wet beach lights", method: "motion" }));
  assert.equal(stored, live);
  assert.match(stored, /wet beach lights/);
});



test("look only applies to its own scene", () => {
  const project = mkProject([], { location: LOC, sceneLocationLooks: { "1": LOOK } });
  const p = composeShotPrompt(project, mkShot({ sceneNumber: 2 }));
  assert.doesNotMatch(p, /Lighting:/);
});




test("no location → no lighting, and old projects compose unchanged", () => {
  const project = mkProject([], { sceneLocationLooks: { "1": LOOK } });
  const p = composeShotPrompt(project, mkShot({ sceneNumber: 1, prompt: "a shot" }));
  assert.doesNotMatch(p, /Setting:/);
  assert.doesNotMatch(p, /Lighting:/);
  assert.match(p, /a shot/);
});

// ── Canvas board weaving (design assets) ─────────────────────────────────────

const BOARD = [
  mkAsset({ id: "s1", type: "style", description: "grainy 16mm film, teal shadows" }),
  mkAsset({ id: "m1", type: "motif", description: "recurring moth silhouettes" }),
  mkAsset({ id: "p1", type: "prop", description: "cracked gold telephone" }),
  mkAsset({ id: "c1", type: "hologram-pet", description: "hovering chrome drone" }),
];





// ── Storyboard bridge (silent projects never get lip-sync scenes) ─────────────
import { bridgeStoryboardShots } from "@/lib/projects/storyboard";

test("bridge: silent project maps every storyboard scene to motion and never rewrites the words", () => {
  const shots = [
    { label: "Verse", prompt: "she sings. cinematic music video, no text", method: "lipsync" },
    { label: "B-roll", prompt: "rain on glass. cinematic music video, no text", method: "motion" },
  ];
  const bridged = bridgeStoryboardShots(shots, { hasAudio: false, kind: "visual" });
  assert.ok(bridged.every((s) => s.method === "motion"));
  /*
   * The bridge rewrote "cinematic music video" to "cinematic short film" for a
   * visual piece -- the undo for a phrase the parser appended. The parser
   * appends nothing now (#151), so any such phrase is the producer's own and
   * reaches the panel exactly as written.
   */
  assert.deepEqual(bridged.map((s) => s.prompt), shots.map((s) => s.prompt));
  // music project with audio passes through untouched
  const same = bridgeStoryboardShots(shots, { hasAudio: true, kind: "music-video" });
  assert.deepEqual(same, shots);
});

/*
 * The Setting / Lighting / Style / Featuring tests were deleted with #57
 * (2026-08-24), along with the fields they exercised: shot.locationId,
 * project.sceneLocations, project.location, project.designAssets and
 * shot.designAssetIds.
 *
 * They were good tests of a model this product no longer has. A place and a prop
 * are PROMPT WORDS now -- the producer writes them in the Shot's own text, which
 * reaches the model unchanged. There is nothing left for the composer to splice
 * in, so there is nothing left to assert about the splicing.
 *
 * What they proved is worth carrying forward as a warning rather than a test:
 * "asset-less projects compose BYTE-IDENTICAL prompts to pre-feature ones" was
 * the guard that made every one of those weaves safe to add. Any FUTURE composer
 * addition should ship with the same assertion, because the failure it caught --
 * a project with no assets silently getting different text than it used to -- is
 * invisible in a diff and obvious in a render.
 */




// ── Screen-graphics guard (cfg≈1 negatives are inert, so strip on the positive) ─
test("stripScreenGraphics: kills the exact color-world that burned a logo + waveform", () => {
  const out = stripScreenGraphics(
    "chrome white logo glow, electric cyan and violet-magenta audio waves, restrained sunrise gold",
  );
  assert.doesNotMatch(out, /logo/i);
  assert.doesNotMatch(out, /wave/i);
  // Surrounding color/mood language survives.
  assert.match(out, /chrome white/);
  assert.match(out, /electric cyan and violet-magenta/);
  assert.match(out, /restrained sunrise gold/);
  // No dangling separators / connectives left behind.
  assert.doesNotMatch(out, /,\s*,|,\s*$|^\s*,|\band\s*,|\band\s*$/);
});

test("stripScreenGraphics: removes visualizer / spectrum bars / on-screen text / watermark / HUD", () => {
  assert.doesNotMatch(stripScreenGraphics("pulsing music visualizer over the band"), /visuali[sz]er/i);
  assert.doesNotMatch(stripScreenGraphics("glowing audio spectrum bars"), /spectrum|bars/i);
  assert.doesNotMatch(stripScreenGraphics("bold on-screen text overlay"), /text|overlay/i);
  assert.doesNotMatch(stripScreenGraphics("subtle watermark bottom right"), /watermark/i);
  assert.doesNotMatch(stripScreenGraphics("neon HUD overlay elements"), /\bhud\b/i);
  assert.doesNotMatch(stripScreenGraphics("scrolling subtitles"), /subtitle/i);
});

test("stripScreenGraphics: legit imagery is NOT touched (only audio/UI-qualified graphics)", () => {
  // Bare "waves", "spectrum", "sign", "logout" must survive.
  assert.equal(stripScreenGraphics("ocean waves crashing on black rocks"), "ocean waves crashing on black rocks");
  assert.equal(stripScreenGraphics("a full color spectrum across the sunset sky"), "a full color spectrum across the sunset sky");
  assert.equal(stripScreenGraphics("a buzzing neon sign over the alley"), "a buzzing neon sign over the alley");
  assert.equal(stripScreenGraphics("prologue title-free biology montage"), "prologue title-free biology montage");
});

test("stripScreenGraphics: clean prose is unchanged and the op is idempotent", () => {
  const clean = "wet neon street at night, shallow depth of field, film grain";
  assert.equal(stripScreenGraphics(clean), clean);
  const dirty = "brand logo, audio waveform, deep teal";
  assert.equal(stripScreenGraphics(stripScreenGraphics(dirty)), stripScreenGraphics(dirty));
  assert.equal(stripScreenGraphics(dirty), "deep teal");
});

test("composeShotPrompt: a graphics-y color world never reaches the composed positive", () => {
  const project = mkProject([], {
    colorWorld: "chrome white logo glow, electric cyan audio waves",
    mood: "hypnotic",
  });
  const p = composeShotPrompt(project, mkShot({ prompt: "wet beach at dusk" }));
  assert.doesNotMatch(p, /logo|wave/i);
  assert.match(p, /Grade: chrome white, electric cyan; hypnotic/);
});

// ── Screen-graphics guard on CHARACTER reference prompts (cfg≈1 negatives inert).
//    A user-typed "band-logo hoodie" must not burn a logo into the reference sheet.
import { viewPrompt, groundedViewPrompt } from "@/lib/projects/character-config";

test("viewPrompt / groundedViewPrompt strip graphic terms from the positive prompt", () => {
  const desc = "woman in a band-logo hoodie with text on the sleeve";
  const NEG = /,?\s*no text, no watermark, no logo/i; // the intentional tail stays
  const front = viewPrompt(desc, "front").replace(NEG, "");
  assert.doesNotMatch(front, /logo|\btext\b/i);
  assert.match(front, /front view/);
  const grounded = groundedViewPrompt(desc, "side").replace(NEG, "");
  assert.doesNotMatch(grounded, /logo|\btext\b/i);
  assert.match(grounded, /exact same person from the reference image/);
});
