/**
 * THE THREE CREATIVE DIRECTIONS, KEPT — pipeline stages 3 and 4 (#80).
 *
 * `docs/STORYBOARD_ENGINE_BRIEF.md` decodes the reference pipeline as twelve
 * stages with four confirmation gates. Stage 3 is "develop creative direction —
 * THREE options, each with a matched visual style from a style catalog, each
 * with a generated story-card preview" and stage 4 is "confirm creative
 * direction". Both appear in that decode and in NEITHER the phase list nor the
 * "what does not exist" list of the same document, so they fell through the gap
 * between the two.
 *
 * What shipped was the three options. What did not: the candidates were
 * `useState` inside the style editor and evaporated when the panel closed, so a
 * producer chose from prose, no other surface could show them, and nothing
 * recorded that a direction had been chosen at all.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "style-candidates-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const SC = await import("@/lib/projects/storyboard-style-contract");
const BT = await import("@/lib/projects/storyboard-board-types");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

async function boardProject() {
  const project = await store.createProject({ name: `Directions ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  return project;
}

const CANDIDATE = (title) => ({
  title,
  direction: "push the contrast and the scale",
  catalogId: "signal-noir",
  catalogName: "Signal Noir",
  fromSeed: false,
  contract: {
    version: 1,
    world: "a data centre after midnight",
    staging: "one figure alone",
    light: "one hard source",
    filmLook: "electric cyan on black",
  },
  advisories: [],
});

test("the three directions survive the panel that proposed them", async () => {
  const project = await boardProject();
  const candidates = ["The Cold Aisle", "Machine Witness", "The Vast Room"].map(CANDIDATE);

  const board = await store.updateStoryboardBoardStyleCandidates(project.id, { candidates });
  assert.equal(board.styleCandidates.length, 3);

  // The whole point: a DIFFERENT read sees them. They were component state.
  const reread = (await store.getProject(project.id)).storyboardBoard;
  assert.deepEqual(
    reread.styleCandidates.map((c) => c.title),
    ["The Cold Aisle", "Machine Witness", "The Vast Room"],
  );
  assert.equal(reread.styleCandidates[0].catalogId, "signal-noir",
    "the matched catalog look must survive, or the story card has no proof to show");
});

test("stage 4 records WHICH direction was confirmed, and when", async () => {
  /*
   * `approvedAt` records the storyboard confirm at stage 12 for exactly this
   * reason -- the click that said go has to survive itself. The creative
   * direction had no equivalent: adopting set a draft, saving wrote a contract,
   * and nothing downstream could tell a chosen direction from an untouched
   * default.
   */
  const project = await boardProject();
  await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: [CANDIDATE("Machine Witness")],
  });

  const before = (await store.getProject(project.id)).storyboardBoard;
  assert.equal(before.styleConfirmedAt ?? null, null, "nothing is confirmed until it is");

  const board = await store.updateStoryboardBoardStyleCandidates(project.id, {
    confirmedCandidate: "Machine Witness",
  });
  assert.equal(board.styleConfirmedCandidate, "Machine Witness");
  assert.match(board.styleConfirmedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(board.styleCandidates.length, 1, "confirming must not drop the offer it confirms");

  // And it can be withdrawn, which is what makes it a record rather than a latch.
  const withdrawn = await store.updateStoryboardBoardStyleCandidates(project.id, {
    confirmedCandidate: null,
  });
  assert.equal(withdrawn.styleConfirmedCandidate, null);
  assert.equal(withdrawn.styleConfirmedAt, null);
});

