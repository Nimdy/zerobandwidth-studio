import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

/*
 * THE SPARK'S STUDIO OFFERS A FULL-FIGURE TURN ONLY WHERE IT CAN RUN
 * (2026-09-28, review of the klein swim lane).
 *
 * On the DGX Spark the Full Body, Side and Back are klein turns of a full-body
 * picture of the character (`fullBodyAuthority: "reviewed-or-upload"`). For a
 * character that has only a headshot (every character made from a headshot),
 * the studio still drew a Generate on all three: the Qwen rule it was built
 * for takes a headshot, the klein rule does not, and the press fell through
 * `generateDerivedView` to `generateView`, the words-only lane. With an empty
 * description (the owner's rule for every character) that refused "reference
 * views are generated from text"; with a description it POSTed a words-only
 * render of a stranger into the slot, around the klein turn's own refusal.
 *
 * This file renders the real Character Studio as the Spark renders it (the
 * engine the Canvas page passes, `characterManagedReferenceEngineOn`), and as
 * the 5090 renders it for the same record, which must not change.
 */
const { characterManagedReferenceEngineOn } = await import("@/lib/projects/character-managed-reference-recipe");
const SPARK_ENGINE = characterManagedReferenceEngineOn("dgx-spark");
const RTX_ENGINE = characterManagedReferenceEngineOn("rtx5090");
assert.equal(SPARK_ENGINE, "flux2-klein-base");
assert.equal(RTX_ENGINE, "qwen-image-edit");

const HASH = "8".repeat(64);
const subfolder = "character-library/full-figure-fixture";
const headshotRef = { filename: "upload-headshot-1790000000000.png", subfolder, type: "output" };
const bodyRef = { filename: "upload-body-1790000000001.png", subfolder, type: "output" };

/** A character made from a headshot: the upload is the confirmed identity source, nothing else exists. */
function character({ description, withBody = false }) {
  return {
    id: "full-figure-fixture",
    name: "Full Figure Fixture",
    // A description makes the words-only lane OBSERVABLE: it would POST a render.
    description,
    image: headshotRef,
    sourceArtifact: {
      ref: headshotRef, artifactId: `sha256:${HASH}`, artifactSha256: HASH, byteLength: 4096,
      provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-18T10:00:00.000Z",
    },
    views: withBody ? { headshot: headshotRef, body: bodyRef } : { headshot: headshotRef },
    versions: [],
    looks: [],
    promptId: null,
    createdAt: "2026-09-18T10:00:00.000Z",
    updatedAt: "2026-09-18T10:05:00.000Z",
  };
}

async function studio(context, { engine, record, packExecuted }) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push(`${options.method ?? "GET"} ${String(url)}`);
    return Response.json({ error: "no request is expected from these presses" }, { status: 500 });
  });
  const runtime = await componentRuntime({
    clientModules: ["@/components/character-library", ...(packExecuted ? ["@/components/cast/reference-pack"] : [])],
  });
  const { CharacterLibrary } = await runtime.load("@/components/character-library");
  const render = () => runtime.render(CharacterLibrary, { initial: [record], managedReferenceEngine: engine });
  return { render, requests };
}

const TURNS = ["body", "side", "back"];
const RENDER_LABELS = new Set(["Generate", "Regenerate", "Recipe Candidate"]);
const label = (node) => renderedText(node).replace(/\s+/g, " ").trim();

/** The pack tile for one position (its root carries the view as its key), and the render controls it offers. */
function tile(tree, view) {
  const found = renderedNodes(tree, (node) => node.type === "div" && node.key === view);
  assert.equal(found.length, 1, `one ${view} tile`);
  return found[0];
}
function renderControls(node) {
  return renderedNodes(node, (candidate) => candidate.type === "button" && RENDER_LABELS.has(label(candidate))).map(label);
}

test("on the Spark a headshot-only character is offered no Generate for the Full Body, Side or Back, in either mode, and each says to upload a Front Full-Body", async (context) => {
  const { render, requests } = await studio(context, {
    engine: SPARK_ENGINE, record: character({ description: "a tall woman in a white eyelet dress" }), packExecuted: true,
  });
  for (const mode of ["Easy", "Advanced"]) {
    if (mode === "Advanced") await clickRendered(renderedButton(render(), "Advanced"));
    const tree = render();
    for (const view of TURNS) {
      const position = tile(tree, view);
      assert.deepEqual(renderControls(position), [], `${mode}: the ${view} tile offers no render`);
      assert.match(renderedText(position), /FLUX\.2 klein/, `${mode}: the ${view} tile names what draws it here`);
      assert.match(renderedText(position), view === "body" ? /Upload one\./ : /Upload a Front Full-Body first\./, `${mode}: and what to do`);
    }
    // The identity card's Front Full-Body offers the upload and says why, never a Generate.
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && label(node) === "Generate").length, 0, `${mode}: no Generate anywhere`);
    assert.match(renderedText(tree), /FLUX\.2 klein re-draws a full-body picture on this machine; from a headshot it would invent the body\. Upload one\./);
    if (mode === "Easy") {
      // The pack block says what to upload, and does not describe generating what it cannot.
      assert.match(renderedText(tree), /Upload a Front Full-Body picture first\./);
      assert.doesNotMatch(renderedText(tree), /Generate each missing position|Drawn on this machine by FLUX\.2 klein/);
    }
  }
  assert.deepEqual(requests, [], "nothing was fetched");
});

