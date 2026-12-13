import assert from "node:assert/strict";
import { test } from "node:test";
import { componentRuntime, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { viewUrl } from "@/lib/api-client";

function fixture({ cast = false } = {}) {
  const shot = { ...mkShot({ keyframe: ref("accepted-art.png") }), keyframeRunId: "historical-run", castMemberIds: cast ? ["being"] : [] };
  const project = mkProject([shot]);
  return { project, shot, accepted: null, status: "unreviewed", reason: "Review this shot's direction before rendering.", expected: "a".repeat(64),
    options: { identities: !cast ? [] : [{ characterId: "being", name: "A being", description: "Glass geometry", views: [{ view: "body", ref: ref("body.png"), sha256: "b".repeat(64), byteLength: 15 }] }], drawing: { ref: ref("drawing.png"), panelId: "panel", runId: "sketch-run" }, plate: { ref: shot.keyframe, shotId: shot.id, runId: shot.keyframeRunId }, projectTreatment: "Cut paper, ochre and teal." },
    draft: { version: 1, composition: { source: "words", text: "A quiet room" }, identities: cast ? [{ characterId: "being", view: "body" }] : [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "A quiet room" } };
}
async function editor(t, projection, handle, beforeEffects) {
  const requests = [];
  const legibilityRequests = [];
  const provenanceRequests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const call = { url, method: options.method ?? "GET", body: typeof options.body === "string" ? JSON.parse(options.body) : options.body ?? null };
    /*
     * The still-identity advisory is a DIFFERENT LANE and is kept out of
     * `requests` deliberately: every assertion here reads `requests` to prove
     * the direction lane accepted or rendered nothing, and folding an unrelated
     * read into that list would force each of them to be loosened. It is
     * collected separately so it stays visible rather than hidden, and it is
     * asserted on its own in tests/still-identity-legibility.test.mjs.
     */
    if (String(url).includes("/still-provenance")) {
      provenanceRequests.push(call);
      return Response.json({ provenance: null });
    }
    if (String(url).includes("/still-legibility")) {
      legibilityRequests.push(call);
      return Response.json({ shotId: projection.shot.id, keyframeFilename: null, castCount: 0, legibility: null });
    }
    requests.push(call);
    return handle ? handle(call) : Response.json(projection);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
  t.after(() => runtime.dispose());
  const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
  const updated = [];
  const draw = (props = {}) => runtime.render(ShotCreativeEditor, { project: projection.project, shot: projection.shot, onProjectUpdated: p => updated.push(p), onShotUpdated: s => updated.push(s), ...props });
  const firstTree = draw(); beforeEffects?.(firstTree); await runtime.flushEffects();
  return { draw, runtime, requests, legibilityRequests, provenanceRequests, updated };
}

test("legacy still remains visible while the next direction requires explicit review", async t => {
  const projection = fixture();
  const { draw, requests, runtime } = await editor(t, projection);
  const tree = draw();
  assert.match(renderedText(tree), /Current still/);
  assert.match(renderedText(tree), /Next still/);
  assert.ok(renderedNodes(tree, n => n.type === "img" && n.props.src === viewUrl(projection.shot.keyframe)).length);
  /* The current still is held in view beside the long direction form from xl (2026-09-26); the form itself scrolls. */
  const { STICKY_MEDIA } = await runtime.load("@/components/ui/primitives");
  const held = renderedNodes(tree, n => (n.props.className ?? "").includes(STICKY_MEDIA));
  assert.equal(held.length, 1, "one media column is held in view");
  assert.ok(renderedNodes(held[0], n => n.type === "img" && n.props.src === viewUrl(projection.shot.keyframe)).length, "and it holds the current still");
  assert.doesNotMatch(renderedText(held[0]), /Next still/, "the direction form is not held");
  assert.ok(renderedNodes(tree, n => n.type === "a" && n.props.href === "/runs/historical-run").length);
  assert.equal(renderedButton(tree, "Render accepted still").props.disabled, true);
  await renderedButton(tree, "Render accepted still").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET"], "opening old artwork and bypassing the disabled control must not accept or render it");
});

function control(tree, label) {
  const found = renderedNodes(tree, n => n.props["aria-label"] === label);
  assert.equal(found.length, 1, `one owner for ${label}`);
  return found[0];
}

test("opening-image upload uses the existing upload route and refreshes available plates without accepting or rendering", async t => {
  const projection = fixture();
  const uploaded = { ...projection.shot, keyframe: ref("uploaded-opening.png"), keyframeRunId: null };
  const { draw, requests, updated, runtime } = await editor(t, projection, call => {
    if (call.method === "GET") return Response.json(projection);
    assert.ok(call.url.endsWith("/keyframe/upload"));
    assert.equal(call.method, "POST");
    assert.ok(call.body instanceof FormData);
    assert.equal(call.body.get("image").name, "opening.png");
    return Response.json({ shot: uploaded });
  });
  const input = control(draw(), "Upload opening image");
  await input.props.onChange({ target: { files: [new File(["image bytes"], "opening.png", { type: "image/png" })], value: "opening.png" } });
  draw(); await runtime.flushEffects();
  assert.deepEqual(updated, JSON.parse(JSON.stringify([uploaded])));
  assert.deepEqual(requests.map(r => r.method), ["GET", "POST", "GET"]);
  assert.equal(renderedButton(draw(), "Render accepted still").props.disabled, true);
});

test("composition, exact frozen view and copied treatment remain explicit drafts until preview", async t => {
  const projection = fixture({ cast: true });
  const { draw, requests } = await editor(t, projection);
  let tree = draw();
  assert.equal(control(tree, "Composition source").props.value, "words", "having a drawing never selects it behind the artist's back");
  control(tree, "Composition source").props.onChange({ target: { value: "drawing" } });
  tree = draw();
  tree = draw();
  assert.equal(control(tree, "View of A being").props.value, "body");
  const images = renderedNodes(tree, n => n.type === "img").map(n => n.props.src);
  assert.ok(images.includes(viewUrl(projection.options.drawing.ref)));
  assert.ok(images.includes(viewUrl(projection.options.identities[0].views[0].ref)));
  await renderedButton(tree, "Copy project look into treatment").props.onClick();
  tree = draw();
  assert.equal(control(tree, "Treatment words").props.value, projection.options.projectTreatment);
  assert.equal(control(tree, "Exact still instruction").props.value, projection.draft.exactInstruction, "copying context does not secretly rewrite the submitted text");
  assert.equal(renderedButton(tree, "Preview exact inputs and instruction").props.disabled, true, "new semantic choices cannot preview the old instruction silently");
  await renderedButton(tree, "Preview exact inputs and instruction").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET"], "the preview callback enforces the same gate");
  await renderedButton(tree, "Draft instruction from these choices").props.onClick();
  tree = draw();
  assert.match(control(tree, "Exact still instruction").props.value, /Cut paper, ochre and teal/);
  assert.equal(renderedButton(tree, "Preview exact inputs and instruction").props.disabled, false);
  assert.doesNotMatch(control(tree, "Exact still instruction").props.value, /void, rings|crest, core/);
  assert.deepEqual(requests.map(r => r.method), ["GET"], "authoring drafts never accepts or admits work");
});

test("only the exact reviewed preview is accepted and the existing artist route renders it", async t => {
  const projection = fixture();
  const expected = projection.expected;
  let accepted;
  const { draw, requests, updated } = await editor(t, projection, call => {
    if (call.method === "GET") return Response.json(projection);
    if (call.method === "POST" && call.url.endsWith("/still-direction")) {
      const direction = { version: 1, exactInstruction: call.body.draft.exactInstruction, inputs: [], treatment: call.body.draft.treatment, compositionText: call.body.draft.composition.text, subjectText: call.body.draft.subjectText, revision: "c".repeat(64) };
      accepted = { ...direction, acceptedAt: "2026-09-08T12:00:00Z" };
      return Response.json({ preview: { expected, draft: call.body.draft, direction, previewSha256: "d".repeat(64), engine: "z-image" } });
    }
    if (call.method === "PUT") {
      const shot = { ...projection.shot, stillDirection: accepted };
      return Response.json({ project: { ...projection.project, shots: [shot] }, shot, accepted });
    }
    assert.ok(call.url.endsWith("/keyframe/render/artist"));
    return Response.json({ shot: { ...projection.shot, status: "queued", promptId: "new-run" }, runId: "new-run" }, { status: 202 });
  });
  let tree = draw();
  const exact = "An ink landscape.\nKeep the broken brushwork.";
  control(tree, "Exact still instruction").props.onChange({ target: { value: exact } });
  await renderedButton(draw(), "Preview exact inputs and instruction").props.onClick();
  tree = draw();
  assert.match(renderedText(tree), /An ink landscape/);
  assert.equal(renderedButton(tree, "Render accepted still").props.disabled, true, "a preview is not acceptance");
  await renderedButton(tree, "Accept this still direction").props.onClick();
  tree = draw();
  assert.equal(renderedButton(tree, "Render accepted still").props.disabled, false);
  assert.equal(updated[0].shots[0].keyframe.filename, "accepted-art.png", "acceptance does not replace the artwork");
  await renderedButton(tree, "Render accepted still").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET", "POST", "PUT", "POST"]);
  assert.equal(requests[1].body.draft.exactInstruction, exact);
  assert.deepEqual(requests[2].body, { expected, draft: requests[1].body.draft, previewSha256: "d".repeat(64) });
  assert.deepEqual(requests[3].body, { expectedDirectionRevision: accepted.revision }, "rendering binds the displayed saved revision without new prompt bytes");
  assert.equal(updated.at(-1).promptId, "new-run");
});

test("board location is an explicit composition choice with its establishing image", async t => {
  const projection = fixture({ cast: true });
  projection.options.location = { locationId: "neon", name: "Neon Beach", ref: ref("beach.png"), sha256: "c".repeat(64), byteLength: 20 };
  projection.draft = { ...projection.draft, composition: { source: "location", text: "Neon sand." } };
  const { draw } = await editor(t, projection);
  const tree = draw();
  assert.equal(control(tree, "Composition source").props.value, "location");
  const images = renderedNodes(tree, n => n.type === "img").map(n => n.props.src);
  assert.ok(images.includes(viewUrl(projection.options.location.ref)));
  const locationOption = renderedNodes(tree, n => n.type === "option" && n.props.value === "location")[0];
  assert.equal(locationOption.props.disabled, false);
  assert.match(String(locationOption.props.children), /Neon Beach/);
});

test("several board places offer a place picker, and the chosen place is the composition image", async t => {
  const projection = fixture();
  const neon = { locationId: "neon", name: "Neon Beach", ref: ref("beach.png"), sha256: "c".repeat(64), byteLength: 20 };
  const pier = { locationId: "pier", name: "Glass Pier", ref: ref("pier.png"), sha256: "e".repeat(64), byteLength: 20 };
  projection.options.location = null;
  projection.options.locations = [neon, pier];
  const { draw } = await editor(t, projection);
  let tree = draw();
  const locationOption = renderedNodes(tree, n => n.type === "option" && n.props.value === "location")[0];
  assert.equal(locationOption.props.disabled, false, "two places no longer disable the location choice");
  control(tree, "Composition source").props.onChange({ target: { value: "location" } });
  tree = draw();
  assert.match(renderedText(tree), /Choose which board place this still uses\./);
  control(tree, "Board place").props.onChange({ target: { value: "pier" } });
  tree = draw();
  const images = renderedNodes(tree, n => n.type === "img").map(n => n.props.src);
  assert.ok(images.includes(viewUrl(pier.ref)) && !images.includes(viewUrl(neon.ref)), "the named place is shown, not the first one");
  control(tree, "Composition source").props.onChange({ target: { value: "words" } });
  tree = draw();
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Board place").length, 0, "leaving location drops the place picker and its id");
});

test("a place's kept views are chosen beside the place, only kept views are offered, and the composition names the view", async t => {
  const projection = fixture();
  const closer = { view: "detail", ref: ref("closer.png"), sha256: "d".repeat(64), byteLength: 30, runId: "run-closer" };
  const vault = { locationId: "vault", name: "Circuit Vault", ref: ref("vault.png"), sha256: "c".repeat(64), byteLength: 20, views: [closer] };
  projection.options.location = vault;
  projection.options.locations = [vault];
  projection.plannedLocation = { locationId: "vault", name: "Circuit Vault", kind: "closer", view: "detail", reason: null };
  projection.draft = { ...projection.draft, composition: { source: "location", text: "The console.", locationId: "vault", view: "detail" } };
  const { draw, requests } = await editor(t, projection);
  let tree = draw();
  const picker = control(tree, "View of the place");
  assert.equal(picker.props.value, "detail");
  assert.deepEqual(renderedNodes(picker, n => n.type === "option").map(n => n.props.value), ["", "detail"], "the wide and the one kept view, nothing else");
  assert.match(renderedText(picker), /Wide/);
  assert.match(renderedText(picker), /Closer\s+· planned/);
  assert.match(renderedText(tree), /Circuit Vault · Closer view/, "the composition reads as the view of the place");
  assert.match(renderedText(tree), /The locations plan gives this shot the Closer view of Circuit Vault\./);
  let images = renderedNodes(tree, n => n.type === "img").map(n => n.props.src);
  assert.ok(images.includes(viewUrl(closer.ref)) && !images.includes(viewUrl(vault.ref)), "the view is the composition image, not the wide");
  picker.props.onChange({ target: { value: "" } });
  tree = draw();
  assert.equal(control(tree, "View of the place").props.value, "");
  images = renderedNodes(tree, n => n.type === "img").map(n => n.props.src);
  assert.ok(images.includes(viewUrl(vault.ref)) && !images.includes(viewUrl(closer.ref)), "the wide again");
  assert.match(renderedText(tree), /Circuit Vault · Wide view/);
  assert.deepEqual(requests.map(r => r.method), ["GET"], "choosing a view writes nothing; Preview then Accept is the submitter");
});

test("a planned angle that is not drawn yet is said, the still uses the wide, and a place with no kept view offers no view picker", async t => {
  const projection = fixture();
  const vault = { locationId: "vault", name: "Circuit Vault", ref: ref("vault.png"), sha256: "c".repeat(64), byteLength: 20 };
  projection.options.location = vault;
  projection.options.locations = [vault];
  projection.plannedLocation = { locationId: "vault", name: "Circuit Vault", kind: "closer", view: null, reason: "not drawn yet" };
  projection.draft = { ...projection.draft, composition: { source: "location", text: "The console." } };
  const { draw } = await editor(t, projection);
  const tree = draw();
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "View of the place").length, 0);
  assert.match(renderedText(tree), /a Closer view of Circuit Vault, which is not drawn yet: its still uses the wide\./);
  assert.ok(renderedNodes(tree, n => n.type === "img").map(n => n.props.src).includes(viewUrl(vault.ref)));
});

