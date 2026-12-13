import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The named-look catalog.
 *
 * It is authored prose, which makes it the one place in this feature where the
 * measured prompt rules are not enforced by a type. These tests are that
 * enforcement: every rule below cost a render to learn, and a catalog entry
 * that breaks one ships the failure to every board that adopts it.
 */
const C = await import("@/lib/projects/style-catalog");
const SC = await import("@/lib/projects/storyboard-style-contract");

test("every entry parses as a real contract and trips no advisory", () => {
  /*
   * The advisories are the accumulated measurements of this project: hue in a
   * layer that cannot render it, negation in a prompt that does not evaluate
   * it, camera language in a field that is not the camera. An authored look
   * that trips one is shipping a known failure under a friendly name.
   *
   * FOUR OF THE EIGHT TRIPPED negative-phrasing on their first draft, written
   * by someone who had fixed that exact class of defect earlier the same day --
   * "no lifted shadows", "no colour outside those two", "structures no one
   * built". Prose is where this rule is hardest to keep, which is why it is
   * tested rather than trusted.
   */
  assert.ok(C.STYLE_CATALOG.length >= 6, "a catalog of three is a picker, not a catalog");
  for (const entry of C.STYLE_CATALOG) {
    const advisories = SC.storyboardStyleContractAdvisories(entry.seed);
    assert.deepEqual(
      advisories.map((a) => a.code), [],
      `${entry.id}: ${advisories.map((a) => `${a.code} -- ${a.message}`).join(" | ")}`,
    );
    assert.ok(!SC.storyboardStyleContractIsEmpty(entry.seed), `${entry.id} is empty`);
  }
});

test("A SEED SURVIVES THE PARSER BYTE-FOR-BYTE, so a preview is what gets saved", () => {
  /*
   * A catalog entry reaches the store through `parseStoryboardStyleContract`
   * like anything else -- that is what lets it seed the EXISTING type with no
   * new snapshot key and no version bump. If the parser trimmed or truncated a
   * seed, the look a producer previewed and the look they saved would differ.
   */
  for (const entry of C.STYLE_CATALOG) {
    assert.deepEqual(
      SC.parseStoryboardStyleContract(entry.seed), entry.seed,
      `${entry.id} does not survive its own parser`,
    );
    for (const field of ["world", "staging", "light", "filmLook"]) {
      assert.ok(
        entry.seed[field].length <= SC.STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
        `${entry.id}.${field} is ${entry.seed[field].length} chars`,
      );
    }
  }
});

