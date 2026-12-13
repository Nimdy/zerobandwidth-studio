import { test } from "node:test";
import assert from "node:assert/strict";
import {
  approvedBoardShape,
  CASTING,
  DECDCC9D_CONTRACT,
  E20174A7_CONTRACT,
  ONE_POINT_ROAD,
  REVISION_1,
  STAND_IN_PLACES,
  STAND_IN_WARDROBE,
} from "./fixtures/board-lint-fixtures.mjs";

/**
 * THE FIRST-SLICE BOARD CHECKS (design §8.1, "First slice"): every rule fires on
 * the failure it was drawn from, and stays silent on the fix that replaced it.
 *
 * RECALL AND PRECISION TOGETHER. A rule that only has a firing fixture is
 * satisfied by a rule that fires on everything; each fixture below is paired
 * with the words that fixed it (the approved board's own revisions, where the
 * design names them) and those must stay silent. The approved board's SHAPE
 * must raise no BLOCK but its one labelled defect (P2 on panel index 2).
 *
 * Break-tested by deleting each rule from `lintStoryboardBoard`'s list and by
 * narrowing each vocabulary: every deletion turns at least one test here red.
 */

const lint = await import("@/lib/projects/board-lint");
const approval = await import("@/lib/projects/board-approval");
const { sha256Hex } = await import("@/lib/comfy/template-parity");

let nextId = 0;
function panel(spec = {}) {
  const order = spec.order ?? nextId;
  nextId += 1;
  return {
    id: spec.id ?? `p${order}`,
    order,
    sceneNumber: 1,
    beat: "",
    sketchPrompt: "An empty platform under a single lamp",
    seed: 1,
    camera: "static",
    subjectArrows: [],
    ...spec,
  };
}

function board(panels, extra = {}) {
  nextId = 0;
  return { panels: panels.map((spec, index) => panel({ order: index, ...spec })), casting: CASTING, ...extra };
}

function run(boardValue, extra = {}) {
  return lint.lintStoryboardBoard({ board: boardValue, songDurationSeconds: null, fps: 24, ...extra });
}

const codes = (findings) => findings.map((f) => f.code);
const byCode = (findings, code) => findings.filter((f) => f.code === code);

/** A planned (Director) panel: its plan hashes its own words, so it is not hand-edited. */
function planned(spec, plan = {}) {
  const sketchPrompt = spec.sketchPrompt ?? "A still room";
  return {
    ...spec,
    sketchPrompt,
    plan: {
      artifactId: "plan-1", slot: 0, placeId: null, facetId: null, presence: { kind: "none" },
      composerVersion: "test", timing: "bars", composedSha256: sha256Hex(sketchPrompt), ...plan,
    },
  };
}

/* ------------------------------------------------------------------------ *
 * S: the rejected film's contract.
 * ------------------------------------------------------------------------ */

test("e20174a7's contract raises S1, S3, S4, S7 and S11, each on the field that wrote it", () => {
  const findings = run(board([{}, {}], { styleContract: E20174A7_CONTRACT }));
  const on = (code) => byCode(findings, code).map((f) => f.segment);
  assert.deepEqual(on("S1"), ["contract.staging"], "Zero is named in the staging");
  assert.equal(byCode(findings, "S1")[0].severity, "block");
  assert.deepEqual(on("S3"), ["contract.staging"], "'Where a person stands'");
  assert.match(byCode(findings, "S3")[0].match, /Where a person/);
  assert.deepEqual(on("S4"), ["contract.staging"], "'filling the picture', 'distance changes'");
  assert.deepEqual(on("S11"), ["contract.staging"], "the jacket and shirt");
  assert.deepEqual(on("S7"), ["contract.filmLook"], "'blooming'");
  assert.deepEqual(on("S5"), ["contract.world"], "night and first light at piece scope");
});

test("an artist board is advised on S3-S11; a Director board is refused on them", () => {
  const artist = run(board([{}, {}], { styleContract: E20174A7_CONTRACT }));
  assert.deepEqual([...new Set(artist.filter((f) => /^S(3|4|5|7|11)$/.test(f.code)).map((f) => f.severity))], ["gate"]);
  const director = run(board([planned({}), planned({})], { styleContract: E20174A7_CONTRACT }));
  assert.deepEqual([...new Set(director.filter((f) => /^S(3|4|5|7|11)$/.test(f.code)).map((f) => f.severity))], ["block"]);
});

test("the approved contract stays silent on S1, S3, S4, S7 and S11 -- 'widescreen framing' is not a shot size", () => {
  const findings = run(board([{}, {}], { styleContract: DECDCC9D_CONTRACT }));
  for (const code of ["S1", "S3", "S4", "S5", "S7", "S11"]) assert.deepEqual(byCode(findings, code), [], code);
});

test("S12 fires on the approved staging and light, which compose a subject into figureless panels", () => {
  const findings = run(board([{ castExcluded: true }, {}], { styleContract: DECDCC9D_CONTRACT }));
  const s12 = byCode(findings, "S12");
  assert.deepEqual(s12.map((f) => f.segment), ["contract.staging", "contract.light"]);
  assert.equal(s12[0].severity, "report", "advice on an artist board");
  assert.match(s12[0].message, /1 with nobody in them/);
});