test("editing an accepted plate keeps its exact image until the current still is explicitly selected", async t => {
  const projection = fixture();
  projection.shot.keyframe = ref("later-result.png");
  projection.options.plate.ref = projection.shot.keyframe;
  projection.accepted = { version: 1, exactInstruction: "Keep the carved surface.", inputs: [{ role: "composition", origin: { kind: "plate", shotId: projection.shot.id, runId: "plate-A-run" }, ref: ref("original-plate.png"), sha256: "e".repeat(64), byteLength: 22 }], treatment: { mode: "custom", text: "Ink" }, compositionText: "", subjectText: "", revision: "c".repeat(64), acceptedAt: "2026-09-08T12:00:00Z" };
  projection.status = "ready";
  projection.draft = { ...projection.draft, composition: { source: "accepted-plate", text: "" }, exactInstruction: projection.accepted.exactInstruction };
  const { draw } = await editor(t, projection);
  let tree = draw();
  const selectedImage = () => renderedNodes(draw(), n => n.type === "img" && n.props.alt === "Selected composition image")[0];
  assert.equal(control(tree, "Composition source").props.value, "accepted-plate");
  assert.equal(selectedImage().props.src, viewUrl(projection.accepted.inputs[0].ref));
  control(tree, "Exact still instruction").props.onChange({ target: { value: "Keep the carving; change the lighting." } });
  assert.equal(selectedImage().props.src, viewUrl(projection.accepted.inputs[0].ref));
  control(draw(), "Composition source").props.onChange({ target: { value: "plate" } });
  assert.equal(selectedImage().props.src, viewUrl(projection.shot.keyframe));
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, true);
});

