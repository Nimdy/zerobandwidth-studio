/**
 * THE CHARACTER CARD (2026-11-16, owner: "rework the character canvas modal ... it needs to have more data and look
 * cutting edge ... users will be here a lot and showing off their characters").
 *
 * CharacterReferenceDetail (components/cast/reference-pack.tsx) mounted in the component harness, its HTTP stood in
 * for (the picture's bytes, the adopted Run's receipt, the adapter registry and the training runs). What is held:
 *
 *   1. The filmstrip holds every view and every look with a picture: a view is shown through onNavigate (the
 *      parent's state, so the actions are that view's), a look in place and read-only; ← → walk it and wrap.
 *   2. Fit and 1:1: F, the switch over the picture and a press on the picture; a key with Ctrl is the browser's.
 *   3. The facts render from the record: the file's pixels, format, size and SHA-256 checked against the adoption's
 *      bytes, and the receipt's engine, Recipe, seed, the picture it was drawn from and the exact words.
 *   4. What the record does not keep is said: an upload made by no Run, a generated view with no adoption, a
 *      receipt with no candidate, a character with no cast form; and no receipt is read for them.
 *   5. The trained adapter is named only when one of THIS character's training runs has a finalized save point.
 *                                  Break: drop the run check in characterFinalizedAdapters (test 5 fails).
 */
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const {
  characterAdapterName,
  characterFinalizedAdapters,
  characterReferencePictureFormat,
  characterReferenceRunFacts,
  characterReferenceUploadedAt,
  characterReferenceUses,
  characterReferenceZoomPoint,
} = await import("@/lib/projects/character-reference-card");
const { characterManagedReferenceRecipeForTarget } = await import("@/lib/projects/character-managed-reference-recipe");

const KLEIN_BACK = characterManagedReferenceRecipeForTarget("back", "flux2-klein-base");
assert.ok(KLEIN_BACK, "the Spark's live Back Recipe resolves");

const ID = "card-fixture";
const subfolder = `character-library/${ID}`;
const ref = (filename) => ({ filename, subfolder, type: "output" });
const HEADSHOT = ref("upload-headshot-1790000000000.png");
const BODY = ref("upload-body-1790000001000.png");
const SIDE = ref("side_00001_.png");
const BACK = ref("back_00003_.png");
const LOOK = ref("look-casual_00001_.png");

/** A PNG's signature and some bytes: what the view route answers for the back view. */
const PNG = new Uint8Array(4096).map((_, at) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][at] ?? (at * 7) % 251);
const PNG_SHA = createHash("sha256").update(PNG).digest("hex");
const HEAD_SHA = "a".repeat(64);
const WORDS = "Turn the person in image 1 around: the back of the same person, head to feet, plain studio ground.";

const provenance = (overrides = {}) => ({
  version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-1", runId: "run-back-1", candidateId: "cand-1", acceptanceId: "acc-1",
  outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: PNG_SHA, byteLength: PNG.byteLength,
  humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-11-14T13:00:00.000Z", ...overrides,
});

function character(overrides = {}) {
  return {
    id: ID,
    name: "Bandwidth",
    description: "",
    image: HEADSHOT,
    sourceArtifact: {
      ref: HEADSHOT, artifactId: `sha256:${HEAD_SHA}`, artifactSha256: HEAD_SHA, byteLength: 2048,
      provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-11-01T10:00:00.000Z",
    },
    castForm: { embodiment: "human", form: "a woman", pronoun: "she" },
    views: { headshot: HEADSHOT, body: BODY, side: SIDE, back: BACK },
    viewProvenance: { back: provenance() },
    looks: [
      { id: "look-casual", name: "Casual", description: "", image: LOOK, imageProvenance: null },
      { id: "look-empty", name: "Unrendered", description: "", image: null },
    ],
    defaultLookId: "look-casual",
    versions: [],
    promptId: null,
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-14T13:00:00.000Z",
    ...overrides,
  };
}

