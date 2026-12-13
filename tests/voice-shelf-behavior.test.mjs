import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const actor = { id: "actor", name: "Audit actor" };
const voice = { id: "voice-1", characterId: actor.id, label: "A saved take", durationSec: 1, audio: { filename: "voice.wav", subfolder: "audio/voices", type: "output" } };
/* The takes are folded away by default (2026-09-29); a test that works on one opens the list as the producer does. */
async function openSamples(view) {
  await clickRendered(renderedNodes(view.render(), node => node.type === "button" && node.props["aria-expanded"] === false)[0]);
}

async function shelf(context) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/voice-shelf"] });
  context.after(() => runtime.dispose());
  const { VoiceShelf } = await runtime.load("@/components/voice-shelf");
  const render = () => runtime.render(VoiceShelf, { character: actor });
  render();
  await runtime.flushEffects();
  return { runtime, render };
}

test("voice shelf reports a failed sample read and its Retry control reloads the actor's samples", async (context) => {
  let reads = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(url, "/api/voices?characterId=actor");
    assert.equal(options.method ?? "GET", "GET");
    return ++reads === 1 ? Response.json({ error: "Voice library temporarily unavailable" }, { status: 503 }) : Response.json({ voices: [voice] });
  });
  const view = await shelf(context);
  assert.match(renderedText(view.render()), /Voice library temporarily unavailable/);
  assert.doesNotMatch(renderedText(view.render()), /No samples yet/);
  await clickRendered(renderedButton(view.render(), "Retry voice samples"));
  view.render();
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /A saved take/);
  assert.doesNotMatch(renderedText(view.render()), /Voice library temporarily unavailable/);
  assert.equal(reads, 2);
});

test("Voice Designer visibly refuses unavailable base voices and retries when reopened", async (context) => {
  let reads = 0;
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    assert.equal(options.method ?? "GET", "GET", "an unavailable designer must not send synthesis requests");
    if (url === "/api/voices?characterId=actor") return Response.json({ voices: [] });
    assert.equal(url, "/api/voices/design");
    return ++reads === 1 ? Response.json({ error: "Voice Designer service is down" }, { status: 503 }) : Response.json({ voices: ["am_adam", "bm_george"] });
  });
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "🎨 Design"));
  assert.match(renderedText(view.render()), /Voice Designer service is down/);
  assert.equal(renderedButton(view.render(), "▶ Audition").props.disabled, true);
  assert.equal(renderedButton(view.render(), "💾 Save voice").props.disabled, true);
  await clickRendered(renderedButton(view.render(), "🎨 Design"));
  await clickRendered(renderedButton(view.render(), "🎨 Design"));
  assert.equal(reads, 2);
  assert.doesNotMatch(renderedText(view.render()), /Voice Designer service is down/);
  assert.equal(renderedButton(view.render(), "▶ Audition").props.disabled, false);
  assert.equal(renderedButton(view.render(), "💾 Save voice").props.disabled, false);
  assert.ok(renderedNodes(view.render(), node => node.type === "option" && node.props.value === "am_adam").length > 0);
});

function replaceGlobal(context, name, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  context.after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : delete globalThis[name]);
}
function microphone(context, { deferred = false, startThrows = false } = {}) {
  let trackStops = 0;
  let requests = 0;
  let grant;
  const stream = { getTracks: () => [{ stop() { trackStops += 1; } }] };
  const recorders = [];
  replaceGlobal(context, "navigator", { mediaDevices: { getUserMedia: async () => {
    requests += 1;
    return deferred ? new Promise(resolve => { grant = () => resolve(stream); }) : stream;
  } } });
  replaceGlobal(context, "MediaRecorder", class {
    state = "inactive";
    mimeType = "audio/webm";
    constructor(value) { assert.equal(value, stream); recorders.push(this); }
    start() { if (startThrows) throw new Error("Recording could not start"); this.state = "recording"; }
    stop() {
      this.state = "inactive";
      this.ondataavailable?.({ data: new Blob(["recorded audio"], { type: this.mimeType }) });
      this.onstop?.();
    }
  });
  return { recorders, grant: () => grant(), stops: () => trackStops, requests: () => requests };
}
function voiceFetch(context) {
  const uploads = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if ((options.method ?? "GET") === "GET") {
      assert.equal(url, "/api/voices?characterId=actor");
      return Response.json({ voices: [] });
    }
    assert.equal(url, "/api/voices");
    assert.equal(options.method, "POST");
    assert.equal(options.body.get("characterId"), actor.id);
    assert.ok(options.body.get("audio") instanceof File);
    uploads.push(options.body);
    return Response.json({ voice }, { status: 201 });
  });
  return uploads;
}

