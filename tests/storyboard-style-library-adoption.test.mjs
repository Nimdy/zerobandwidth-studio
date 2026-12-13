/**
 * THE STYLE LIBRARY REACHING THE BOARD (#81).
 *
 * Two halves, and the second is the one that was missed for a whole session.
 *
 * The board's style contract gains two FILM-LAYER tag fields, and a producer
 * can fill them from their own style library. The words travel; nothing binds by
 * id, which is what #57 settled.
 *
 * And the ledger that records the choice had to learn a second vocabulary
 * first. `POST .../style-adopted` validated adopted ids through
 * `styleCatalogEntry` alone, so it could only ever record the eight shipped
 * builtins -- the exact sameness #81 exists to remove, sitting inside the one
 * record meant to measure a producer's own taste. "Nothing reads this ledger"
 * was the wrong diagnosis; the writer's vocabulary was the blocker.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "style-adoption-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const C = await import("@/lib/projects/storyboard-style-contract");
const B = await import("@/lib/projects/storyboard-board-types");
const store = await import("@/lib/projects/style-store");
const adoption = await import("@/lib/projects/style-adoption");
/*
 * EVERY dynamic import at the TOP, before the first `test()`.
 *
 * This one sat mid-file, after several registrations, and the file passed alone
 * and failed in the full suite with ENOENT writing into its own sandbox. A
 * top-level `await` after a registration lets the runner start those tests while
 * the module is still evaluating, so the file's `after()` fires -- removing the
 * sandbox -- and the tests registered below it then write into a directory that
 * no longer exists.
 */
const CMP = await import("@/lib/projects/storyboard-style-comparison");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

/** A contract carrying a full style, so every assertion has a token to hunt. */
const STYLED = {
  ...C.emptyStoryboardStyleContract(),
  world: "a rail depot before dawn",
  staging: "wide and static, figures absent",
  light: "one hard source, deep shadow",
  filmLook: "cold blue-grey against one warm sodium source",
  tags: "Tech Noir, Glitch Art",
  styleTags: "heavy film grain, machine vision",
};

/* -------------------------------------------------------------------------- *
 * The layer split, which is the whole reason this could ship without staling
 * a single stored panel.
 * -------------------------------------------------------------------------- */

test("THE TAXONOMY NEVER REACHES A SKETCH, on any medium there is", () => {
  /*
   * Asserted on the OUTPUT of the real composer for EVERY medium in the table,
   * not on the three-field helper and not by reading the source. A source
   * assertion passes against a composer that reads the field and happens not to
   * emit it, and the medium loop is what catches the mistake `filmLook` already
   * made once -- withheld on graphite and composed on every other medium, while
   * the constant measuring it said otherwise for two revisions.
   *
   * "Glitch" appears only in `tags` on STYLED. Genre taxonomy is not a rendering
   * instruction, so it has no business in a prompt whose whole tail states how
   * the picture is drawn.
   */
  for (const medium of B.STORYBOARD_SKETCH_MEDIA) {
    const sketch = B.composeStoryboardSketchPrompt(
      "an empty platform", STYLED, "drawn", {}, medium.id,
    );
    assert.doesNotMatch(sketch, /Glitch/, `${medium.id}: taxonomy must stay out of a sketch`);
  }
});

test("THE TREATMENT REPLACES the medium clause, and never joins it", () => {
  /*
   * #81's actual complaint: three creative directions for one piece came back
   * ending in a byte-identical 90-word rendering clause, so the medium won every
   * arm and every story card showed the same figure. Fixing the medium to one
   * value was that bug, not its fix.
   *
   * The property is REPLACEMENT, and both halves are load-bearing. Composing the
   * treatment as well as the medium clause would be two rendering instructions
   * in one prompt, which is the five-media failure -- so this asserts the
   * engine's own clause is GONE, not merely that the treatment is present.
   */
  for (const medium of B.STORYBOARD_SKETCH_MEDIA) {
    const sketch = B.composeStoryboardSketchPrompt(
      "an empty platform", STYLED, "drawn", {}, medium.id,
    );
    assert.ok(
      sketch.includes("heavy film grain, machine vision"),
      `${medium.id}: the style's treatment must state the idiom`,
    );
    /*
     * The engine's clause for THIS medium must be absent. Compared against the
     * table's own text rather than a copied fragment, so re-wording a medium
     * cannot quietly make this pass.
     */
    assert.ok(
      !sketch.includes(medium.clause),
      `${medium.id}: the engine's medium clause must not be composed beside the style's`,
    );
    assert.equal(
      sketch.match(/Rendered entirely as/g)?.length ?? 0, 1,
      `${medium.id}: exactly one rendering instruction, or it is the five-media failure`,
    );
  }
});

