import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { clickRendered, componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import * as R from "@/lib/projects/character-managed-reference-recipe";

/*
 * THE WORDS IN THE STUDIO, MOUNTED (2026-09-28). The real Easy and Advanced
 * workbenches, the real api-client, the real click handlers; only fetch is
 * intercepted, so what is asserted is the exact HTTP body each click sends.
 *
 * The owner asked to see the default words and change them before he
 * regenerates the klein Back that drew legs. What must hold:
 *   - someone who never opens the words sends exactly what was sent before;
 *   - edited words travel byte for byte, Reset sends none, Discard keeps them;
 *   - a candidate whose words or Image 1 are not the ones shown is never accepted;
 *   - the advisory speaks and blocks nothing;
 *   - the 5090's lane shows and sends nothing new.
 */
const BACK = R.CHARACTER_BACK_KLEIN_MANAGED_REFERENCE_RECIPE;
const QWEN_BACK = R.CHARACTER_BACK_MANAGED_REFERENCE_RECIPE;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const EDITED = "  Image 1 is the subject. Turn it all the way around,\nthe whole figure down to its lowest point.  ";
const CHARACTER_ID = "words-wisp";
const HEADSHOT = { filename: "upload-headshot-1.png", subfolder: `character-library/${CHARACTER_ID}`, type: "output" };
const BODY = { filename: "upload-body-2.png", subfolder: `character-library/${CHARACTER_ID}`, type: "output" };
const CHARACTER = {
  id: CHARACTER_ID, name: "Words Wisp", description: "", image: HEADSHOT,
  sourceArtifact: {
    ref: HEADSHOT, artifactId: `sha256:${"a".repeat(64)}`, artifactSha256: "a".repeat(64), byteLength: 10,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-18T10:00:00.000Z",
  },
  views: { headshot: HEADSHOT, body: BODY }, versions: [], promptId: null,
  createdAt: "2026-09-18T10:00:00.000Z", updatedAt: "2026-09-18T10:05:00.000Z",
};

function candidateWith({ words = BACK.exactPrompt, origin = "recipe-authored-candidate", id = "00000000-0000-4000-8000-0000000000c1", seed = 77, imageOne = BODY, definition = BACK } = {}) {
  return {
    version: 1, id, characterId: CHARACTER_ID, targetView: definition.targetView, characterRevision: CHARACTER.updatedAt,
    recipe: { id: definition.recipe.id, version: definition.recipe.version, qualification: "candidate", scope: definition.scope, promptOrigin: origin, promptSubmission: "byte-exact-after-producer-acceptance" },
    package: { artifactId: "pkg", revisionId: "rev", rawSourceSha256: "1".repeat(64), sourceGraphSha256: "2".repeat(64), modelManifestSha256: "3".repeat(64), operationalStatusAtIssue: "sovereign" },
    sourceArtifact: { ref: imageOne, artifactId: `sha256:${"b".repeat(64)}`, artifactSha256: "b".repeat(64), byteLength: 20, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "body" }, selectedAt: CHARACTER.sourceArtifact.selectedAt },
    sourceSnapshotSha256: "4".repeat(64),
    targetSlot: { state: "empty" },
    targetSlotSnapshotSha256: "5".repeat(64),
    intent: {
      exactPrompt: words, exactPromptSha256: sha(words), seed, subjectDescription: null,
      ...(origin === "artist-edited" ? { recipeDefaultPromptSha256: sha(definition.exactPrompt) } : {}),
    },
    intentSha256: "6".repeat(64), issuedAt: "2026-09-28T12:00:00.000Z", candidateSha256: "7".repeat(64),
  };
}

function acceptanceFor(candidate) {
  return {
    version: 1, id: "00000000-0000-4000-8000-0000000000a1", acceptanceSha256: "8".repeat(64), kind: "producer-input-acceptance",
    characterId: candidate.characterId, targetView: candidate.targetView, candidateId: candidate.id, candidateSha256: candidate.candidateSha256,
    exactPromptSha256: candidate.intent.exactPromptSha256, intentSha256: candidate.intentSha256, sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256, characterRevision: candidate.characterRevision, acceptedAt: "2026-09-28T12:01:00.000Z",
  };
}

function projectionWith(overrides = {}, definition = BACK) {
  return {
    version: 1, characterId: CHARACTER_ID, targetView: definition.targetView, state: "ready", reason: null,
    candidate: null, acceptance: null, run: null, runProjectionError: null, retired: null,
    ...(definition.engine === "flux2-klein-base"
      ? { words: { recipeDefault: { exactPrompt: definition.exactPrompt, exactPromptSha256: sha(definition.exactPrompt) }, adopted: null } }
      : {}),
    execution: { available: true, packageId: "pkg", packageRevision: "rev", modelManifestSha256: "3".repeat(64), exactPromptSha256: definition.exactPromptSha256, operationalStatus: "sovereign", reason: "Drawn on this machine." },
    ...overrides,
  };
}

/**
 * A fake server behind fetch: the projection, then what each POST returns.
 * `issued(body)` decides the candidate an issue returns (the words and Image 1
 * it binds), so a test can make the server disagree with the screen.
 */