test("no entry stages a person against a prop, and none names the camera", () => {
  /*
   * AGENTS.md section 9, measured twice on two seeds: "Zero is on the left
   * behind a DJ controller with headphones around his neck. Bandwidth is on the
   * right at a microphone stand" made the lane build THE EQUIPMENT-OPERATOR AND
   * THE PERSON AS SEPARATE FIGURES, once producing three principals from a
   * two-person prompt, with a wrong face scoring 0.4445 beside the right one at
   * 0.4640.
   *
   * A catalog entry composes into EVERY panel of every board that adopts it, so
   * this failure would arrive board-wide rather than one panel at a time.
   */
  for (const entry of C.STYLE_CATALOG) {
    /*
     * MATCHED ON THE EQUIPMENT, not on the preposition. The first version of
     * this banned "at a" and flagged "read at a glance" -- a false positive on
     * prose that stages nothing, and exactly the noise that made the camera
     * advisory fire on "a single track vibrates" in a board about a rail depot.
     * Contract rule 11 says the fix is to narrow the guard, never to reword the
     * sentence until the guard passes.
     *
     * What section 9 actually measured is a person positioned against NAMED
     * EQUIPMENT, so that is what this looks for.
     */
    assert.doesNotMatch(
      entry.seed.staging,
      /\b(controller|microphone|mic stand|turntable|console|keyboard|guitar|drum kit|podium|lectern)\b/i,
      `${entry.id} stages the subject against named equipment: ${entry.seed.staging}`,
    );
    for (const field of ["world", "staging", "light"]) {
      assert.doesNotMatch(
        entry.seed[field],
        /\b(pan|tilt|dolly|crane|push-in|pull-back|tracking shot|zoom)\b/i,
        `${entry.id}.${field} names the camera`,
      );
    }

    /*
     * AND NO OCCUPANCY, which is the harder one and the one that got through.
     *
     * `staging` does three jobs: population (measured as the strongest
     * board-level lever), the figure's RELATION to the world, and -- wrongly --
     * how much of the FRAME the figure fills. The third is what `shotSize`
     * owns, and a look that states it fights every panel that sets a size.
     *
     * SIX OF THE FIRST EIGHT ENTRIES SHIPPED WITH IT, written hours after the
     * identical defect was fixed at the panel level: "the architecture filling
     * most of the frame around them" beside a panel asking for shoulders-up.
     * That is AGENTS.md section 9's ambiguity, moved out of one board's staging
     * and into the catalog, where it reaches every board that adopts the look.
     *
     * A look that wants to feel wide does it through `world` and through the
     * panel's own default size, never through a board-wide occupancy sentence.
     */
    assert.doesNotMatch(
      entry.seed.staging,
      /fill(?:s|ing)?\s+(?:most\s+of\s+)?the\s+frame|more\s+\w+\s+than\s+(?:person|figure)|(?:small|large)\s+(?:in|against|and\s+low)|head\s+to\s+toe|waist\s+up|shoulders\s+up|taking\s+most\s+of\s+it|edge\s+to\s+edge/i,
      `${entry.id}.staging states frame occupancy, which is shotSize's job: ${entry.seed.staging}`,
    );

    /*
     * And no "or" between two framings. One entry offered both at once -- "small
     * and low in the frame with the sky taking most of it, OR close and lifted"
     * -- which is a contradiction the model resolves however it likes.
     */
    assert.doesNotMatch(
      entry.seed.staging, /\bor\b/i,
      `${entry.id}.staging offers a choice; a contract states one thing: ${entry.seed.staging}`,
    );
  }
});

test("the sketch fields are TONAL and the colour lives in filmLook", () => {
  /*
   * A property of the DEFAULT medium, not of these looks, and the comment here
   * predicted its own staleness: it said "when the sketch medium becomes a slot
   * this test changes with it", the medium became a slot
   * (`StoryboardBoardV1.sketchMedium`), and the comment did not change. Rewritten
   * 2026-08-29.
   *
   * What is still true: boards default to `graphite`, where hue in
   * `world`/`staging`/`light` cannot render and raises `colour-in-sketch-layer`,
   * and `filmLook` carries the palette to the keyframe. What is NOT true any
   * more is that `filmLook` is "structurally unreachable from a sketch prompt" --
   * the composer adds it on every medium except graphite, so on a colour board
   * the palette reaches the sketch too and that advisory changes its wording
   * rather than firing the same sentence.
   *
   * Keeping the palette in `filmLook` is therefore still the rule, for a
   * slightly different reason: it is the one field that reaches both lanes on a
   * colour board and neither producer's hue is duplicated across two fields.
   * This test should be CHANGED rather than deleted, because a catalog whose
   * entries silently stopped declaring a palette anywhere would be worse than
   * one that declares it in the wrong place.
   */
  for (const entry of C.STYLE_CATALOG) {
    assert.ok(
      entry.seed.filmLook.trim().length > 20,
      `${entry.id} declares no film look, which is where its palette must live`,
    );
  }
});

