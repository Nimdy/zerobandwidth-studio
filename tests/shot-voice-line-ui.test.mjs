/**
 * THE SHOT'S LINE PANEL, mounted, with HTTP intercepted (2026-09-29, §8ck).
 * The route and admission behind these buttons are held by
 * tests/shot-voice-line.test.mjs; this holds that each control sends exactly
 * what it says, and that a refusal reaches the artist in the server's words.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const VOICE_A = "11111111-1111-4111-8111-111111111111";
const VOICE_NEW = "22222222-2222-4222-8222-222222222222";
const recipe = { engine: "kokoro-82m", blend: [{ voice: "af_heart", weight: 0.6 }, { voice: "af_nicole", weight: 0.4 }], speed: 0.95 };
const sample = { id: VOICE_A, characterId: "bw", label: "her voice", text: "Zero, look at this.", recipe, durationSec: 1.9, audio: { filename: "a.wav", subfolder: "audio/voices", type: "output" } };
const project = { id: "p", castDescriptors: { bw: { name: "Bandwidth", description: "" } } };
const quietShot = { id: "s1", label: "she speaks", castMemberIds: ["bw"], voiceLine: null, clip: null, clipRunId: null };
const line = (voiceId, offsetSeconds) => ({ voiceId, offsetSeconds, priorLtxPackageId: null, runIds: [] });

async function panel(context, shot, updates) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-voice-line"] });
  context.after(() => runtime.dispose());
  const { ShotVoiceLine } = await runtime.load("@/components/shot-voice-line");
  const render = (next = shot) => runtime.render(ShotVoiceLine, { project, shot: next, onUpdated: (s, p) => updates.push({ s, p }) });
  render();
  await runtime.flushEffects();
  return { runtime, render };
}

const select = (tree, placeholder) => renderedNodes(tree, (node) => node.type === "select"
  && renderedNodes(node, (option) => option.type === "option").some((option) => renderedText(option) === placeholder))[0];

test("Use this line puts the chosen sample on the shot at the typed start, and Take the line off removes it", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && (url === "/api/voices?characterId=bw" || url === "/api/voices")) return Response.json({ voices: [sample] });
    sent.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    if (method === "PUT") return Response.json({ shot: { ...quietShot, voiceLine: line(VOICE_A, 0.5) }, project });
    if (method === "DELETE") return Response.json({ shot: quietShot, project });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const updates = [];
  const view = await panel(context, quietShot, updates);
  renderedNodes(view.render(), (node) => node.type === "input" && node.props.type === "number")[0].props.onChange({ target: { value: "0.5" } });
  select(view.render(), "Choose a line…").props.onChange({ target: { value: VOICE_A } });
  await clickRendered(renderedButton(view.render(), "Use this line"));
  assert.deepEqual(sent, [{ url: "/api/projects/p/shots/s1/voice-line", method: "PUT", body: { voiceId: VOICE_A, offsetSeconds: 0.5 } }]);
  assert.deepEqual(updates.at(-1).s.voiceLine, line(VOICE_A, 0.5), "the shot the server returned reaches the card");

  const speaking = { ...quietShot, voiceLine: line(VOICE_A, 0.5) };
  view.render(speaking);
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render(speaking)).replace(/\s+/g, " "), /Speaks “Zero, look at this\.” · 1\.90 s · from 0\.50 s/);
  await clickRendered(renderedButton(view.render(speaking), "Take the line off"));
  assert.deepEqual(sent.at(-1), { url: "/api/projects/p/shots/s1/voice-line", method: "DELETE", body: null });
  assert.equal(updates.at(-1).s.voiceLine, null);
});

test("Speak it and use it speaks the new words in the chosen voice's recipe, then puts that line on the shot", async (context) => {
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET" && (url === "/api/voices?characterId=bw" || url === "/api/voices")) return Response.json({ voices: [sample] });
    sent.push({ url, method, body: options.body ? JSON.parse(options.body) : null });
    if (url === "/api/voices/design") return Response.json({ voice: { ...sample, id: VOICE_NEW, text: "Pass me the light." } });
    if (method === "PUT") return Response.json({ shot: { ...quietShot, voiceLine: line(VOICE_NEW, 0.3) }, project });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const view = await panel(context, quietShot, []);
  renderedNodes(view.render(), (node) => node.type === "textarea")[0].props.onChange({ target: { value: "Pass me the light." } });
  select(view.render(), "In the voice of…").props.onChange({ target: { value: VOICE_A } });
  await clickRendered(renderedButton(view.render(), "Speak it and use it"));
  assert.deepEqual(sent, [
    { url: "/api/voices/design", method: "POST", body: { text: "Pass me the light.", blend: recipe.blend, speed: 0.95, save: { characterId: "bw", label: "line: Pass me the light." } } },
    { url: "/api/projects/p/shots/s1/voice-line", method: "PUT", body: { voiceId: VOICE_NEW, offsetSeconds: 0.3 } },
  ]);
});

test("a refused line reaches the artist in the server's own words", async (context) => {
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ voices: [sample] });
    return Response.json({ error: "The line for “she speaks” runs 1.90 s from 0.30 s, so it ends at 2.20 s, and the take is 2.04 s." }, { status: 400 });
  });
  const updates = [];
  const view = await panel(context, quietShot, updates);
  select(view.render(), "Choose a line…").props.onChange({ target: { value: VOICE_A } });
  await clickRendered(renderedButton(view.render(), "Use this line"));
  assert.match(renderedText(view.render()), /ends at 2\.20 s, and the take is 2\.04 s/);
  assert.equal(updates.length, 0, "nothing reached the card");
});