test("on the Spark the studio's generate path for a headshot-only character opens nothing and never reaches the words-only lane", async (context) => {
  const { render, requests } = await studio(context, {
    engine: SPARK_ENGINE, record: character({ description: "a tall woman in a white eyelet dress" }), packExecuted: false,
  });
  const packs = renderedNodes(render(), (node) => node.type === "opaque-component" && node.props.component === "@/components/cast/reference-pack:ReferencePack");
  assert.equal(packs.length, 1);
  const pack = packs[0];
  for (const view of TURNS) {
    assert.ok(pack.props.managedReferenceBlocked[view], `the ${view} position is blocked with a reason`);
    assert.equal(pack.props.managedReferenceOpensWorkbench[view], false);
    // The press every entry point makes (tile, lightbox, identity card) lands in generateDerivedView.
    assert.equal(await pack.props.onOpenManagedReferenceWorkbench[view](), false, `${view}: the press is refused`);
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  }
  assert.deepEqual(requests, [], "no words-only render was POSTed for a klein turn");
  const tree = render();
  assert.equal(
    renderedNodes(tree, (node) => node.type === "opaque-component" && /Workbench$/.test(node.props.component)).length,
    0,
    "and no workbench opened",
  );
});

test("the 5090 offers the same headshot-only character its Qwen turns, unchanged", async (context) => {
  const { render } = await studio(context, {
    engine: RTX_ENGINE, record: character({ description: "" }), packExecuted: true,
  });
  const tree = render();
  /* Easy names the press by what it makes (2026-11-17); Advanced names the lane, and only a tile that opens one. */
  for (const view of TURNS) {
    assert.deepEqual(renderControls(tile(tree, view)), ["Generate"], `Easy: the ${view} tile offers its turn`);
  }
  assert.match(renderedText(tree), /Face confirmed · regenerate or replace any picture/);
  assert.match(renderedText(tree), /Generate each missing position in turn/);
  await clickRendered(renderedButton(render(), "Advanced"));
  for (const view of TURNS) {
    assert.deepEqual(renderControls(tile(render(), view)), ["Recipe Candidate"], `the ${view} tile opens its Qwen workbench`);
  }
});

test("on the Spark a character with its uploaded Front Full-Body is offered its klein turns", async (context) => {
  const { render, requests } = await studio(context, {
    engine: SPARK_ENGINE, record: character({ description: "", withBody: true }), packExecuted: false,
  });
  const pack = renderedNodes(render(), (node) => node.type === "opaque-component" && node.props.component === "@/components/cast/reference-pack:ReferencePack")[0];
  for (const view of TURNS) {
    assert.equal(pack.props.managedReferenceBlocked[view], undefined, `${view} is not blocked`);
    assert.equal(pack.props.managedReferenceOpensWorkbench[view], true, `${view} opens its workbench`);
  }
  assert.match(renderedText(render()), /Generate each missing position in turn/);
  assert.match(renderedText(render()), /Drawn on this machine by FLUX\.2 klein from the Front Full-Body picture/);
  assert.equal(await pack.props.onOpenManagedReferenceWorkbench.side(), true, "the Side press opens the klein workbench");
  const opened = renderedNodes(render(), (node) => node.type === "opaque-component" && /RegisteredCharacterManagedReferenceWorkbench$/.test(node.props.component));
  assert.equal(opened.length, 1);
  assert.equal(opened[0].props.definition.recipe.id, "character-side-profile-klein");
  assert.deepEqual(requests, []);
});

test("what a full-figure turn waits for: the upload, the identity source, or nothing; and a 5090 turn never waits", async () => {
  const R = await import("@/lib/projects/character-managed-reference-recipe");
  const { characterManagedReferenceFullFigureWait } = await import("@/lib/projects/character-source");
  const headshotOnly = character({ description: "" });
  const withBody = character({ description: "", withBody: true });
  const noSource = { ...headshotOnly, sourceArtifact: null };
  for (const view of TURNS) {
    const klein = R.characterManagedReferenceRecipeForTarget(view, SPARK_ENGINE);
    const qwen = R.characterManagedReferenceRecipeForTarget(view, RTX_ENGINE);
    assert.equal(characterManagedReferenceFullFigureWait(klein, headshotOnly), "upload-full-body", view);
    assert.equal(characterManagedReferenceFullFigureWait(klein, withBody), null, view);
    assert.equal(characterManagedReferenceFullFigureWait(klein, noSource), "select-source", view);
    for (const record of [headshotOnly, withBody, noSource]) {
      assert.equal(characterManagedReferenceFullFigureWait(qwen, record), null, `the 5090's ${view} rule is not a full-figure turn`);
    }
  }
  // The klein Headshot keeps the Qwen Headshot's rule, so it is not a full-figure turn either.
  assert.equal(characterManagedReferenceFullFigureWait(R.characterManagedReferenceRecipeForTarget("headshot", SPARK_ENGINE), headshotOnly), null);
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - `managedReferenceBlocked` without the side/back full-figure reasons → the
 *    first test: both tiles offer "Generate" (the confirmed headshot unlocks
 *    them), in Easy and Advanced
 *  - `bodyRenderRefusal` and the body tile without the full-figure reason →
 *    the first test: the identity card and the tile offer "Generate"
 *  - `generateDerivedView` without the full-figure route (the fallthrough to
 *    `generateView`) → the second test: a words-only render is POSTed for
 *    each position
 */