test("with NO treatment the medium rule is byte-identical to before", () => {
  /*
   * The migration for every board that has not adopted a style: there isn't one.
   * A contract with an empty treatment must compose the medium's own clause,
   * exactly as it did before the idiom could be derived.
   */
  const noTreatment = { ...STYLED, styleTags: "" };
  for (const medium of B.STORYBOARD_SKETCH_MEDIA) {
    const sketch = B.composeStoryboardSketchPrompt(
      "an empty platform", noTreatment, "drawn", {}, medium.id,
    );
    assert.ok(
      sketch.includes(medium.clause),
      `${medium.id}: an unstyled board must still get the engine's clause`,
    );
  }
});

test("a derived sketch keeps the two engine-level rules the media table carries", () => {
  /*
   * Only the IDIOM is the producer's. The single continuous scene stops the
   * model returning a contact sheet of panels, and the blank space is the
   * on-screen-caption leak -- both are engine rules that every medium clause
   * states, and a derived clause that dropped them would trade one bug for two.
   */
  const clause = B.storyboardStyleSketchClause("heavy film grain");
  assert.match(clause, /one single continuous scene/);
  assert.match(clause, /wherever writing would sit/);
  assert.equal(B.storyboardStyleSketchClause(""), "", "no treatment composes no clause");
  assert.equal(B.storyboardStyleSketchClause(undefined), "");
});

test("a derived sketch never points at a palette that is not there, on either kind of medium", () => {
  /*
   * The invariant is the dangling reference: a clause saying "the colours of
   * the palette above" while `filmLook` is withheld shipped once and returned
   * a grey spot-colour sketch of a night scene.
   *
   * Until 2026-09-04 this test held it by forcing the palette IN on graphite
   * whenever a treatment was set. Measured on one panel and one seed, that is
   * what kept a pencil idiom neon: the Neon Steelwave film look composed beside
   * the treatment drew a glowing CGI figure, and the same prompt with it
   * withheld drew a pencil figure. So the rule moved: a monochrome medium
   * withholds the palette under a treatment too, and the clause it composes
   * points at the drawing instead. Both halves of the invariant are asserted
   * on every medium, so the split cannot drift.
   */
  for (const medium of B.STORYBOARD_SKETCH_MEDIA) {
    const sketch = B.composeStoryboardSketchPrompt("an empty platform", STYLED, "drawn", {}, medium.id);
    const hasPalette = sketch.includes("cold blue-grey against one warm sodium source");
    const pointsAtPalette = /colours of the palette above/.test(sketch);
    assert.equal(pointsAtPalette, hasPalette, `${medium.id}: the clause points at a palette exactly when one is above it`);
    if (B.STORYBOARD_MONOCHROME_MEDIA.has(medium.id)) {
      assert.equal(hasPalette, false, `${medium.id}: a monochrome medium withholds the film look under a treatment`);
      assert.match(sketch, /tones of the drawing alone/, `${medium.id}: and its scaffold points at the drawing`);
    } else {
      assert.equal(hasPalette, true, `${medium.id}: a colour medium carries the palette under a treatment`);
    }
  }
});

test("both tag fields DO reach the keyframe, bracketing the prose", () => {
  const keyframe = B.composeStoryboardKeyframePrompt("an empty platform", STYLED);
  assert.ok(keyframe.includes("Tech Noir, Glitch Art"), "taxonomy must compose");
  assert.ok(keyframe.includes("heavy film grain, machine vision"), "treatment must compose");
  /*
   * RELATIVE ORDER, which is what the 43 renders actually varied: taxonomy
   * before the world, treatment after it. Absolute position is deliberately NOT
   * asserted -- see the next test for why.
   */
  assert.ok(
    keyframe.indexOf("Tech Noir") < keyframe.indexOf("rail depot"),
    "taxonomy leads the style clause",
  );
  assert.ok(
    keyframe.indexOf("heavy film grain") > keyframe.indexOf("rail depot"),
    "treatment trails it",
  );
});

