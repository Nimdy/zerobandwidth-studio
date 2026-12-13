/**
 * A CONFIRMED IDENTITY FOLDS TO ONE LINE (2026-09-29, the owner on Bandwidth's
 * page: "I shouldn't have to scroll"). The identity card was the tallest block
 * on a character's page and, once the Front Headshot is confirmed, asks nothing.
 * Rendered with the real Character Studio: a confirmed actor shows one line and
 * one control that opens Replace and Regenerate again; an actor whose headshot
 * is not yet confirmed shows the whole card, because confirming is its next step.
 *
 * Break-tested 2026-09-29: with `settled` forced to false the first test fails;
 * forced to true the second does.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const HASH = "8".repeat(64);
const subfolder = "character-library/identity-fold-fixture";
const headshot = { filename: "upload-headshot-1790000000000.png", subfolder, type: "output" };
const body = { filename: "upload-body-1790000000001.png", subfolder, type: "output" };
const record = (confirmed) => ({
  id: "identity-fold-fixture", name: "Fold Fixture", description: "", image: headshot,
  sourceArtifact: confirmed ? {
    ref: headshot, artifactId: `sha256:${HASH}`, artifactSha256: HASH, byteLength: 4096,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-29T10:00:00.000Z",
  } : null,
  views: { headshot, body }, versions: [], looks: [], promptId: null,
  createdAt: "2026-09-29T10:00:00.000Z", updatedAt: "2026-09-29T10:05:00.000Z",
});

async function studio(context, character) {
  context.mock.method(globalThis, "fetch", async (url, options = {}) =>
    Response.json({ error: `no request is expected: ${options.method ?? "GET"} ${url}` }, { status: 500 }));
  const runtime = await componentRuntime({ clientModules: ["@/components/character-library"] });
  context.after(() => runtime.dispose());
  const { CharacterLibrary } = await runtime.load("@/components/character-library");
  return () => runtime.render(CharacterLibrary, { initial: [character], managedReferenceEngine: "flux2-klein-base" });
}
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const toggles = (tree) => renderedNodes(tree, (node) => node.type === "button" && "aria-expanded" in node.props && /Replace or regenerate|Fold/.test(renderedText(node)));

test("a confirmed identity shows one line, and one press opens Replace and Regenerate again", async (context) => {
  const render = await studio(context, record(true));
  assert.match(text(render()), /Identity picture the Front Headshot, checked on every render Confirmed/);
  assert.doesNotMatch(text(render()), /Any image you upload here/, "the upload rules are folded away");
  assert.deepEqual(toggles(render()).map((node) => node.props["aria-expanded"]), [false]);

  await clickRendered(renderedButton(render(), "Replace or regenerate ▸"));
  assert.match(text(render()), /Any image you upload here/);
  assert.match(text(render()), /Front Headshot Identity source/);
  assert.deepEqual(toggles(render()).map((node) => node.props["aria-expanded"]), [true]);

  await clickRendered(renderedButton(render(), "Fold ▴"));
  assert.doesNotMatch(text(render()), /Any image you upload here/, "and it folds again");
});

test("an identity that is not confirmed yet stays open, with its confirm step and no fold", async (context) => {
  const render = await studio(context, record(false));
  assert.match(text(render()), /Not confirmed yet/);
  assert.match(text(render()), /Any image you upload here/);
  assert.ok(renderedButton(render(), "Use as identity source"), "the next step is on screen");
  assert.deepEqual(toggles(render()), [], "nothing to fold while there is something to decide");
});
