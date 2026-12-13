/**
 * SURPRISE ME ON TEXT → VIDEO (owner, 2026-11-14): an invented shot, checked against the measured rules, put in the
 * prompt box and nowhere else.
 *
 * Held here:
 *  - the sparks are rolled on the page, so two presses differ; an empty room is never "followed";
 *  - an adapter's subject is its trigger plus the character's recorded pronoun, never described, and the shot is
 *    written about them: a stance facing the viewer, the pronoun, the view toward the face (MEASURED_REFERENCE §8co);
 *  - the checks find each measured failure (written words, camera equipment, comparisons, negations, copies of
 *    someone, praise, framing, the trigger's exact case and article) and pass a clean shot;
 *  - pressed on the mounted page: the box receives the shot, the brain is asked through the Lab Prompt route only
 *    (no GPU Run), only what failed is sent to the fix, a fix that leaves MORE problems is not kept, and Undo puts
 *    the artist's words back;
 *  - the planner is used while it is loaded, and the 4B otherwise, named on the page.
 *
 * Break-tested 2026-11-14 on the Spark, each restored: keeping the fix regardless of its problem count fails "a fix
 * that leaves more problems is not kept"; deleting the camera check fails the checks test; sending the 4B while the
 * planner is loaded fails the planner test.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const invention = await import("@/lib/lab/lab-shot-invention");
const { labPromptPreset } = await import("@/lib/lab/prompt-presets");
const { labModeOffers } = await import("@/lib/lab/lab-package-bindings");
const { LAB_ADAPTER_PICKER_URL } = await import("@/lib/lab/lab-adapter-picker");

const OFFERS = labModeOffers("dgx-spark");
const T2V = OFFERS.find((offer) => offer.mode === "t2v");
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const SHA = "ab".repeat(32);
const ADAPTER = {
  sha256: SHA,
  byteLength: 327287760,
  locator: `loras/cockpit/${SHA}.safetensors`,
  subject: "Bandwidth",
  engineFamily: "ltx25-22b",
  baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
  trigger: "hband",
  licence: "ltx-2.x-community",
  state: "candidate",
  stateReason: "imported",
  stateChangedAt: "2026-11-13T12:00:00.000Z",
  provenance: { path: "x/lora.safetensors", trainingRunId: null, checkpointStep: null, datasetSha256: null, recipeSha256: null },
  header: { headerLength: 1, tensors: 1, ranks: [32], dtypes: ["BF16"], targets: 1, audioTargets: 0, metadata: {} },
  keyMap: { source: "ComfyUI v0.45.0", bases: [] },
  importedAt: "2026-11-13T12:00:00.000Z",
};

/* A trained character's shot, written about them (MEASURED_REFERENCE §8co): a stance facing the viewer, the pronoun, the view toward the face. */
const CHARACTER = "Seen from the waist up, hband stands at the stall facing the viewer in a stained canvas apron, a silver fish in her hands, and she laughs as ice slides off it. Behind her, wet crates and coiled ropes fill the stall. Warm light from a bare bulb falls on her face. The view pushes in slowly toward her face. Ice cracks and gulls call outside.";
/* The owner's Surprise me shot of 2026-11-15 (Lab Run 3c8ccac5): a clock on a bench and nobody in it. */
const NOBODY = "Seen from the waist up, bndwdth rests a worn brass key on a ticking clock face, then laughs as a dust mote spirals upward from the cracked glass. Warm lamplight spills from a yellowed ceiling fixture, illuminating a wooden table covered in oil-stained tools and a chipped clock face with a red hand frozen at 3:17. The view pulls back slowly to reveal a shelf of rusted tools and a tin box holding a clockwork bird. A soft hum of gears and a faint tick of the red hand is heard.";

const CLEAN = "Seen from the waist up, a fishmonger in a stained canvas apron lifts a silver fish from a bed of crushed ice and holds it up to the lamp. Behind him, wet crates and coiled ropes fill the stall. Warm light from a bare bulb falls on the scales. The view pushes in slowly and ends on the fish's open eye. Ice cracks and gulls call outside.";