function server(t, { initial = projectionWith(), issued = (body) => candidateWith(body.exactPrompt === undefined ? {} : { words: body.exactPrompt, origin: "artist-edited" }), definition = BACK, runStatus = { phase: "completed", output: null, queuePosition: -1, error: null } } = {}) {
  const calls = [];
  let current = initial;
  const base = `/api/characters/${CHARACTER_ID}/references/${definition.targetView}`;
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body });
    if (method === "GET" && url === base) return Response.json(current);
    if (method === "POST" && url === `${base}/candidates`) {
      const candidate = issued(JSON.parse(init.body));
      current = projectionWith({ state: "candidate", candidate }, definition);
      return Response.json({ ...current, outcome: "issued" }, { status: 201 });
    }
    if (method === "POST" && url.endsWith("/accept")) {
      current = { ...current, state: "accepted", acceptance: acceptanceFor(current.candidate) };
      return Response.json({ ...current, outcome: "accepted" });
    }
    if (method === "POST" && url.endsWith("/run")) {
      return Response.json({ runId: "00000000-0000-4000-8000-0000000000f1", status: "queued", receiptPath: "/runs/x" });
    }
    if (url.startsWith("/api/comfy/status/")) return Response.json(runStatus);
    if (method === "GET" && url.includes("/runs/")) {
      return Response.json({
        characterId: CHARACTER_ID, candidateId: current.candidate.id, candidateSha256: current.candidate.candidateSha256,
        acceptanceId: current.acceptance?.id, acceptanceSha256: current.acceptance?.acceptanceSha256, runId: current.run?.id,
        outputCandidateSha256: "9".repeat(64), outputReceipt: { eventId: "c".repeat(64), sha256: "d".repeat(64), byteLength: 5, mediaKind: "image" },
        output: { href: "/api/comfy/view?filename=back_00001_.png", contentSha256: "d".repeat(64) }, review: null,
      });
    }
    if (url === "/api/gpu") return Response.json({ available: false });
    assert.fail(`unexpected ${method} ${url}`);
  });
  return {
    calls,
    issues: () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/candidates")).map((call) => call.body),
    accepts: () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/accept")),
  };
}

async function mount(t, { mode = "easy", definition = BACK, character = CHARACTER, timers = null } = {}) {
  const oldWindow = globalThis.window, oldSource = globalThis.EventSource;
  // Timers are inert: no poll or telemetry tick runs between the explicit settles.
  // Window listeners are kept, so a test can press a key the way a browser delivers it.
  const listeners = new Map();
  let closed = 0;
  globalThis.window = {
    addEventListener(type, listener) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(listener); },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    // With `timers` (a Map), a timeout waits there until the test ticks it; without, it never fires.
    setTimeout: (fn) => { if (!timers) return 0; const id = timers.size + 1 + Math.max(0, ...timers.keys()); timers.set(id, fn); return id; },
    clearTimeout(id) { timers?.delete(id); }, setInterval: () => 0, clearInterval() {},
  };
  globalThis.EventSource = class { close() {} };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/cast/character-side-profile-workbench"] });
  const { RegisteredCharacterManagedReferenceWorkbench } = await runtime.load("@/components/cast/character-side-profile-workbench");
  let tree;
  const draw = () => (tree = runtime.render(RegisteredCharacterManagedReferenceWorkbench, {
    definition, character, mode, onClose() { closed += 1; }, onCharacterAdopted() {},
  }));
  async function settle() { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); }
  t.after(() => {
    runtime.dispose();
    if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
    if (oldSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = oldSource;
  });
  await settle();
  return {
    settle,
    get tree() { return tree; },
    async click(label) { await clickRendered(renderedButton(draw(), label)); return settle(); },
    async type(text) {
      const [box] = renderedNodes(draw(), (node) => node.type === "textarea" && /^Words bound to the /.test(node.props["aria-label"] ?? ""));
      assert.ok(box, "the words box is open");
      box.props.onChange({ target: { value: text } });
      return settle();
    },
    text: () => renderedText(draw()).replace(/\s+/g, " "),
    /** Fire every timeout now pending (the 2.5 s asks-again), then let their answers land. */
    async tick() {
      const due = [...timers.values()];
      timers.clear();
      for (const fn of due) fn();
      for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
      return settle();
    },
    /** How many times the workbench asked its host to close. */
    get closed() { return closed; },
    async press(key) {
      for (const listener of [...(listeners.get("keydown") ?? [])]) listener({ key });
      return settle();
    },
    async clickBackdrop() {
      const [backdrop] = renderedNodes(draw(), (node) => node.props?.role === "presentation");
      assert.ok(backdrop, "the dialog's backdrop is rendered");
      backdrop.props.onClick({ preventDefault() {}, stopPropagation() {} });
      return settle();
    },
    wordsBox() {
      const [box] = renderedNodes(draw(), (node) => node.type === "textarea" && /^Words bound to the /.test(node.props["aria-label"] ?? ""));
      return box ?? null;
    },
  };
}

test("Easy: the words and Image 1 are on screen before Generate, and someone who never opens them sends exactly what was sent before", async (t) => {
  const fake = server(t);
  const ui = await mount(t);
  const text = ui.text();
  assert.match(text, /Words and picture/);
  assert.match(text, /Recipe default/);
  assert.match(text, /Image 1 · your uploaded Full Body/, "the uploaded body, not the headshot the identity source names");
  assert.ok(text.includes(BACK.exactPrompt.slice(0, 80)), "the default words themselves are shown");
  const [image] = renderedNodes(ui.tree, (node) => node.type === "img" && node.props.alt === "Image 1: your uploaded Full Body");
  assert.match(image.props.src, /upload-body-2\.png/);
  await ui.click("Generate");
  assert.deepEqual(fake.issues(), ['{"seed":"another"}'], "the one-click body, byte for byte");
  assert.equal(fake.accepts().length, 1);
  assert.equal(fake.calls.filter((call) => call.url.endsWith("/run")).length, 1, "and the Run is admitted");
});

test("Easy: edited words travel byte for byte, the diff marker shows, and Reset to Recipe default sends none", async (t) => {
  const fake = server(t);
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  assert.match(ui.text(), /Edited · differs from the Recipe default/);
  await ui.click("Reset to Recipe default");
  assert.match(ui.text(), /Recipe default/);
  assert.doesNotMatch(ui.text(), /Edited · differs/);
  await ui.type(EDITED);
  await ui.click("Generate");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }]);
  assert.equal(JSON.parse(fake.issues()[0]).exactPrompt, EDITED, "no trim, no append");
  assert.equal(fake.accepts().length, 1, "the candidate carries the words shown, so it is accepted");
});

test("Easy: Reset before Generate sends no words at all", async (t) => {
  const fake = server(t);
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Reset to Recipe default");
  await ui.click("Generate");
  assert.deepEqual(fake.issues(), ['{"seed":"another"}']);
});