function previewFor(projection, draft = projection.draft) {
  return { expected: projection.expected, draft, direction: { version: 1, exactInstruction: draft.exactInstruction, inputs: [], treatment: draft.treatment, compositionText: draft.composition.text, subjectText: draft.subjectText, revision: "c".repeat(64) }, previewSha256: "d".repeat(64), engine: "z-image" };
}
test("a stale accepted direction cannot render even through the disabled control callback", async t => {
  const projection = fixture();
  projection.accepted = { ...previewFor(projection).direction, acceptedAt: "2026-09-08T12:00:00Z" };
  projection.status = "stale";
  const { draw, requests } = await editor(t, projection, call => Response.json(call.method === "GET" ? projection : { shot: projection.shot, runId: "unexpected" }));
  assert.equal(renderedButton(draw(), "Render accepted still").props.disabled, true);
  await renderedButton(draw(), "Render accepted still").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET"]);
});
test("a failed acceptance is retryable and repeated clicks cannot accept or render in parallel", async t => {
  const projection = fixture(); let release; let saves = 0;
  const accepted = { ...previewFor(projection).direction, acceptedAt: "2026-09-08T12:00:00Z" };
  const { draw, requests } = await editor(t, projection, call => {
    if (call.method === "GET") return Response.json(projection);
    if (call.method === "POST") return Response.json({ preview: previewFor(projection, call.body.draft) });
    saves++;
    if (saves === 1) return new Promise(resolve => { release = resolve; });
    return Response.json({ project: projection.project, shot: projection.shot, accepted });
  });
  await renderedButton(draw(), "Preview exact inputs and instruction").props.onClick();
  const accept = renderedButton(draw(), "Accept this still direction");
  const first = accept.props.onClick(); await accept.props.onClick();
  assert.equal(saves, 1);
  assert.equal(renderedButton(draw(), "Render accepted still").props.disabled, true);
  release(Response.json({ error: "Source changed. Review again." }, { status: 409 })); await first;
  assert.match(renderedText(draw()), /Source changed. Review again/);
  assert.equal(renderedButton(draw(), "Render accepted still").props.disabled, true);
  await renderedButton(draw(), "Accept this still direction").props.onClick();
  assert.equal(saves, 2);
  assert.deepEqual(requests.map(r => r.method), ["GET", "POST", "PUT", "PUT"]);
  assert.equal(renderedButton(draw(), "Render accepted still").props.disabled, false);
});

