/**
 * WHO'S IN IT, ON THE PAGE (2026-09-28, #181 Phase 3), mounted with HTTP
 * intercepted and fed the real offer the server builds for the DGX Spark.
 *
 * - "Who's in it" lists what the registry says a new Run may name; choosing
 *   an adapter routes Render to the adapter fork with the adapter's exact
 *   name and the chosen strength, and the Preview names the adapter, its
 *   SHA-256 prefix and the strength;
 * - while the words lack the trigger Render is refused and sends nothing;
 *   the button puts the trigger at the cursor of the prompt box (replacing a
 *   selection, spaced so it stands as its own word), and what Render then
 *   sends is exactly the box's bytes;
 * - Nobody sends what the plain form sends.
 *
 * Break-tested 2026-09-28, each restored: dropping the trigger refusal from
 * the page's refusal chain lets Render POST words without the trigger and
 * fails the second test; inserting at the end of the words instead of at the
 * cursor fails it too; leaving `adapter` out of the choice routes the take to
 * the plain fork and fails the first.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");
const { labInsertTriggerAt, LAB_ADAPTER_PICKER_URL, labStrayTriggers, labAdapterOptionLabel } = await import("@/lib/lab/lab-adapter-picker");

const OFFERS = labModeOffers("dgx-spark");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const I2V = OFFERS.find((offer) => offer.mode === "i2v");
const revisionOf = (packageId) => OFFERS.flatMap((offer) => offer.engines.flatMap((engine) => engine.packages)).find((entry) => entry?.packageId === packageId).revisionId;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SHA = "ab".repeat(32);
const ADAPTER = {
  sha256: SHA,
  byteLength: 327287760,
  locator: `loras/cockpit/${SHA}.safetensors`,
  subject: "Bandwidth",
  engineFamily: "ltx25-22b",
  baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
  trigger: "bndwdth",
  licence: "ltx-2.x-community",
  state: "candidate",
  stateReason: "imported",
  stateChangedAt: "2026-09-28T12:00:00.000Z",
  provenance: { path: "ai-toolkit/runs/smoke-int8convrot-f1/smoke-int8convrot-f1.safetensors", trainingRunId: "smoke-int8convrot-f1", checkpointStep: 30, datasetSha256: null, recipeSha256: null },
  header: { headerLength: 132040, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
  keyMap: { source: "ComfyUI v0.34.0", bases: [] },
  importedAt: "2026-09-28T12:00:00.000Z",
};
const RUN_ID = "11111111-2222-4333-8444-555555555555";

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(adapters) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body;
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof body === "string" ? JSON.parse(body) : body ?? null });
    if (String(url) === LAB_ADAPTER_PICKER_URL) return Response.json({ adapters });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (String(url) === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: "b".repeat(64), ref: { filename: "b.png", subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1080 } });
    if (String(url) === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: RUN_ID, status: "queued", seed: 1, packageId: "x" }] }, { status: 202 });
    if (String(url) === `/api/lab/runs/${RUN_ID}`) return Response.json({ run: { runId: RUN_ID, status: "queued", packageId: "x", seed: 1, starred: false, createdAt: "2026-09-28T12:00:00Z", startedAt: null, finishedAt: null, relation: null }, intent: null, parent: null, children: [], reproduction: null });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mount(mode, adapters = [ADAPTER], props = {}) {
  const requests = intercept(adapters);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
  const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
  const draw = () => runtime.render(LabVideoTab, { mode, offer: mode === "i2v" ? I2V : T2V, offers: OFFERS, onOpenRun() {}, onCompare() {}, ...props });
  draw();
  await runtime.flushEffects();
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return { runtime, draw, requests, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}

const field = (tree, predicate, label) => {
  const [node] = renderedNodes(tree, predicate);
  assert.ok(node, `no ${label}`);
  return node;
};
const promptBox = (client, mode) => field(client.draw(), (node) => node.props?.id === `lab-${mode}-prompt`, "prompt box");
const picker = (client) => field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Who's in it", "Who's in it");
const posted = (client) => client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
const insertButton = (client) => renderedNodes(client.draw(), (node) => node.type === "button" && /^Insert .*bndwdth.* at the cursor$/.test(text(node).trim()));

async function type(client, mode, value) {
  promptBox(client, mode).props.onChange({ target: { value, selectionStart: value.length, selectionEnd: value.length } });
  return client.settle();
}

test("choosing an adapter routes Render to its fork with its exact name and strength, and the Preview names it", async () => {
  const client = await mount("t2v");
  try {
    assert.ok(client.requests.some((request) => request.url === LAB_ADAPTER_PICKER_URL), "the picker reads the registry's candidate and available adapters");
    const options = () => renderedNodes(picker(client), (node) => node.type === "option").map((node) => text(node).trim());
    assert.deepEqual(options(), ["Nobody · no adapter"], "a test checkpoint is not listed until asked for");
    assert.match(text(client.draw()), /Bandwidth has no finalized adapter yet: 1 test checkpoint from 1 training run ?\. Mark the one you judge best available in Train → Use/);
    await clickRendered(renderedButton(client.draw(), "Show test checkpoints (1)"));
    await client.settle();
    const [group] = renderedNodes(picker(client), (node) => node.type === "optgroup");
    assert.equal(group.props.label, "Bandwidth · “bndwdth” · run smoke-int8convrot-f1 · dev INT8 · 2026-09-28", "the group names the subject, trigger, run, base and day");
    assert.deepEqual(options(), ["Nobody · no adapter", `Bandwidth · “bndwdth” · step 30 · ${SHA.slice(0, 12)}`], "a closed select shows only the option, so it names the character too");
    await type(client, "t2v", "bndwdth crosses the wet street at night");
    picker(client).props.onChange({ target: { value: SHA } });
    await client.settle();
    assert.match(text(client.draw()), /A test checkpoint, not finalized: step 30 of run smoke-int8convrot-f1, trained on dev INT8, one of 1 for Bandwidth/);
    field(client.draw(), (node) => node.type === "input" && node.props["aria-label"] === "Adapter strength", "strength").props.onChange({ target: { value: "0.5" } });
    await client.settle();
    const preview = text(client.draw());
    assert.match(preview, new RegExp(`Adapter: Bandwidth · sha256 ${SHA.slice(0, 12)} · strength 0\\.5 · trigger “ bndwdth ” · ltx25-lab-t2v-two-stage-adapter`));
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.ok(request, "Render POSTs");
    assert.deepEqual(Object.keys(request.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(request.body.packageId, "ltx25-lab-t2v-two-stage-adapter");
    assert.equal(request.body.expectedRevision, revisionOf("ltx25-lab-t2v-two-stage-adapter"));
    assert.equal(request.body.slotValues.adapter, `cockpit/${SHA}.safetensors`);
    assert.equal(request.body.slotValues.adapterStrength, 0.5);
    assert.equal(request.body.prompt, "bndwdth crosses the wet street at night", "the words exactly as typed");
  } finally {
    client.runtime.dispose();
  }
});

test("without the trigger Render is refused and sends nothing; the button puts it at the cursor, and Render sends the box's exact bytes", async () => {
  const client = await mount("t2v");
  try {
    await type(client, "t2v", "a woman crosses the wet street");
    picker(client).props.onChange({ target: { value: SHA } });
    await client.settle();
    const refused = text(client.draw());
    assert.match(refused, /answers to "bndwdth", and your words do not contain it as a word of its own/);
    assert.match(refused, /The Lab never adds it/);
    assert.equal(renderedButton(client.draw(), "Render").props.disabled, true);
    assert.equal(posted(client).length, 0);

    /* The artist puts the cursor after "a " and clicks: the trigger goes there, and only there. */
    promptBox(client, "t2v").props.onSelect({ target: { selectionStart: 2, selectionEnd: 2 } });
    const [insert] = insertButton(client);
    assert.ok(insert, "the insert button is offered while the trigger is missing");
    await clickRendered(insert);
    await client.settle();
    assert.equal(promptBox(client, "t2v").props.value, "a bndwdth woman crosses the wet street");
    assert.equal(insertButton(client).length, 0, "no button once the words carry it");
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client)[0].body.prompt, "a bndwdth woman crosses the wet street");
  } finally {
    client.runtime.dispose();
  }
});