test("ids are unique, the defaults exist, and every entry is named and sourced", () => {
  const ids = C.STYLE_CATALOG.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, "duplicate catalog id");
  for (const id of C.STYLE_CATALOG_DEFAULT_IDS) {
    assert.ok(C.styleCatalogEntry(id), `default ${id} is not in the catalog`);
  }
  /*
   * THREE DEFAULTS THAT COVER THE SPACE. Fanning three near-identical
   * directions is the failure the outline pass was added to fix elsewhere in
   * this feature: scenes generated independently converged on the same
   * strongest image.
   */
  const energies = C.STYLE_CATALOG_DEFAULT_IDS.map((id) => C.styleCatalogEntry(id).energy);
  assert.equal(new Set(energies).size, energies.length, "the defaults must differ in energy");

  for (const entry of C.STYLE_CATALOG) {
    assert.ok(entry.name.trim().length > 0, `${entry.id} has no name`);
    assert.ok(entry.note.trim().length > 20, `${entry.id} has no lineage note`);
    assert.notEqual(entry.name, entry.id, `${entry.id}'s name is just its id`);
  }
  assert.equal(C.styleCatalogEntry("nope"), null);
  assert.equal(C.styleCatalogEntry(undefined), null);
});

test("A LOOK IS IDENTIFIED BY ITS COMPOSED BYTES, which is how an arm is recovered", async () => {
  /*
   * The bake-off recovers earlier arms from the ledger by composing what a
   * panel WOULD submit under each catalog look and comparing byte-for-byte to
   * what was recorded. No stored association between a Run and a look, and no
   * fuzzy matching -- if the bytes are equal then that image is what that look
   * produces for that panel, which is the same identity the CAS itself uses.
   *
   * That recovery is the only answer to the one failure no client code can fix:
   * closing the tab mid-comparison means the restore never runs, but every
   * settled Run is still in `cockpit_jobs` with its prompt. Verified against the
   * real ledger on the E1 board: three arms, three exact matches, zero false
   * ones.
   *
   * This test pins the property that makes it sound -- distinct looks compose
   * distinct prompts for the same panel. If two entries ever composed the same
   * bytes, recovery would attribute one look's picture to the other.
   */
  const T = await import("@/lib/projects/storyboard-board-types");
  const panel = { sketchPrompt: "A luminous figure crosses an empty plaza", seed: 1 };

  const composed = new Map();
  for (const entry of C.STYLE_CATALOG) {
    const prompt = T.composeStoryboardSketchPrompt(
      panel.sketchPrompt, entry.seed, "drawn", {}, "graphite",
    );
    const clash = composed.get(prompt);
    assert.equal(
      clash, undefined,
      `${entry.id} composes the same bytes as ${clash}; recovery would confuse them`,
    );
    composed.set(prompt, entry.id);
  }
  assert.equal(composed.size, C.STYLE_CATALOG.length);

  /* And the medium is inside those bytes too, so an arm is a (look, medium) pair. */
  const one = C.STYLE_CATALOG[0];
  const media = T.STORYBOARD_SKETCH_MEDIA.map((entry) =>
    T.composeStoryboardSketchPrompt(panel.sketchPrompt, one.seed, "drawn", {}, entry.id));
  assert.equal(new Set(media).size, media.length, "each medium must compose distinctly");
});

test("BOTH AXES COMPOSE DISTINCTLY, so an arm on either is recoverable", async () => {
  /*
   * The bake-off compares looks OR media, and recovers earlier arms by exact
   * composed bytes. That only works if candidates on the ACTIVE axis compose
   * differently from each other -- if two did, recovery would show one's
   * picture under the other's name.
   *
   * The medium axis was added because it was the first thing anybody actually
   * wanted to compare and the surface could not show it: a board drawn three
   * ways had all three arms in the ledger and only the last on screen, because
   * a panel holds ONE art and recovery matched catalog looks only. Verified
   * afterwards against the real E1 board -- 5 panels, 3 ledger rows each, all
   * three media recovered on every one.
   */
  const T = await import("@/lib/projects/storyboard-board-types");
  const panel = { sketchPrompt: "A figure crosses an empty plaza", seed: 1 };
  const contract = { version: 1, world: "w", staging: "s", light: "l", filmLook: "f" };

  /* The medium axis: contract held, medium moves. */
  const byMedium = T.STORYBOARD_SKETCH_MEDIA.map((entry) =>
    T.composeStoryboardSketchPrompt(panel.sketchPrompt, contract, "drawn", {}, entry.id));
  assert.equal(new Set(byMedium).size, byMedium.length, "two media compose the same prompt");

  /* The look axis: medium held, contract moves. */
  const byLook = C.STYLE_CATALOG.map((entry) =>
    T.composeStoryboardSketchPrompt(panel.sketchPrompt, entry.seed, "drawn", {}, "graphite"));
  assert.equal(new Set(byLook).size, byLook.length, "two looks compose the same prompt");

  /*
   * AND THE AXES DO NOT COLLIDE. An arm drawn while comparing media must not be
   * recovered as a look, which is what would make a producer adopt something
   * they never chose.
   */
  const overlap = byMedium.filter((prompt) => byLook.includes(prompt));
  assert.deepEqual(overlap, [], "a medium arm was also matched as a look arm");
});