test("S1 reads a scene setting as well as the contract", () => {
  const findings = run(board([{ sceneNumber: 1 }, { sceneNumber: 2 }], { sceneSetting: { 2: "Zero's flat above the laundrette" } }));
  const s1 = byCode(findings, "S1");
  assert.deepEqual(s1.map((f) => [f.scope.id, f.segment]), [["scene.2", "scene.setting"]]);
});

test("S6 names a piece-scope hue that some palette does not carry; a grade word shared by all stays silent", () => {
  const groups = { paletteGroups: [{ id: "night", names: ["purple", "cyan"] }, { id: "white", names: ["white", "warm gold"] }] };
  const fires = run(board([{}], { styleContract: { ...DECDCC9D_CONTRACT } }), { design: groups });
  const s6 = byCode(fires, "S6");
  assert.equal(s6.length, 1);
  assert.equal(s6[0].segment, "contract.filmLook");
  assert.match(s6[0].message, /"white"/);
  const silent = run(board([{}], { styleContract: { ...DECDCC9D_CONTRACT, filmLook: "Deep cool shadows, high contrast" } }), { design: groups });
  assert.deepEqual(byCode(silent, "S6"), []);
});

test("a sunrise hue at piece scope over night panels raises S6 and S5 on a hand board", () => {
  const night = "A road at night between palms, purple and cyan neon low on the asphalt";
  const findings = run(board([{ sketchPrompt: night }, { sketchPrompt: `${night}, a second view` }], {
    styleContract: { ...DECDCC9D_CONTRACT, filmLook: "Apricot and amber sunrise glow along the horizon" },
  }));
  assert.equal(byCode(findings, "S6")[0]?.segment, "contract.filmLook");
  assert.match(byCode(findings, "S6")[0].observed, /amber/);
  /* Four Seasons take 3, 2026-11-20: S6 says what acknowledging it does to the SKETCHES. Its green autumn stills were the
     finish's colour list (§8cx), which never passes through these fields, so the message does not claim them. */
  assert.match(byCode(findings, "S6")[0].message, /sketch(es)? (is|are) drawn in .*amber.* instead of (its|their) own colours\. /);
  assert.doesNotMatch(byCode(findings, "S6")[0].message, /canopy|still/);
  const s5 = byCode(findings, "S5");
  assert.equal(s5[0]?.segment, "contract.filmLook");
  assert.match(s5[0].message, /night/, "the panels it reaches are set at night");
});

/* ------------------------------------------------------------------------ *
 * The approved board's shape: precision.
 * ------------------------------------------------------------------------ */

test("the approved board's shape raises no BLOCK but its labelled defect: P2 on panel index 2", () => {
  const findings = lint.lintStoryboardBoard({ board: approvedBoardShape(), songDurationSeconds: 214.75, fps: 24, nobody: false });
  const blocks = findings.filter((f) => f.severity === "block");
  assert.deepEqual(blocks.map((f) => [f.code, f.scope.id]), [["P2", "d2"]]);
  assert.equal(byCode(findings, "T3").length, 0, "214.755 s is within half a frame of 214.75 s");
  assert.equal(byCode(findings, "T3b")[0]?.observed, "214 s", "the build's quarter-second holds");
  assert.equal(byCode(findings, "P1").length, 0, "panel 2's words name someone, so its size clause invents nobody");
  assert.deepEqual(byCode(findings, "S6").map((f) => [f.segment, f.severity]), [["contract.filmLook", "gate"]],
    "the design predicts S6 on 'purple and cyan' against the white and dawn palettes");
  const named = approvedBoardShape().panels.filter((p) => /\bZero\b/.test(p.sketchPrompt)).length;
  assert.equal(byCode(findings, "W22").length, named, "every named panel, as a report");
  assert.ok(byCode(findings, "W22").every((f) => f.severity === "report"));
});

/* ------------------------------------------------------------------------ *
 * W: words that get drawn.
 * ------------------------------------------------------------------------ */

test("W1: a sign and price signs are lettering; the revision without them is silent", () => {
  const findings = run(board([{ sketchPrompt: REVISION_1.sign }, { sketchPrompt: REVISION_1.prices }, { sketchPrompt: REVISION_1.signFixed }]));
  assert.deepEqual(byCode(findings, "W1").map((f) => [f.scope.id, f.match]), [["p0", "sign"], ["p1", "price signs"]]);
  const allowed = run(board([{ sketchPrompt: REVISION_1.sign }]), { design: { pieceRules: { allowLettering: true } } });
  assert.deepEqual(byCode(allowed, "W1"), [], "a piece that allows lettering");
});

test("W2: 'a warm amber key on his face' is a key; the revision and 'keyframe' are not", () => {
  const findings = run(board([{ sketchPrompt: REVISION_1.key }, { sketchPrompt: REVISION_1.keyFixed }, { sketchPrompt: "The keyframe of a door with its keyhole" }]));
  assert.deepEqual(byCode(findings, "W2").map((f) => [f.scope.id, f.match]), [["p0", "key"]]);
});

test("W2 composes the owners: the camera-equipment advisory and the contract's camera advisory", () => {
  const findings = run(board([{ sketchPrompt: "A tripod stands in the empty signal room" }], {
    styleContract: { ...DECDCC9D_CONTRACT, staging: "The camera tracks slowly along the platform" },
  }));
  const w2 = byCode(findings, "W2");
  assert.ok(w2.some((f) => f.scope.id === "p0" && /tripod/.test(f.match)), "prompt-advisories camera-equipment");
  assert.ok(w2.some((f) => f.segment === "contract.staging" && /camera/.test(f.match)), "storyboardStyleContractAdvisories camera-in-contract");
  const grade = w2.find((f) => f.segment === "contract.light");
  assert.equal(grade?.severity, "report", "'Low key' is a grade term: reported only");
});