test("the insertion itself: at the cursor, replacing a selection, spaced to stand as its own word", () => {
  assert.deepEqual(labInsertTriggerAt("a woman", "bndwdth", { start: 2, end: 2 }), { prompt: "a bndwdth woman", caret: 9 });
  assert.deepEqual(labInsertTriggerAt("awoman", "bndwdth", { start: 1, end: 1 }), { prompt: "a bndwdth woman", caret: 9 }, "spaced on both sides");
  assert.deepEqual(labInsertTriggerAt("a woman walks", "bndwdth", { start: 2, end: 7 }), { prompt: "a bndwdth walks", caret: 9 }, "a selection is replaced");
  assert.deepEqual(labInsertTriggerAt("", "bndwdth", { start: 0, end: 0 }), { prompt: "bndwdth", caret: 7 });
  assert.deepEqual(labInsertTriggerAt("rain on the lens.", "bndwdth", { start: 99, end: 99 }), { prompt: "rain on the lens. bndwdth", caret: 25 }, "a cursor past the end lands at the end, a space after the stop");
  assert.deepEqual(labInsertTriggerAt("(walks)", "bndwdth", { start: 1, end: 1 }), { prompt: "(bndwdth walks)", caret: 8 }, "no space after an opening bracket");
  assert.deepEqual(labInsertTriggerAt("the rain, then .", "bndwdth", { start: 15, end: 15 }), { prompt: "the rain, then bndwdth.", caret: 22 }, "no space before closing punctuation");
});

