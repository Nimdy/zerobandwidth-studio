/**
 * ✦ SUGGEST ON THE IMAGE TAB (owner, 2026-11-15: "real suggestion not [filler] the AI suggestion should think about
 * it"): a suggested still, built from the form, checked against the measured rules, and put in the prompt box only
 * when the artist presses Use.
 *
 * Held here:
 *  - the form decides the kind (no picture, one, two, three) and the sparks are rolled on the page for that kind;
 *    improving the artist's words rolls nothing that would replace their idea;
 *  - the checks find each measured failure for a still (written words, camera equipment, comparisons, negations,
 *    copies of someone, "a figure", a medium's substrate, a phrase after a wardrobe list, hands on a surface, the
 *    framing, two people face to face, praise, length) and the house form for an edit (the pictures named, where they
 *    stand, image 1's light, what stays, no description of what a picture shows), and pass a clean still and edit;
 *    what the artist typed on purpose is not held against them;
 *  - pressed on the mounted Image tab: the brain is asked through the Lab Prompt route only, with the versioned
 *    presets the real route accepts; with pictures the vision model looks at each one first (once: Another reuses
 *    it); only what failed goes to the fix, and a fix that leaves MORE problems is not kept; the box does not change
 *    until "Use these words", Render then sends exactly the box, and "Put my words back" restores it.
 *
 * Break-tested 2026-11-15 on the Spark, each restored: applying the suggestion to the box when it arrives fails both
 * "Suggest with an empty box ..." and "with two pictures ..."; keeping a fix whatever its problem count fails "a fix
 * that leaves more problems ..."; dropping the house form's "what stays" check fails the checks test and "a fix that
 * leaves more problems ..."; lighting Render whatever the form holds fails tests/lab-image-tab.test.mjs's "a
 * brand-new Image tab ...".
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const still = await import("@/lib/lab/lab-still-invention");
const { labPromptPreset, LAB_TEXT_INSTRUCTION_MAX_CHARS } = await import("@/lib/lab/prompt-presets");
const { parseLabTextRequest } = await import("@/lib/lab/lab-prompt-server");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

/** A sequence of numbers in [0, 1) for a repeatable roll. */
function sequence(values) {
  let at = 0;
  return () => values[at++ % values.length];
}

test("the form decides the kind, and the sparks are rolled on the page for each kind", () => {
  assert.deepEqual([0, 1, 2, 3].map(still.stillKind), ["words", "edit", "bring-one", "bring-two"]);
  const labels = (pictures, improving = false) => still.rollStillSparks({ pictures, improving }, sequence([0.1, 0.5, 0.9])).sparks.map((spark) => spark.label);
  assert.deepEqual(labels(0), ["Who", "Place", "Light", "Moment", "Mood", "View", "Look"]);
  assert.deepEqual(labels(1), ["Change", "Light", "Mood"]);
  assert.deepEqual(labels(2), ["Where in image 1", "Image 2's subject is", "Mood"]);
  assert.deepEqual(labels(3), ["Where in image 1", "The two together", "Doing", "Mood"]);
  /* Improving their words: their idea is the spark. A light only where their words name none, and nothing for an edit. */
  assert.deepEqual(labels(0, true), ["Light, only if their words name none"]);
  assert.deepEqual(labels(2, true), []);
  /* Who decides the framing check: "nobody" is no person; two unseeded presses rarely share a place. */
  const nobody = still.rollStillSparks({ pictures: 0, improving: false }, sequence([0.999]));
  assert.match(nobody.sparks[0].value, /^nobody/);
  assert.equal(nobody.person, false);
  assert.ok(new Set(Array.from({ length: 20 }, () => still.rollStillSparks({ pictures: 0, improving: false }).sparks[1].value)).size > 1);
  /* The pair is never face to face (MEASURED_REFERENCE §8am). */
  for (const pair of still.STILL_PAIRS) assert.doesNotMatch(pair, /face to face|each other/);

  /* What the vision model saw is read as three lines, and only image 1's place and light are passed on. */
  const scene = still.parseStillLook("**SUBJECT:** none\nPLACE: wet concrete, a steel railing, dark water behind\nLIGHT: cold blue light from the left.");
  assert.deepEqual({ ...scene }, { subject: "none", place: "wet concrete, a steel railing, dark water behind", light: "cold blue light from the left", text: "subject: none; place: wet concrete, a steel railing, dark water behind; light: cold blue light from the left" });
  const person = still.parseStillLook("SUBJECT: a woman\nPLACE: a grey studio floor\nLIGHT: soft white light from the front");
  assert.equal(still.parseStillLook("  "), null);
  const input = still.stillInventionInput({ kind: "bring-two", words: "Put her by the railing", pictures: 3, looks: [scene, person, null], sparks: [{ label: "Mood", value: "awe" }] });
  assert.equal(input, [
    "Kind: image 2's and image 3's subjects brought into image 1",
    "Their words: Put her by the railing",
    "Image 1, the picture everything goes into: subject: none; place: wet concrete, a steel railing, dark water behind; light: cold blue light from the left.",
    "Image 2, brought in: a woman. Its own background and light are not used.",
    "Image 3, brought in: not seen, so name nothing in it.",
    "Mood: awe",
  ].join("\n"));
  assert.match(still.stillInventionInput({ kind: "edit", words: null, pictures: 1, looks: [null], sparks: [] }), /^Kind: a change to image 1, the one picture given\nImage 1, the picture that is changed: not seen, so name nothing in it except its floor or ground\.$/);
});

