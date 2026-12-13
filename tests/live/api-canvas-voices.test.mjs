import { test } from "node:test";
import assert from "node:assert/strict";
import { BASE, ok, post, del, requireStack, requireIdleGpu } from "./harness.mjs";

// A one-second PCM tone is a CPU-only upload fixture, not a model output.
function tone() {
  const rate = 8000;
  const bytes = Buffer.alloc(44 + rate * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++) bytes.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  return bytes;
}

test("Canvas voice samples upload, engineer, export and delete through the live CPU routes", async () => {
  await requireStack();
  await requireIdleGpu();
  const created = await post("/api/characters", { name: `zb-live-e2e-library-voice-${process.pid}-${Date.now()}`, description: "Disposable voice route audit fixture." });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const characterId = created.body.character.id;
  const voiceIds = new Set();
  try {
    const form = new FormData();
    form.append("characterId", characterId);
    form.append("label", "CPU upload fixture");
    form.append("audio", new Blob([tone()], { type: "audio/wav" }), "cpu-audit-tone.wav");
    const upload = await fetch(`${BASE}/api/voices`, { method: "POST", body: form });
    const uploaded = await upload.json();
    assert.equal(upload.status, 201, JSON.stringify(uploaded));
    voiceIds.add(uploaded.voice.id);
    assert.equal(uploaded.voice.characterId, characterId);
    assert.ok(uploaded.voice.durationSec > 0.3);
    assert.equal((await ok(`/api/voices?characterId=${characterId}`)).voices.length, 1);
    const engineered = await post("/api/voices/engineer", {
      voiceId: uploaded.voice.id,
      params: { pitchSemis: 1, formantSemis: -0.5, speed: 1.1, tiltDb: 1 },
      save: { label: "CPU engineered fixture" },
    });
    assert.equal(engineered.status, 200, JSON.stringify(engineered.body));
    voiceIds.add(engineered.body.voice.id);
    assert.equal(engineered.body.voice.characterId, characterId);
    assert.equal(engineered.body.voice.label, "CPU engineered fixture");
    assert.ok(engineered.body.voice.durationSec > 0.3);
    assert.equal((await ok(`/api/voices?characterId=${characterId}`)).voices.length, 2);
    const exported = await fetch(`${BASE}/api/voices/export-suno`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ voiceIds: [...voiceIds] }),
    });
    assert.equal(exported.status, 200, `voice pack response ${exported.status}`);
    assert.match(exported.headers.get("content-type"), /audio\/wav/);
    assert.ok(Number(exported.headers.get("x-pack-seconds")) > 0);
    assert.equal(Buffer.from(await exported.arrayBuffer()).subarray(0, 4).toString(), "RIFF");
    for (const id of [...voiceIds]) {
      assert.equal((await del(`/api/voices/${id}`)).status, 200);
      voiceIds.delete(id);
    }
    assert.deepEqual((await ok(`/api/voices?characterId=${characterId}`)).voices, []);
  } finally {
    for (const id of voiceIds) assert.equal((await del(`/api/voices/${id}`)).status, 200, `cleanup voice ${id}`);
    assert.equal((await del(`/api/characters/${characterId}`)).status, 200, `cleanup actor ${characterId}`);
  }
});

test("Voice Designer reports service availability and refuses missing text before synthesis", async () => {
  await requireStack();
  const response = await fetch(`${BASE}/api/voices/design`);
  const body = await response.json();
  assert.ok([200, 503].includes(response.status), JSON.stringify(body));
  if (response.ok) assert.ok(Array.isArray(body.voices));
  else assert.match(body.error, /service is down/i);
  const refused = await post("/api/voices/design", { blend: [{ voice: "am_adam", weight: 1 }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /text required/i);
});