test("W5: ribbons that arc above him are a halo; the revision behind him is silent; forbidden imagery blocks", () => {
  const findings = run(board([{ sketchPrompt: REVISION_1.halo }, { sketchPrompt: REVISION_1.haloFixed }, { sketchPrompt: "Ribbons of light arc high over the empty road" }]));
  assert.deepEqual(byCode(findings, "W5").map((f) => f.scope.id), ["p0"]);
  const forbidden = run(board([{ sketchPrompt: REVISION_1.halo }]), { design: { pieceRules: { imageryForbidden: ["religious imagery"] } } });
  assert.equal(byCode(forbidden, "W5")[0].severity, "block");
});

test("W6: a reflection of a person, or of a named cast member, is a second figure; a reflection of palms is not", () => {
  const findings = run(board([
    { sketchPrompt: "The upside-down reflection of the man in the standing water" },
    { sketchPrompt: "The water holds the reflection of Zero under the lamps" },
    { sketchPrompt: "The asphalt holds the reflection of the palms and the neon" },
  ]));
  assert.deepEqual(byCode(findings, "W6").map((f) => f.scope.id), ["p0", "p1"]);
});

test("W9: a hex code is text to a model", () => {
  const findings = run(board([{ sketchPrompt: "A wall painted #ff00aa under a lamp" }, { sketchPrompt: "Panel #3 of the sequence" }]));
  assert.deepEqual(byCode(findings, "W9").map((f) => [f.scope.id, f.match]), [["p0", "#ff00aa"]]);
});

test("W22: 'Zero is a man...' in a sketch segment names the cast; lower-case 'zero' and unlisted names do not", () => {
  const findings = run(board([{ sketchPrompt: `A man stands at the rail. ${STAND_IN_WARDROBE}` }, { sketchPrompt: "zero visibility fog over Bandwidth Street" }]));
  assert.deepEqual(byCode(findings, "W22").map((f) => [f.scope.id, f.match, f.segment]), [["p0", "Zero", "panel.words"]]);
  const library = run(board([{ sketchPrompt: "zero visibility fog over Bandwidth Street" }]), { libraryNames: ["Bandwidth"] });
  assert.deepEqual(byCode(library, "W22").map((f) => f.match), ["Bandwidth"], "a library name, passed by the server");
});

/* ------------------------------------------------------------------------ *
 * P: presence and panel structure.
 * ------------------------------------------------------------------------ */

test("P1: an empty panel whose size clause composes a figure; the artist's own anonymous figure is theirs", () => {
  const findings = run(board([
    { castExcluded: true, shotSize: "wide", sketchPrompt: "A long empty road under stars" },
    { castExcluded: true, shotSize: "detail", sketchPrompt: "Rain on a bus shelter" },
    { castExcluded: true, shotSize: "wide", sketchPrompt: "A stranger waits far down the road, a man in a long coat" },
    { castExcluded: true, sketchPrompt: "A long empty road under stars" },
  ]));
  const p1 = byCode(findings, "P1");
  assert.deepEqual(p1.map((f) => [f.scope.id, f.segment]), [["p0", "picture.shotSize"], ["p1", "picture.shotSize"]]);
  assert.match(p1[1].match, /The hands and the equipment/);
  assert.equal(p1[0].severity, "block");
  const nobody = run(board([{ castExcluded: true, shotSize: "wide", sketchPrompt: "A long empty road" }]), { nobody: true });
  assert.deepEqual(byCode(nobody, "P1"), [], "a piece with nobody in it composes the place clause instead");
});

test("P1 on a Director board: a panel planned with nobody whose words describe someone", () => {
  const findings = run(board([planned({ sketchPrompt: "A woman waits at the kiosk" }, { presence: { kind: "none" } })]));
  assert.deepEqual(byCode(findings, "P1").map((f) => [f.segment, f.observed]), [["panel.words", "woman"]]);
});

test("P2 also catches a cast member's wardrobe on an empty panel", () => {
  const wardrobe = "He wears a dark coat, closed.";
  const findings = run(board([{ castExcluded: true, sketchPrompt: `A coat on a hook. ${wardrobe}` }]), {
    design: { people: [{ characterId: "char-zero", wardrobe: { text: { upper: wardrobe }, origin: "artist" } }] },
  });
  assert.deepEqual(byCode(findings, "P2").map((f) => f.observed), ["wardrobe"]);
});

test("P3: frontal words against a declared turn, and a placement contradicted; the fixed words are silent", () => {
  const plan = { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, head: "profile-right", placement: "left" };
  const findings = run(board([
    planned({ sketchPrompt: REVISION_1.frontal }, plan),
    planned({ sketchPrompt: REVISION_1.frontalFixed }, plan),
    planned({ sketchPrompt: "A close-up of the man, placed at the right third of the frame" }, { ...plan, head: null }),
  ]));
  const p3 = byCode(findings, "P3");
  assert.deepEqual(p3.map((f) => f.scope.id), ["p0", "p2"]);
  assert.match(p3[0].observed, /from the front/);
  assert.match(p3[1].observed, /"placed at the right" against a left placement/);
  assert.equal(p3[0].severity, "gate");
});