const CLEAN_STILL = "Seen from the waist up, a fishmonger in his sixties in a stained canvas apron holds a silver fish up to a bare bulb. Behind him, wet crates and coiled ropes fill the stall, and crushed ice glitters on the counter. Warm light from the bulb falls across the scales. A photograph on grainy colour film.";
const CLEAN_EDIT = "Put the woman from image 2 into image 1, standing on the wet concrete beside the railing at the left, looking toward the viewer, lit by the same light as image 1. Everything else in image 1 stays as it is.";

test("the checks find each measured failure and the house form, and pass a clean still and a clean edit", () => {
  const person = { kind: "words", person: true, typed: null };
  const rules = (prompt, context = person) => still.stillPromptProblems(prompt, context).map((problem) => problem.rule);
  assert.deepEqual(rules(CLEAN_STILL), []);
  assert.deepEqual(rules(CLEAN_STILL.replace("Seen from the waist up, a", "A")), ["framing"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("Seen from the waist up, a", "A"), { kind: "words", person: false, typed: null }), [], "an empty place needs no framing");
  assert.deepEqual(rules(CLEAN_STILL.replace("Seen from the waist up", "In a close-up")), ["close-up"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("Seen from the waist up", "In a close-up"), { ...person, typed: "a close-up of an old fishmonger" }), [], "a close-up the artist asked for is theirs");
  assert.deepEqual(rules(`${CLEAN_STILL} A sign above the stall reads "FRESH".`), ["text"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("Warm light from the bulb", "A camera flash")), ["camera"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("glitters on the counter", "glitters like a field of diamonds")), ["simile"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("Behind him,", "Behind him, with no customers,")), ["negation"]);
  assert.deepEqual(rules(`${CLEAN_STILL} His reflection shows in the ice.`), ["double"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("a fishmonger in his sixties", "a lone figure")), ["figure"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("A photograph on grainy colour film.", "A gouache painting on toned paper.")), ["substrate"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("A photograph on grainy colour film.", "A gouache painting.")), [], "the medium alone is fine");
  assert.deepEqual(rules("Seen from the waist up, a man in a black denim jacket over a black tee, dark jeans and black leather boots hanging at his side waits by the door. A photograph in natural colour."), ["wardrobe"]);
  assert.deepEqual(rules(`${CLEAN_STILL} His hands rest flat on the counter.`), ["hands"]);
  assert.deepEqual(rules(`${CLEAN_STILL} Two buyers stand face to face at the stall.`), ["facing"]);
  assert.deepEqual(rules(CLEAN_STILL.replace("Warm light", "Cinematic warm light")), ["praise"]);
  assert.deepEqual(rules(`${CLEAN_STILL} ${"More crates stand in rows. ".repeat(30)}`), ["length"]);
  /* An action of the eyes is not a description of them; a description in a new picture is the artist's to write. */
  assert.deepEqual(rules(CLEAN_STILL.replace("holds a silver fish", "closes his eyes and holds a silver fish")), []);

  const bring = { kind: "bring-one", person: false, typed: null };
  assert.deepEqual(rules(CLEAN_EDIT, bring), []);
  assert.notEqual(CLEAN_EDIT.replace(", lit by the same light as image 1", ""), CLEAN_EDIT);
  assert.deepEqual(rules(CLEAN_EDIT.replace(", lit by the same light as image 1", ""), bring), ["light"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace(" Everything else in image 1 stays as it is.", ""), bring), ["keep"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace("the woman from image 2", "the woman"), bring), ["pictures"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace("standing on the wet concrete beside", "beside"), bring), ["placement"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace("looking toward", "her long black hair loose, looking toward"), bring), ["describes"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace("looking toward", "her long black hair loose, looking toward"), { ...bring, typed: "with her long black hair loose" }), [], "a look the artist wrote is theirs");
  assert.deepEqual(rules(`Image 1 shows a harbour at night. ${CLEAN_EDIT}`, bring), ["describes"]);
  assert.deepEqual(rules(CLEAN_EDIT.replace("looking toward", "wearing her denim jacket, looking toward"), bring), ["describes"]);
  assert.deepEqual(rules(CLEAN_EDIT, { kind: "bring-two", person: false, typed: null }), ["pictures"], "with three pictures, image 3 is named too");
  assert.deepEqual(rules(CLEAN_EDIT.replace("the woman from image 2", "the woman from image 2 and the dog from image 3"), { kind: "bring-two", person: false, typed: null }), []);
  const edit = { kind: "edit", person: false, typed: null };
  assert.deepEqual(rules("Make it a snowy evening, lit by the shop windows. Everything else in image 1 stays as it is.", edit), []);
  assert.deepEqual(rules("Make it a snowy evening, lit by the shop windows.", edit), ["keep"]);

  const fix = still.stillRepairInput("words", still.stillPromptProblems(CLEAN_EDIT.replace(" Everything else in image 1 stays as it is.", ""), bring));
  assert.equal(fix, "Prompt: words\n\nProblems to fix:\n- End with the sentence \"Everything else in image 1 stays as it is.\"");
});