test("Easy: an accepted candidate with other words than the ones on screen is not run; the edited words are issued instead", async (t) => {
  const prepared = candidateWith();
  const fake = server(t, { initial: projectionWith({ state: "accepted", candidate: prepared, acceptance: acceptanceFor(prepared) }) });
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Generate");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }], "a new candidate for the words on screen");
  const runs = fake.calls.filter((call) => call.url.endsWith("/run"));
  assert.equal(runs.length, 1);
  assert.equal(JSON.parse(runs[0].body).exactPromptSha256, sha(EDITED), "the Run is the edited candidate's, never the default one prepared earlier");
});

test("Easy: a candidate whose words are not the ones shown is never accepted", async (t) => {
  const fake = server(t, { issued: () => candidateWith({ words: `${EDITED} and legs`, origin: "artist-edited" }) });
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Generate");
  assert.equal(fake.issues().length, 1);
  assert.equal(fake.accepts().length, 0, "nothing accepted");
  assert.match(ui.text(), /carries words other than the ones shown here, so nothing was accepted/);
});

test("Easy: a candidate whose Image 1 is not the one shown is never accepted", async (t) => {
  const other = { ...BODY, filename: "upload-body-9.png" };
  const fake = server(t, { issued: () => candidateWith({ imageOne: other }) });
  const ui = await mount(t);
  await ui.click("Generate");
  assert.equal(fake.accepts().length, 0);
  assert.match(ui.text(), /binds another Image 1 than the one shown here \(upload-body-9\.png\)/);
});

test("Easy: the advisory speaks and blocks nothing", async (t) => {
  const fake = server(t);
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(`${BACK.exactPrompt} No legs.`);
  assert.match(ui.text(), /"no legs" can draw legs/);
  await ui.click("Generate");
  assert.equal(fake.issues().length, 1, "an advisory never disables Generate");
});

test("Easy: words that cannot be bound hold Generate with the reason, and nothing is issued", async (t) => {
  const fake = server(t);
  const blank = await mount(t);
  await blank.click("Edit words");
  await blank.type("   ");
  assert.match(blank.text(), /The words cannot be empty/);
  assert.equal(renderedButton(blank.tree, "Generate").props.disabled, true);
  assert.deepEqual(fake.issues(), []);
});

test("Easy: the comparison shows whose words drew it, and Discard draws again with the artist's words", async (t) => {
  const edited = candidateWith({ words: EDITED, origin: "artist-edited" });
  const fake = server(t, {
    initial: projectionWith({
      state: "accepted", candidate: edited, acceptance: acceptanceFor(edited),
      run: { id: "00000000-0000-4000-8000-0000000000e1", status: "succeeded", candidateId: edited.id, acceptanceId: "00000000-0000-4000-8000-0000000000a1", error: null, createdAt: "x", updatedAt: "x", startedAt: null, finishedAt: null, receiptPath: "/runs/e1" },
    }),
  });
  const ui = await mount(t);
  const text = ui.text();
  assert.match(text, /Compare Back|Generation proof/);
  assert.match(text, /Your words · sha256:/);
  assert.match(text, /Edited · differs from the Recipe default/, "prefilled from the candidate's own words, never opened");
  await ui.click("↻ Discard · generate a new one");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }], "another draw of HIS words");
});

test("Advanced: the words and Image 1 are shown before Prepare, and unedited words send what was always sent", async (t) => {
  const fake = server(t);
  const ui = await mount(t, { mode: "advanced" });
  assert.match(ui.text(), /Words and picture/);
  assert.match(ui.text(), /managed body/, "the uploaded Full Body is named as Image 1 before issue");
  await ui.click("Prepare exact preview");
  assert.deepEqual(fake.issues(), ["{}"], "unedited: the Advanced body it always sent");
});

test("Advanced: edited words are bound by Prepare exact preview and then shown read only as the artist's", async (t) => {
  const fake2 = server(t);
  const edited = await mount(t, { mode: "advanced" });
  await edited.click("Edit words");
  await edited.type(EDITED);
  await edited.click("Prepare exact preview");
  assert.deepEqual(fake2.issues().map((body) => JSON.parse(body)), [{ exactPrompt: EDITED }]);
  const after = edited.text();
  assert.match(after, /Full exact prompt · read only/, "once bound, the words are read only");
  assert.match(after, /Your words/);
  assert.match(after, /your words replace the Recipe default sha256:/);
});

test("the 5090's lane shows no words panel and sends what it always sent", async (t) => {
  const fake = server(t, { initial: projectionWith({}, QWEN_BACK), definition: QWEN_BACK, issued: () => candidateWith({ definition: QWEN_BACK, words: QWEN_BACK.exactPrompt }) });
  const ui = await mount(t, { definition: QWEN_BACK });
  assert.doesNotMatch(ui.text(), /Words and picture|Edit words/);
  await ui.click("Generate");
  assert.deepEqual(fake.issues(), ["{}"], "a headshot-sourced 5090 Back keeps the Recipe's seed and sends an empty body");
});

test("the 5090's Discard still asks for another seed and nothing else", async (t) => {
  const done = candidateWith({ definition: QWEN_BACK, words: QWEN_BACK.exactPrompt });
  const fake = server(t, {
    definition: QWEN_BACK,
    initial: projectionWith({
      state: "accepted", candidate: done, acceptance: acceptanceFor(done),
      run: { id: "00000000-0000-4000-8000-0000000000e2", status: "succeeded", candidateId: done.id, acceptanceId: "00000000-0000-4000-8000-0000000000a1", error: null, createdAt: "x", updatedAt: "x", startedAt: null, finishedAt: null, receiptPath: "/runs/e2" },
    }, QWEN_BACK),
    issued: () => candidateWith({ definition: QWEN_BACK, words: QWEN_BACK.exactPrompt }),
  });
  const ui = await mount(t, { definition: QWEN_BACK });
  assert.doesNotMatch(ui.text(), /Words and picture|Your words|Recipe default ·/);
  await ui.click("↻ Discard · generate a new one");
  assert.deepEqual(fake.issues(), ['{"seed":"another"}']);
});