function receipt({ candidate = true } = {}) {
  return {
    status: "available",
    runId: "run-back-1",
    run: { id: "run-back-1", kind: "workflow-package", status: "succeeded", createdAt: "2026-11-14T12:50:00.000Z", finishedAt: "2026-11-14T12:52:00.000Z" },
    links: {
      "workflow-package": {
        link: "workflow-package", state: "present", explicit: true,
        latestEvent: {
          payload: {
            packageId: "flux2-klein-base-4b-edit",
            resource: candidate ? {
              type: "character-reference", id: ID,
              sourceSnapshot: {
                candidate: {
                  recipe: { id: KLEIN_BACK.recipe.id, version: KLEIN_BACK.recipe.version, promptOrigin: "artist-edited" },
                  intent: { exactPrompt: WORDS, exactPromptSha256: "5".repeat(64), seed: 424242 },
                  sourceArtifact: { selectedFrom: { kind: "managed-view", view: "body" }, artifactSha256: "6".repeat(64) },
                },
                acceptance: {},
              },
            } : { type: "character-reference", id: ID },
          },
        },
      },
    },
  };
}

/**
 * The HTTP the card makes, stood in for, with every request kept. `adapters` and `runs` are the registry's and the
 * training runs' answers; the picture's bytes are the PNG above for every view.
 */
function server(context, { receiptBody = receipt(), adapters = [], runs = [] } = {}) {
  const requests = [];
  context.mock.method(globalThis, "fetch", async (url) => {
    const at = String(url);
    requests.push(at);
    if (at.startsWith("/api/comfy/view?")) return new Response(PNG, { headers: { "content-type": "image/png", "last-modified": "Fri, 14 Nov 2026 12:52:00 GMT" } });
    if (at.startsWith("/api/receipts/")) return Response.json(receiptBody);
    if (at === "/api/adapters?state=available") return Response.json({ adapters });
    if (at === "/api/training/runs") return Response.json({ runs, offers: {} });
    return Response.json({ error: `unexpected ${at}` }, { status: 500 });
  });
  return requests;
}

async function mount({ record = character(), view = "back", mode = "easy", effects = false, ...callbacks } = {}) {
  const runtime = await componentRuntime({ mountEffects: effects, clientModules: ["@/components/cast/reference-pack"] });
  const { CharacterReferenceDetail } = await runtime.load("@/components/cast/reference-pack");
  const state = { view, navigations: [], closed: 0, uploads: 0, opens: 0 };
  const draw = () => runtime.render(CharacterReferenceDetail, {
    character: record,
    managedReferenceEngine: "flux2-klein-base",
    mode,
    view: state.view,
    image: record.views[state.view],
    available: ["headshot", "body", "side", "back"].filter((entry) => record.views[entry]),
    provenance: record.viewProvenance?.[state.view],
    versions: [],
    onNavigate: (next) => { state.navigations.push(next); state.view = next; },
    onClose: () => { state.closed += 1; },
    onUpload: callbacks.onUpload === null ? undefined : () => { state.uploads += 1; },
    onOpenGenerationWorkbench: () => { state.opens += 1; },
  });
  const settle = async (rounds = 12) => {
    for (let round = 0; round < rounds; round += 1) {
      draw();
      await runtime.flushEffects();
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    return draw();
  };
  return { runtime, state, draw, settle };
}

const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const root = (tree) => renderedNodes(tree, (node) => node.props?.["data-character-reference-card"] !== undefined)[0];
const stage = (tree) => renderedNodes(tree, (node) => node.props?.["data-character-reference-stage"] !== undefined)[0].props["data-character-reference-stage"];
const stripItem = (tree, key) => renderedNodes(tree, (node) => node.type === "button" && node.props["data-character-card-item"] === key)[0];
const button = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && text(node) === label);
const keyDown = (tree, key, extra = {}) => root(tree).props.onKeyDown({ key, metaKey: false, ctrlKey: false, altKey: false, preventDefault() {}, ...extra });
const picture = (tree) => renderedNodes(tree, (node) => node.type === "img" && typeof node.props.onClick === "function")[0];