test("closing the voice shelf stops active microphone capture without uploading an abandoned take", async (context) => {
  const mic = microphone(context);
  const uploads = voiceFetch(context);
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "● Record"));
  assert.equal(mic.recorders[0].state, "recording");
  assert.ok(renderedButton(view.render(), "⏹ Stop"));
  view.runtime.dispose();
  await view.runtime.flushEffects();
  assert.equal(mic.recorders[0].state, "inactive");
  assert.equal(mic.stops(), 1, "closing the editor releases the physical microphone track");
  assert.equal(uploads.length, 0, "closing is not the Stop-and-save action");
});

test("microphone permission arriving after the voice shelf closes is released without recording", async (context) => {
  const mic = microphone(context, { deferred: true });
  const uploads = voiceFetch(context);
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "● Record"));
  view.runtime.dispose();
  mic.grant();
  await view.runtime.flushEffects();
  assert.equal(mic.stops(), 1);
  assert.equal(mic.recorders.length, 0);
  assert.equal(uploads.length, 0);
});

test("the voice shelf's explicit Stop action uploads the completed take once and releases the microphone", async (context) => {
  const mic = microphone(context);
  const uploads = voiceFetch(context);
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "● Record"));
  await clickRendered(renderedButton(view.render(), "⏹ Stop"));
  assert.equal(mic.stops(), 1);
  assert.equal(uploads.length, 1);
  assert.match(renderedText(view.render()), /A saved take/);
  assert.ok(renderedButton(view.render(), "● Record"));
  view.runtime.dispose();
  assert.equal(mic.stops(), 1);
});

test("a recorder start failure releases microphone access and keeps Record available", async (context) => {
  const mic = microphone(context, { startThrows: true });
  const uploads = voiceFetch(context);
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "● Record"));
  assert.equal(mic.stops(), 1);
  assert.equal(uploads.length, 0);
  assert.equal(renderedButton(view.render(), "● Record").props.disabled, false);
});

test("Voice Designer submits the displayed blend, line and speed, and only Save attaches a voice to the actor", async (context) => {
  const submissions = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url.startsWith("/api/voices?")) return Response.json({ voices: [] });
    assert.equal(url, "/api/voices/design");
    if ((options.method ?? "GET") === "GET") return Response.json({ voices: ["am_adam", "bm_george", "af_heart"] });
    const body = JSON.parse(options.body); submissions.push(body);
    return body.save ? Response.json({ voice: { ...voice, label: body.save.label } }) : Response.json({ preview: voice.audio });
  });
  const view = await shelf(context);
  await clickRendered(renderedButton(view.render(), "🎨 Design"));
  renderedNodes(view.render(), node => node.type === "select")[0].props.onChange({ target: { value: "af_heart" } });
  renderedNodes(view.render(), node => node.type === "input" && node.props.type === "range")[0].props.onChange({ target: { value: "0.8" } });
  renderedNodes(view.render(), node => node.type === "input" && node.props.placeholder === "the line to speak")[0].props.onChange({ target: { value: "A deliberate audition line." } });
  renderedNodes(view.render(), node => node.type === "input" && node.props.type === "range" && node.props.min === 0.5)[0].props.onChange({ target: { value: "1.2" } });
  await clickRendered(renderedButton(view.render(), "▶ Audition"));
  const settings = { text: "A deliberate audition line.", blend: [{ voice: "af_heart", weight: 0.8 }, { voice: "bm_george", weight: 0.4 }], speed: 1.2 };
  assert.deepEqual(submissions, [settings]);
  assert.match(renderedNodes(view.render(), node => node.type === "audio")[0].props.src, /voice.wav/);
  renderedNodes(view.render(), node => node.type === "input" && node.props.placeholder === "designed-voice")[0].props.onChange({ target: { value: "Chosen design" } });
  await clickRendered(renderedButton(view.render(), "💾 Save voice"));
  assert.deepEqual(submissions[1], { ...settings, save: { characterId: actor.id, label: "Chosen design" } });
  assert.match(renderedText(view.render()), /Chosen design/);
  assert.equal(renderedNodes(view.render(), node => node.type === "input" && node.props.placeholder === "the line to speak").length, 0);
});