test("the producer's words STILL lead both compositions, with tags set", () => {
  /*
   * THE INVARIANT A FIRST PASS AT THIS CHANGE BROKE. Reproducing the library's
   * labelled-section grammar literally put the taxonomy in front of the
   * producer's authored words, on the strength of an extrapolation from a
   * labelled four-section prompt to an unlabelled prose one -- while this
   * composer's own five-render table, measured on this rig in this shape, reads
   * "POSITION DOES NOTHING AND WORDING DOES EVERYTHING".
   *
   * Pinned WITH the tag fields populated, because with them empty it passes
   * against the broken version too.
   */
  for (const composed of [
    B.composeStoryboardSketchPrompt("an empty platform at dawn", STYLED),
    B.composeStoryboardKeyframePrompt("an empty platform at dawn", STYLED),
  ]) {
    assert.ok(
      composed.startsWith("an empty platform at dawn"),
      `the producer's words must lead: ${composed.slice(0, 60)}`,
    );
  }
});

test("no prompt carries a double stop once the tag fields are populated", () => {
  /*
   * Every field given a trailing stop of its own, which is how ".." reaches a
   * hashed, receipted prompt -- the join `storyboard.ts` learned it at.
   */
  const dotted = Object.fromEntries(
    Object.entries(STYLED).map(([k, v]) => [k, typeof v === "string" ? `${v}.` : v]),
  );
  for (const composed of [
    B.composeStoryboardSketchPrompt("an empty platform.", dotted),
    B.composeStoryboardKeyframePrompt("an empty platform.", dotted),
  ]) {
    assert.doesNotMatch(composed, /\.\./, composed);
  }
});

test("a stored board with NO tag fields composes byte-identically to before", () => {
  /*
   * The migration is that there isn't one. Every board on disk predates these
   * fields, and `readDb` casts stored JSON straight to the type -- so the
   * composers meet a contract with both fields genuinely absent, not empty.
   */
  const legacy = {
    version: 2,
    world: STYLED.world, staging: STYLED.staging, light: STYLED.light,
    filmLook: STYLED.filmLook,
  };
  const parsed = C.parseStoryboardStyleContract(legacy);
  assert.equal(parsed.tags, "");
  assert.equal(parsed.styleTags, "");
  assert.equal(
    B.composeStoryboardKeyframePrompt("an empty platform", legacy),
    B.composeStoryboardKeyframePrompt("an empty platform", parsed),
    "an absent field and an empty one must compose the same string",
  );
});

/* -------------------------------------------------------------------------- *
 * The bookkeeping a new field has to reach, all of which has drifted before.
 * -------------------------------------------------------------------------- */

test("a contract carrying ONLY tags is not empty, and does move the signature", () => {
  const tagsOnly = { ...C.emptyStoryboardStyleContract(), tags: "Tech Noir" };
  assert.equal(
    C.storyboardStyleContractIsEmpty(tagsOnly), false,
    "an adoption writes only these fields; treating it as empty drops it entirely",
  );
  /*
   * And the editor's resync has to SEE it, or adopting a style would not
   * register as the stored style having moved and the next Save would silently
   * overwrite the adoption -- the three-reads drift, arriving through a new
   * field.
   */
  const board = { version: 1, id: "b", title: "t", panels: [] };
  const before = B.storyboardStoredStyleSignature({ ...board, styleContract: null });
  const after = B.storyboardStoredStyleSignature({ ...board, styleContract: tagsOnly });
  assert.notEqual(before, after);
});

test("the still finish is authored, additive, and never reaches a sketch", () => {
  const empty = C.emptyStoryboardStyleContract();
  assert.equal(empty.finish, "unset");
  assert.equal(C.parseStoryboardStyleContract({ world: "a depot" }).finish, "unset");
  assert.equal(C.parseStoryboardStyleContract({ finish: "anime-cel" }).finish, "anime-cel");
  assert.equal(C.parseStoryboardStyleContract({ finish: "not-a-finish" }).finish, "unset");
  const withFinish = { ...empty, finish: "anime-cel" };
  assert.equal(C.storyboardStyleContractIsEmpty(withFinish), false, "a finish-only contract is not empty");
  assert.equal(C.storyboardStyleContractSketchLanguage(withFinish), "", "finish does not reach the sketch language");
  assert.ok(C.STORYBOARD_STILL_FINISHES.every((entry) => typeof entry.clause === "string"));
});