test("the receipt page says whose words a klein Run bound, and says nothing new on any other Run", async (t) => {
  const { GENERATION_RECEIPT_LINKS } = await import("@/lib/receipts/types");
  const receiptFor = (candidate) => ({
    status: "available", runId: "run-1", run: null, evidenceEpoch: "epoch", artifacts: { inputs: [], outputs: [] }, history: [], message: null, unavailableReason: null,
    links: Object.fromEntries(GENERATION_RECEIPT_LINKS.map((link) => [link, {
      state: link === "workflow-package" ? "present" : "missing", explicit: link === "workflow-package",
      latestEvent: link === "workflow-package"
        ? { sequence: 1, eventId: "e".repeat(64), payloadSha256: "f".repeat(64), recordedAt: "2026-09-28T12:00:00.000Z", link, state: "present", payload: { resource: { sourceSnapshot: { candidate } } } }
        : null,
    }])),
  });
  const cases = [
    [candidateWith({ words: EDITED, origin: "artist-edited" }), /Words bound: the artist's own \(sha256:[0-9a-f]{64}\), not the Recipe default \(sha256:[0-9a-f]{64}\)/],
    [candidateWith(), /Words bound: the Recipe default \(sha256:[0-9a-f]{64}\)/],
    [candidateWith({ definition: QWEN_BACK, words: QWEN_BACK.exactPrompt }), null],
  ];
  for (const [candidate, expected] of cases) {
    t.mock.method(globalThis, "fetch", async () => Response.json(receiptFor(candidate)));
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/receipts/generation-receipt-view"] });
    const { GenerationReceiptView } = await runtime.load("@/components/receipts/generation-receipt-view");
    runtime.render(GenerationReceiptView, { runId: "run-1" });
    await runtime.flushEffects();
    const text = renderedText(runtime.render(GenerationReceiptView, { runId: "run-1" })).replace(/\s+/g, " ");
    runtime.dispose();
    assert.match(text, /Run run-1/, "the receipt rendered");
    if (expected) assert.match(text, expected);
    else assert.doesNotMatch(text, /Words bound/, "the 5090's receipt page is unchanged");
  }
});

test("the view the character holds says whose words drew it, beside its adoption facts", async (t) => {
  const BACK_VIEW = { filename: "back_00001_.png", subfolder: "character-library/back-candidates/r1", type: "output" };
  const adoptedCandidateId = "00000000-0000-4000-8000-0000000000d1";
  const character = {
    ...CHARACTER,
    views: { ...CHARACTER.views, back: BACK_VIEW },
    viewProvenance: { back: {
      version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-1", runId: "run-1", candidateId: adoptedCandidateId, acceptanceId: "acc-1",
      outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 4321,
      humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-28T13:00:00.000Z",
    } },
  };
  server(t, { initial: projectionWith({
    words: {
      recipeDefault: { exactPrompt: BACK.exactPrompt, exactPromptSha256: sha(BACK.exactPrompt) },
      adopted: { candidateId: adoptedCandidateId, promptOrigin: "artist-edited", exactPromptSha256: sha(EDITED), recipeDefaultPromptSha256: sha(BACK.exactPrompt) },
    },
  }) });
  const ui = await mount(t, { character });
  const [facts] = renderedNodes(ui.tree, (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":CharacterReferenceFacts"));
  assert.ok(facts, "the current reference's facts are rendered");
  assert.equal(facts.props.words, `Your words · sha256:${sha(EDITED).slice(0, 12)}…`);
});

test("the adoption facts print the words line when given one, and nothing new when not", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/cast/reference-pack"] });
  const { CharacterReferenceFacts } = await runtime.load("@/components/cast/reference-pack");
  const provenance = {
    version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-1", runId: "run-1", candidateId: "cand-1", acceptanceId: "acc-1",
    outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 4321,
    humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-28T13:00:00.000Z",
  };
  const withWords = renderedText(runtime.render(CharacterReferenceFacts, { source: "generated artifact", provenance, recipe: BACK, words: "Your words · sha256:abc…" }));
  assert.match(withWords, /Words\s+Your words · sha256:abc…/);
  const without = renderedText(runtime.render(CharacterReferenceFacts, { source: "generated artifact", provenance, recipe: QWEN_BACK }));
  assert.doesNotMatch(without, /Words/);
  runtime.dispose();
});

test("Easy: Resume generation is offered only while the accepted candidate carries the words on screen", async (t) => {
  const prepared = candidateWith();
  const character = { ...CHARACTER, views: { ...CHARACTER.views, back: { filename: "upload-back-3.png", subfolder: `character-library/${CHARACTER_ID}`, type: "output" } } };
  server(t, { initial: projectionWith({ state: "accepted", candidate: prepared, acceptance: acceptanceFor(prepared) }) });
  const ui = await mount(t, { character });
  assert.ok(renderedButton(ui.tree, "Resume generation"), "the prepared candidate is the one on screen");
  await ui.click("Edit words");
  await ui.type(EDITED);
  assert.ok(renderedButton(ui.tree, "Generate replacement"), "other words make a new candidate, and the button says so");
});

/*
 * REVIEW FIXES (2026-09-28). What the first build left open, each held by a
 * mounted click rather than a sentence: a Recipe-default result is labelled
 * the Recipe's on every card (not only "Your words" on an edited one); an
 * edit in the comparison leads with the draw that binds it; a stray Escape or
 * backdrop click never throws an edit away; Advanced can draw again with other
 * words; and words written against an older default say so.
 */
const RECIPE_FACT = `Recipe default · sha256:${sha(BACK.exactPrompt).slice(0, 12)}…`;
const runSummary = (status, id = "00000000-0000-4000-8000-0000000000e3") => ({
  id, status, candidateId: "00000000-0000-4000-8000-0000000000c1", acceptanceId: "00000000-0000-4000-8000-0000000000a1",
  error: status === "failed" ? "sandbox: the klein model file is missing" : null,
  createdAt: "x", updatedAt: "x", startedAt: null, finishedAt: null, receiptPath: `/runs/${id}`,
});
const succeededWith = (candidate) => projectionWith({ state: "accepted", candidate, acceptance: acceptanceFor(candidate), run: runSummary("succeeded") });
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isPrimary = (button) => /\bbg-accent\b/.test(button.props.className ?? "");