test("an image take with an adapter runs the image fork; with an end picture or on another lane it is refused on the page", async () => {
  const client = await mount("i2v");
  try {
    const inputs = renderedNodes(client.draw(), (node) => node.type === "input" && node.props.type === "file");
    await inputs[0].props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "still.png", { type: "image/png" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    await type(client, "i2v", "bndwdth turns toward the window");
    picker(client).props.onChange({ target: { value: SHA } });
    await client.settle();
    field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane").props.onChange({ target: { value: "native" } });
    await client.settle();
    assert.match(text(client.draw()), /An adapter runs only on the two-stage lane's Lab forks/);
    assert.equal(renderedButton(client.draw(), "Render").props.disabled, true);
    field(client.draw(), (node) => node.type === "select" && node.props["aria-label"] === "Lane", "lane").props.onChange({ target: { value: "two-stage" } });
    await client.settle();
    /* An end picture: first-and-last has no adapter graph, so the page refuses rather than dropping the adapter. */
    const endWell = renderedNodes(client.draw(), (node) => node.type === "input" && node.props.type === "file");
    await endWell[0].props.onChange({ target: { files: [new File([new Uint8Array([4, 5, 6])], "end.png", { type: "image/png" })] } });
    for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    await client.settle();
    assert.match(text(client.draw()), /There is no first-and-last graph with an adapter/);
    assert.equal(renderedButton(client.draw(), "Render").props.disabled, true);
    assert.equal(posted(client).length, 0);
    const clear = renderedNodes(client.draw(), (node) => node.type === "button" && /^(Remove|Clear)/.test(text(node).trim()));
    assert.ok(clear.length >= 1, "the end well can be cleared");
    await clickRendered(clear.at(-1));
    await client.settle();
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-lab-i2v-two-stage-adapter");
    assert.equal(request.body.slotValues.adapter, `cockpit/${SHA}.safetensors`);
    assert.equal(request.body.slotValues.adapterStrength, 1);
  } finally {
    client.runtime.dispose();
  }
});

test("Nobody sends what the plain form sends, and an empty registry says how an adapter gets there", async () => {
  const client = await mount("t2v", []);
  try {
    assert.match(text(client.draw()), /No adapter is registered yet/);
    await type(client, "t2v", "a lighthouse in fog");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-lab-t2v-two-stage");
    assert.equal(Object.hasOwn(request.body.slotValues, "adapter"), false);
    assert.equal(Object.hasOwn(request.body.slotValues, "adapterStrength"), false);
  } finally {
    client.runtime.dispose();
  }
});

test("Train checkpoint handoff selects exact candidate; no auto-render or trigger insertion, and explicit Render binds that SHA",async()=>{
  let consumed=0;const client=await mount("t2v",[ADAPTER],{adapterHandoff:{adapterSha256:SHA,adapterStrength:1},onAdapterHandoffConsumed(){consumed++;}});
  try{
    await client.settle();
    assert.equal(picker(client).props.value,SHA);assert.equal(consumed,1);
    assert.equal(promptBox(client,"t2v").props.value,"");assert.equal(posted(client).length,0);
    assert.equal(renderedButton(client.draw(),"Render").props.disabled,true);
    const words="  bndwdth walks\r\nunder the lamps  ";await type(client,"t2v",words);
    await clickRendered(renderedButton(client.draw(),"Render"));
    assert.equal(posted(client).length,1);assert.equal(posted(client)[0].body.prompt,words);
    assert.equal(posted(client)[0].body.packageId,"ltx25-lab-t2v-two-stage-adapter");
    assert.equal(posted(client)[0].body.slotValues.adapter,`cockpit/${SHA}.safetensors`);
    assert.equal(posted(client)[0].body.slotValues.adapterStrength,1);
  }finally{client.runtime.dispose();}
});
test("Train handoff never falls back to Nobody when the exact checkpoint is no longer offered",async()=>{
  const missing="ef".repeat(32);const client=await mount("t2v",[ADAPTER],{adapterHandoff:{adapterSha256:missing,adapterStrength:1}});
  try{await client.settle();await type(client,"t2v","bndwdth walks");assert.equal(picker(client).props.value,missing);assert.equal(renderedButton(client.draw(),"Render").props.disabled,true);assert.match(text(client.draw()),/no longer offered/);assert.equal(posted(client).length,0);}finally{client.runtime.dispose();}
});

function preparedHandoff(overrides={}) {
  const target=T2V.engines.flatMap((engine)=>engine.packages).find((entry)=>entry?.packageId==="ltx25-lab-t2v-two-stage-adapter");
  return {adapterSha256:SHA,adapterStrength:0,recipe:{packageId:target.packageId,expectedRevision:target.revisionId,prompt:"  bndwdth waits\r\nbeside the window  ",negativePrompt:" exact negative ",seed:77,slotValues:{...Object.fromEntries(target.slots.map((slot)=>[slot.id,slot.house])),width:1280,height:704,durationSeconds:3,fps:24,stage2Seed:19,saveCrf:23,adapter:`cockpit/${SHA}.safetensors`,adapterStrength:0},...overrides}};
}
test("Judge's complete recipe replaces every control and explicit Render sends exactly those words, seed, geometry and zero-strength adapter",async()=>{
  const handoff=preparedHandoff();const client=await mount("t2v",[ADAPTER],{adapterHandoff:handoff});
  try{
    await client.settle();assert.equal(posted(client).length,0);
    assert.equal(promptBox(client,"t2v").props.value,handoff.recipe.prompt);
    assert.equal(picker(client).props.value,SHA);
    assert.equal(renderedButton(client.draw(),"Render").props.disabled,false);
    await clickRendered(renderedButton(client.draw(),"Render"));
    const body=posted(client)[0].body;
    assert.equal(body.packageId,handoff.recipe.packageId);assert.equal(body.expectedRevision,handoff.recipe.expectedRevision);
    assert.equal(body.prompt,handoff.recipe.prompt);assert.equal(body.negativePrompt,handoff.recipe.negativePrompt);assert.deepEqual(body.seeds,[77]);
    assert.deepEqual(body.slotValues,handoff.recipe.slotValues);assert.equal(body.earlyFaceObservation,undefined);
  }finally{client.runtime.dispose();}
});
/*
 * TRAIN JUDGE MAKES ITS OWN TAKES (2026-11-13) with judgeTakeRequest, built from the same handoff it can open here. Held
 * to this page's WHOLE posted body for that handoff, through the real form, at strength 0 and 0.75 and with and without
 * a negative, so a change to what Render sends that the Judge builder does not follow turns this red.
 */
test("Train Judge's take request is exactly the body Render posts for the same prepared recipe",async()=>{
  const {judgeHandoff,judgeTakeRequest}=await import("@/lib/training/training-judge");
  const target=T2V.engines.flatMap((engine)=>engine.packages).find((entry)=>entry?.packageId==="ltx25-lab-t2v-two-stage-adapter");
  const slotValues={...Object.fromEntries(target.slots.filter((slot)=>slot.rule.group!=="subject").map((slot)=>[slot.id,slot.house])),width:1920,height:1088,durationSeconds:5,fps:24,stage2Seed:42,saveCrf:23};
  for(const [strength,negativePrompt] of [[0,null],[0.75,null],[1," exact negative "]]){
    const prepare={packageId:target.packageId,expectedRevision:target.revisionId,prompt:"bndwdth stands at a rain-streaked window",negativePrompt,seed:424242,slotValues,sourceRunId:RUN_ID};
    const handoff=judgeHandoff(prepare,SHA,strength);const client=await mount("t2v",[ADAPTER],{adapterHandoff:handoff});
    try{
      await client.settle();assert.equal(renderedButton(client.draw(),"Render").props.disabled,false,`strength ${strength} renders`);
      await clickRendered(renderedButton(client.draw(),"Render"));
      assert.deepEqual(posted(client)[0].body,JSON.parse(JSON.stringify(judgeTakeRequest(handoff))),`strength ${strength}: the same package, revision, words, negative, slot values and seed`);
    }finally{client.runtime.dispose();}
  }
});
for(const [name,mutate] of [
  ["empty negative string",(handoff)=>{handoff.recipe.negativePrompt="";}],
  ["stale revision",(handoff)=>{handoff.recipe.expectedRevision="old";}],
  ["unsupported package",(handoff)=>{handoff.recipe.packageId="ltx25-lab-prism-t2v-adapter";}],
  ["missing slot",(handoff)=>{delete handoff.recipe.slotValues.saveCrf;}],
  ["extra slot",(handoff)=>{handoff.recipe.slotValues.unowned=1;}],
  ["different checkpoint",(handoff)=>{handoff.recipe.slotValues.adapter=`cockpit/${"cd".repeat(32)}.safetensors`;}],
  ["different strength",(handoff)=>{handoff.recipe.slotValues.adapterStrength=1;}],
  ["invalid geometry",(handoff)=>{handoff.recipe.slotValues.width=1299;}],
]) test(`Judge refuses ${name} without applying any part of the recipe or rendering`,async()=>{
  const handoff=preparedHandoff();mutate(handoff);const client=await mount("t2v",[ADAPTER],{adapterHandoff:handoff});
  try{await client.settle();assert.equal(picker(client).props.value,"");assert.equal(promptBox(client,"t2v").props.value,"");await type(client,"t2v","bndwdth typed after refusal");assert.equal(renderedButton(client.draw(),"Render").props.disabled,true);assert.equal(posted(client).length,0);}finally{client.runtime.dispose();}
});
test("an explicit null checkpoint handoff clears the previous adapter and preserves the current words and seed",async()=>{
  const props={adapterHandoff:null};const client=await mount("t2v",[ADAPTER],props);
  try{
    await type(client,"t2v","bndwdth remains exactly typed");picker(client).props.onChange({target:{value:SHA}});await client.settle();
    const originalSeed=field(client.draw(),(node)=>node.type==="input"&&node.props["aria-label"]==="Seed","seed").props.value;
    props.adapterHandoff={adapterSha256:null,adapterStrength:1};await client.settle();
    assert.equal(picker(client).props.value,"");assert.equal(promptBox(client,"t2v").props.value,"bndwdth remains exactly typed");assert.equal(posted(client).length,0);
    await clickRendered(renderedButton(client.draw(),"Render"));assert.equal(posted(client)[0].body.packageId,"ltx25-lab-t2v-two-stage");assert.equal(posted(client)[0].body.slotValues.adapter,undefined);assert.deepEqual(posted(client)[0].body.seeds,[originalSeed]);
  }finally{client.runtime.dispose();}
});

test("a later current-offer revision change cannot submit an already prepared stale recipe",async()=>{
  const props={adapterHandoff:preparedHandoff(),offer:structuredClone(T2V)};const client=await mount("t2v",[ADAPTER],props);
  try{
    await client.settle();assert.equal(renderedButton(client.draw(),"Render").props.disabled,false);
    props.offer=structuredClone(props.offer);props.offer.engines.flatMap((engine)=>engine.packages).find((entry)=>entry?.packageId===props.adapterHandoff.recipe.packageId).revisionId="changed-after-preparation";
    await client.settle();assert.equal(renderedButton(client.draw(),"Render").props.disabled,true);assert.match(text(client.draw()),/no longer matches/);assert.equal(posted(client).length,0);
  }finally{client.runtime.dispose();}
});

/*
 * A TRIGGER WITH NOBODY CHOSEN (owner, 2026-11-14: "why is hband and hbandwidth not triggering"). Three takes went out
 * with Bandwidth's trigger in the words and Who's in it on Nobody (Runs 09204b8b, 250d21c0, 438ff0b8): no adapter
 * loaded, and the model drew a stranger, a woman in a headband and a man. The page now says so beside Render and offers
 * one click; it never chooses on its own, and Render stays the artist's call.
 *
 * Break-tested 2026-11-15 on the Spark, each restored: rendering no notice for stray triggers fails the first test;
 * dropping the checkpoint-step comparator suggests a newer run's step 300 and fails the first and the pure test; dropping
 * the save of Who's in it fails the remembered-choice test.
 */
const checkpoint = (fill, { trigger = "bndwdth", subject = "Bandwidth", run, step, importedAt, state = "candidate" }) => ({
  ...ADAPTER, sha256: fill.repeat(32), locator: `loras/cockpit/${fill.repeat(32)}.safetensors`, subject, trigger, state, importedAt,
  provenance: { ...ADAPTER.provenance, trainingRunId: run, checkpointStep: step },
});
const OLD_RUN = checkpoint("c1", { run: "aaaaaaaa-1111-4111-8111-111111111111", step: 1000, importedAt: "2026-09-27T12:00:00.000Z" });
const NEW_MID = checkpoint("c2", { run: "bbbbbbbb-2222-4222-8222-222222222222", step: 500, importedAt: "2026-09-28T12:30:00.000Z" });
const NEW_END = checkpoint("c3", { run: "bbbbbbbb-2222-4222-8222-222222222222", step: 1000, importedAt: "2026-09-28T13:00:00.000Z" });
const NEWER_EARLY = checkpoint("c5", { run: "dddddddd-4444-4444-8444-444444444444", step: 300, importedAt: "2026-09-29T08:00:00.000Z" });
const WISP = checkpoint("c4", { trigger: "bndwdthwisp", subject: "Wisp", run: "cccccccc-3333-4333-8333-333333333333", step: 800, importedAt: "2026-09-29T09:00:00.000Z" });
const useButtons = (client) => renderedNodes(client.draw(), (node) => node.type === "button" && /^Use .* adapter$/.test(text(node).trim()));

test("a trigger typed with Nobody chosen is named beside Render, and one click chooses that subject's most trained, newest checkpoint", async () => {
  const client = await mount("t2v", [NEWER_EARLY, OLD_RUN, NEW_MID, WISP, NEW_END]);
  try {
    await type(client, "t2v", "bndwdth stands at a rain-streaked window");
    const warned = text(client.draw());
    assert.match(warned, /No adapter: “bndwdth” is only a word/);
    assert.match(warned, /bndwdth\W+is Bandwidth\W+s trigger, but Who's in it is Nobody, so no adapter loads and the model draws a stranger/);
    assert.match(warned, /step 1000 of run bbbbbbbb: nothing is finalized for Bandwidth yet, so this is the most trained and newest of 4 test checkpoints/);
    assert.doesNotMatch(warned, /Wisp\W+s trigger/, "a longer trigger is not the shorter one");
    assert.equal(renderedButton(client.draw(), "Render").props.disabled, false, "a warning, not a refusal: the take without it stays the artist's call");
    assert.equal(posted(client).length, 0, "nothing is sent by the warning");

    const [use] = useButtons(client);
    assert.ok(use, "one click is offered");
    await clickRendered(use);
    await client.settle();
    assert.equal(picker(client).props.value, NEW_END.sha256, "the most trained, newest of those: not step 500, not the older run, not a newer run's step 300");
    assert.equal(useButtons(client).length, 0, "no warning once an adapter is chosen");
    assert.doesNotMatch(text(client.draw()), /is only a word/);
    assert.equal(promptBox(client, "t2v").props.value, "bndwdth stands at a rain-streaked window", "the words are not touched");
    await clickRendered(renderedButton(client.draw(), "Render"));
    const [request] = posted(client);
    assert.equal(request.body.packageId, "ltx25-lab-t2v-two-stage-adapter");
    assert.equal(request.body.slotValues.adapter, `cockpit/${NEW_END.sha256}.safetensors`);
    assert.equal(request.body.prompt, "bndwdth stands at a rain-streaked window");
  } finally {
    client.runtime.dispose();
  }
});

test("Nobody with words that carry no trigger says nothing, and Render sends the plain fork", async () => {
  const client = await mount("t2v", [NEW_END, WISP]);
  try {
    await type(client, "t2v", "a lighthouse keeper climbs the stairs, band music below");
    assert.doesNotMatch(text(client.draw()), /is only a word/);
    assert.equal(useButtons(client).length, 0);
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client)[0].body.packageId, "ltx25-lab-t2v-two-stage");
  } finally {
    client.runtime.dispose();
  }
});

test("the stray trigger itself: a word of its own in any case, per trigger, never inside a longer word", () => {
  const all = [NEWER_EARLY, OLD_RUN, NEW_MID, WISP, NEW_END];
  assert.deepEqual(labStrayTriggers("Bndwdth turns.", all).map((entry) => [entry.trigger, entry.suggested.sha256, entry.offered]), [["bndwdth", NEW_END.sha256, 4]], "a capital is still her trigger");
  assert.deepEqual(labStrayTriggers("bndwdthwisp drifts", all).map((entry) => entry.trigger), ["bndwdthwisp"]);
  assert.deepEqual(labStrayTriggers("bndwdth and bndwdthwisp", all).map((entry) => entry.trigger).sort(), ["bndwdth", "bndwdthwisp"]);
  assert.deepEqual(labStrayTriggers("xbndwdth, bndwdth_2", all), []);
  const available = { ...OLD_RUN, state: "available" };
  assert.equal(labStrayTriggers("bndwdth", [NEW_END, available])[0].suggested.sha256, available.sha256, "an available adapter before a newer candidate");
  assert.equal(labAdapterOptionLabel({ ...NEW_END, provenance: { ...NEW_END.provenance, trainingRunId: null, checkpointStep: null } }), `Bandwidth · “bndwdth” · ${NEW_END.sha256.slice(0, 12)} · candidate`);
});

test("Who's in it is remembered with the words for each mode, Nobody forgets it, and a mangled memory is ignored", async () => {
  const stored = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) } });
  try {
    let client = await mount("t2v");
    try {
      await type(client, "t2v", "bndwdth walks under the lamps");
      picker(client).props.onChange({ target: { value: SHA } });
      await client.settle();
      field(client.draw(), (node) => node.type === "input" && node.props["aria-label"] === "Adapter strength", "strength").props.onChange({ target: { value: "0.5" } });
      await client.settle();
    } finally {
      client.runtime.dispose();
    }
    assert.deepEqual(JSON.parse(stored.get("zb.rnd.lab.t2v.adapter")), { sha256: SHA, strength: 0.5 });

    client = await mount("t2v");
    try {
      await client.settle();
      assert.equal(promptBox(client, "t2v").props.value, "bndwdth walks under the lamps");
      assert.equal(picker(client).props.value, SHA, "the adapter comes back with the words written for it");
      await clickRendered(renderedButton(client.draw(), "Render"));
      assert.equal(posted(client)[0].body.slotValues.adapter, `cockpit/${SHA}.safetensors`);
      assert.equal(posted(client)[0].body.slotValues.adapterStrength, 0.5);
      picker(client).props.onChange({ target: { value: "" } });
      await client.settle();
    } finally {
      client.runtime.dispose();
    }
    assert.equal(stored.has("zb.rnd.lab.t2v.adapter"), false, "Nobody is remembered as nothing");

    stored.set("zb.rnd.lab.t2v.adapter", JSON.stringify({ sha256: SHA, strength: 1 }));
    client = await mount("i2v");
    try {
      await client.settle();
      assert.equal(picker(client).props.value, "", "Image → Video keeps its own");
    } finally {
      client.runtime.dispose();
    }

    stored.set("zb.rnd.lab.t2v.adapter", JSON.stringify({ sha256: "zz", strength: 9 }));
    client = await mount("t2v");
    try {
      await client.settle();
      assert.equal(picker(client).props.value, "");
    } finally {
      client.runtime.dispose();
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});