test("the shared field list covers every authored field on the contract", () => {
  /*
   * The list exists because hand-written copies of it drifted twice. This holds
   * it against the TYPE's own keys, so a seventh field added without extending
   * it fails here rather than silently in the editor's Save button.
   */
  const authored = Object.keys(C.emptyStoryboardStyleContract())
    .filter((key) => key !== "version")
    .sort();
  assert.deepEqual([...C.STORYBOARD_STYLE_CONTRACT_AUTHORED_FIELDS].sort(), authored);
});

test("the tag fields are exempt from the two advisories that would misfire", () => {
  /*
   * Measured 2026-08-31 across the 19 seeded library styles: 6 trip the colour
   * advisory and 1 trips the camera one. In a rendering-treatment list "neon"
   * is the correct vocabulary and "Security Camera" is a style, not a move. An
   * advisory that fires on a third of the library it was wired to trains a
   * producer to ignore all of them.
   */
  const loud = {
    ...C.emptyStoryboardStyleContract(),
    tags: "Neon Noir, Security Camera",
    styleTags: "green phosphor, golden hour, handheld",
  };
  const codes = C.storyboardStyleContractAdvisories(loud).map((a) => a.code);
  assert.ok(!codes.includes("colour-in-sketch-layer"), codes.join(","));
  assert.ok(!codes.includes("camera-in-contract"), codes.join(","));

  /* The CONTROL: the same words in a sketch field must still trip both. */
  const wrong = {
    ...C.emptyStoryboardStyleContract(),
    world: "Neon lit streets", light: "the camera pushes past golden lamps",
  };
  const wrongCodes = C.storyboardStyleContractAdvisories(wrong).map((a) => a.code);
  assert.ok(wrongCodes.includes("colour-in-sketch-layer"), "the probe must be able to fire");
  assert.ok(wrongCodes.includes("camera-in-contract"), "the probe must be able to fire");
});

test("negative phrasing IS still advised in the tag fields", () => {
  /* The one advisory they keep: they are bound into a positive prompt too. */
  const codes = C.storyboardStyleContractAdvisories({
    ...C.emptyStoryboardStyleContract(),
    styleTags: "no film grain",
  }).map((a) => a.code);
  assert.deepEqual(codes, ["negative-phrasing"]);
});

/* -------------------------------------------------------------------------- *
 * The arms a comparison offers, and what an adoption records.
 * -------------------------------------------------------------------------- */


const LIB = [
  { id: "aaa", name: "Techwear", note: "", tags: ["Techwear"], styleTags: ["soft box light"] },
  { id: "bbb", name: "Gouache", note: "the wet look", tags: ["Gouache"], styleTags: ["brush marks"] },
  { id: "ccc", name: "Empty", note: "", tags: [], styleTags: [] },
];
const BOARD = { version: 1, id: "b", title: "t", panels: [], styleContract: STYLED };

test("a producer's own styles are offered ALONGSIDE, never displacing", () => {
  /*
   * #81 exists because a shared catalog makes every project on the platform
   * rhyme -- "we do not want every user that uses this platform to have all
   * their [work] look the same". Candidates displace the CATALOG because they
   * answer the same question better. A producer's own entries answer a
   * different one and must survive both cases, so this checks the arms with
   * candidates present and absent.
   */
  const noCandidates = CMP.storyboardComparisonArms(BOARD, LIB);
  assert.ok(noCandidates.some((arm) => arm.source === "catalog"), "the seeds still show");
  assert.deepEqual(
    noCandidates.filter((arm) => arm.source === "library").map((arm) => arm.name),
    ["Techwear", "Gouache"],
    "and the producer's own alongside them",
  );

  const withCandidates = CMP.storyboardComparisonArms(
    { ...BOARD, styleCandidates: [{ title: "Direction One", contract: STYLED, catalogId: "signal-noir" }] },
    LIB,
  );
  assert.ok(withCandidates.some((arm) => arm.source === "candidate"));
  assert.ok(
    withCandidates.some((arm) => arm.source === "library"),
    "a candidate must not displace the producer's own styles",
  );
  assert.ok(
    !withCandidates.some((arm) => arm.source === "catalog"),
    "candidates DO still displace the house seeds",
  );
});