test("a Recipe-default result is labelled the Recipe's in the Easy generation proof", async (t) => {
  server(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t);
  assert.match(ui.text(), /Generation proof/);
  assert.ok(ui.text().includes(`Words${RECIPE_FACT}`) || ui.text().includes(`Words ${RECIPE_FACT}`), ui.text().slice(0, 400));
  assert.doesNotMatch(ui.text(), /Your words/);
});

test("an adopted Recipe-default view is labelled the Recipe's beside its adoption facts", async (t) => {
  const adoptedCandidateId = "00000000-0000-4000-8000-0000000000d2";
  const character = {
    ...CHARACTER,
    views: { ...CHARACTER.views, back: { filename: "back_00001_.png", subfolder: "character-library/back-candidates/r2", type: "output" } },
    viewProvenance: { back: {
      version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "adopt-2", runId: "run-2", candidateId: adoptedCandidateId, acceptanceId: "acc-2",
      outputCandidateSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: "3".repeat(64), byteLength: 4321,
      humanReviewEventId: "4".repeat(64), adopterId: "producer", adoptedAt: "2026-09-28T13:00:00.000Z",
    } },
  };
  server(t, { initial: projectionWith({
    words: {
      recipeDefault: { exactPrompt: BACK.exactPrompt, exactPromptSha256: sha(BACK.exactPrompt) },
      adopted: { candidateId: adoptedCandidateId, promptOrigin: "recipe-authored-candidate", exactPromptSha256: sha(BACK.exactPrompt), recipeDefaultPromptSha256: null },
    },
  }) });
  const ui = await mount(t, { character });
  const [facts] = renderedNodes(ui.tree, (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":CharacterReferenceFacts"));
  assert.equal(facts.props.words, RECIPE_FACT);
});

test("Advanced: a Recipe-default candidate's read-only words, output card and review card all say the Recipe's", async (t) => {
  server(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t, { mode: "advanced" });
  const text = ui.text();
  assert.match(text, /Full exact prompt · read only\s*Recipe default\s*no enhancer/, "the badge beside the bound words");
  // The runtime renders a space at each JSX expression boundary; the browser does not.
  assert.match(text, new RegExp(`Drawn with the Recipe default words \\(\\s?${escapeRe(RECIPE_FACT)}\\s?\\)`), "the Human Review card");
  assert.ok(text.includes(`Words${RECIPE_FACT}`) || text.includes(`Words ${RECIPE_FACT}`), "the output card");
  assert.doesNotMatch(text, /Your words/);
});

test("Easy comparison: an edit makes the draw that binds it the primary action, and Use new says it would adopt the other words' picture", async (t) => {
  const fake = server(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t);
  assert.equal(isPrimary(renderedButton(ui.tree, "Use new")), true, "unedited: Use new leads, as before");
  assert.equal(isPrimary(renderedButton(ui.tree, "↻ Discard · generate a new one")), false);
  assert.doesNotMatch(ui.text(), /your edit is not applied/);
  await ui.click("Edit words");
  await ui.type(EDITED);
  const draw = renderedButton(ui.tree, "↻ Generate with these words (new draw)");
  assert.equal(isPrimary(draw), true, "the draw that binds the edit leads");
  assert.equal(isPrimary(renderedButton(ui.tree, "Use new")), false, "Use new no longer leads");
  assert.match(ui.text(), /Use new adopts the image drawn with the Recipe default words; your edit is not applied\./);
  await ui.click("↻ Generate with these words (new draw)");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }]);
});

test("Easy comparison: with his earlier words on screen unchanged, nothing is relabelled", async (t) => {
  server(t, { initial: succeededWith(candidateWith({ words: EDITED, origin: "artist-edited" })) });
  const ui = await mount(t);
  assert.equal(isPrimary(renderedButton(ui.tree, "Use new")), true);
  assert.ok(renderedButton(ui.tree, "↻ Discard · generate a new one"));
  await ui.click("Edit words");
  await ui.type(`${EDITED}More.`);
  assert.match(ui.text(), /Use new adopts the image drawn with your earlier words; your edit is not applied\./);
});

test("Easy: Escape and the backdrop never throw an edit away; they ask, and only Discard words and close closes", async (t) => {
  const fake = server(t);
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.press("Escape");
  assert.equal(ui.closed, 0, "Escape with an unsent edit does not close");
  assert.match(ui.text(), /Discard your edited words\?/);
  await ui.press("Escape");
  assert.doesNotMatch(ui.text(), /Discard your edited words\?/, "a second Escape keeps the words");
  assert.equal(ui.wordsBox().props.value, EDITED, "the edit is still on screen, byte for byte");
  await ui.clickBackdrop();
  assert.equal(ui.closed, 0, "the backdrop with an unsent edit does not close");
  await ui.click("Keep editing");
  assert.equal(ui.closed, 0);
  assert.equal(ui.wordsBox().props.value, EDITED);
  await ui.click("✕");
  await ui.click("Discard words and close");
  assert.equal(ui.closed, 1, "closing is his explicit choice");
  assert.deepEqual(fake.issues(), [], "nothing was sent on the way");
});

test("Easy: with no edit, Escape closes at once as it always did", async (t) => {
  server(t);
  const ui = await mount(t);
  await ui.press("Escape");
  assert.equal(ui.closed, 1);
});

test("Easy: once Generate has sent the edit, closing asks nothing", async (t) => {
  server(t);
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Generate");
  await ui.press("Escape");
  assert.equal(ui.closed, 1, "the candidate carries the words; there is nothing to lose");
});

test("Advanced: Escape with an unsent edit asks too", async (t) => {
  server(t);
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.press("Escape");
  assert.equal(ui.closed, 0);
  assert.match(ui.text(), /Discard your edited words\?/);
  await ui.click("Discard words and close");
  assert.equal(ui.closed, 1);
});