test("NONE of this moves a panel's hashed source", async () => {
  /*
   * The reason candidates could be added without restaging anything: a panel's
   * digest comes from its COMPOSED PROMPT, which reads the adopted contract.
   * Candidates and a confirmation sit beside it and reach no composition.
   *
   * Asserted rather than argued, because "it should not affect the hash" is
   * exactly the claim that costs a board of sketches when it is wrong.
   */
  const project = await boardProject();
  await store.addStoryboardPanel(project.id, {
    beat: "the aisle", sketchPrompt: "a figure between server racks", sceneNumber: 1,
  });
  const panelOf = async () => (await store.getProject(project.id)).storyboardBoard.panels[0];
  const composed = async () => {
    const board = (await store.getProject(project.id)).storyboardBoard;
    return BT.composeStoryboardSketchPrompt(
      (await panelOf()).sketchPrompt,
      BT.storyboardBoardStyleContract(board),
      BT.storyboardBoardSketchFidelity(board),
      await panelOf(),
      BT.storyboardBoardSketchMedium(board),
    );
  };

  const before = await composed();
  await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: [CANDIDATE("A"), CANDIDATE("B"), CANDIDATE("C")],
    confirmedCandidate: "A",
  });
  assert.equal(await composed(), before, "storing an offer must not change what a panel draws");
});

test("a candidate arriving from the client is re-parsed, never trusted", async () => {
  /*
   * The set round-trips through the browser -- proposed, read, sent back to be
   * kept -- so it is not trusted for having been ours. Same discipline the setup
   * proposal takes with a draft echoed off the client.
   */
  assert.equal(SC.parseStoryboardStyleCandidates("not a list"), null,
    "a shape that is not a list is a 400, not a silent empty");
  assert.deepEqual(SC.parseStoryboardStyleCandidates([]), []);

  const parsed = SC.parseStoryboardStyleCandidates([
    { ...CANDIDATE("Kept"), title: "  Kept  ", advisories: [{ code: "invented", field: "world" }] },
    { title: "" },                    // no title: unusable, dropped
    "nonsense",                       // not an object: dropped
    CANDIDATE("Second"), CANDIDATE("Third"), CANDIDATE("Fourth"),
  ]);
  assert.ok(parsed.length <= 3, `capped at three; got ${parsed.length}`);
  assert.equal(parsed[0].title, "Kept", "trimmed on the way in");
  assert.deepEqual(parsed[0].advisories, [],
    "advisories are DERIVED from the contract, never taken from the client");

  // A long field is capped rather than refused.
  const [long] = SC.parseStoryboardStyleCandidates([{ ...CANDIDATE("x"), title: "T".repeat(900) }]);
  assert.equal(long.title.length, 200);
});

// ── stage 3: the looks are MATCHED to the concept, not a fixed trio ─────────

test("the selection prompt offers the whole catalog and asks for a spread", async () => {
  /*
   * The route fell straight through to STYLE_CATALOG_DEFAULT_IDS, so the
   * contract TEXT was matched to the piece and the look SELECTION was not:
   * every project was offered signal-noir / living-colour / graphite-document
   * regardless of subject. The brief asks for a MATCHED visual style; only half
   * of that was being done.
   *
   * The prompt chooses on the catalog's OWN vocabulary, so a look added to the
   * catalog is selectable the day it is added rather than the day someone
   * remembers this prompt exists.
   */
  const { storyboardStyleSelectionMessages } = await import("@/lib/brain/prompts");
  const { STYLE_CATALOG, STYLE_CATALOG_DEFAULT_IDS } = await import("@/lib/projects/style-catalog");

  const msgs = storyboardStyleSelectionMessages({
    concept: "a data centre after midnight",
    catalog: STYLE_CATALOG.map((e) => ({ id: e.id, name: e.name, energy: e.energy, note: e.note })),
    count: STYLE_CATALOG_DEFAULT_IDS.length,
  });
  const all = msgs.map((m) => m.content).join("\n");

  for (const entry of STYLE_CATALOG)
    assert.ok(all.includes(entry.id), `${entry.id} is not offered to the chooser`);
  assert.match(all, /Pick up to 3 that genuinely suit THIS piece\b/);
  assert.match(all, /If nothing in the catalog suits the piece, return \{"ids": \[\]\}/, "the chooser may say none of the saved looks fit");
  assert.match(all, /Invent nothing/, "a 4B model will invent an id that reads plausibly");
  assert.match(all, /spread rather than/, "three near-identical looks return nothing to choose between");
  assert.match(all, /Return ONLY JSON/);
  // The concept must actually reach it, or the match is theatre.
  assert.match(all, /data centre after midnight/);
});