/** A sequence of numbers in [0, 1) for a repeatable roll. */
function sequence(values) {
  let at = 0;
  return () => values[at++ % values.length];
}

test("the sparks are rolled on the page, an adapter's subject stays the adapter, and an empty room is never followed", () => {
  const nobody = invention.SHOT_WHO.length - 1;
  for (let index = 0; index < invention.SHOT_MOVES.length * 4; index += 1) {
    const roll = invention.rollShotSparks({ who: null, durationSeconds: 5 }, sequence([(nobody + 0.5) / invention.SHOT_WHO.length, 0.1, 0.2, 0.3, 0.4, (index % 4 + 0.5) / 4]));
    assert.equal(roll.who.kind, "rolled");
    assert.match(roll.who.words, /^nobody/);
    assert.doesNotMatch(roll.move, /follows/, "nobody is there to follow");
  }
  const who = { kind: "adapter", trigger: "hband", pronoun: "she", faceless: false };
  const sparks = invention.rollShotSparks({ who, durationSeconds: 8 });
  assert.equal(sparks.who, who);
  const input = invention.shotInventionInput(sparks);
  assert.match(input, /^Length: 8 seconds$/m);
  assert.match(input, /Who: one woman, written as the word "hband"\. Write hband as a name, in lowercase exactly as given and with no "the" or "a" before it, as the person in the first sentence, and she and her after it\. Never describe her face, hair, skin, body or age\. The shot is about her: in the first sentence hband stands, sits or walks in the place, facing the viewer, and what happens is something she does with her face or body, .* Name each object once, as what surrounds her\. The view moves toward her face and ends on her, never away from her to reveal the place\./);
  /* A trained character gets the one move measured to stay on them (§8co), never a pull-back to reveal the place. */
  assert.equal(sparks.move, "the view pushes in slowly toward her face");
  assert.match(input, /^Movement of the view: the view pushes in slowly toward her face$/m);
  assert.equal(invention.rollShotSparks({ who: { kind: "adapter", trigger: "zro", pronoun: null, faceless: false }, durationSeconds: 5 }).move, "the view pushes in slowly toward their face");
  assert.notEqual(invention.rollShotSparks({ who: { kind: "adapter", trigger: "wsp", pronoun: "it", faceless: true }, durationSeconds: 5 }, sequence([0.1, 0.2, 0.3, 0.4, 0.5, 0.99])).move, "the view pushes in slowly toward its face", "a being with no face keeps the rolled moves");
  for (const label of ["Place", "Light", "Moment", "Mood", "Movement of the view"]) assert.match(input, new RegExp(`^${label}: \\S`, "m"));
  /* No recorded pronoun: "they", never a guess. A being of light: no face to frame or describe. */
  assert.match(invention.shotWhoLine({ kind: "adapter", trigger: "zro", pronoun: null, faceless: false }), /one person, .* they and them after it\. Never describe their face/);
  const being = invention.shotWhoLine({ kind: "adapter", trigger: "wsp", pronoun: "it", faceless: true });
  assert.match(being, /one being with no face/);
  assert.equal(invention.shotHasPerson({ kind: "adapter", trigger: "wsp", pronoun: "it", faceless: true }), false);
  /* Two unseeded presses rarely share a place: over twenty rolls, more than one place comes up. */
  assert.ok(new Set(Array.from({ length: 20 }, () => invention.rollShotSparks({ who, durationSeconds: 5 }).place)).size > 1);
});