test("a library arm varies ONE thing: the style", () => {
  /*
   * The world, staging and light are what the producer wrote for this piece. An
   * arm that replaced them would differ in four ways and none of them would be
   * the style, which is not a comparison.
   */
  const arm = CMP.storyboardComparisonArms(BOARD, LIB).find((entry) => entry.name === "Techwear");
  assert.ok(arm);
  assert.equal(arm.contract.world, STYLED.world);
  assert.equal(arm.contract.staging, STYLED.staging);
  assert.equal(arm.contract.light, STYLED.light);
  assert.equal(arm.contract.styleTags, "soft box light");
  assert.equal(arm.contract.tags, "Techwear");
});

test("a style with no tags is not offered as an arm", () => {
  /*
   * It would overlay nothing and draw a duplicate of whatever the board already
   * is. Two identical pictures read as a broken comparison rather than an empty
   * style, which is a worse failure than the arm being absent.
   */
  const names = CMP.storyboardComparisonArms(BOARD, LIB).map((arm) => arm.name);
  assert.ok(!names.includes("Empty"), names.join(", "));
});

test("AN ARM ID IS NOT AN ADOPTABLE IDENTITY", async () => {
  /*
   * The live bug this replaced: the bake-off posted the ARM id to the adoption
   * route, which resolves a builtin slug or a library id and 400s anything
   * else. On any board with proposed directions an arm id is `candidate:0`, so
   * every adoption on the normal path was refused -- and the refusal was
   * swallowed by the catch that keeps telemetry off the save path. The record
   * meant to accumulate a producer's taste recorded nothing and looked fine.
   */
  const arms = CMP.storyboardComparisonArms(
    {
      ...BOARD,
      styleCandidates: [
        { title: "From a seed", contract: STYLED, catalogId: "signal-noir" },
        { title: "From bare prose", contract: STYLED, catalogId: null },
      ],
    },
    LIB,
  );
  const byName = (name) => arms.find((arm) => arm.name === name);

  assert.equal(byName("From a seed").id, "candidate:0", "the arm id is still an index");
  assert.equal(
    CMP.storyboardArmAdoptionId(byName("From a seed")), "signal-noir",
    "a candidate records the SEED it was adapted from, which is its only durable identity",
  );
  assert.equal(
    CMP.storyboardArmAdoptionId(byName("From bare prose")), null,
    "and one adapted from nothing records nothing, rather than an invented id",
  );
  assert.equal(CMP.storyboardArmAdoptionId(byName("Techwear")), "aaa");

  /*
   * THE POINT OF THE MAPPING: every id it yields must be one the route can
   * actually resolve. Asserted against the resolver itself rather than by
   * eyeballing the shape, because "looks like a uuid" is what the old code
   * effectively assumed.
   */
  assert.ok(await adoption.resolveAdoptedLook("signal-noir"));
});

/* -------------------------------------------------------------------------- *
 * The ledger's vocabulary.
 * -------------------------------------------------------------------------- */

test("a LIBRARY style resolves, and is namespaced apart from a builtin", async () => {
  const entry = await store.createStyle({
    name: "Techwear", tags: ["Techwear", "Utility"], styleTags: ["soft box light"], note: "",
  });

  const look = await adoption.resolveAdoptedLook(entry.id);
  assert.ok(look, "a library style must be adoptable at all -- this is the blocker #81 named");
  assert.equal(look.ref, `library:${entry.id}`);
  assert.equal(look.name, "Techwear");
  assert.ok(look.note.length > 0, "a blank evidence bullet reads as a bug in the Glass Box");

  const builtin = await adoption.resolveAdoptedLook("signal-noir");
  assert.ok(builtin);
  assert.equal(builtin.ref, "builtin:signal-noir");
  /*
   * The two namespaces must not collide. A recommender grouping them would rank
   * a deleted library entry against a live builtin and never know it had.
   */
  assert.notEqual(builtin.ref.split(":")[0], look.ref.split(":")[0]);
});

test("an id in NEITHER source is refused", async () => {
  /*
   * THE HALF THAT FAILS if the widening is ever rewritten as "accept any
   * string". The uuid-shaped entry matters most: it is what a stale client or a
   * deleted style sends, and it must not be recorded as an adoption of nothing.
   */
  for (const bad of [
    "not-a-style", "", null, undefined, 42, {},
    "0a1b2c3d-0000-0000-0000-000000000000",
  ]) {
    assert.equal(
      await adoption.resolveAdoptedLook(bad), null,
      `${JSON.stringify(bad)} must be refused`,
    );
  }
});