test("Voice Studio's rack, preview, Save and pack export use the selected sample and current controls", async (context) => {
  const calls = [];
  const downloads = [];
  replaceGlobal(context, "document", { createElement: tag => {
    assert.equal(tag, "a");
    const link = { click() { downloads.push({ href: this.href, filename: this.download }); } };
    return link;
  } });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url.startsWith("/api/voices?")) return Response.json({ voices: [voice] });
    const body = JSON.parse(options.body); calls.push({ url, body });
    assert.equal(options.method, "POST");
    if (url === "/api/voices/export-suno") return new Response(new Blob(["WAV"]), { headers: { "x-pack-seconds": "2" } });
    assert.equal(url, "/api/voices/engineer");
    return body.save ? Response.json({ voice: { ...voice, id: "voice-2", label: body.save.label } }) : Response.json({ preview: { ...voice.audio, filename: "preview.wav" } });
  });
  const view = await shelf(context);
  await openSamples(view);
  await clickRendered(renderedButton(view.render(), "🎛"));
  const values = [2, -1, 1.1, 3];
  renderedNodes(view.render(), node => node.type === "input" && node.props.type === "range").forEach((node, index) => node.props.onChange({ target: { value: String(values[index]) } }));
  const params = { pitchSemis: 2, formantSemis: -1, speed: 1.1, tiltDb: 3 };
  await clickRendered(renderedButton(view.render(), "▶ Audition"));
  assert.deepEqual(calls[0], { url: "/api/voices/engineer", body: { voiceId: voice.id, params } });
  assert.ok(renderedNodes(view.render(), node => node.type === "audio" && /preview.wav/.test(node.props.src)).length);
  renderedNodes(view.render(), node => node.type === "input" && node.props.placeholder === "A saved take-engineered")[0].props.onChange({ target: { value: "Selected rack take" } });
  await clickRendered(renderedButton(view.render(), "💾 Save as new voice"));
  assert.deepEqual(calls[1], { url: "/api/voices/engineer", body: { voiceId: voice.id, params, save: { label: "Selected rack take" } } });
  assert.match(renderedText(view.render()), /Selected rack take/);
  await clickRendered(renderedButton(view.render(), "⇪ Export pack"));
  assert.deepEqual(calls[2], { url: "/api/voices/export-suno", body: { voiceIds: ["voice-2", "voice-1"] } });
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].filename, "voice-pack-Audit_actor.wav");
});

test("voice sample upload and delete controls project the exact actor-scoped response", async (context) => {
  const calls = [];
  const file = new File(["test audio bytes"], "test-take.wav", { type: "audio/wav" });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET";
    if (method === "GET") return Response.json({ voices: [] });
    calls.push({ url, method });
    if (method === "POST") {
      assert.equal(url, "/api/voices");
      assert.equal(options.body.get("characterId"), actor.id);
      assert.equal(options.body.get("audio").name, file.name);
      return Response.json({ voice }, { status: 201 });
    }
    assert.equal(url, `/api/voices/${voice.id}`);
    assert.equal(method, "DELETE");
    return Response.json({ ok: true });
  });
  const view = await shelf(context);
  renderedNodes(view.render(), node => node.type === "input" && node.props.type === "file")[0].props.onChange({ target: { files: [file] } });
  await view.runtime.flushEffects();
  assert.match(renderedText(view.render()), /A saved take/);
  await openSamples(view);
  await clickRendered(renderedButton(view.render(), "✕"));
  assert.match(renderedText(view.render()), /No samples yet/);
  assert.deepEqual(calls, [{ url: "/api/voices", method: "POST" }, { url: "/api/voices/voice-1", method: "DELETE" }]);
});