test("Advanced: after a failed Run, New experiment with these words draws again with the words on screen", async (t) => {
  const failed = candidateWith();
  const fake = server(t, {
    initial: projectionWith({ state: "accepted", candidate: failed, acceptance: acceptanceFor(failed), run: runSummary("failed") }),
    runStatus: { phase: "failed", output: null, queuePosition: -1, error: "sandbox: the klein model file is missing" },
  });
  const ui = await mount(t, { mode: "advanced" });
  assert.match(ui.text(), /Words for a new experiment/);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }]);
});

test("Advanced: another experiment of an edited candidate keeps his words without opening them", async (t) => {
  const fake = server(t, { initial: projectionWith({ state: "candidate", candidate: candidateWith({ words: EDITED, origin: "artist-edited" }) }) });
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues().map((body) => JSON.parse(body)), [{ seed: "another", exactPrompt: EDITED }]);
});

test("Advanced: a Recipe-default candidate's new experiment sends only another seed", async (t) => {
  const fake = server(t, { initial: projectionWith({ state: "candidate", candidate: candidateWith() }) });
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues(), ['{"seed":"another"}']);
});

test("Advanced: a result awaiting review is not abandoned by a new experiment; the panel says how to get one", async (t) => {
  server(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t, { mode: "advanced" });
  assert.equal(renderedNodes(ui.tree, (node) => node.type === "button" && /New experiment with these words/.test(renderedText(node))).length, 0);
  assert.match(ui.text(), /To draw again with other words, record the Human Review below first/);
});

test("Advanced: no new experiment while a Run owns the GPU", async (t) => {
  const queued = candidateWith();
  server(t, {
    initial: projectionWith({ state: "accepted", candidate: queued, acceptance: acceptanceFor(queued), run: runSummary("queued") }),
    runStatus: { phase: "queued", output: null, queuePosition: 1, error: null },
  });
  const ui = await mount(t, { mode: "advanced" });
  assert.equal(renderedNodes(ui.tree, (node) => node.type === "button" && /New experiment with these words/.test(renderedText(node))).length, 0);
  assert.doesNotMatch(ui.text(), /Words for a new experiment/);
});

test("words written against an older Recipe default say so, keep his words, and show the new default on request", async (t) => {
  const described = "A being of pale light whose body trails into a plume.";
  const newDefault = R.composeCharacterManagedReferencePrompt(BACK, described);
  const old = candidateWith({ words: EDITED, origin: "artist-edited" });
  server(t, { initial: projectionWith({
    state: "stale", reason: "The character changed.", candidate: old,
    words: { recipeDefault: { exactPrompt: newDefault, exactPromptSha256: sha(newDefault) }, adopted: null },
  }) });
  const ui = await mount(t, { character: { ...CHARACTER, description: described } });
  assert.match(ui.text(), /The Recipe default changed since you wrote these words/);
  assert.ok(ui.text().includes(EDITED.replace(/\s+/g, " ").trim()), "his words are what is shown");
  assert.equal(ui.text().includes("whose body trails into a plume"), false, "the new default is not shown until asked for");
  await ui.click("Show the new Recipe default");
  assert.ok(ui.text().includes("whose body trails into a plume"), "the new default, on request");
});

test("words written against today's Recipe default carry no such note", async (t) => {
  server(t, { initial: projectionWith({ state: "stale", reason: "The character changed.", candidate: candidateWith({ words: EDITED, origin: "artist-edited" }) }) });
  const ui = await mount(t);
  assert.doesNotMatch(ui.text(), /The Recipe default changed since you wrote these words/);
});

test("Advanced: a ledger that still says the Run is running holds the new experiment, even when the status poll says failed", async (t) => {
  // A worker that died mid-Run leaves its row claiming "running" until the sweep settles it; the row is the authority on the GPU.
  const orphaned = candidateWith();
  server(t, {
    initial: projectionWith({ state: "accepted", candidate: orphaned, acceptance: acceptanceFor(orphaned), run: runSummary("running") }),
    runStatus: { phase: "failed", output: null, queuePosition: -1, error: "the worker is gone" },
  });
  const ui = await mount(t, { mode: "advanced" });
  assert.match(ui.text(), /the worker is gone/, "the failure is on screen");
  assert.equal(renderedNodes(ui.tree, (node) => node.type === "button" && /New experiment with these words/.test(renderedText(node))).length, 0);
});

/*
 * ONE DIALOG, SEVERAL DRAWS (owner, 2026-09-28): "sometimes when I edit the
 * words on the recipe candidate create new one I have to refresh the browser
 * for the button to work and then I have to reedit the words". The dialog
 * read the Run's ledger row once, when the Run was admitted ("queued"), and
 * never again. So once the draw had finished, Easy's next draw took the
 * "a Run is still going, reconnect to it" branch off that old answer and did
 * nothing, and Advanced held New experiment for a Run that was over. A browser
 * refresh read the row again, which is why it "fixed" it, and threw his
 * unsent words away. This server keeps its ledger the way the real one does:
 * the row a Run admits, and that row's end once the Run is over.
 */