test("the answer is read for its ideas, its choice and one paragraph of shot, and an answer without PROMPT is refused", () => {
  const parsed = invention.parseShotInvention("**IDEAS:**\n1. A fishmonger holds up a fish.\n2. **Gulls** steal a sardine.\n3. Ice slides off a crate.\n\n**CHOSEN:** 2\n\n**PROMPT:**\n\"Seen from the waist up, a fishmonger turns.\nGulls land on the crates.\"");
  assert.deepEqual(parsed.ideas, ["A fishmonger holds up a fish.", "Gulls steal a sardine.", "Ice slides off a crate."]);
  assert.equal(parsed.chosen, 2);
  assert.equal(parsed.prompt, "Seen from the waist up, a fishmonger turns. Gulls land on the crates.");
  assert.equal(invention.parseShotInvention("IDEAS:\n1. something\nCHOSEN: 1"), null);
  assert.equal(invention.parseShotRepair("Prompt: Seen from the chest up, she waits.\n\nProblems to fix:\n- It names a camera."), "Seen from the chest up, she waits.");
  assert.equal(invention.parseShotRepair("  "), null);
});

test("the checks find each measured failure and pass a clean shot", () => {
  const person = { trigger: null, person: true };
  assert.deepEqual(invention.shotPromptProblems(CLEAN, person), []);
  const rules = (prompt, context = person) => invention.shotPromptProblems(prompt, context).map((problem) => problem.rule);
  assert.deepEqual(rules(CLEAN.replace("Seen from the waist up, a", "A")), ["framing"]);
  assert.deepEqual(rules(CLEAN.replace("Seen from the waist up, a", "A"), { trigger: null, person: false }), [], "an empty room needs no framing");
  assert.deepEqual(rules(`${CLEAN} A sign above the stall reads "FRESH".`), ["text"]);
  assert.deepEqual(rules(CLEAN.replace("The view pushes in", "The camera pushes in")), ["camera"]);
  assert.deepEqual(rules(CLEAN.replace("on the scales", "on the scales like a spotlight")), ["simile"]);
  assert.deepEqual(rules(CLEAN.replace("Behind him,", "Behind him, with no customers,")), ["negation"]);
  assert.deepEqual(rules(CLEAN.replace("on the scales", "on the scales and his reflection in the ice")), ["double"]);
  assert.deepEqual(rules(CLEAN.replace("Warm light", "Cinematic warm light")), ["praise"]);
  assert.deepEqual(rules(`${CLEAN} ${"More crates stand in rows. ".repeat(30)}`), ["length"]);
  /* Light reflecting off a surface is not a copy of anyone. */
  assert.deepEqual(rules(CLEAN.replace("falls on the scales", "falls on the scales, reflecting off the wet floor")), []);
  /* The trigger as Render checks it: exact case, its own word, and a name rather than a thing. */
  const hband = { trigger: "hband", person: true, pronoun: "she" };
  assert.deepEqual(rules(CHARACTER, hband), []);
  assert.deepEqual(rules(CHARACTER.replace("hband", "Hband"), hband), ["trigger"]);
  assert.deepEqual(rules(CHARACTER.replace("hband stands", "the hband stands"), hband), ["trigger"]);
  /* A trained character is the shot's subject (§8co): a pronoun, a stance where the trigger is introduced, the view toward them. */
  const owner = invention.shotPromptProblems(NOBODY, { trigger: "bndwdth", person: true, pronoun: "she" }).filter((problem) => problem.rule === "subject");
  assert.equal(owner.length, 3, "the owner's clock shot fails all three");
  assert.match(owner[0].words, /never calls bndwdth she or her/);
  assert.match(owner[1].words, /no stance/);
  assert.equal(owner[2].phrase, "pulls back");
  assert.deepEqual(rules(CHARACTER.replace(", a silver fish in her hands, and she laughs", ", and it laughs").replace("Behind her", "Behind the stall").replace("on her face", "on the scales").replace("toward her face", "toward hband"), hband), ["subject"], "no she or her anywhere");
  assert.deepEqual(rules(CHARACTER.replace("hband stands at the stall facing the viewer in", "hband in"), hband), ["subject"], "no stance where the trigger is introduced");
  assert.deepEqual(rules(CHARACTER.replace("The view pushes in slowly toward her face.", "The view pulls back slowly to reveal the stall."), hband), ["subject"]);
  assert.deepEqual(rules(CHARACTER.replace("The view pushes in slowly toward her face.", "The view pushes in slowly toward the scales."), hband), ["subject"], "a view that ends on an object leaves the character behind");
  assert.deepEqual(rules(CHARACTER.replaceAll("her", "their").replace("she laughs", "they laugh"), { trigger: "hband", person: true, pronoun: null }), [], "no recorded pronoun: they and them");
  assert.deepEqual(rules(CHARACTER.replace("The view pushes in slowly toward her face.", "The view pulls back slowly to reveal the stall."), { trigger: null, person: true }), [], "the character rules are for a trained character only");
  const fix = invention.shotRepairInput("words", invention.shotPromptProblems(CLEAN.replace("The view", "The camera"), person));
  assert.equal(fix, "Prompt: words\n\nProblems to fix:\n- It names camera equipment (\"camera\"). Call it \"the view\" instead.");
});