test("P3 on an artist board is declared-only: an undeclared frontal panel says nothing", () => {
  const findings = run(board([
    { sketchPrompt: REVISION_1.frontal, subjectPosture: "profile" },
    { sketchPrompt: REVISION_1.frontal },
  ]));
  assert.deepEqual(byCode(findings, "P3").map((f) => [f.scope.id, f.severity]), [["p0", "report"]]);
});

test("a hand-edited planned panel drops its structured claims (R7): P3 goes quiet, the text rules stay", () => {
  const plan = { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, head: "profile-right" };
  const edited = { ...planned({ sketchPrompt: REVISION_1.frontal }, plan) };
  edited.plan = { ...edited.plan, composedSha256: sha256Hex("what the composer wrote before the artist typed over it") };
  const project = { id: "p", width: 1920, height: 1080, fps: 24, song: null, kind: "music-video", castPolicy: "single", shots: [], storyboardBoard: board([edited]) };
  const findings = approval.storyboardBoardFindings(project);
  assert.deepEqual(byCode(findings, "P3"), [], "the plan no longer describes these words");
  assert.equal(byCode(findings, "W22").length, 1, "the name is still in them");
  const fresh = { ...project, storyboardBoard: board([planned({ sketchPrompt: REVISION_1.frontal }, plan)]) };
  assert.equal(byCode(approval.storyboardBoardFindings(fresh), "P3").length, 1, "unedited, the claim is checked");
});

test("P5: a gaze aimed off the place's furniture, or sent past the lens", () => {
  const place = { id: "road", paragraph: ONE_POINT_ROAD, furniture: ["the palms", "the neon"], timeOfDay: "night" };
  const cast = { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, placeId: "road" };
  const findings = run(board([
    planned({ sketchPrompt: REVISION_1.frontal }, { ...cast, gazeTarget: "the palms" }),
    planned({ sketchPrompt: "The man looks up at the palms" }, { ...cast, gazeTarget: "the moon" }),
    planned({ sketchPrompt: REVISION_1.frontalFixed }, { ...cast, gazeTarget: "the palms" }),
  ]), { design: { places: [place] } });
  const p5 = byCode(findings, "P5");
  assert.deepEqual(p5.map((f) => f.scope.id), ["p0", "p1"]);
  assert.match(p5[0].observed, /past the lens/);
  assert.match(p5[1].observed, /"the moon" is not in/);
  /* A light of the place is in it: the shot writer is offered its lights as targets (2026-09-25). */
  const lit = { ...place, practicalLights: ["A single high window"] };
  const atTheWindow = run(board([planned({ sketchPrompt: REVISION_1.frontalFixed }, { ...cast, gazeTarget: "A single high window" })]), { design: { places: [lit] } });
  assert.deepEqual(byCode(atTheWindow, "P5"), []);
  const unlit = run(board([planned({ sketchPrompt: REVISION_1.frontalFixed }, { ...cast, gazeTarget: "A single high window" })]), { design: { places: [place] } });
  assert.equal(byCode(unlit, "P5").length, 1, "a light the place does not have is still refused");
});