test("1. the filmstrip holds every view and every look with a picture; a view goes through onNavigate, a look shows in place, and ← → wrap", async () => {
  const { state, draw } = await mount({ view: "headshot" });
  let tree = draw();
  const keys = renderedNodes(tree, (node) => node.type === "button" && node.props["data-character-card-item"]).map((node) => node.props["data-character-card-item"]);
  assert.deepEqual(keys, ["view:headshot", "view:body", "view:side", "view:back", "look:look-casual"], "four views and the one look that has a picture, in pack order");
  assert.equal(stripItem(tree, "view:headshot").props["aria-current"], "true");
  assert.match(text(tree), /Character Bandwidth/, "the identity header names the character");
  assert.match(text(tree), /she · a woman · human/, "with its cast form as recorded");
  assert.match(text(tree), /Ready/, "and the studio's own Ready rule");

  await clickRendered(stripItem(tree, "view:side"));
  tree = draw();
  assert.deepEqual(state.navigations, ["side"], "a view is the parent's: onNavigate");
  assert.equal(root(tree).props["data-character-reference-card"], "side");
  assert.equal(stripItem(tree, "view:side").props["aria-current"], "true");

  await clickRendered(stripItem(tree, "look:look-casual"));
  tree = draw();
  assert.deepEqual(state.navigations, ["side"], "a look is shown in place, not through onNavigate");
  assert.equal(root(tree).props["data-character-reference-card"], "look:look-casual");
  assert.match(text(tree), /Look · Casual/);
  assert.match(text(tree), /Default look/, "the record's default look is said");
  assert.equal(button(tree, "↑ Replace with my image").length, 0, "a look offers none of the view's actions");
  assert.equal(button(tree, "↻ Regenerate").length, 0);
  assert.match(text(tree), /A look is changed in Look plans, under the reference pack\./);
  assert.equal(button(tree, "Close").length, 1, "Close stays");

  keyDown(tree, "ArrowRight");
  tree = draw();
  assert.deepEqual(state.navigations, ["side", "headshot"], "→ from the last picture wraps to the first, a view");
  assert.equal(root(tree).props["data-character-reference-card"], "headshot");
  assert.equal(button(tree, "↻ Regenerate").length, 1, "back on a view, its actions are back");

  keyDown(tree, "ArrowLeft");
  tree = draw();
  assert.equal(root(tree).props["data-character-reference-card"], "look:look-casual", "← from the first wraps to the last, the look");

  await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Previous: Back")[0]);
  tree = draw();
  assert.deepEqual(state.navigations, ["side", "headshot", "back"], "the round ‹ walks the same strip");
});

test("2. Fit and 1:1: F switches, the switch over the picture sets it, a press on the picture opens 1:1 and a second returns to Fit", async () => {
  const { draw } = await mount();
  let tree = draw();
  assert.equal(stage(tree), "fit", "the card opens fitted");

  keyDown(tree, "f");
  tree = draw();
  assert.equal(stage(tree), "1:1", "F opens 1:1");
  keyDown(tree, "f", { ctrlKey: true });
  tree = draw();
  assert.equal(stage(tree), "1:1", "Ctrl+F is the browser's find, not the card's");
  keyDown(tree, "F");
  tree = draw();
  assert.equal(stage(tree), "fit", "F again returns to Fit");

  const [oneToOne] = button(tree, "1:1");
  assert.equal(oneToOne.props["aria-pressed"], false);
  await clickRendered(oneToOne);
  tree = draw();
  assert.equal(stage(tree), "1:1", "the switch sets 1:1");
  assert.equal(button(tree, "1:1")[0].props["aria-pressed"], true, "and says so");
  await clickRendered(button(tree, "Fit")[0]);
  tree = draw();
  assert.equal(stage(tree), "fit");

  const element = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }), naturalWidth: 1000, naturalHeight: 1500 };
  picture(tree).props.onClick({ currentTarget: element, clientX: 300, clientY: 60 });
  tree = draw();
  assert.equal(stage(tree), "1:1", "a press on the fitted picture opens 1:1");
  picture(tree).props.onClick({ currentTarget: element, clientX: 300, clientY: 60 });
  tree = draw();
  assert.equal(stage(tree), "fit", "a press at 1:1 returns to Fit");

  // 1:1 opens on the spot pressed, letterbox taken off: a 1000×1500 picture fitted in 600×600 is drawn 400×600 at x 100.
  assert.deepEqual(characterReferenceZoomPoint({ left: 0, top: 0, width: 600, height: 600 }, { width: 1000, height: 1500 }, { x: 300, y: 60 }), { x: 0.5, y: 0.1 });
  assert.deepEqual(characterReferenceZoomPoint({ left: 0, top: 0, width: 600, height: 600 }, { width: 1000, height: 1500 }, { x: 20, y: 700 }), { x: 0, y: 1 }, "a press on the letterbox is clamped to the picture's edge");
});