test("a source refresh invalidates an in-flight preview without discarding typed words", async t => {
  const projection = fixture(); let release; let reads = 0;
  const { draw, runtime } = await editor(t, projection, call => {
    if (call.method === "GET") { reads++; return Response.json({ ...projection, expected: reads === 1 ? projection.expected : "f".repeat(64) }); }
    return new Promise(resolve => { release = resolve; });
  });
  const authored = "Preserve my exact handwritten sentence.";
  control(draw(), "Exact still instruction").props.onChange({ target: { value: authored } });
  const pending = renderedButton(draw(), "Preview exact inputs and instruction").props.onClick();
  const changed = { ...projection.project, castDescriptors: { replacement: { name: "Changed source" } } };
  draw({ project: changed }); await runtime.flushEffects();
  release(Response.json({ preview: previewFor(projection, { ...projection.draft, exactInstruction: authored }) })); await pending;
  const tree = draw({ project: changed });
  assert.equal(reads, 2, "current source changes are reprojected");
  assert.equal(renderedNodes(tree, n => n.props["aria-label"] === "Still direction preview").length, 0, "the old response cannot resurrect acceptance");
  assert.equal(control(tree, "Exact still instruction").props.value, authored);
});

for (const [field, changedProps] of [
  ["cast membership", p => ({ shot: { ...p.shot, castMemberIds: ["changed"] } })],
  ["selected panel", p => ({ shot: { ...p.shot, storyboardPanelId: "different-panel" } })],
  ["saved picture words", p => ({ shot: { ...p.shot, prompt: "Changed words" } })],
  ["seed", p => ({ shot: { ...p.shot, seed: p.shot.seed + 1 } })],
  ["canvas width", p => ({ shot: { ...p.shot, width: 1440 } })],
  ["canvas height", p => ({ shot: { ...p.shot, height: 816 } })],
  ["project look", p => ({ project: { ...p.project, storyboardBoard: { panels: [], styleContract: { tags: "Oil paint" } } } })],
]) test(`changing ${field} refreshes the comparison token without replacing unsaved exact words`, async t => {
  const projection = fixture(); let reads = 0;
  const { draw, runtime } = await editor(t, projection, () => Response.json({ ...projection, expected: `${++reads}`.repeat(64), options: { ...projection.options, projectTreatment: reads === 1 ? "Photo" : "Oil paint" } }));
  control(draw(), "Exact still instruction").props.onChange({ target: { value: "My exact words" } });
  const props = changedProps(projection);
  draw(props); await runtime.flushEffects();
  assert.equal(reads, 2, field);
  assert.equal(control(draw(props), "Exact still instruction").props.value, "My exact words");
  await renderedButton(draw(props), "Copy project look into treatment").props.onClick();
  assert.equal(control(draw(props), "Treatment words").props.value, "Oil paint");
});