function ledgerServer(t, { initial = projectionWith(), end = "completed", closes = true, failIssues = [] } = {}) {
  const calls = [];
  let current = initial;
  let issued = 0;
  let admitted = 0;
  let review = null;
  let statusDown = false;
  let issueAttempts = 0;
  const base = `/api/characters/${CHARACTER_ID}/references/${BACK.targetView}`;
  const output = () => ({
    characterId: CHARACTER_ID, candidateId: current.candidate.id, candidateSha256: current.candidate.candidateSha256,
    acceptanceId: current.acceptance?.id, acceptanceSha256: current.acceptance?.acceptanceSha256, runId: current.run?.id,
    outputCandidateSha256: "9".repeat(64), outputReceipt: { eventId: "c".repeat(64), sha256: "d".repeat(64), byteLength: 5, mediaKind: "image" },
    output: { href: `/api/comfy/view?filename=back_0000${admitted}_.png`, contentSha256: "d".repeat(64) }, review,
  });
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body });
    if (method === "GET" && url === base) return Response.json(current);
    if (method === "POST" && url === `${base}/candidates`) {
      issueAttempts += 1;
      if (failIssues.includes(issueAttempts)) return Response.json({ error: "The candidate could not be stored immutably." }, { status: 500 });
      const body = JSON.parse(init.body);
      issued += 1;
      const candidate = candidateWith({
        id: `00000000-0000-4000-8000-${String(900 + issued).padStart(12, "0")}`,
        ...(body.exactPrompt === undefined ? {} : { words: body.exactPrompt, origin: "artist-edited" }),
      });
      review = null;
      current = projectionWith({ state: "candidate", candidate });
      return Response.json({ ...current, outcome: "issued" }, { status: 201 });
    }
    if (method === "POST" && url.endsWith("/accept")) {
      current = { ...current, state: "accepted", acceptance: acceptanceFor(current.candidate) };
      return Response.json({ ...current, outcome: "accepted" });
    }
    if (method === "POST" && url.endsWith("/run")) {
      admitted += 1;
      const id = `00000000-0000-4000-8000-${String(admitted).padStart(12, "0")}`;
      current = { ...current, run: { ...runSummary("queued", id), candidateId: current.candidate.id } };
      return Response.json({ runId: id, status: "queued", receiptPath: `/runs/${id}` });
    }
    if (url.startsWith("/api/comfy/status/")) {
      if (statusDown) throw new TypeError("Failed to fetch");
      // The Run is over: from here on its row says so, as the worker wrote it. A held Run's row stays open.
      if (current.run && closes && end !== "unknown") current = { ...current, run: { ...current.run, status: end === "completed" ? "succeeded" : "failed", error: end === "completed" ? null : "the klein model file is missing" } };
      return Response.json(end === "completed"
        ? { phase: "completed", output: null, queuePosition: -1, error: null }
        : end === "unknown"
          ? { phase: "unknown", output: null, queuePosition: -1, error: "the Run is held by the guardian" }
          : { phase: "failed", output: null, queuePosition: -1, error: "the klein model file is missing" });
    }
    if (method === "POST" && url.endsWith("/review")) {
      const body = JSON.parse(init.body);
      review = { verdict: body.verdict, disposition: body.verdict === "pass" ? "approved" : "rejected", reviewerId: body.reviewerId, recordedAt: "2026-09-28T13:00:00.000Z", note: null };
      return Response.json({ result: { eventId: "e".repeat(64), eventKey: "k", inserted: true, outputSha256: "d".repeat(64), verdict: review.verdict, disposition: review.disposition }, projection: output() });
    }
    if (method === "GET" && url.includes("/runs/")) return Response.json(output());
    if (url === "/api/gpu") return Response.json({ available: false });
    assert.fail(`unexpected ${method} ${url}`);
  });
  return {
    calls,
    issues: () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/candidates")).map((call) => JSON.parse(call.body)),
    runs: () => calls.filter((call) => call.method === "POST" && call.url.endsWith("/run")).length,
    polls: () => calls.filter((call) => call.url.startsWith("/api/comfy/status/")).length,
    /** The status route stops answering (Next restarting on a deploy) until set false again. */
    statusDown(down) { statusDown = down; },
  };
}

const SECOND = "Image 1 is the subject. Turn it around; below her waist she becomes a single trailing plume of light.";
const THIRD = `${SECOND} The plume tapers to a point above the floor.`;

test("Easy: in one open dialog, every edit after a finished draw draws again with the new words, no refresh", async (t) => {
  const fake = ledgerServer(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t);
  assert.match(ui.text(), /Compare/, "the dialog opens on the finished Recipe-default result");
  for (const [index, words] of [EDITED, SECOND, THIRD].entries()) {
    if (!ui.wordsBox()) await ui.click("Edit words");
    await ui.type(words);
    await ui.click("↻ Generate with these words (new draw)");
    assert.deepEqual(fake.issues().at(-1), { seed: "another", exactPrompt: words }, `draw ${index + 1} sends the words on screen`);
    assert.equal(fake.runs(), index + 1, `draw ${index + 1} is admitted`);
    assert.match(ui.text(), /Compare/, `draw ${index + 1} comes back to the comparison`);
  }
});

test("Easy: Discard after a draw finished in this dialog draws again, on another seed", async (t) => {
  const fake = ledgerServer(t, { initial: succeededWith(candidateWith()) });
  const ui = await mount(t);
  await ui.click("↻ Discard · generate a new one");
  await ui.click("↻ Discard · generate a new one");
  assert.deepEqual(fake.issues(), [{ seed: "another" }, { seed: "another" }]);
  assert.equal(fake.runs(), 2);
});

async function recordReview(ui, answer) {
  for (const select of renderedNodes(ui.tree, (node) => node.type === "select" && /^Response to: /.test(node.props["aria-label"] ?? ""))) {
    select.props.onChange({ target: { value: answer } });
  }
  await ui.settle();
  const [reviewer] = renderedNodes(ui.tree, (node) => node.type === "input" && node.props.placeholder === "Your name or local producer id");
  assert.ok(reviewer, "the reviewer box is on screen");
  reviewer.props.onChange({ target: { value: "producer" } });
  await ui.settle();
  await ui.click("Record Human Review");
}

test("Advanced: a Run that finishes in this dialog, reviewed No, offers New experiment with the edited words, no refresh", async (t) => {
  const fake = ledgerServer(t);
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Prepare exact preview");
  await ui.click("Accept exact candidate inputs");
  await ui.click("Run accepted candidate");
  assert.match(ui.text(), /ready for review/, "the Run finished and its output is on screen");
  const polls = fake.polls();
  await ui.settle();
  await ui.settle();
  assert.equal(fake.polls(), polls, "re-reading the ledger never starts the finished Run's poll again");
  await recordReview(ui, "no");
  assert.match(ui.text(), /Human Review · fail/);
  assert.match(ui.text(), /Words for a new experiment/, "the words for another draw are offered at once");
  if (!ui.wordsBox()) await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues(), [{ exactPrompt: EDITED }, { seed: "another", exactPrompt: SECOND }]);
});