test("a PARTIAL pick falls back whole, and says it fell back", async () => {
  /*
   * Two real ids and one invented would be topped up from the defaults and
   * would read as a full match. That is exactly the "looks chosen, was not"
   * this flag exists to prevent -- an offer that merely looks chosen is worse
   * than one that is plainly a default, because a producer acts on it.
   *
   * Source-asserted: the rule is inline in a route that needs a live brain to
   * exercise, and the property is all-or-none rather than a value.
   */
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const code = readFileSync(
    path.join(root, "app/api/projects/[projectId]/storyboard-board/style-candidates/route.ts"),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  assert.match(
    code,
    /valid\.length >= STYLE_CATALOG_DEFAULT_IDS\.length/,
    "the pick must be all-or-none; a partial top-up reads as a match it is not",
  );
  assert.match(code, /if \(!matched\) requested = \[\.\.\.STYLE_CATALOG_DEFAULT_IDS\]/,
    "an unmatched request must land on the authored trio, not on nothing");
  assert.match(code, /styleCatalogEntry\(id\) !== null/,
    "every returned id must be validated against the catalog");
  assert.match(code, /looksMatchedToConcept: matched/,
    "the producer must be told which of the two they are looking at");
});

test("the client forwards whether the looks were matched", async () => {
  /*
   * The build preview lost a field in exactly this spot once: the route
   * computed `builtPanelIds`, the client destructured past it, and the surface
   * read zero built panels on a fully built board. A field the route returns
   * and the client discards is invisible to every test that stops at the route.
   */
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const client = readFileSync(path.join(root, "lib/api-client.ts"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  const fn = client.slice(
    client.indexOf("export async function proposeStoryboardStyleContracts"),
    client.indexOf("export async function setStoryboardSceneCast"),
  );
  assert.match(fn, /looksMatchedToConcept: body\.looksMatchedToConcept \?\? false/,
    "the flag must reach the caller, not be read off the response and dropped");
});

/*
 * WHAT A COMPARISON DRAWS -- the second half of stage 3.
 *
 * `Compare looks` read `STYLE_CATALOG.find(...).seed` and drew the producer's
 * panel in eight house looks. The three directions written for their piece --
 * the ones they would actually adopt -- were never drawn at all, so the surface
 * that exists to move the look decision down a tier was comparing the wrong
 * thing entirely.
 */
const CMP = await import("@/lib/projects/storyboard-style-comparison");

test("a board with directions compares THOSE, not the house catalog", async () => {
  const project = await boardProject();
  const before = CMP.storyboardComparisonArms(await store.getStoryboardBoard(project.id));
  assert.ok(before.length > 3, "with nothing proposed the catalog is the honest fallback");
  assert.ok(before.every((arm) => arm.source === "catalog"));

  const board = await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: ["The Cold Aisle", "Machine Witness", "The Vast Room"].map(CANDIDATE),
  });
  const arms = CMP.storyboardComparisonArms(board);
  assert.equal(arms.length, 3);
  assert.ok(arms.every((arm) => arm.source === "candidate"));
  assert.deepEqual(arms.map((arm) => arm.name),
    ["The Cold Aisle", "Machine Witness", "The Vast Room"]);

  /*
   * AND EACH ARM CARRIES THE ADAPTED CONTRACT, not the seed it was adapted
   * from. This is the defect in one assertion: all three candidates here name
   * `signal-noir`, so a version that still resolved through the catalog would
   * produce three IDENTICAL arms and a comparison of a look against itself.
   */
  const { STYLE_CATALOG } = await import("@/lib/projects/style-catalog");
  const seed = STYLE_CATALOG.find((entry) => entry.id === "signal-noir").seed;
  for (const arm of arms) {
    assert.equal(arm.world ?? arm.contract.world, "a data centre after midnight");
    assert.notEqual(arm.contract.world, seed.world);
  }
  /* The proof image still comes from the catalog entry behind it. */
  assert.ok(arms.every((arm) => arm.catalogId === "signal-noir"));
  /* Ids are distinct even though the catalog id is shared -- a list needs keys. */
  assert.equal(new Set(arms.map((arm) => arm.id)).size, 3);
});

test("the editor's story card and the comparison compose the SAME bytes", async () => {
  /*
   * AGENTS.md 8a, pinned. Two surfaces recover a drawn picture by matching the
   * composed prompt EXACTLY, which is the only identity either has. If they
   * composed separately and drifted by one clause, every recovery would miss,
   * both would silently redraw pictures already on disk, and it would read as
   * working. This asserts they BEHAVE the same rather than that they look
   * similar in source.
   */
  const project = await boardProject();
  /*
   * TWO DIRECTIONS THAT ACTUALLY DIFFER. The shared `CANDIDATE` helper varies
   * only the title, and a title is a producer-facing label that reaches no
   * prompt -- so a fixture built from it composes the same bytes twice and the
   * inequality below could not fail whatever the code did. Changing the
   * fixture rather than believing the pass.
   */
  const cold = CANDIDATE("The Cold Aisle");
  const witness = {
    ...CANDIDATE("Machine Witness"),
    contract: { ...cold.contract, light: "flat overhead fluorescents, no shadow" },
  };
  await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: [cold, witness],
  });
  /*
   * WITH ITS OWN FRAMING, which the fixture lacked. The panel is the fourth
   * argument the composer takes, and a panel carrying no `shotSize` contributes
   * nothing -- so dropping that argument entirely produced identical bytes and
   * the agreement assertion below could not fail. Break-tested: with a shot
   * size set, it does.
   */
  await store.addStoryboardPanel(project.id, {
    beat: "the approach",
    sketchPrompt: "a figure at the end of a long aisle",
    shotSize: "close",
    subjectPlacement: "centred",
  });
  /*
   * AND ON A NON-DEFAULT MEDIUM, for the same reason as the framing above: the
   * composer's medium argument DEFAULTS to what this board would otherwise
   * carry, so on a default board an arm that dropped the medium entirely
   * composed identical bytes and the agreement below could not fail. Graphite
   * is the medium that changes the most -- it is the one that excludes the film
   * look -- so it is the one that proves the argument is being passed. The
   * fidelity is off its default here for exactly the same reason.
   */
  const styled = await store.updateStoryboardBoardStyleContract(
    project.id, cold.contract, "loose", "graphite",
  );
  assert.equal(styled.outcome, "saved");

  const board = await store.getStoryboardBoard(project.id);
  const panel = board.panels[0];
  assert.equal(BT.storyboardBoardSketchMedium(board), "graphite");
  assert.equal(BT.storyboardBoardSketchFidelity(board), "loose");
  const arms = CMP.storyboardComparisonArms(board);

  /* What the bake-off composes, via the shared entry point. */
  const compared = arms.map((arm) => CMP.storyboardComparisonPrompt(board, panel, arm));

  /* What the panel would actually submit, composed the way the lane composes. */
  const direct = arms.map((arm) => BT.composeStoryboardSketchPrompt(
    panel.sketchPrompt, arm.contract, BT.storyboardBoardSketchFidelity(board), panel,
    BT.storyboardBoardSketchMedium(board),
  ));
  assert.deepEqual(compared, direct, "the shared composer is the lane's composer");

  /*
   * AND THE BAND'S SETTING (#58) IS INSIDE THE TOKEN THE LEDGER IS MATCHED ON.
   * The bake-off recovers a drawn picture by matching composedPrompt byte for
   * byte, so a comparison prompt that dropped the setting would silently redraw
   * every arm the moment a producer typed a place.
   */
  const placed = await store.setStoryboardSceneSetting(project.id, panel.sceneNumber, "the rooftop at dusk");
  assert.equal(placed.outcome, "saved");
  const settled = await store.getStoryboardBoard(project.id);
  assert.equal(
    CMP.storyboardComparisonPrompt(settled, panel, arms[0]),
    BT.composeStoryboardSketchPrompt(
      panel.sketchPrompt, arms[0].contract, BT.storyboardBoardSketchFidelity(settled), panel,
      BT.storyboardBoardSketchMedium(settled), "the rooftop at dusk",
    ),
    "the comparison composes the band's setting exactly as the lane does",
  );
  assert.match(CMP.storyboardComparisonPrompt(settled, panel, arms[0]), /the rooftop at dusk/);
  await store.setStoryboardSceneSetting(project.id, panel.sceneNumber, "");

  /* Two directions, two different prompts -- otherwise the comparison is a no-op. */
  assert.notEqual(compared[0], compared[1]);

  /*
   * And recovery keys on those exact bytes. A ledger holding the second arm's
   * prompt returns the second arm and NOT the first.
   */
  const found = CMP.storyboardRecoveredComparisonArt(
    arms.map((arm, index) => ({ id: arm.id, prompt: compared[index] })),
    [{ composedPrompt: compared[1], marker: "second" }],
  );
  assert.equal(found.size, 1);
  assert.equal(found.get(arms[1].id).marker, "second");
  assert.equal(found.get(arms[0].id), undefined);

  /* One byte off and it does not match. That strictness is the feature. */
  const near = CMP.storyboardRecoveredComparisonArt(
    arms.map((arm, index) => ({ id: arm.id, prompt: compared[index] })),
    [{ composedPrompt: `${compared[1]} `, marker: "second" }],
  );
  assert.equal(near.size, 0);
});