function draftStorage(t) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map(); const reads = [];
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem(key) { reads.push(key); return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); }, removeItem(key) { values.delete(key); } } });
  t.after(() => { if (prior) Object.defineProperty(globalThis, "sessionStorage", prior); else delete globalThis.sessionStorage; });
  return { values, reads };
}

test("unsaved words survive leaving the shot and reload as an explicit draft without automatic acceptance", async t => {
  const storage = draftStorage(t); const projection = fixture();
  const first = await editor(t, projection);
  control(first.draw(), "Exact still instruction").props.onChange({ target: { value: "My unrepeated brushstroke." } });
  first.runtime.dispose();
  storage.reads.length = 0;
  const restored = await editor(t, projection, undefined, tree => {
    assert.equal(storage.reads.length, 0, "session storage is read only after hydration");
    assert.doesNotMatch(renderedText(tree), /Recovered unsaved draft/);
  });
  assert.match(renderedText(restored.draw()), /Recovered unsaved draft/);
  assert.equal(control(restored.draw(), "Exact still instruction").props.value, "My unrepeated brushstroke.");
  assert.equal(renderedButton(restored.draw(), "Render accepted still").props.disabled, true);
  assert.deepEqual(restored.requests.map(r => r.method), ["GET"]);
  await renderedButton(restored.draw(), "Discard local draft").props.onClick();
  assert.equal(control(restored.draw(), "Exact still instruction").props.value, projection.draft.exactInstruction);
  assert.equal(storage.values.size, 0);
});