/**
 * EVERY LOOK HAS A RENDERED PROOF, AND A MISSING ONE FAILS HERE.
 *
 * The owner: "for artist style we should have high generate good looking
 * example based on those styles so the user know." The picker is image-led now,
 * and an `<img>` whose file is absent renders as a broken box with no error
 * anywhere -- exactly the silent-hole class this repo's closed sets exist for.
 *
 * The eight were rendered through the LIVE plain keyframe lane on ONE scene at
 * ONE seed, so the only thing that differs between them is the look. They are
 * shipped as assets rather than rendered on demand because a producer choosing
 * between eight must not wait eight times for the GPU, and a proof of a CATALOG
 * entry does not change.
 */
test("every catalog look ships a proof image the picker can show", async () => {
  const { readFileSync, statSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  for (const entry of C.STYLE_CATALOG) {
    const file = path.join(root, "public", "style-proofs", `${entry.id}.jpg`);
    let stat;
    try {
      stat = statSync(file);
    } catch {
      assert.fail(
        `${entry.id} has no proof image at public/style-proofs/${entry.id}.jpg. `
        + "Render one through the plain keyframe lane on the same scene and seed as the others, "
        + "or the picker shows a broken box with no error anywhere.",
      );
    }
    assert.ok(stat.size > 4_000, `${entry.id}'s proof is ${stat.size} bytes; that is not an image`);
    assert.ok(
      stat.size < 400_000,
      `${entry.id}'s proof is ${Math.round(stat.size / 1024)}KB. These ship in the repo and load in a `
      + "picker; downscale it rather than committing a full-size render.",
    );
    /* A JPEG, and actually one: the picker sets width/height, so a mislabelled
     * file would reflow the whole grid on load. */
    const head = readFileSync(file).subarray(0, 3);
    assert.deepEqual([...head], [0xff, 0xd8, 0xff], `${entry.id}'s proof is not a JPEG`);
  }
});

test("the picker points at the proofs by id, so a renamed look cannot orphan one", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  const picker = readFileSync(path.join(root, "components/studio/new-piece.tsx"), "utf8");
  assert.match(
    picker, /\/style-proofs\/\$\{entry\.id\}\.jpg/,
    "the proof src must be derived from the catalog id, never a hand-written list",
  );

  /* And no orphans: a file with no catalog entry is a look that was renamed or
   * removed, and it will sit in the repo unreferenced forever. */
  const shipped = readdirSync(path.join(root, "public", "style-proofs"))
    .filter((file) => file.endsWith(".jpg"))
    .map((file) => file.replace(/\.jpg$/, ""));
  const known = new Set(C.STYLE_CATALOG.map((entry) => entry.id));
  assert.deepEqual(
    shipped.filter((id) => !known.has(id)), [],
    "these proof images belong to no catalog look; delete them or restore the entry",
  );
});