test("the four presets are new versions beside the old ones, carry the house form and the measured rules, and fit the route", () => {
  const look = labPromptPreset("look-at-picture", 1);
  const invent = labPromptPreset("invent-still", 1);
  const improve = labPromptPreset("improve-still", 1);
  const repair = labPromptPreset("repair-still", 1);
  assert.deepEqual([look.task, invent.task, improve.task, repair.task], ["describe-image", "rewrite", "rewrite", "rewrite"]);
  assert.ok(labPromptPreset("invent-shot", 1) && labPromptPreset("repair-shot", 1), "Surprise me's presets are untouched");
  for (const preset of [invent, improve]) {
    assert.match(preset.instruction, /IDEAS:.*CHOSEN:.*PROMPT:/s, `${preset.id} asks for its thinking first`);
    assert.match(preset.instruction, /"Put the <kind> from image 2 into image 1, <standing or sitting on what, and where in image 1>, <doing what>, lit by the same light as image 1\. Everything else in image 1 stays as it is\."/);
    for (const rule of [/no "like a"/, /Write no "no"/, /signs, labels/, /camera, lens, tripod/, /Never write "a figure"/, /never "on paper" or "on canvas"/, /reflection, mirror image, silhouette or double/, /never face to face/, /face, hair, skin, body, age or clothes of someone a picture shows/, /never rest them on a table/, /After a list of clothes/, /praise words/]) {
      assert.match(preset.instruction, rule, `${preset.id}: ${rule}`);
    }
    assert.ok(preset.instruction.length <= LAB_TEXT_INSTRUCTION_MAX_CHARS);
  }
  assert.match(improve.instruction, /The idea is theirs\. Keep every subject, place, action, framing, medium and change their words ask for/);
  assert.match(look.instruction, /Never describe a person's face, hair, skin, body, age or clothes\./);
  /* Each is a request the real route accepts, on the engines the page sends them to. */
  parseLabTextRequest({ task: look.task, presetId: look.id, presetVersion: 1, instruction: look.instruction, engine: "vlm", input: { kind: "image", sha256: "a".repeat(64) }, temperature: look.temperature, maxTokens: look.maxTokens, seed: 1 });
  for (const preset of [invent, improve, repair]) {
    for (const engine of ["chat", "planner"]) parseLabTextRequest({ task: preset.task, presetId: preset.id, presetVersion: 1, instruction: preset.instruction, engine, input: { kind: "text", text: "Kind: x" }, temperature: preset.temperature, maxTokens: preset.maxTokens, seed: 1 });
  }
});

/* ------------------------------------------------------------------ mounted ------------------------------------------------------------------ */

const OFFER = {
  mode: "image",
  label: "Image",
  outputMediaKind: "image",
  engines: [
    {
      id: "flux2-klein-base", label: "FLUX.2 klein base 4B", note: "house: 20 steps, CFG 5; words, or edit 1-3 pictures", encoderDisclosure: "Qwen3-4B reads your words inside its chat template: <|im_start|>user\\n{your words}<|im_end|>.", offeredHere: true, refusal: null,
      packages: [
        { packageId: "flux2-klein-base-4b", revisionId: `flux2-klein-base-4b@sha256:${"2".repeat(64)}` },
        { packageId: "flux2-klein-base-4b-edit", revisionId: `flux2-klein-base-4b-edit@sha256:${"3".repeat(64)}` },
        { packageId: "flux2-klein-base-4b-edit-two-reference", revisionId: `flux2-klein-base-4b-edit-two-reference@sha256:${"4".repeat(64)}` },
        { packageId: "flux2-klein-base-4b-edit-three-reference", revisionId: `flux2-klein-base-4b-edit-three-reference@sha256:${"5".repeat(64)}` },
      ],
    },
  ],
};

const SHA_1 = "1".repeat(64);
const SHA_2 = "2".repeat(64);
const INVENTED_STILL = `IDEAS:\n1. A fishmonger holds a fish to the bulb.\n2. A gull steals a sardine.\n3. Ice slides off a crate.\nCHOSEN: 1\nPROMPT: ${CLEAN_STILL.replace("Warm light from the bulb", "A camera flash")}`;
const SCENE_LOOK = "SUBJECT: none\nPLACE: wet concrete, a steel railing, dark water behind\nLIGHT: cold blue light from the left";
const PERSON_LOOK = "SUBJECT: a woman\nPLACE: a grey studio floor\nLIGHT: soft white light";

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept({ health = { chat: true, planner: false, vlm: true }, invented = INVENTED_STILL, improved = `IDEAS:\n1. At the railing.\nCHOSEN: 1\nPROMPT: ${CLEAN_EDIT}`, repaired = CLEAN_STILL } = {}) {
  const requests = [];
  let uploads = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method, body });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (String(url) === "/api/lab/inputs" && method === "POST") {
      uploads += 1;
      const sha256 = uploads === 1 ? SHA_1 : SHA_2;
      return Response.json({ input: { sha256, ref: { filename: `${sha256}.png`, subfolder: "lab/inputs", type: "output" }, width: 64, height: 48 } });
    }
    if (String(url) === "/api/lab/prompt" && method === "GET") return Response.json({ presets: [], health, runs: [] });
    if (String(url) === "/api/lab/prompt" && method === "POST") {
      const output = body.presetId === "look-at-picture" ? (body.input.sha256 === SHA_1 ? SCENE_LOOK : PERSON_LOOK)
        : body.presetId === "invent-still" ? invented : body.presetId === "improve-still" ? improved : repaired;
      const id = { "look-at-picture": "cccccccc", "invent-still": "aaaaaaaa", "improve-still": "dddddddd", "repair-still": "bbbbbbbb" }[body.presetId];
      return Response.json({ run: { textRunId: `${id}-0000-4000-8000-000000000000`, status: "succeeded", output, model: body.engine === "planner" ? "Qwen3.6-35B-A3B" : body.engine === "vlm" ? "vlm" : "Qwen3-4B", error: null } });
    }
    if (String(url) === "/api/lab/runs" && method === "POST") return Response.json({ runs: [{ runId: "r1" }] }, { status: 202 });
    throw new Error(`unexpected ${method} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mount(options) {
  const requests = intercept(options);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/image-tab", "@/components/rnd/lab/suggest-still", "@/components/rnd/lab/style-scene", "@/components/rnd/lab/change-one-thing"] });
  const { LabImageTab } = await runtime.load("@/components/rnd/lab/image-tab");
  const draw = () => runtime.render(LabImageTab, { offer: OFFER, handoff: [], onHandoffConsumed() {}, onOpenRun() {} });
  draw();
  await runtime.flushEffects();
  const settle = async () => { for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve)); draw(); await runtime.flushEffects(); return draw(); };
  return { runtime, requests, draw, settle };
}

const promptBox = (tree) => renderedNodes(tree, (node) => node.props?.id === "lab-image-prompt")[0];
const brainPosts = (client) => client.requests.filter((request) => request.url === "/api/lab/prompt" && request.method === "POST");
const suggestion = (tree) => renderedText(renderedNodes(tree, (node) => node.props?.["data-still-suggestion"] !== undefined)[0] ?? null);

async function press(client, label) {
  await clickRendered(renderedButton(client.draw(), label));
  return client.settle();
}

async function upload(client) {
  const [file] = renderedNodes(client.draw(), (node) => node.type === "input" && node.props.type === "file");
  await file.props.onChange({ target: { files: [new File([new Uint8Array([1])], "p.png", { type: "image/png" })] } });
  return client.settle();
}

test("Suggest with an empty box invents a new picture through the Lab Prompt route only, shows its thinking, and the box changes only on Use", async () => {
  const client = await mount({});
  try {
    let tree = await press(client, "✦ Suggest");
    const fixedStill = CLEAN_STILL;
    assert.equal(promptBox(tree).props.value, "", "nothing reaches the box by itself");
    assert.equal(suggestion(tree), fixedStill, "the fixed suggestion is shown beside the box");
    const [inventCall, repairCall, ...more] = brainPosts(client);
    assert.equal(more.length, 0, "no picture, so nothing is looked at");
    const invent = labPromptPreset("invent-still", 1);
    assert.deepEqual({ ...inventCall.body, seed: 0, input: { ...inventCall.body.input, text: "" } }, { task: "rewrite", presetId: "invent-still", presetVersion: 1, instruction: invent.instruction, engine: "chat", input: { kind: "text", text: "" }, temperature: invent.temperature, maxTokens: invent.maxTokens, seed: 0 });
    assert.match(inventCall.body.input.text, /^Kind: a new picture drawn from words alone \(no pictures are given\)\nWho: .+\nPlace: .+\nLight: .+\nMoment: .+\nMood: .+\nView: .+\nLook: .+$/);
    assert.equal(repairCall.body.presetId, "repair-still");
    assert.equal(repairCall.body.input.text, `Prompt: ${CLEAN_STILL.replace("Warm light from the bulb", "A camera flash")}\n\nProblems to fix:\n- It names camera equipment ("camera"). Say how the scene is seen instead, with no equipment.`);
    for (const call of brainPosts(client)) parseLabTextRequest(call.body);
    const words = text(tree);
    assert.match(words, /✦ Suggested by Qwen3 4B brain \(:8090, CPU\): a new picture/);
    assert.match(words, /The checks found camera equipment, and it was fixed\./);
    assert.match(words, /★ A fishmonger holds a fish to the bulb\./, "the ideas it weighed, the chosen one starred");
    assert.match(words, /The 35B planner writes richer/);
    assert.doesNotMatch(words, /⚠/, "nothing is left to advise");

    tree = await press(client, "Use these words");
    assert.equal(promptBox(tree).props.value, fixedStill, "Use puts the suggestion in the box");
    assert.match(text(tree), /In the box: Render sends exactly these words\./);
    await press(client, "Render");
    const [posted] = client.requests.filter((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.equal(posted.body.prompt, fixedStill, "Render sends exactly the box: nothing is added");
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), []);

    tree = await press(client, "Put my words back");
    assert.equal(promptBox(tree).props.value, "", "the box holds what it held before Use");
    tree = await press(client, "Dismiss");
    assert.doesNotMatch(text(tree), /Suggested by/);
  } finally {
    client.runtime.dispose();
  }
});

test("with two pictures it looks at each one first, writes in the house form, and with words in the box it improves them", async () => {
  const client = await mount({ health: { chat: true, planner: true, vlm: true } });
  try {
    await upload(client);
    let tree = await upload(client);
    promptBox(tree).props.onChange({ target: { value: "Put her by the railing" } });
    tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && text(node) === "✦ Suggest").length, 0, "with words in the box the offer is to improve them");
    tree = await press(client, "✦ Improve my words");
    const [lookOne, lookTwo, improveCall, ...rest] = brainPosts(client);
    assert.equal(rest.length, 0, "a clean answer is not sent to the fix");
    assert.deepEqual([lookOne.body.presetId, lookOne.body.engine, lookOne.body.input], ["look-at-picture", "vlm", { kind: "image", sha256: SHA_1 }]);
    assert.deepEqual([lookTwo.body.presetId, lookTwo.body.engine, lookTwo.body.input], ["look-at-picture", "vlm", { kind: "image", sha256: SHA_2 }]);
    assert.equal(improveCall.body.presetId, "improve-still");
    assert.equal(improveCall.body.engine, "planner", "the planner writes while it is loaded");
    assert.equal(improveCall.body.input.text, [
      "Kind: image 2's subject brought into image 1",
      "Their words: Put her by the railing",
      "Image 1, the picture everything goes into: subject: none; place: wet concrete, a steel railing, dark water behind; light: cold blue light from the left.",
      "Image 2, brought in: a woman. Its own background and light are not used.",
    ].join("\n"));
    for (const call of brainPosts(client)) parseLabTextRequest(call.body);
    assert.equal(promptBox(tree).props.value, "Put her by the railing", "their words stay in the box until Use");
    assert.equal(suggestion(tree), CLEAN_EDIT);
    const words = text(tree);
    assert.match(words, /✦ Suggested by Qwen3\.6 35B planner .*: image 2 brought into image 1/);
    assert.match(words, /Built on your words\./);
    assert.match(words, /Image 1: subject: none; place: wet concrete/);
    assert.doesNotMatch(words, /Load the 35B planner/);

    /* Another asks again about THEIR words, and the pictures are not looked at twice. */
    await press(client, "Another");
    const after = brainPosts(client).slice(3);
    assert.deepEqual(after.map((call) => call.body.presetId), ["improve-still"]);
    assert.match(after[0].body.input.text, /^Their words: Put her by the railing$/m);
    assert.equal(client.requests.some((request) => request.url === "/api/lab/runs" && request.method === "POST"), false, "nothing is rendered");
  } finally {
    client.runtime.dispose();
  }
});

test("a fix that leaves more problems is not kept, a vision model that is down is said, and Load the 35B planner asks the guarded route", async () => {
  const worse = "Put the woman into image 1 like a ghost. No one else is there.";
  const client = await mount({ health: { chat: true, planner: false, vlm: false }, invented: `IDEAS:\n1. One.\nCHOSEN: 1\nPROMPT: ${CLEAN_EDIT.replace(" Everything else in image 1 stays as it is.", "")}`, repaired: worse });
  try {
    await upload(client);
    let tree = await upload(client);
    tree = await press(client, "✦ Suggest");
    const calls = brainPosts(client);
    assert.deepEqual(calls.map((call) => call.body.presetId), ["invent-still", "repair-still"], "nothing is sent to a vision model that is down");
    assert.match(calls[0].body.input.text, /Image 1, the picture everything goes into: not seen, so name nothing in it except its floor or ground\./);
    assert.equal(suggestion(tree), CLEAN_EDIT.replace(" Everything else in image 1 stays as it is.", ""), "the first answer stands");
    const words = text(tree);
    assert.match(words, /The vision model \(:8091\) is not answering, so it wrote without seeing your pictures/);
    assert.match(words, /⚠ It does not say what in image 1 stays\./);
    assert.doesNotMatch(words, /it was fixed/);

    const refusal = "The planner starts only with the GPU ledger empty: a still is rendering.";
    const original = globalThis.fetch;
    const service = [];
    globalThis.fetch = async (url, init = {}) => {
      if (String(url) === "/api/system/service") {
        service.push(JSON.parse(init.body));
        return Response.json({ ok: false, error: refusal }, { status: 409 });
      }
      return original(url, init);
    };
    tree = await press(client, "Load the 35B planner");
    assert.deepEqual(service, [{ id: "planner", action: "start" }]);
    assert.match(text(tree), /The planner starts only with the GPU ledger empty: a still is rendering\./);
  } finally {
    client.runtime.dispose();
  }
});