test("malformed, other-project and superseded drafts cannot replace the current accepted direction", async t => {
  const storage = draftStorage(t); const projection = fixture();
  const key = `zb-still-draft:${projection.project.id}:${projection.shot.id}`;
  for (const stored of ["{broken", JSON.stringify({ version: 1, draft: { ...projection.draft, exactInstruction: "Stale old instruction." }, acceptedRevision: "old-revision" })]) {
    storage.values.set(key, stored);
    const client = await editor(t, projection);
    assert.equal(control(client.draw(), "Exact still instruction").props.value, projection.draft.exactInstruction);
    assert.doesNotMatch(renderedText(client.draw()), /Recovered unsaved draft/);
    client.runtime.dispose();
  }
  storage.values.set("zb-still-draft:another:another", JSON.stringify({ version: 1, draft: projection.draft, acceptedRevision: null }));
  storage.values.delete(key);
  const other = await editor(t, projection);
  assert.doesNotMatch(renderedText(other.draw()), /Recovered unsaved draft/);
});

test("a stale recovered cast list resets explicitly and a failed projection offers a real reload", async t => {
  const projection = fixture(); projection.draft.identities = [{ characterId: "missing", view: "body" }];
  let reads = 0;
  const client = await editor(t, projection, () => ++reads === 1 ? Response.json({ error: "Source read unavailable" }, { status: 503 }) : Response.json(projection));
  assert.match(renderedText(client.draw()), /Source read unavailable/);
  await renderedButton(client.draw(), "Refresh saved inputs").props.onClick();
  client.draw(); await client.runtime.flushEffects();
  assert.equal(reads, 2);
  assert.match(renderedText(client.draw()), /identity list no longer matches/i);
  await renderedButton(client.draw(), "Reset identity list to current cast").props.onClick();
  assert.doesNotMatch(renderedText(client.draw()), /identity list no longer matches/i);
  assert.equal(renderedButton(client.draw(), "Preview exact inputs and instruction").props.disabled, true, "removing an image changes the instruction roles and needs deliberate review");
});

/* #255, MEASURED_REFERENCE §8di: a Film still made from its sketch lost the place picture 21 of 21 times. */
const filmNote = tree => renderedNodes(tree, n => n.props["data-film-drawing-note"] !== undefined).map(n => renderedText(n));
const compositionSources = tree => renderedNodes(control(tree, "Composition source"), n => n.type === "option").map(n => n.props.value);
test("a Film shot is not offered its sketch as the still's composition, and the note says why; every other shot still is", async t => {
  const projection = fixture({ cast: true });
  const { draw } = await editor(t, projection);
  assert.ok(compositionSources(draw()).includes("drawing"), "an ordinary shot keeps its drawing");
  assert.deepEqual(filmNote(draw()), []);
  const film = draw({ shot: { ...projection.shot, film: { version: 1 } } });
  assert.equal(compositionSources(film).includes("drawing"), false);
  assert.match(filmNote(film)[0], /plan on the Board.*lost their place every time/);
});