test("3. the facts render from the record: the file's own pixels, format, size and SHA-256 against the adoption's bytes, and the receipt's engine, Recipe, seed, source and words", async (context) => {
  const requests = server(context);
  const { draw, settle } = await mount({ effects: true });
  let tree = await settle();
  picture(tree).props.onLoad({ currentTarget: { naturalWidth: 1024, naturalHeight: 1536 } });
  tree = draw();
  const card = text(tree);

  assert.ok(requests.includes("/api/receipts/run-back-1"), "the adopted Run's receipt is read");
  assert.match(card, /Generated/);
  assert.match(card, /Adopted after review/);
  assert.match(card, /Pixels 1024 × 1536/, "pixels from the loaded picture");
  assert.match(card, /Format PNG/, "the format from the file's own signature");
  assert.match(card, /File size 4 KB/);
  assert.ok(card.includes(`SHA-256 ${PNG_SHA.slice(0, 12)}…`), "the hash of the bytes served, short");
  assert.equal(renderedNodes(tree, (node) => node.props?.title === PNG_SHA).length > 0, true, "and in full on hover");
  assert.match(card, /✓ The same bytes recorded at the reviewed adoption/, "checked against the adoption's recorded bytes");

  assert.match(card, /Engine FLUX\.2 klein/, "the engine of the Recipe the receipt's candidate names");
  assert.ok(card.includes(`Recipe ${KLEIN_BACK.recipe.id}@${KLEIN_BACK.recipe.version}`));
  assert.match(card, /Seed 424242/);
  assert.match(card, /Drawn from Front Full-Body · 666666666666…/);
  assert.match(card, /Words · Your words/, "whose words, from the candidate's promptOrigin");
  assert.ok(card.includes(WORDS), "and the exact words");
  assert.match(card, /Adopted by producer/);
  assert.equal(renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/runs/run-back-1").length, 1, "the full receipt is one link away");
  assert.doesNotMatch(card, /similarity|likeness score|identity score/i, "no score of any kind");
});

test("4. what the record does not keep is said, and no receipt is read for it", async (context) => {
  // An upload: no Run made it, and its upload time is its file name's.
  let requests = server(context);
  let mounted = await mount({ view: "headshot", effects: true });
  let card = text(await mounted.settle());
  const uploaded = new Date(1790000000000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  assert.ok(card.includes(`Uploaded on ${uploaded}.`), card.slice(0, 600));
  assert.match(card, /An uploaded picture: no Run, Recipe, seed or words made it\./);
  assert.match(card, /Identity source · Selected 2026-11-01/, "the selected source is said where it is used");
  assert.ok(!requests.some((url) => url.startsWith("/api/receipts/")), "no receipt is read for an upload");
  mounted.runtime.dispose();

  // A generated view with no adoption: its Run is not known here.
  context.mock.restoreAll();
  requests = server(context);
  mounted = await mount({ view: "side", effects: true, record: character({ castForm: null }) });
  card = text(await mounted.settle());
  assert.match(card, /Adoption not recorded/);
  assert.match(card, /Not recorded: no reviewed adoption names this picture’s Run, so its engine, seed and words are not known here\./);
  assert.match(card, /Form not recorded/, "a character with no cast form says so");
  assert.match(card, /No bytes are recorded for this picture; its hash is read from the file now\./);
  assert.ok(!requests.some((url) => url.startsWith("/api/receipts/")), "no receipt is read without an adoption");
  mounted.runtime.dispose();

  // An adoption whose receipt keeps no candidate: the adoption is said, the engine, seed and words are not recorded.
  context.mock.restoreAll();
  server(context, { receiptBody: receipt({ candidate: false }) });
  mounted = await mount({ view: "back", effects: true });
  card = text(await mounted.settle());
  assert.match(card, /The Run’s receipt keeps no candidate, so its engine, seed and words are not recorded here\./);
  assert.match(card, /Engine not recorded/);
  assert.match(card, /Seed not recorded/);
  assert.match(card, /Adopted by producer/, "the character's own adoption record is still shown");
  assert.doesNotMatch(card, /Words ·/);
});

test("5. the trained adapter is named only when one of this character's training runs has a finalized save point", async (context) => {
  const adapter = (sha, runId, state, step) => ({ sha256: sha.repeat(64), subject: "Bandwidth", trigger: "hband", state, stateReason: state === "available" ? "her face at last" : null, provenance: { trainingRunId: runId, checkpointStep: step } });
  const runs = [{ run: { runId: "run-hers", subjectId: ID } }, { run: { runId: "run-other", subjectId: "someone-else" } }];
  let requests = server(context, {
    adapters: [adapter("b", "run-hers", "available", 2000), adapter("c", "run-other", "available", 1500), adapter("d", "run-hers", "candidate", 1000)],
    runs,
  });
  let mounted = await mount({ effects: true });
  let tree = await mounted.settle();
  const named = renderedNodes(tree, (node) => node.props?.["data-character-adapter"] !== undefined);
  assert.deepEqual(named.map((node) => text(node)), ["◆ Bandwidth · step 2000 · finalized"], "her finalized save point, named as Train names it, and nobody else's");
  assert.match(named[0].props.title, /“hband” in your words calls her up/, "with the trigger and her pronoun");
  assert.ok(requests.includes("/api/training/runs"), "the runs are read to tie the adapter to her");
  mounted.runtime.dispose();

  context.mock.restoreAll();
  requests = server(context, { adapters: [] });
  mounted = await mount({ effects: true });
  tree = await mounted.settle();
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-character-adapter"] !== undefined).length, 0, "nothing finalized, no adapter line");
  assert.doesNotMatch(text(tree), /finalized/);
  assert.ok(!requests.includes("/api/training/runs"), "and the runs are not read when the registry lists none");
  mounted.runtime.dispose();

  assert.equal(characterAdapterName({ subject: "Zero", provenance: { checkpointStep: null } }), "Zero · final save · finalized");
  assert.deepEqual(characterFinalizedAdapters({ adapters: [adapter("e", "run-hers", "available", 500)] }, { runs: [] }, ID), [], "an adapter whose run is not listed is not hers");
});

test("6. the recorded readers: an upload's time, a format by signature, a receipt's candidate and a motion reference panel", () => {
  assert.equal(characterReferenceUploadedAt("upload-3q-left-1790000000000.webp"), new Date(1790000000000).toISOString());
  assert.equal(characterReferenceUploadedAt("back_00003_.png"), null, "a generated file has no upload time");
  assert.equal(characterReferencePictureFormat(PNG), "PNG");
  assert.equal(characterReferencePictureFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "JPEG");
  assert.equal(characterReferencePictureFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), "WebP");
  assert.equal(characterReferencePictureFormat(new Uint8Array([1, 2, 3])), null);

  const facts = characterReferenceRunFacts(receipt());
  assert.equal(facts.engine, "FLUX.2 klein");
  assert.equal(facts.seed, 424242);
  assert.deepEqual(facts.drawnFrom, { view: "body", sha256: "6".repeat(64) });
  assert.equal(characterReferenceRunFacts(receipt({ candidate: false })), null, "no candidate, no facts");
  assert.equal(characterReferenceRunFacts({ status: "legacy-unreceipted" }), null);

  const record = character({ motionReference: { panels: [{ view: "body", sha256: "7".repeat(64) }, { view: "back", sha256: PNG_SHA }], composedAt: "2026-11-02T09:00:00.000Z" } });
  assert.deepEqual(characterReferenceUses(record, "back", BACK, PNG_SHA).map((use) => [use.label, use.tone]), [["Motion reference", "good"]], "a panel of these exact bytes");
  assert.match(characterReferenceUses(record, "body", BODY, "8".repeat(64))[0].detail, /from an earlier picture/, "a panel composed from other bytes says so");
});