/*
 * WHO'S IN IT, GROUPED (owner, 2026-11-15: "it's confusing ... we have so many in Who's in it ... not sure what and why
 * I am selecting"). 34 Bandwidth checkpoints were all candidates, listed flat, none finalized. Now a finalized pick is the
 * character's entry by name, the rest wait behind one switch under their training run, and the chosen one says what it
 * is. Break-tested 2026-11-15 on the Spark, each restored: opening the switch by default fails this test's first list;
 * dropping the chosen test checkpoint's own entry fails the list after Hide.
 */
test("Who's in it lists a finalized character by name and keeps test checkpoints behind one switch, grouped by training run", async () => {
  const FINAL = { ...checkpoint("c6", { run: "eeeeeeee-5555-4555-8555-555555555555", step: 1000, importedAt: "2026-09-26T10:00:00.000Z", state: "available" }), stateReason: "eyes open, her face" };
  const client = await mount("t2v", [OLD_RUN, NEW_MID, WISP, FINAL, NEW_END]);
  const options = () => renderedNodes(picker(client), (node) => node.type === "option").map((node) => text(node).trim());
  try {
    assert.deepEqual(options(), ["Nobody · no adapter", "Bandwidth · “bndwdth”"], "the finalized pick by name, nothing else");
    const page = text(client.draw());
    assert.match(page, /Wisp has no finalized adapter yet: 1 test checkpoint from 1 training run/);
    assert.doesNotMatch(page, /Bandwidth has no finalized adapter/, "a character with a finalized pick is not called unfinalized");

    picker(client).props.onChange({ target: { value: FINAL.sha256 } });
    await client.settle();
    assert.match(text(client.draw()), /Finalized in Train → Use: “eyes open, her face”\./);

    await clickRendered(renderedButton(client.draw(), "Show test checkpoints (4)"));
    await client.settle();
    const groups = renderedNodes(picker(client), (node) => node.type === "optgroup");
    assert.deepEqual(groups.map((node) => node.props.label), [
      "Wisp · “bndwdthwisp” · run cccccccc · dev INT8 · 2026-09-29",
      "Bandwidth · “bndwdth” · run bbbbbbbb · dev INT8 · 2026-09-28",
      "Bandwidth · “bndwdth” · run aaaaaaaa · dev INT8 · 2026-09-27",
    ], "the newest run first");
    assert.deepEqual(renderedNodes(groups[1], (node) => node.type === "option").map((node) => text(node).trim()), [`Bandwidth · “bndwdth” · step 1000 · ${"c3".repeat(6)}`, `Bandwidth · “bndwdth” · step 500 · ${"c2".repeat(6)}`], "the most trained first");
    assert.doesNotMatch(text(client.draw()), /has no finalized adapter yet/, "the open list speaks for itself");

    picker(client).props.onChange({ target: { value: NEW_MID.sha256 } });
    await client.settle();
    assert.match(text(client.draw()), /A test checkpoint, not finalized: step 500 of run bbbbbbbb, trained on dev INT8, one of 3 for Bandwidth\. Mark the one you judge best available in Train → Use/);
    await clickRendered(renderedButton(client.draw(), "Hide test checkpoints"));
    await client.settle();
    assert.deepEqual(options(), ["Nobody · no adapter", "Bandwidth · “bndwdth”", `Bandwidth · “bndwdth” · step 500 of run bbbbbbbb · ${NEW_MID.sha256.slice(0, 12)} · candidate`], "the chosen test checkpoint keeps its own entry");
    assert.equal(picker(client).props.value, NEW_MID.sha256);
    await type(client, "t2v", "bndwdth waits by the door");
    await clickRendered(renderedButton(client.draw(), "Render"));
    assert.equal(posted(client)[0].body.slotValues.adapter, `cockpit/${NEW_MID.sha256}.safetensors`);
  } finally {
    client.runtime.dispose();
  }
});