test("a Film shot whose saved direction already uses its sketch keeps it, warned and unchanged", async t => {
  const projection = fixture({ cast: true });
  projection.shot = { ...projection.shot, film: { version: 1 } };
  projection.accepted = { revision: "r1", inputs: [{ role: "composition", origin: { kind: "drawing", panelId: "panel", runId: "sketch-run" }, ref: projection.options.drawing.ref, sha256: "1".repeat(64), byteLength: 20 }] };
  projection.status = "ready"; projection.reason = null;
  projection.draft = { ...projection.draft, composition: { source: "drawing", text: "A quiet room" } };
  const { draw, requests } = await editor(t, projection);
  assert.equal(control(draw(), "Composition source").props.value, "drawing");
  assert.ok(compositionSources(draw()).includes("drawing"));
  assert.match(filmNote(draw())[0], /starts from the shot's sketch/);
  control(draw(), "Composition source").props.onChange({ target: { value: "words" } });
  assert.ok(compositionSources(draw()).includes("drawing"), "trying another source does not take the saved one away");
  assert.deepEqual(requests.map(r => r.method), ["GET"], "nothing is rewritten");
});

test("drawing and Full Body preview the exact ordered images without changing the library source", async t => {
  const projection = fixture({ cast: true });
  const { draw, requests } = await editor(t, projection, call => {
    if (call.method === "GET") return Response.json(projection);
    assert.equal(call.method, "POST");
    const preview = previewFor(projection, call.body.draft);
    preview.direction.inputs = [
      { role: "composition", origin: { kind: "drawing", panelId: "panel", runId: "sketch-run" }, ref: projection.options.drawing.ref, sha256: "1".repeat(64), byteLength: 20 },
      { role: "identity", origin: { kind: "character", characterId: "being", view: "body" }, ...projection.options.identities[0].views[0] },
    ];
    return Response.json({ preview: { ...preview, engine: "qwen-image-edit" } });
  });
  control(draw(), "Composition source").props.onChange({ target: { value: "drawing" } });
  await renderedButton(draw(), "Draft instruction from these choices").props.onClick();
  await renderedButton(draw(), "Preview exact inputs and instruction").props.onClick();
  const preview = renderedNodes(draw(), n => n.props["aria-label"] === "Still direction preview")[0];
  assert.deepEqual(renderedNodes(preview, n => n.type === "img").map(n => [n.props.alt, n.props.src]), [
    ["Image 1: composition", viewUrl(projection.options.drawing.ref)],
    ["Image 2: identity", viewUrl(projection.options.identities[0].views[0].ref)],
  ]);
  assert.deepEqual(requests[1].body.draft.identities, [{ characterId: "being", view: "body" }]);
  assert.equal(requests[1].body.draft.composition.source, "drawing");
  assert.equal(requests.some(r => r.url.includes("/characters/") || r.method === "PATCH"), false);
});

test("missing Full Body stays visibly unavailable until the artist explicitly selects a source", async t => {
  const projection = fixture({ cast: true });
  projection.draft.identities = [{ characterId: "being", view: "body" }];
  projection.options.identities[0].views = [{ ...projection.options.identities[0].views[0], view: "source", ref: ref("headshot.png") }];
  const { draw, requests } = await editor(t, projection);
  const select = control(draw(), "View of A being");
  assert.equal(select.props.value, "body");
  assert.match(renderedText(select), /Unavailable\s+body/);
  assert.equal(renderedNodes(draw(), n => n.type === "img" && n.props.src === viewUrl(ref("headshot.png"))).length, 0, "there is no image fallback");
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, true);
  select.props.onChange({ target: { value: "source" } });
  assert.equal(control(draw(), "View of A being").props.value, "source");
  assert.ok(renderedNodes(draw(), n => n.type === "img" && n.props.src === viewUrl(ref("headshot.png"))).length);
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, true);
  await renderedButton(draw(), "Keep my exact wording").props.onClick();
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, false);
  assert.deepEqual(requests.map(r => r.method), ["GET"]);
});

 test("identity membership has one owner and recovered omissions cannot bypass current cast", async t => {
  const projection = fixture({ cast: true });
  projection.draft.identities = [];
  const { draw, requests } = await editor(t, projection);
  assert.equal(renderedNodes(draw(), n => n.type === "input" && n.props.type === "checkbox").length, 0);
  assert.match(renderedText(draw()), /identity list no longer matches/);
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, true);
  await renderedButton(draw(), "Preview exact inputs and instruction").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET"]);
  const references = renderedNodes(draw(), n => n.type === "a" && n.props.href.includes("stage=references"));
  assert.equal(references.length, 1);
  assert.ok(references[0].props.href.includes(`shot=${projection.shot.id}`));
  await renderedButton(draw(), "Reset identity list to current cast").props.onClick();
  assert.equal(control(draw(), "View of A being").props.value, "body");
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, true, "resetting references requires instruction review");
  await renderedButton(draw(), "Keep my exact wording").props.onClick();
  assert.equal(renderedButton(draw(), "Preview exact inputs and instruction").props.disabled, false);
 });