/* ------------------------------------------------------------------ mounted ------------------------------------------------------------------ */

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

const INVENTED = `IDEAS:\n1. A fishmonger holds up a fish.\n2. Gulls steal a sardine.\n3. Ice slides off a crate.\nCHOSEN: 1\nPROMPT: ${CLEAN.replace("The view pushes in", "The camera pushes in")}`;
const REPAIRED = CLEAN;

function intercept({ health = { chat: true, planner: false, vlm: true }, invented = INVENTED, repaired = REPAIRED, adapters = [] } = {}) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    const method = init.method ?? "GET";
    requests.push({ url: String(url), method, body });
    if (String(url) === LAB_ADAPTER_PICKER_URL) return Response.json({ adapters });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (String(url) === "/api/lab/prompt" && method === "GET") return Response.json({ presets: [], health, runs: [] });
    if (String(url) === "/api/characters") return Response.json({ characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }] });
    if (String(url) === "/api/lab/prompt" && method === "POST") {
      const output = body.presetId === "invent-shot" ? invented : repaired;
      return Response.json({ run: { textRunId: `${body.presetId === "invent-shot" ? "aaaaaaaa" : "bbbbbbbb"}-0000-4000-8000-000000000000`, status: "succeeded", output, model: body.engine === "planner" ? "Qwen3.6-35B-A3B" : "Qwen3-4B", error: null } });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

async function mount(options) {
  const requests = intercept(options);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/video-tab", "@/components/rnd/lab/surprise-shot", "@/components/rnd/lab/train/use-train-data", "@/components/rnd/lab/picture-well", "@/components/rnd/lab/slot-control"] });
  const { LabVideoTab } = await runtime.load("@/components/rnd/lab/video-tab");
  const draw = () => runtime.render(LabVideoTab, { mode: "t2v", offer: T2V, offers: OFFERS, onOpenRun() {}, onCompare() {} });
  draw();
  await runtime.flushEffects();
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return { requests, draw, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}

const promptBox = (tree) => renderedNodes(tree, (node) => node.props?.id === "lab-t2v-prompt")[0];
const brainPosts = (client) => client.requests.filter((request) => request.url === "/api/lab/prompt" && request.method === "POST");

async function press(client, label) {
  await clickRendered(renderedButton(client.draw(), label));
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  return client.settle();
}

test("Surprise me puts a checked shot in the box through the Lab Prompt route only, sends only what failed to the fix, and Undo puts the words back", async () => {
  const client = await mount({});
  promptBox(client.draw()).props.onChange({ target: { value: "my own words" } });
  await client.settle();
  const tree = await press(client, "✦ Surprise me");
  assert.equal(promptBox(tree).props.value, REPAIRED, "the fixed shot is in the box");
  const [inventCall, repairCall, ...more] = brainPosts(client);
  assert.equal(more.length, 0);
  const invent = labPromptPreset("invent-shot", 1);
  assert.deepEqual({ ...inventCall.body, seed: 0, input: { ...inventCall.body.input, text: "" } }, { task: "rewrite", presetId: "invent-shot", presetVersion: 1, instruction: invent.instruction, engine: "chat", input: { kind: "text", text: "" }, temperature: invent.temperature, maxTokens: invent.maxTokens, seed: 0 });
  assert.match(inventCall.body.input.text, /^Length: 5 seconds\nWho: /);
  assert.equal(repairCall.body.presetId, "repair-shot");
  assert.equal(repairCall.body.input.text, `Prompt: ${CLEAN.replace("The view pushes in", "The camera pushes in")}\n\nProblems to fix:\n- It names camera equipment ("camera"). Call it "the view" instead.`);
  assert.equal(client.requests.some((request) => request.url === "/api/lab/runs" && request.method === "POST"), false, "nothing is rendered");
  const words = text(tree);
  assert.match(words, /✦ Invented by Qwen3 4B brain \(:8090, CPU\)/);
  assert.match(words, /The checks found camera equipment, and it was fixed\./);
  assert.match(words, /The 35B planner writes richer/);
  assert.doesNotMatch(words, /⚠/, "nothing is left to advise");
  /* An edit that breaks a rule is advised from the words in the box now. */
  promptBox(tree).props.onChange({ target: { value: `${REPAIRED} No gulls land.` } });
  assert.match(text(await client.settle()), /⚠ "No": a negation puts the word it negates into the shot/);
  const undone = await press(client, "Undo");
  assert.equal(promptBox(undone).props.value, "my own words");
  assert.doesNotMatch(text(undone), /Invented by/);
});

test("a fix that leaves more problems is not kept: the first answer stands, with its advice", async () => {
  const client = await mount({ repaired: "The camera pushes in on a sign that reads \"OPEN\" like a beacon." });
  const tree = await press(client, "✦ Surprise me");
  assert.equal(promptBox(tree).props.value, CLEAN.replace("The view pushes in", "The camera pushes in"));
  assert.match(text(tree), /⚠ "camera": camera equipment named in a prompt gets drawn/);
  assert.doesNotMatch(text(tree), /it was fixed/);
});

test("the planner writes while it is loaded, and an adapter's subject goes as its trigger with the character's pronoun", async () => {
  const withTrigger = CHARACTER;
  const client = await mount({ health: { chat: true, planner: true, vlm: true }, invented: `IDEAS:\n1. One.\nCHOSEN: 1\nPROMPT: ${withTrigger}`, adapters: [ADAPTER] });
  const select = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "Who's in it")[0];
  select.props.onChange({ target: { value: SHA } });
  await client.settle();
  const tree = await press(client, "✦ Surprise me");
  const [inventCall, ...rest] = brainPosts(client);
  assert.equal(rest.length, 0, "a clean answer is not sent to the fix");
  assert.equal(inventCall.body.engine, "planner");
  assert.match(inventCall.body.input.text, /Who: one woman, written as the word "hband"\..* The shot is about her:/);
  assert.match(inventCall.body.input.text, /^Movement of the view: the view pushes in slowly toward her face$/m);
  assert.equal(promptBox(tree).props.value, withTrigger);
  assert.match(text(tree), /✦ Invented by Qwen3\.6 35B planner/);
  assert.doesNotMatch(text(tree), /Load the 35B planner/);
  /* Another rolls again and asks again; nothing else is sent. */
  await press(client, "Another");
  assert.equal(brainPosts(client).filter((request) => request.body.presetId === "invent-shot").length, 2);
  assert.equal(client.requests.some((request) => request.url === "/api/lab/runs" && request.method === "POST"), false);
});

test("Load the 35B planner asks the guarded system route and shows its refusal in its own words", async () => {
  const refusal = "The planner starts only with the GPU ledger empty: a clip is rendering.";
  const client = await mount({});
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) === "/api/system/service") {
      calls.push(JSON.parse(init.body));
      return Response.json({ ok: false, error: refusal, output: refusal }, { status: 409 });
    }
    return original(url, init);
  };
  await press(client, "✦ Surprise me");
  const tree = await press(client, "Load the 35B planner");
  assert.deepEqual(calls, [{ id: "planner", action: "start" }]);
  assert.match(text(tree), new RegExp(refusal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  const dismissed = await press(client, "Dismiss");
  assert.doesNotMatch(text(dismissed), /Invented by/);
});