test("P15: unconfirmed wardrobe composed into a Director panel blocks; none confirmed is reported; the artist's own is silent", () => {
  const wardrobe = "He wears a grey anorak.";
  const cast = { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" } };
  const people = (origin) => ({ people: [{ characterId: "char-zero", wardrobe: { text: { upper: wardrobe }, origin } }] });
  const proposed = run(board([planned({ sketchPrompt: `The man at the rail. ${wardrobe}` }, cast)]), { design: people("brain-proposal") });
  assert.deepEqual(byCode(proposed, "P15").map((f) => f.severity), ["block"]);
  const none = run(board([planned({ sketchPrompt: "The man at the rail." }, cast)]), { design: { people: [{ characterId: "char-zero", wardrobe: null }] } });
  assert.deepEqual(byCode(none, "P15").map((f) => [f.severity, f.observed]), [["report", "no confirmed wardrobe"]]);
  const artist = run(board([planned({ sketchPrompt: `The man at the rail. ${wardrobe}` }, cast)]), { design: people("artist") });
  assert.deepEqual(byCode(artist, "P15"), []);
});

test("P16: panel words that name another hour or a colour outside the place's palette", () => {
  const place = { id: "road", paragraph: ONE_POINT_ROAD, timeOfDay: "night", paletteGroupId: "night" };
  const design = { places: [place], paletteGroups: [{ id: "night", names: ["purple", "cyan"] }] };
  const findings = run(board([
    planned({ sketchPrompt: `The road at sunrise. ${ONE_POINT_ROAD}` }, { placeId: "road" }),
    planned({ sketchPrompt: `An amber glow on the road. ${ONE_POINT_ROAD}` }, { placeId: "road" }),
    planned({ sketchPrompt: `Purple light pools on the road. ${ONE_POINT_ROAD}` }, { placeId: "road" }),
  ]), { design });
  assert.deepEqual(byCode(findings, "P16").map((f) => f.scope.id), ["p0", "p1"], "the place's own paragraph is not the panel's words");
});

/* ------------------------------------------------------------------------ *
 * T: timing and structure.
 * ------------------------------------------------------------------------ */

test("T5 refuses a hold no take can render, at either end", () => {
  const findings = run(board([{ holdSeconds: 0.5 }, { holdSeconds: 16.04 }, { holdSeconds: 20 }]));
  assert.deepEqual(byCode(findings, "T5").map((f) => [f.scope.id, f.severity]), [["p0", "block"], ["p2", "block"]]);
});

test("T2 and T4 hold a Director board's sections to their plan; a hand board has no plan to hold", () => {
  const sections = [{ sceneNumber: 1, panelCount: 2, seconds: 8 }, { sceneNumber: 2, panelCount: 1, seconds: 4 }];
  const findings = run(board([
    planned({ sceneNumber: 1, holdSeconds: 4 }), planned({ sceneNumber: 1, holdSeconds: 3 }),
    planned({ sceneNumber: 2, holdSeconds: 2 }, { bridgesBoundary: false }), planned({ sceneNumber: 2, holdSeconds: 2 }),
  ]), { sections });
  assert.deepEqual(byCode(findings, "T2").map((f) => f.scope.id), ["scene.2"], "scene 2 planned one panel and has two");
  assert.deepEqual(byCode(findings, "T4").map((f) => [f.scope.id, f.observed]), [["scene.1", "7 s"]]);
  const bridged = run(board([
    planned({ sceneNumber: 1, holdSeconds: 4 }), planned({ sceneNumber: 1, holdSeconds: 3 }, { bridgesBoundary: true }),
  ]), { sections: [sections[0]] });
  assert.deepEqual(byCode(bridged, "T4"), [], "a panel that bridges the boundary on purpose");
  const hand = run(board([{ sceneNumber: 1, holdSeconds: 4 }]), { sections });
  assert.deepEqual([...byCode(hand, "T2"), ...byCode(hand, "T4")], []);
});

test("a new structural BLOCK refuses a legacy approval's build; a text BLOCK does not", () => {
  const legacy = { storyboardBoard: { approvedAt: "2026-09-20T00:00:00.000Z" } };
  const refusals = approval.storyboardBuildRefusals(
    [{ code: "T5", severity: "block", scope: { kind: "panel", id: "p" } }, { code: "S1", severity: "block", scope: { kind: "contract", id: "contract.staging" } }],
    legacy,
  );
  assert.deepEqual(refusals.map((f) => f.code), ["T5"]);
});

/* ------------------------------------------------------------------------ *
 * V: the board as a whole.
 * ------------------------------------------------------------------------ */

test("V2: three panels in a row with the same size, side, head and place", () => {
  const same = { shotSize: "medium", subjectPlacement: "left", subjectPosture: "profile" };
  const words = (n) => `Shot ${n} of the man by the wall. ${ONE_POINT_ROAD}`;
  const findings = run(board([
    { ...same, sketchPrompt: words(1) }, { ...same, sketchPrompt: words(2) }, { ...same, sketchPrompt: words(3) },
    { shotSize: "wide", sketchPrompt: words(4) },
  ]));
  assert.deepEqual(byCode(findings, "V2").map((f) => f.scope.id), ["p0"]);
  const broken = run(board([
    { ...same, sketchPrompt: words(1) }, { shotSize: "wide", sketchPrompt: words(2) }, { ...same, sketchPrompt: words(3) },
  ]));
  assert.deepEqual(byCode(broken, "V2"), []);
});

test("V2 counts a derived landing as its opening's shot: an opening and two landings are one shot, three plain alike panels still a run", () => {
  const same = { shotSize: "medium", subjectPlacement: "left", subjectPosture: "profile" };
  const landing = { change: "A white light now burns inside the clay.", keeps: ["the wheel", "the shelves"] };
  const chain = run(board([
    planned({ ...same, sketchPrompt: "The man by the wheel." }, { slot: 0 }),
    planned({ ...same, sketchPrompt: "A white light now burns inside the clay." }, { slot: 1, landing }),
    planned({ ...same, sketchPrompt: "A column of light now rises out of the clay." }, { slot: 2, landing: { ...landing, change: "A column of light now rises out of the clay." } }),
  ]));
  assert.deepEqual(byCode(chain, "V2"), [], "a set piece of three hops is one shot on purpose (§8bw)");
  const plain = run(board([
    planned({ ...same, sketchPrompt: "The man by the wheel." }, { slot: 0 }),
    planned({ ...same, sketchPrompt: "The man by the shelves." }, { slot: 1 }),
    planned({ ...same, sketchPrompt: "The man by the window." }, { slot: 2 }),
  ]));
  assert.deepEqual(byCode(plain, "V2").map((f) => f.scope.id), ["p0"], "three alike panels that are not landings are still a run");
});

test("V3: two panels whose own words are near duplicates", () => {
  const findings = run(board([
    { sketchPrompt: "Small cyan lights stream along the wet road surface at speed, sparks of gold flying off them" },
    { sketchPrompt: "Small cyan lights stream along the wet road surface at speed, sparks of gold flying off" },
    { sketchPrompt: "A wide view of the ocean at sunrise, small waves rolling onto pale sand" },
  ]));
  assert.deepEqual(byCode(findings, "V3").map((f) => [f.scope.id, f.observed.split(",")[0]]), [["p1", "panel 1"]]);
});

test("V5: the one-point road on 14 of 51 panels drags; on the approved board's 12 of 51 it does not", () => {
  const panels = (roads) => Array.from({ length: 51 }, (_, index) => ({
    sketchPrompt: index % 3 === 0 && index / 3 < roads
      ? `View ${index} along the road. ${ONE_POINT_ROAD}`
      : `View ${index} of something else entirely, number ${index}`,
  }));
  const dragging = run(board(panels(14)));
  const v5 = byCode(dragging, "V5");
  assert.equal(v5.length, 1);
  assert.match(v5[0].observed, /^14\/51$/);
  assert.equal(v5[0].severity, "report", "variety is reported unless the piece marks it hard");
  assert.deepEqual(byCode(run(board(panels(12))), "V5"), [], "24% is inside the 25% line");
  const hard = run(board(panels(14).map((p) => planned(p))), { design: { pieceRules: { hard: ["V5"] } } });
  assert.equal(byCode(hard, "V5")[0].severity, "gate", "a hard piece rule gates a Director board");
});

test("V9: one posing fix applied to most cast panels is one composition", () => {
  const pose = { shotSize: "medium", subjectPlacement: "left", subjectPosture: "profile" };
  const findings = run(board([
    { ...pose, sketchPrompt: "The man by the rail" }, { shotSize: "wide", sketchPrompt: "An empty road", castExcluded: true },
    { ...pose, sketchPrompt: "The man at the kiosk" }, { ...pose, sketchPrompt: "The man in the doorway" },
    { shotSize: "close", sketchPrompt: "The man's hands" }, { ...pose, sketchPrompt: "The man on the steps" },
  ]));
  const v9 = byCode(findings, "V9");
  assert.equal(v9.length, 1);
  assert.equal(v9[0].observed, "4/5");
  const cast = { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" } };
  const posed = { ...cast, head: "profile-right", placement: "left" };
  const confirmed = run(board([
    planned({ shotSize: "medium", sketchPrompt: "The man by the rail" }, posed),
    planned({ shotSize: "medium", sketchPrompt: "The man at the kiosk" }, posed),
    planned({ shotSize: "medium", sketchPrompt: "The man in the doorway" }, posed),
    planned({ shotSize: "wide", sketchPrompt: "The man far off" }, cast),
  ]), { design: { pieceRules: { compositionClusterMaxShare: 0.5 } } });
  assert.equal(byCode(confirmed, "V9")[0].severity, "gate", "a confirmed Piece Law share gates a Director board");
});

/* ------------------------------------------------------------------------ *
 * The engine.
 * ------------------------------------------------------------------------ */

test("each finding names its rule's layer and where its failure was measured", () => {
  const findings = run(board([{ sketchPrompt: REVISION_1.key, holdSeconds: 20 }], { styleContract: E20174A7_CONTRACT }));
  for (const finding of findings) {
    assert.ok(["L0", "L1", "L2"].includes(finding.layer), finding.code);
    assert.ok(finding.measuredRef.length > 10, finding.code);
  }
  assert.equal(byCode(findings, "T5")[0].layer, "L0");
  assert.equal(byCode(findings, "W2")[0].layer, "L1");
});

test("the order is stable: structure, then shared text, then panels in board order, then the whole board", () => {
  const findings = run(board([
    { sketchPrompt: REVISION_1.sign, holdSeconds: 20 }, { sketchPrompt: REVISION_1.key },
  ], { styleContract: E20174A7_CONTRACT }));
  const first = (code) => codes(findings).indexOf(code);
  assert.ok(first("T5") < first("S1"));
  assert.ok(first("S1") < first("W1"));
  assert.ok(first("W1") < first("W2"), "panel 1's words before panel 2's");
});

test("the mode is the board's: any planned panel makes it a Director board", () => {
  assert.equal(lint.storyboardBoardLintMode(board([{}, {}])), "artist");
  assert.equal(lint.storyboardBoardLintMode(board([{}, planned({})])), "director");
});

test("contract-scope findings carry scope ids no panel id can collide with", () => {
  const findings = run(board([{}], { styleContract: E20174A7_CONTRACT, sceneSetting: { 1: "Zero's flat" } }));
  const scopes = findings.filter((f) => f.scope.kind !== "panel" && f.scope.kind !== "board").map((f) => f.scope.id);
  assert.ok(scopes.length > 0);
  for (const id of scopes) assert.match(id, /^(contract|scene|place)\./);
});

test("the stand-in places are what the recipe's form produces: a recurring paragraph per place", () => {
  /* Guards the precision fixture itself: if the stand-ins stop recurring, V5 and V2 read nothing and the test above proves less. */
  const shape = approvedBoardShape();
  const withNight = shape.panels.filter((p) => p.sketchPrompt.includes(STAND_IN_PLACES.night)).length;
  assert.ok(withNight >= 3, `${withNight} night panels`);
});

/* ------------------------------------------------------------------------ *
 * PRECISION: the near-misses a rule must NOT fire on (review 2026-09-24).
 *
 * Every test above pairs a failure with its fix; these pair each rule's
 * precision guard with the ordinary sentence that guard exists for. Each one
 * was a mutation that survived the suite -- a rule firing on any conditional,
 * a halo with no person, a case-insensitive name -- so each is here to fail
 * when its guard is taken away.
 * ------------------------------------------------------------------------ */

const contractWith = (fields) => ({ ...E20174A7_CONTRACT, world: "", staging: "", light: "", filmLook: "", tags: "", styleTags: "", ...fields });
const onContract = (fields, extra = {}) => run(board([{}, {}], { styleContract: contractWith(fields) }), extra);

test("V5 reads a place the same with and without a wardrobe tail after it (the recipe's real form)", () => {
  /* 14 of 51 on the road, half of them cast (paragraph then wardrobe), half empty (paragraph last). */
  const panels = Array.from({ length: 51 }, (_, index) => {
    if (index % 3 !== 0 || index / 3 >= 14) return { sketchPrompt: `View ${index} of something else entirely, number ${index}` };
    const cast = (index / 3) % 2 === 0;
    return cast
      ? { sketchPrompt: `He walks the road, view ${index}. ${ONE_POINT_ROAD} ${STAND_IN_WARDROBE}` }
      : { sketchPrompt: `View ${index} along the road. ${ONE_POINT_ROAD}`, castExcluded: true };
  });
  const v5 = byCode(run(board(panels)), "V5");
  assert.equal(v5.length, 1, "one place, not an empty-panel copy and a cast-panel copy");
  assert.equal(v5[0].observed, "14/51");
});

test("V5 in a row: six on one place is the approved board's scene 3; seven is a run", () => {
  const panels = (run) => Array.from({ length: 20 }, (_, index) => ({
    sketchPrompt: index < run ? `View ${index} along the road. ${ONE_POINT_ROAD}` : `View ${index} of something else entirely, number ${index}`,
  }));
  assert.deepEqual(byCode(run(board(panels(6))), "V5").filter((f) => /in a row/.test(f.expected)), []);
  assert.equal(byCode(run(board(panels(7))), "V5").filter((f) => /in a row/.test(f.expected)).length, 1);
});

test("V2 treats a place the words do not reveal as any place: e20174a7's runs of six close-ups", () => {
  const close = { shotSize: "close", subjectPlacement: "centred", subjectPosture: "to-camera" };
  const findings = run(board([
    { ...close, sketchPrompt: "Zero stands, hands open, on the stone plain" },
    { ...close, sketchPrompt: "Zero stands, hands open, the wind in his hair" },
    { ...close, sketchPrompt: "Zero stands, hands open, dust rising" },
    { shotSize: "wide", sketchPrompt: "The river between them, wide and slow" },
  ]));
  assert.deepEqual(byCode(findings, "V2").map((f) => f.observed), ["3 consecutive"]);
  const twoPlaces = run(board([
    { ...close, sketchPrompt: `He stands. ${ONE_POINT_ROAD}` },
    { ...close, sketchPrompt: `He stands again. ${ONE_POINT_ROAD}` },
    { ...close, sketchPrompt: `He stands once more. ${ONE_POINT_ROAD}` },
    { ...close, sketchPrompt: `He stands. ${STAND_IN_PLACES.white}` },
    { ...close, sketchPrompt: `He stands again. ${STAND_IN_PLACES.white}` },
  ]));
  assert.deepEqual(byCode(twoPlaces, "V2").map((f) => f.scope.id), ["p0"], "two KNOWN places still break the run");
});

test("S1 and P2 match a name as a proper noun: 'zero light pollution' and 'the dial reads zero' are numbers", () => {
  assert.deepEqual(byCode(onContract({ world: "A town with zero light pollution" }), "S1"), []);
  assert.equal(byCode(onContract({ world: "ZERO walks the town" }), "S1").length, 1, "capitals are still the name");
  const empty = run(board([{ sketchPrompt: "The dial on the wall reads zero", castExcluded: true, shotSize: "close" }]));
  assert.deepEqual(byCode(empty, "P2"), []);
  assert.equal(byCode(empty, "P1").length, 1, "and P1 is not excused by the number: the size clause still draws a figure");
});

test("S3: a comparison, a directive and ordinary distance are not conditions about a person", () => {
  for (const world of [
    "A town where the streets run close to the river",
    "Real tropical places where the dark falls away into the distance",
    "Light pours in as if through a wide window",
    "A dark world where everything is lit from within, shot on grainy film",
    "Every frame should feel humid and warm",
    "Light falls on him as if through a window",
  ]) assert.deepEqual(byCode(onContract({ world }), "S3"), [], world);
  assert.equal(byCode(onContract({ staging: "Where a person stands the ground in front of them is visible" }), "S3").length, 1);
  assert.equal(byCode(onContract({ staging: "When the frame is wide, the sea fills the background" }), "S3").length, 1);
});

test("S4, S11 and W1 exceptions: a body of water, a coat of rust, a sign of dawn are not what the lists mean", () => {
  assert.deepEqual(byCode(onContract({ world: "A full body of water under the moon" }), "S4"), []);
  assert.equal(byCode(onContract({ staging: "Tight framing on faces, framed from the shoulders up" }), "S4").length, 1);
  assert.deepEqual(byCode(onContract({ world: "A coat of rust on every rail, old dressed stone walls, the paint wearing thin" }), "S11"), []);
  const lettering = run(board([{ sketchPrompt: "The first sign of dawn over a screen of palms" }, { sketchPrompt: "A signboard over the storefront" }]));
  assert.deepEqual(byCode(lettering, "W1").map((f) => f.scope.id), ["p1"]);
});

/* Four Seasons take 7, 2026-11-22: the maple bridge's branches "form a thick overhead screen" and were gated as writing. */
test("W1: a screen that branches form is no display; a screen that shows something still is, even beside one", () => {
  const findings = run(board([
    { sketchPrompt: "Branches stretch across the sky, interlacing to form a thick overhead screen." },
    { sketchPrompt: "Reeds formed a screen along the bank." },
    { sketchPrompt: "An overhead screen shows the departures." },
    { sketchPrompt: "Branches form a screen over the platform, where a screen lists the trains." },
  ]));
  assert.deepEqual(byCode(findings, "W1").map((f) => f.scope.id), ["p2", "p3"]);
});

test("W2: a key moment and the key of D minor are not a light; key-lit and a keylight are", () => {
  const findings = run(board([
    { sketchPrompt: "A key moment in the song, played in the key of D minor, a minor key" },
    { sketchPrompt: "His face key-lit in amber" },
    { sketchPrompt: "A warm keylight on his cheek" },
  ]));
  assert.deepEqual(byCode(findings, "W2").map((f) => f.scope.id), ["p1", "p2"]);
});

test("W5: a ring must sit above, around, behind or on the head it rings; a walk in a circle and a ring on a finger are not halos", () => {
  const findings = run(board([
    { sketchPrompt: "He walks in a slow circle around the pool" },
    { sketchPrompt: "Her ring glints as she lifts her hand over the table" },
    { sketchPrompt: "Ribbons of light arc over the empty road toward him far away" },
    { sketchPrompt: "A glowing ring hangs behind his head" },
    { sketchPrompt: "A crown of light rests on his head" },
  ]));
  assert.deepEqual(byCode(findings, "W5").map((f) => f.scope.id), ["p3", "p4"]);
});

test("W6 still catches the copies the narrowing had dropped", () => {
  const findings = run(board([
    { sketchPrompt: "He stands at the lake's edge, mirrored in the still water" },
    { sketchPrompt: "The puddle holds the reflection of them both" },
    { sketchPrompt: "Zero's reflection wavers in the black puddle" },
    { sketchPrompt: "The palms mirrored in the puddle, the reflection of the lamp beside the man" },
  ]));
  assert.deepEqual(byCode(findings, "W6").map((f) => f.scope.id), ["p0", "p1", "p2"]);
});

test("W9: '#100' is a shot number; six digits are a colour", () => {
  assert.deepEqual(byCode(run(board([{ sketchPrompt: "Shot #100 of the forecourt" }])), "W9"), []);
  assert.equal(byCode(run(board([{ sketchPrompt: "The sky a flat #1a2b3c" }])), "W9").length, 1);
});

test("W22 reads a library name in a shared field; an official cast name there is S1's", () => {
  const findings = onContract({ staging: "Moth drifts through every room" }, { libraryNames: ["Moth"] });
  assert.deepEqual(byCode(findings, "W22").map((f) => f.scope.id), ["contract.staging"]);
  const cast = onContract({ staging: "Zero drifts through every room" }, { libraryNames: ["Zero"] });
  assert.deepEqual(byCode(cast, "W22").filter((f) => f.scope.kind === "contract"), []);
  assert.equal(byCode(cast, "S1").length, 1);
});

test("S6 reads hues, not grades: desaturated and pastel are the grade; golden is gold", () => {
  const groups = { paletteGroups: [{ id: "night", names: ["gold", "violet"] }, { id: "white", names: ["warm gold"] }] };
  assert.deepEqual(byCode(onContract({ filmLook: "Desaturated shadows, soft pastel highlights, fine grain" }, { design: groups }), "S6"), []);
  assert.deepEqual(byCode(onContract({ filmLook: "Golden highlights" }, { design: groups }), "S6"), []);
  assert.equal(byCode(onContract({ filmLook: "Violet highlights" }, { design: groups }), "S6").length, 1, "a hue one group lacks still fires");
});

test("P3: 'his back to the camera', 'side-on' and 'lit from the front' are the declared turn; a lamp in the middle is not his placement", () => {
  const cast = (plan, sketchPrompt) => planned({ sketchPrompt }, { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, ...plan });
  const findings = run(board([
    cast({ head: "from-behind" }, "He stands with his back to the camera"),
    cast({ head: "profile-right" }, "He stands side-on to the camera, his profile lit from the front"),
    cast({ placement: "left" }, "He waits at the left third. A lone lamp stands in the middle of the frame"),
    cast({ placement: "left" }, "He stands in the middle of the frame"),
  ]));
  assert.deepEqual(byCode(findings, "P3").map((f) => f.scope.id), ["p3"]);
});

test("P1 on a Director board reads the panel's own words, not its place's paragraph", () => {
  const design = { places: [{ id: "harbour", paragraph: "The place is a harbour, a fishing boat with her nets drying on the rail." }] };
  const words = "The water lies flat under the lamps. The place is a harbour, a fishing boat with her nets drying on the rail.";
  const findings = run(board([planned({ sketchPrompt: words }, { placeId: "harbour" })]), { design });
  assert.deepEqual(byCode(findings, "P1"), []);
  const someone = run(board([planned({ sketchPrompt: `A woman waits on the quay. ${design.places[0].paragraph}` }, { placeId: "harbour" })]), { design });
  assert.equal(byCode(someone, "P1").length, 1);
});

test("P5: a piece that asks for no in-frame gaze does not gate a gaze out of frame", () => {
  const cast = planned({ sketchPrompt: "He looks past the lens" }, { presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" }, gazeTarget: "the pumps" });
  assert.equal(byCode(run(board([cast])), "P5").length, 1);
  assert.deepEqual(byCode(run(board([cast]), { design: { pieceRules: { inFrameGazeShare: 0 } } }), "P5"), []);
});