test("THE BOARD SHOWS THE PROOFS TOO, derived by id like the wizard's", async () => {
  /*
   * The proofs shipped for the wizard's look picker and nothing else showed
   * them for months. On the board a producer met three generated style
   * candidates as three PARAGRAPHS about world, staging and light, and a
   * "Compare looks" panel reading "Nothing drawn on this axis yet" -- while
   * eight rendered JPEGs sat in public/style-proofs, in the repo, unused. Seeing
   * a look cost about seven seconds of GPU per look.
   *
   * Both board surfaces now show them, and both must derive the src from an id
   * for the same reason the wizard does: a renamed look silently orphans a
   * hand-written path, and nothing would fail.
   */
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  const editor = readFileSync(
    path.join(root, "components/storyboard/storyboard-style-contract-editor.tsx"), "utf8");
  assert.match(
    editor, /\/style-proofs\/\$\{candidate\.catalogId\}\.jpg/,
    "a generated candidate must show its base look's proof, derived from catalogId",
  );

  const bakeoff = readFileSync(
    path.join(root, "components/storyboard/storyboard-style-bakeoff.tsx"), "utf8");
  /*
   * FROM `catalogId`, NOT FROM THE ARM ID, since the comparison started
   * comparing this piece's three proposed directions instead of the eight house
   * looks. An arm is `candidate:0` now, so the old `${entry.id}` path resolved
   * to `/style-proofs/candidate:0.jpg` on every board that had proposed
   * anything -- a 404 that renders as blank space rather than an error, which
   * is precisely the silent orphaning this test exists to prevent. Both
   * surfaces derive from the same field for the same reason.
   */
  assert.match(
    bakeoff, /\/style-proofs\/\$\{entry\.catalogId\}\.jpg/,
    "an undrawn look must fall back to its shipped proof, derived from the catalog id",
  );

  /*
   * A REAL ARM ALWAYS WINS. The reference tile is a stand-in for a picture the
   * producer has not paid for; showing it beside their own drawn panel would be
   * the surface lying about which is which.
   */
  const code = bakeoff.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.match(
    code,
    /!arms\.some\(\(arm\) => arm\.catalogId === entry\.id\)/,
    "a look already drawn on this panel must not also show a reference tile",
  );
  /*
   * THE "ONLY THE LOOK AXIS" ASSERTION WAS REMOVED (2026-08-31), because the
   * thing it guarded cannot happen any more rather than because it became
   * inconvenient. It pinned `axis === "look" ? lookArms.filter`, whose job was
   * keeping reference tiles off the medium axis, where the four sketch media
   * have no shipped proof. There is no medium axis: it was a `const` with no
   * setter -- every `axis === "medium"` branch unreachable -- and it is deleted,
   * along with the sketch-medium choice itself now that the idiom is derived
   * from the chosen style. A guard on an unreachable branch is one this repo
   * has been bitten by often enough to name it.
   */
  /*
   * A candidate written along a bare prose direction has no catalog entry
   * behind it and therefore no proof, so it must be filtered out rather than
   * pointed at `/style-proofs/null.jpg`.
   */
  assert.match(code, /&&\s*entry\.catalogId/);
});

test("the style editor opens itself only when no look is settled", async () => {
  /*
   * The board renders style -> compare -> sketch, which is the right order, and
   * did not read that way: this section started collapsed, so the first thing a
   * producer saw on a new board was Compare looks, with the step that decides
   * what every sketch looks like closed above it.
   *
   * Once a contract exists the collapsed state is correct -- the look is decided
   * and the panels are the work -- so this must be conditional, not just `true`.
   */
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const editor = readFileSync(
    path.join(root, "components/storyboard/storyboard-style-contract-editor.tsx"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  assert.match(
    editor,
    /useState\(\(\) => storyboardStyleContractIsEmpty\(/,
    "the open state must be derived from whether the board has a contract",
  );
  assert.doesNotMatch(
    editor, /const \[open, setOpen\] = useState\(true\)/,
    "always-open would re-open the section on every board, including settled ones",
  );
});
