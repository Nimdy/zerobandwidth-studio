import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { engineerVoice } from "../lib/projects/voice-engineer.ts";

function tone(rate, seconds) {
  const samples = rate * seconds;
  const bytes = Buffer.alloc(44 + samples * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(4000 * Math.sin(2 * Math.PI * 220 * i / rate)), 44 + i * 2);
  return bytes;
}

test("Voice Studio formant and speed controls preserve duration across uploaded sample rates", async () => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  assert.match(process.env.COMFY_OUTPUT_DIR, /zerobandwidth-test-/);
  const seconds = 2;
  const params = { pitchSemis: 1, formantSemis: -0.5, speed: 1.1, tiltDb: 1 };
  const durations = [];
  // 44.1 kHz is the measured control; uploads and browser captures also arrive
  // at other rates. Only the explicit speed knob may shorten the take.
  for (const rate of [44100, 8000, 48000]) {
    const filename = `voice-rate-${rate}.wav`;
    await writeFile(path.join(process.env.COMFY_OUTPUT_DIR, filename), tone(rate, seconds));
    const result = await engineerVoice({ filename, subfolder: "", type: "output" }, params);
    durations.push({ rate, seconds: result.durationSec });
    assert.ok(Math.abs(result.durationSec - seconds / params.speed) < 0.15,
      `${rate} Hz must follow the speed knob, not be reinterpreted as 44.1 kHz: ${JSON.stringify(durations)}`);
  }
});