test("Advanced: a Run that fails in this dialog offers New experiment at once", async (t) => {
  const fake = ledgerServer(t, { end: "failed" });
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("Prepare exact preview");
  await ui.click("Accept exact candidate inputs");
  await ui.click("Run accepted candidate");
  assert.match(ui.text(), /the klein model file is missing/);
  assert.notEqual(renderedButton(ui.tree, "Run accepted candidate").props.disabled, true, "running the same candidate again is offered too");
  await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues(), [{}, { seed: "another", exactPrompt: SECOND }]);
});

test("Easy: a draw whose row is not closed yet says so and keeps the words; it never clicks silently", async (t) => {
  // The picture is back but the worker has not written the row's end yet: nothing may be issued over it, and the click must say why.
  const fake = ledgerServer(t, { initial: succeededWith(candidateWith()), closes: false });
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("↻ Generate with these words (new draw)");
  assert.equal(fake.runs(), 1);
  if (!ui.wordsBox()) await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("↻ Generate with these words (new draw)");
  assert.equal(fake.issues().length, 1, "nothing is issued over a Run the ledger still holds");
  assert.match(ui.text(), /The last Back draw is still being recorded, so nothing new was issued\. Click again in a moment; your words are kept\./);
  assert.ok(ui.text().includes(SECOND), "the unsent words are still on screen");
});

/*
 * REVIEW OF THE FIX (2026-09-28): three more ways to the same "refresh, then
 * re-edit". Advanced held every words button on the last failure's message;
 * its status poll stopped for good on one failed read; and Easy, after a Run
 * that failed or was held in the open dialog, sat on a spinner that never
 * polled again.
 */
const footerText = (tree) => renderedNodes(tree, (node) => node.type === "footer").map((node) => renderedText(node)).join(" ").replace(/\s+/g, " ");

test("Advanced: one failed Prepare greys nothing; the next click sends the re-edited words, and the failure is said beside the buttons", async (t) => {
  const fake = ledgerServer(t, { failIssues: [1] });
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Prepare exact preview");
  assert.equal(fake.issues().length, 1, "the first attempt was sent");
  assert.match(footerText(ui.tree), /The candidate could not be stored immutably\./, "the failure is said where the buttons are");
  if (!ui.wordsBox()) await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("Prepare exact preview");
  assert.deepEqual(fake.issues(), [{ exactPrompt: EDITED }, { exactPrompt: SECOND }]);
});

test("Advanced: one failed New experiment greys nothing; the next click sends the re-edited words", async (t) => {
  const fake = ledgerServer(t, { end: "failed", failIssues: [2] });
  const ui = await mount(t, { mode: "advanced" });
  await ui.click("Prepare exact preview");
  await ui.click("Accept exact candidate inputs");
  await ui.click("Run accepted candidate");
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("New experiment with these words");
  assert.match(footerText(ui.tree), /The candidate could not be stored immutably\./);
  if (!ui.wordsBox()) await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues(), [{}, { seed: "another", exactPrompt: EDITED }, { seed: "another", exactPrompt: SECOND }]);
});

test("Advanced: a status read that fails is asked again, and the finished Run comes back with New experiment, no refresh", async (t) => {
  const timers = new Map();
  const fake = ledgerServer(t);
  const ui = await mount(t, { mode: "advanced", timers });
  await ui.click("Prepare exact preview");
  await ui.click("Accept exact candidate inputs");
  fake.statusDown(true);
  await ui.click("Run accepted candidate");
  assert.match(footerText(ui.tree), /Connection interrupted\. The Character Back Run is durable; reconnecting…/);
  assert.doesNotMatch(ui.text(), /ready for review/);
  fake.statusDown(false);
  await ui.tick();
  assert.match(ui.text(), /ready for review/, "asked again, the finished Run's output is on screen");
  assert.doesNotMatch(footerText(ui.tree), /Connection interrupted/, "and the notice is gone");
  await recordReview(ui, "no");
  await ui.click("Edit words");
  await ui.type(SECOND);
  await ui.click("New experiment with these words");
  assert.deepEqual(fake.issues().at(-1), { seed: "another", exactPrompt: SECOND });
});

test("Advanced: a projection gone stale under a live Run offers no Prepare", async (t) => {
  const live = candidateWith();
  server(t, {
    initial: projectionWith({ state: "stale", reason: "The character changed.", candidate: live, acceptance: acceptanceFor(live), run: runSummary("running") }),
    runStatus: { phase: "rendering", output: null, queuePosition: -1, error: null },
  });
  const ui = await mount(t, { mode: "advanced" });
  assert.equal(renderedButton(ui.tree, "Prepare exact preview").props.disabled, true, "a candidate issued now could only have its Run refused");
});

test("Easy: after a draw fails in this dialog, Generate draws again instead of a spinner that never ends", async (t) => {
  const fake = ledgerServer(t, { end: "failed" });
  const ui = await mount(t);
  await ui.click("Edit words");
  await ui.type(EDITED);
  await ui.click("Generate");
  assert.match(ui.text(), /the klein model file is missing/);
  await ui.click("Generate");
  assert.equal(fake.runs(), 2, "a second Run is admitted");
  assert.deepEqual(fake.issues(), [{ seed: "another", exactPrompt: EDITED }], "the accepted candidate already carries these words");
});

test("Easy: a click that finds the Run still held watches it again, and Generate comes back", async (t) => {
  const fake = ledgerServer(t, { end: "unknown" });
  const ui = await mount(t);
  await ui.click("Generate");
  assert.match(ui.text(), /the Run is held by the guardian/);
  const polls = fake.polls();
  await ui.click("Generate");
  assert.equal(fake.runs(), 1, "nothing new is admitted over a live row");
  assert.equal(fake.polls(), polls + 1, "the status is asked again");
  assert.match(ui.text(), /the Run is held by the guardian/, "and its answer is on screen");
  assert.ok(renderedButton(ui.tree, "Generate"), "Generate is back, not a spinner");
});