test("proposing again withdraws a confirmation the new trio does not contain", async () => {
  /*
   * CAUGHT ON THE LIVE BOARD, not by a test. Proposing a second time replaced
   * the three directions and left the confirmation standing, so the board
   * recorded "Living Colour" confirmed while offering Signal Noir, Sodium Rain
   * and Monolith. Nothing on screen showed it -- the badge matches a candidate
   * by title and none matched -- so a producer could neither see the stale
   * confirmation nor withdraw it, and stage 4's gate would have read the board
   * as settled on a direction that no longer existed.
   */
  const project = await boardProject();
  await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: ["The Cold Aisle", "Machine Witness"].map(CANDIDATE),
  });
  const confirmed = await store.updateStoryboardBoardStyleCandidates(project.id, {
    confirmedCandidate: "The Cold Aisle",
  });
  assert.equal(confirmed.styleConfirmedCandidate, "The Cold Aisle");
  assert.ok(confirmed.styleConfirmedAt);

  /* A trio that still contains it KEEPS it -- re-proposing is not a withdrawal. */
  const kept = await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: ["The Cold Aisle", "Signal Noir"].map(CANDIDATE),
  });
  assert.equal(kept.styleConfirmedCandidate, "The Cold Aisle");
  assert.equal(kept.styleConfirmedAt, confirmed.styleConfirmedAt);

  /* A trio that does not contain it withdraws it, timestamp and all. */
  const replaced = await store.updateStoryboardBoardStyleCandidates(project.id, {
    candidates: ["Sodium Rain", "Monolith"].map(CANDIDATE),
  });
  assert.equal(replaced.styleConfirmedCandidate, null);
  assert.equal(replaced.styleConfirmedAt, null);

  /*
   * And a bare confirmation write does not consult a list it was not handed.
   * Confirming with no candidates in the body must still confirm.
   */
  const again = await store.updateStoryboardBoardStyleCandidates(project.id, {
    confirmedCandidate: "Monolith",
  });
  assert.equal(again.styleConfirmedCandidate, "Monolith");
});