/* Owner, 2026-11-19, reviewing a 36-shot Film: "we need to see the still shot that was created verse what was animated". */
test("a shot with a still and a clip shows them side by side in the held media column: the still, and the clip it became, playing", async t => {
  const projection = fixture();
  const shot = { ...projection.shot, clip: ref("take-1.mp4"), clipRunId: "clip-run", durationSeconds: 5 };
  const { draw } = await editor(t, { ...projection, shot, project: { ...projection.project, shots: [shot] } });
  const tree = draw();
  assert.match(renderedText(tree), /Current still and its clip/);
  const pair = renderedNodes(tree, n => n.props["data-still-clip-pair"] !== undefined);
  assert.equal(pair.length, 1, "one pair");
  const [still] = renderedNodes(pair[0], n => n.type === "img"), [clip] = renderedNodes(pair[0], n => n.type === "video");
  assert.equal(still.props.src, viewUrl(shot.keyframe));
  assert.equal(clip.props.src, viewUrl(shot.clip));
  assert.equal(clip.props.poster, viewUrl(shot.keyframe), "until it plays, the clip shows the still it starts from");
  assert.ok(clip.props.loop && clip.props.muted && clip.props.controls, "the clip loops, muted, with its own controls");
  assert.match(renderedText(pair[0]), /The still\s+·\s+the picture it was animated from/);
  assert.match(renderedText(pair[0]), /The clip it became\s+·\s+5\s+s, on a loop/);
  assert.ok(renderedNodes(pair[0], n => n.type === "a" && n.props.href === "/runs/clip-run").length, "the clip's Run is one press away");
  /* Without a clip the still has the screen to itself, as before. */
  assert.equal(renderedNodes((await editor(t, projection)).draw(), n => n.props["data-still-clip-pair"] !== undefined).length, 0);
});

/* THE ACTIONS BESIDE THE STILL (owner, 2026-12-01): "Regenerate still as a new variation", "Revise with Director". */
function acceptedFixture({ clip = true } = {}) {
  const projection = fixture();
  const accepted = { version: 1, exactInstruction: "A quiet room", inputs: [], treatment: { mode: "custom", text: "" }, compositionText: "A quiet room", subjectText: "", revision: "e".repeat(64), acceptedAt: "2026-12-01T00:00:00Z" };
  const shot = { ...projection.shot, stillDirection: accepted, seed: 1234, ...(clip ? { clip: ref("animated.mp4", "video"), clipRunId: "clip-run" } : {}) };
  return { ...projection, project: { ...projection.project, shots: [shot] }, shot, accepted, status: "ready", reason: null };
}

test("Draw a new variation arms first, says what happens to the shot's clip, then sets a new seed and renders the saved direction", async t => {
  const projection = acceptedFixture();
  const { draw, requests, updated } = await editor(t, projection, call => {
    if (call.method === "GET") return Response.json(projection);
    if (call.method === "PATCH") { assert.ok(call.url.endsWith(`/shots/${projection.shot.id}`)); return Response.json({ shot: { ...projection.shot, seed: call.body.seed } }); }
    assert.ok(call.url.endsWith("/keyframe/render/artist"));
    return Response.json({ shot: { ...projection.shot, status: "queued", promptId: "variation-run" }, runId: "variation-run" }, { status: 202 });
  });
  let tree = draw();
  assert.equal(renderedButton(tree, "Draw a new variation").props.disabled, false);
  await renderedButton(tree, "Draw a new variation").props.onClick();
  tree = draw();
  assert.deepEqual(requests.map(r => r.method), ["GET"], "arming renders nothing");
  const panel = renderedNodes(tree, n => n.props["data-still-variation-confirm"] !== undefined);
  assert.equal(panel.length, 1);
  assert.match(renderedText(panel[0]), /draws the saved instruction and images again with a new seed/);
  assert.match(renderedText(panel[0]), /The current still stays in Still takes, and you can put it back/);
  assert.match(renderedText(panel[0]), /clip was animated from the current still: it moves to the shot.s past clip takes, the cut keeps playing it until you update the cut in Edit/);
  await renderedButton(tree, "Draw it").props.onClick();
  assert.deepEqual(requests.map(r => r.method), ["GET", "PATCH", "POST"]);
  assert.deepEqual(Object.keys(requests[1].body), ["seed"]);
  assert.ok(Number.isSafeInteger(requests[1].body.seed) && requests[1].body.seed !== 1234, "a new seed");
  assert.deepEqual(requests[2].body, { expectedDirectionRevision: "e".repeat(64) }, "the saved direction, no new words");
  assert.equal(updated.at(-1).promptId, "variation-run");
});

test("Draw a new variation is off until a still direction is saved; Revise with Director hands the start of a request to the Director and sends nothing", async t => {
  const projection = fixture();
  const asked = [];
  const { draw, requests } = await editor(t, projection);
  const tree = draw({ onAskDirector: text => asked.push(text) });
  assert.equal(renderedButton(tree, "Draw a new variation").props.disabled, true);
  assert.match(renderedButton(tree, "Draw a new variation").props.title, /Save a still direction first/);
  await renderedButton(tree, "Revise with Director").props.onClick();
  assert.deepEqual(asked, [`Shot ${projection.shot.index}'s opening still: `]);
  assert.deepEqual(requests.map(r => r.method), ["GET"], "nothing written");
});