test("the ledger row names what was rejected, in both namespaces", async () => {
  const entry = await store.createStyle({
    name: "Gouache", tags: ["Gouache"], styleTags: ["visible brush marks"], note: "the wet look",
  });
  const adopted = await adoption.resolveAdoptedLook(entry.id);
  const compared = [
    await adoption.resolveAdoptedLook("signal-noir"),
    await adoption.resolveAdoptedLook(entry.id),
  ];
  const fields = adoption.styleAdoptionLedgerFields(adopted, compared, "the roof at dusk");

  assert.equal(fields.title, "Adopted Gouache");
  assert.ok(fields.evidence.includes(`adopted: library:${entry.id}`));
  assert.ok(fields.evidence.includes("rejected: builtin:signal-noir"));
  /*
   * The adopted look must not appear in its own rejected list. The bake-off
   * sends every arm it compared, itself included, so this filter is load-bearing
   * rather than defensive.
   */
  assert.equal(
    fields.evidence.filter((line) => line.startsWith("rejected:")).length, 1,
    JSON.stringify(fields.evidence),
  );
  assert.match(fields.thought, /over Signal Noir/);
  assert.match(fields.thought, /the roof at dusk/);
});

test("an adoption with nothing compared still reads as a sentence", () => {
  const fields = adoption.styleAdoptionLedgerFields(
    { ref: "builtin:signal-noir", name: "Signal Noir", note: "the house look" }, [], null,
  );
  assert.equal(fields.thought, "Adopted Signal Noir.");
  assert.deepEqual(fields.evidence, ["adopted: builtin:signal-noir", "the house look"]);
});

/**
 * STAGE 4's CONFIRMATION, and the two callers that must agree about it.
 *
 * A board styled by a direction it does not record having confirmed is, in
 * `api-client.ts`'s own words, "the state stage 4 exists to make impossible".
 * Two surfaces adopt a direction and only one of them recorded anything: the
 * editor passed the candidate's title through, the bake-off passed no argument
 * at all. So adopting from Compare Looks styled the board and left whatever
 * confirmation was standing -- a record naming a direction the board is not in.
 *
 * Held here as BEHAVIOUR of the shared rule rather than as a source check,
 * because two call sites that merely look similar is how this diverged.
 */
test("a candidate confirms by title; anything else withdraws the confirmation", () => {
  const arms = CMP.storyboardComparisonArms(
    {
      ...BOARD,
      styleCandidates: [
        { title: "From a seed", contract: STYLED, catalogId: "signal-noir" },
        { title: "From bare prose", contract: STYLED, catalogId: null },
      ],
    },
    LIB,
  );
  const byName = (name) => arms.find((arm) => arm.name === name);

  /* By TITLE, because that is what the store keeps and what the badge matches
   * on -- an id here would be a confirmation no surface could display. */
  assert.equal(CMP.storyboardArmConfirmation(byName("From a seed")), "From a seed");
  assert.equal(
    CMP.storyboardArmConfirmation(byName("From bare prose")), "From bare prose",
    "a direction written along bare prose is still a direction somebody can confirm",
  );

  /*
   * A LIBRARY ENTRY IS NOT ONE OF THE THREE. Adopting it means the board is no
   * longer in any offered direction, so a standing confirmation would be false
   * rather than merely stale -- null withdraws it. The producer's preference
   * between arms is a separate record and `storyboardArmAdoptionId` has it.
   */
  assert.equal(CMP.storyboardArmConfirmation(byName("Techwear")), null);
  assert.equal(
    CMP.storyboardArmAdoptionId(byName("Techwear")), "aaa",
    "and the preference is still recorded — withdrawing a confirmation is not forgetting the choice",
  );

  /* Every candidate arm confirms, and no non-candidate does. Stated over the
   * whole list so a new arm source cannot quietly default into confirming. */
  for (const arm of arms) {
    assert.equal(
      CMP.storyboardArmConfirmation(arm) !== null,
      arm.source === "candidate",
      `${arm.name} (${arm.source}) confirms when it should not, or fails to when it should`,
    );
  }
});
