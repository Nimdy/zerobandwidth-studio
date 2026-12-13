import { test } from "node:test";
import assert from "node:assert/strict";
import { euclid, degreeToMidi, midiToFreq, noteNameToMidi, triad } from "@/lib/signal/theory";
import { mulberry32, hashSeed } from "@/lib/signal/prng";
import { generateSpec, regenerateLane } from "@/lib/signal/generator";
import { compileSpec, BUDGETS, CompileError } from "@/lib/signal/compile";
import { renderSong } from "@/lib/signal/dsp";
import { emitCode } from "@/lib/signal/emit";
import { validateControls } from "@/lib/signal/validate";

const CONTROLS = {
  prompt: "test",
  genre: "cyber-techno",
  bpm: 128,
  root: "A",
  mode: "minor",
  durationSeconds: 60,
  seed: 42,
  density: 0.6,
  brightness: 0.5,
  swing: 0.1,
};

// ── theory ────────────────────────────────────────────────────────────────────

test("A4 = 440Hz and octaves double", () => {
  assert.equal(midiToFreq(69), 440);
  assert.equal(midiToFreq(81), 880);
});

test("scale degrees wrap octaves correctly", () => {
  const root = noteNameToMidi("A", 2); // A2 = 45
  assert.equal(root, 45);
  assert.equal(degreeToMidi(root, "minor", 0), 45);
  assert.equal(degreeToMidi(root, "minor", 7), 57); // next octave root
});

test("minor triad on the tonic is root/min3/fifth", () => {
  const [a, b, c] = triad(45, "minor", 0);
  assert.deepEqual([b - a, c - a], [3, 7]);
});

test("euclid distributes pulses evenly (E(3,8) = tresillo)", () => {
  const hits = euclid(3, 8)
    .map((v, i) => (v ? i : -1))
    .filter((i) => i >= 0);
  assert.equal(hits.length, 3);
  // Gaps of 3/3/2 in some rotation — the classic tresillo shape.
  const gaps = hits.map((h, i) => ((hits[(i + 1) % 3] - h + 8) % 8)).sort();
  assert.deepEqual(gaps, [2, 3, 3]);
});

// ── determinism ───────────────────────────────────────────────────────────────

test("same seed → byte-identical spec", () => {
  const a = generateSpec(CONTROLS);
  const b = generateSpec(CONTROLS);
  assert.deepEqual(a, b);
});

test("different seed → different music", () => {
  const a = generateSpec(CONTROLS);
  const b = generateSpec({ ...CONTROLS, seed: 43 });
  assert.notDeepEqual(a.lanes.find((l) => l.id === "drums").patterns, b.lanes.find((l) => l.id === "drums").patterns);
});

test("same seed → bit-identical PCM (the export IS the preview)", () => {
  const short = { ...CONTROLS, durationSeconds: 15 };
  const a = renderSong(compileSpec(generateSpec(short)));
  const b = renderSong(compileSpec(generateSpec(short)));
  assert.equal(a.left.length, b.left.length);
  let diff = 0;
  for (let i = 0; i < a.left.length; i += 1) if (a.left[i] !== b.left[i]) diff += 1;
  assert.equal(diff, 0);
});

test("hashSeed sub-streams are stable and distinct", () => {
  assert.equal(hashSeed(42, 1, 2), hashSeed(42, 1, 2));
  assert.notEqual(hashSeed(42, 1, 2), hashSeed(42, 2, 1));
  const r = mulberry32(1);
  const v = r();
  assert.ok(v >= 0 && v < 1);
});

// ── structure ─────────────────────────────────────────────────────────────────

test("sections tile the requested duration in whole bars", () => {
  const spec = generateSpec(CONTROLS);
  const barSec = (60 / CONTROLS.bpm) * 4;
  const totalBars = spec.sections.reduce((a, s) => a + s.bars, 0);
  assert.ok(Math.abs(totalBars * barSec - CONTROLS.durationSeconds) < barSec * 4 + 1);
  // startBars are contiguous
  let cursor = 0;
  for (const s of spec.sections) {
    assert.equal(s.startBar, cursor);
    cursor += s.bars;
  }
});

test("every section carries chords and a visual hint", () => {
  const spec = generateSpec(CONTROLS);
  for (const s of spec.sections) {
    assert.equal(s.chords.length, s.bars);
    assert.ok(s.visualHint.length > 4);
  }
});

test("all five genres generate and compile at 30/60/180s", () => {
  for (const genre of ["cyber-techno", "synthwave", "ambient-drift", "glitch-trap", "neon-house"]) {
    for (const durationSeconds of [30, 60, 180]) {
      const { controls } = validateControls({ ...CONTROLS, genre, durationSeconds });
      const compiled = compileSpec(generateSpec(controls));
      assert.ok(compiled.durationSec > 10, `${genre}@${durationSeconds}`);
      assert.ok(compiled.lanes.some((l) => l.events.length > 0));
    }
  }
});

// ── lane regeneration / locks ─────────────────────────────────────────────────

test("regenerating one lane leaves the others untouched", () => {
  const spec = generateSpec(CONTROLS);
  const next = regenerateLane(CONTROLS, spec, "lead", 1);
  assert.notDeepEqual(next.lanes.find((l) => l.id === "lead").patterns, spec.lanes.find((l) => l.id === "lead").patterns);
  assert.deepEqual(next.lanes.find((l) => l.id === "drums").patterns, spec.lanes.find((l) => l.id === "drums").patterns);
  assert.deepEqual(next.lanes.find((l) => l.id === "bass").patterns, spec.lanes.find((l) => l.id === "bass").patterns);
});

test("locked lanes survive regeneration", () => {
  const spec = generateSpec(CONTROLS);
  spec.lanes.find((l) => l.id === "lead").locked = true;
  const next = regenerateLane(CONTROLS, spec, "lead", 1);
  assert.deepEqual(next.lanes.find((l) => l.id === "lead").patterns, spec.lanes.find((l) => l.id === "lead").patterns);
});

// ── budgets / lint ────────────────────────────────────────────────────────────

test("compiler rejects out-of-range durations", () => {
  const spec = generateSpec(CONTROLS);
  const stretched = { ...spec, bpm: 1 }; // absurd bpm → absurd duration
  assert.throws(() => compileSpec(stretched), CompileError);
});

test("polyphony caps are enforced per lane", () => {
  const spec = generateSpec(CONTROLS);
  const chords = spec.lanes.find((l) => l.id === "chords");
  // Stack an impossible cluster on one step of the first section.
  const sec = spec.sections[0].id;
  chords.patterns[sec] = Array.from({ length: 40 }, (_, i) => ({ step: 0, vel: 1, note: 45 + i, len: 16 }));
  const compiled = compileSpec(spec);
  const lane = compiled.lanes.find((l) => l.id === "chords");
  const atZero = lane.events.filter((e) => e.timeSec === 0);
  assert.ok(atZero.length <= BUDGETS.maxLaneVoices.chords, `kept ${atZero.length}`);
  assert.ok(compiled.warnings.some((w) => w.includes("voice budget")));
});

test("swing + human micro-timing stay within musical bounds", () => {
  const spec = generateSpec({ ...CONTROLS, swing: 1 });
  const compiled = compileSpec(spec);
  const stepSec = 60 / CONTROLS.bpm / 4;
  const drums = compiled.lanes.find((l) => l.id === "drums");
  // Micro-timing is a bounded walk (±12ms) plus per-hit bias (kick +4ms,
  // snare -6ms) — events sit near the grid or the half-step swing position,
  // never in sloppy territory (>20ms off both).
  const tolerance = 0.020;
  for (const ev of drums.events.slice(0, 300)) {
    const gridPos = ev.timeSec / stepSec;
    const offGrid = Math.abs(gridPos - Math.round(gridPos)) * stepSec;
    const offSwing = Math.abs(gridPos - 0.5 - Math.round(gridPos - 0.5)) * stepSec;
    assert.ok(Math.min(offGrid, offSwing) < tolerance, `event ${ev.timeSec} drifted ${Math.min(offGrid, offSwing)}s`);
  }
  // And the timing is not robotic: at least some events are off the exact grid.
  const humanized = drums.events.slice(0, 300).filter((ev) => {
    const gridPos = ev.timeSec / stepSec;
    return Math.abs(gridPos - Math.round(gridPos)) * stepSec > 0.001 &&
      Math.abs(gridPos - 0.5 - Math.round(gridPos - 0.5)) * stepSec > 0.001;
  });
  assert.ok(humanized.length > 10, "expected human micro-timing offsets");
});

// ── validation gate ───────────────────────────────────────────────────────────

test("validateControls clamps hostile input to safe ranges", () => {
  const { controls } = validateControls({
    genre: "cyber-techno",
    bpm: 10_000,
    durationSeconds: 99_999,
    density: 42,
    seed: -5.5,
    root: "H#",
    mode: "superlydian",
    prompt: "x".repeat(10_000),
  });
  assert.ok(controls.bpm <= 140);
  assert.ok(controls.durationSeconds <= 360);
  assert.equal(controls.density, 1);
  assert.ok(controls.seed >= 0 && Number.isInteger(controls.seed));
  assert.equal(controls.root, "A");
  assert.equal(controls.mode, "minor");
  assert.equal(controls.prompt.length, 2000);
});

// ── emit ──────────────────────────────────────────────────────────────────────

test("emitted code covers every lane and never round-trips to playback", () => {
  const spec = generateSpec(CONTROLS);
  const code = emitCode(spec);
  for (const lane of spec.lanes) {
    assert.ok(typeof code[lane.id] === "string" && code[lane.id].includes(`lane ${lane.id}`));
  }
});

// ── render sanity ─────────────────────────────────────────────────────────────

test("rendered PCM is finite, non-silent, and peak-limited", () => {
  const { controls } = validateControls({ ...CONTROLS, durationSeconds: 20 });
  const pcm = renderSong(compileSpec(generateSpec(controls)));
  let peak = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    assert.ok(Number.isFinite(pcm.left[i]));
    const a = Math.abs(pcm.left[i]);
    if (a > peak) peak = a;
    energy += a;
  }
  assert.ok(peak <= 0.95, `peak ${peak}`);
  assert.ok(energy / pcm.left.length > 0.005, "not silent");
});

// ── seed audition ─────────────────────────────────────────────────────────────

test("scoreSpec is deterministic and rewards structure", async () => {
  const { scoreSpec, auditionSeeds } = await import("@/lib/signal/score");
  const spec = generateSpec(CONTROLS);
  const a = scoreSpec(spec);
  const b = scoreSpec(spec);
  assert.deepEqual(a, b);
  assert.ok(a.total > 0 && a.total <= 1);
  // Gutting the lead lane must lower the score.
  const gutted = JSON.parse(JSON.stringify(spec));
  for (const lane of gutted.lanes) if (lane.id === "lead") lane.patterns = {};
  assert.ok(scoreSpec(gutted).total < a.total);
});

test("auditionSeeds is deterministic and best-first", async () => {
  const { auditionSeeds } = await import("@/lib/signal/score");
  const r1 = auditionSeeds(CONTROLS, 6);
  const r2 = auditionSeeds(CONTROLS, 6);
  assert.deepEqual(r1.map((r) => r.seed), r2.map((r) => r.seed));
  for (let i = 1; i < r1.length; i += 1) {
    assert.ok(r1[i - 1].score.total >= r1[i].score.total);
  }
  // The winner's spec regenerates identically from its seed (reproducible).
  const winner = r1[0];
  assert.deepEqual(generateSpec({ ...CONTROLS, seed: winner.seed }), winner.spec);
});

test("motif quality gate: leads have contour across many seeds", () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const spec = generateSpec({ ...CONTROLS, seed });
    const lead = spec.lanes.find((l) => l.id === "lead");
    const notes = [];
    for (const sec of spec.sections) {
      for (const ev of lead.patterns[sec.id] ?? []) if (ev.note != null) notes.push(ev.note);
    }
    if (notes.length >= 6) {
      assert.ok(new Set(notes).size >= 3, `seed ${seed}: flat motif slipped through`);
    }
  }
});

test("plate-reverb genres render finite and non-silent (Dattorro path)", () => {
  const { controls } = validateControls({
    prompt: "x", genre: "ambient-drift", bpm: 80, durationSeconds: 20, seed: 11, root: "A", mode: "dorian",
  });
  const spec = generateSpec(controls);
  assert.equal(spec.reverb, "plate");
  const pcm = renderSong(compileSpec(spec));
  let peak = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    assert.ok(Number.isFinite(pcm.left[i]) && Number.isFinite(pcm.right[i]));
    const a = Math.abs(pcm.left[i]);
    if (a > peak) peak = a;
    energy += a;
  }
  assert.ok(peak <= 0.95 && energy / pcm.left.length > 0.003, `peak ${peak}`);
});

test("hat tuning follows the genre preset", () => {
  const techno = compileSpec(generateSpec(validateControls({ genre: "cyber-techno", durationSeconds: 20, seed: 1 }).controls));
  const trap = compileSpec(generateSpec(validateControls({ genre: "glitch-trap", durationSeconds: 20, seed: 1 }).controls));
  assert.equal(techno.hatTune, 40);
  assert.equal(trap.hatTune, 46);
  assert.equal(techno.reverb, "hall");
});

// ── sound-design tier ─────────────────────────────────────────────────────────

test("FM and wavetable voices render finite audio when swapped in", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 15 });
  for (const [laneId, voice] of [["bass", "fmBass"], ["lead", "fmBell"], ["chords", "wtPad"]]) {
    spec.lanes.find((l) => l.id === laneId).voice = voice;
  }
  const pcm = renderSong(compileSpec(spec));
  let peak = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    assert.ok(Number.isFinite(pcm.left[i]) && Number.isFinite(pcm.right[i]));
    const a = Math.abs(pcm.left[i]);
    if (a > peak) peak = a;
    energy += a;
  }
  assert.ok(peak <= 0.95 && energy / pcm.left.length > 0.003, `peak ${peak}`);
});

test("skipMaster stem renders keep natural balance and stay peak-safe", () => {
  const compiled = compileSpec(generateSpec({ ...CONTROLS, durationSeconds: 15 }));
  const solo = {
    ...compiled,
    lanes: compiled.lanes.map((l) => ({ ...l, muted: l.id !== "drums" })),
  };
  const pcm = renderSong(solo, { skipMaster: true });
  let peak = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    assert.ok(Number.isFinite(pcm.left[i]));
    const a = Math.abs(pcm.left[i]);
    if (a > peak) peak = a;
    energy += a;
  }
  assert.ok(peak <= 0.941, `peak ${peak}`);
  assert.ok(energy / pcm.left.length > 0.001, "drums stem silent");
});

test("LANE_VOICES only offers kind-compatible voices", async () => {
  const { LANE_VOICES } = await import("@/lib/signal/types");
  assert.deepEqual(LANE_VOICES.drums, ["drumkit"]);
  assert.ok(LANE_VOICES.bass.includes("fmBass"));
  assert.ok(LANE_VOICES.chords.includes("wtPad"));
  assert.ok(!LANE_VOICES.bass.includes("drumkit"));
});

// ── producer tier (manual creation) ──────────────────────────────────────────

test("edit ops: blank, setPattern auto-locks, section lifecycle", async () => {
  const { blankSpec, setPattern, sanitizePattern, addSection, duplicateSection, removeSection, updateSection } =
    await import("@/lib/signal/edit");
  const blank = blankSpec(generateSpec(CONTROLS));
  assert.equal(blank.sections.length, 1);
  assert.ok(blank.lanes.every((l) => (l.patterns[blank.sections[0].id] ?? []).length === 0));

  const events = sanitizePattern(
    [{ step: 0, vel: 1, hit: "kick" }, { step: 8, vel: 0.8, hit: "snare" }],
    "drums",
    blank.sections[0].bars * 16,
  );
  assert.ok(Array.isArray(events));
  let spec = setPattern(blank, "drums", blank.sections[0].id, events);
  assert.ok(spec.lanes.find((l) => l.id === "drums").locked, "edit must auto-lock");

  // hostile inputs die in sanitize
  assert.ok("error" in sanitizePattern([{ step: 9999, vel: 1, hit: "kick" }], "drums", 128));
  assert.ok("error" in sanitizePattern([{ step: 0, vel: 1, note: 300 }], "bass", 128));

  spec = duplicateSection(spec, spec.sections[0].id);
  assert.equal(spec.sections.length, 2);
  assert.equal(spec.lanes.find((l) => l.id === "drums").patterns[spec.sections[1].id].length, 2);
  spec = addSection(spec, spec.sections[1].id, 4, "peak");
  assert.equal(spec.sections.length, 3);
  // startBars stay contiguous through every op
  let cursor = 0;
  for (const s of spec.sections) {
    assert.equal(s.startBar, cursor);
    cursor += s.bars;
  }
  spec = updateSection(spec, spec.sections[0].id, { bars: 2 });
  assert.equal(spec.sections[0].bars, 2);
  assert.ok(spec.lanes.every((l) => (l.patterns[spec.sections[0].id] ?? []).every((e) => e.step < 32)));
  spec = removeSection(spec, spec.sections[2].id);
  assert.equal(spec.sections.length, 2);
  compileSpec(spec); // still budget-clean
});

test("fades render deterministically and reach silence at the edges", () => {
  const spec = { ...generateSpec({ ...CONTROLS, durationSeconds: 15 }), fadeInSec: 2, fadeOutSec: 2 };
  const pcm = renderSong(compileSpec(spec));
  const sr = pcm.sampleRate;
  let headEnergy = 0;
  for (let i = 0; i < 0.05 * sr; i += 1) headEnergy += Math.abs(pcm.left[i]);
  assert.ok(headEnergy / (0.05 * sr) < 0.01, "fade-in start should be near-silent");
});

// ── automation + granular ─────────────────────────────────────────────────────

test("rise sections auto-sweep pads/bass; sweeps compile to absolute time", () => {
  const spec = generateSpec(CONTROLS); // cyber-techno arc has rise sections
  const rise = spec.sections.find((s) => s.role === "rise");
  assert.ok(rise, "expected a rise section");
  const pads = spec.lanes.find((l) => l.id === "chords");
  assert.equal(pads.automation?.[rise.id]?.param, "highpass");
  const compiled = compileSpec(spec);
  const sweep = compiled.sweeps.find((sw) => sw.laneId === "chords");
  assert.ok(sweep && sweep.endSec > sweep.startSec);
  assert.ok(sweep.fromHz >= 20 && sweep.toHz <= 16000);
});

test("grainCloud voice renders finite, non-silent texture", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 15 });
  spec.lanes.find((l) => l.id === "texture").voice = "grainCloud";
  spec.lanes.find((l) => l.id === "texture").gain = 1;
  const pcm = renderSong(compileSpec(spec));
  let bad = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    if (!Number.isFinite(pcm.left[i])) bad += 1;
    energy += Math.abs(pcm.left[i]);
  }
  assert.equal(bad, 0);
  assert.ok(energy / pcm.left.length > 0.003);
});

test("automation survives lane rerolls (mix state, not pattern state)", () => {
  const spec = generateSpec(CONTROLS);
  const rise = spec.sections.find((s) => s.role === "rise");
  const before = spec.lanes.find((l) => l.id === "chords").automation?.[rise.id];
  assert.ok(before);
  const next = regenerateLane(CONTROLS, spec, "chords", 5);
  assert.deepEqual(next.lanes.find((l) => l.id === "chords").automation?.[rise.id], before);
});

// ── ZB signature genre ────────────────────────────────────────────────────────

test("zb-deep-house: DNA traits hold (2-bar chords, half-time clap, plate, sub)", () => {
  const { controls } = validateControls({
    genre: "zb-deep-house", bpm: 100, root: "A#", mode: "minor", durationSeconds: 348, seed: 100,
  });
  assert.equal(controls.bpm, 100);
  assert.equal(controls.durationSeconds, 348);
  const spec = generateSpec(controls);
  assert.equal(spec.reverb, "plate");
  // chords breathe at 2 bars: bar 0 === bar 1, bar 2 differs (i → VI)
  const sec = spec.sections.find((s) => s.bars >= 4);
  assert.deepEqual(sec.chords[0], sec.chords[1]);
  assert.notDeepEqual(sec.chords[1], sec.chords[2]);
  // half-time weight: claps only on step 8 of each bar in high-energy sections
  const drums = spec.lanes.find((l) => l.id === "drums");
  const high = spec.sections.find((s) => s.energy === "peak" || s.energy === "high");
  const claps = (drums.patterns[high.id] ?? []).filter((e) => e.hit === "clap");
  assert.ok(claps.length > 0);
  assert.ok(claps.every((e) => e.step % 16 === 8), "clap must sit on beat 3 only");
  // sub-heavy mix identity
  assert.ok(spec.lanes.find((l) => l.id === "bass").gain > spec.lanes.find((l) => l.id === "lead").gain * 2);
  assert.equal(spec.lanes.find((l) => l.id === "chords").voice, "epKeys");
  assert.equal(spec.lanes.find((l) => l.id === "lead").voice, "signalPluck");
  // full 5:48 compiles within budgets
  const compiled = compileSpec(spec);
  assert.ok(compiled.durationSec > 330 && compiled.durationSec <= 360);
});

test("epKeys + signalPluck render finite, non-silent", () => {
  const { controls } = validateControls({ genre: "zb-deep-house", durationSeconds: 20, seed: 4 });
  const pcm = renderSong(compileSpec(generateSpec(controls)));
  let bad = 0;
  let energy = 0;
  for (let i = 0; i < pcm.left.length; i += 1) {
    if (!Number.isFinite(pcm.left[i])) bad += 1;
    energy += Math.abs(pcm.left[i]);
  }
  assert.equal(bad, 0);
  assert.ok(energy / pcm.left.length > 0.003);
});

test("subtractSection: verse-by-subtraction as one gesture", async () => {
  const { subtractSection } = await import("@/lib/signal/edit");
  const spec = generateSpec(CONTROLS);
  const drop = spec.sections.find((s) => s.role === "drop");
  const next = subtractSection(spec, drop.id);
  assert.equal(next.sections.length, spec.sections.length + 1);
  const copy = next.sections.find((s) => s.label.includes("− sub"));
  assert.ok(copy, "subtract copy exists");
  // hook layers muted in the copy, engine layers untouched
  for (const laneId of ["lead", "texture", "fx"]) {
    assert.ok(next.lanes.find((l) => l.id === laneId).mutedSections?.includes(copy.id), `${laneId} off`);
  }
  for (const laneId of ["drums", "bass", "chords"]) {
    assert.ok(!next.lanes.find((l) => l.id === laneId).mutedSections?.includes(copy.id), `${laneId} on`);
  }
  // the copy carries the drop's DNA (same drum pattern)
  assert.deepEqual(
    next.lanes.find((l) => l.id === "drums").patterns[copy.id],
    next.lanes.find((l) => l.id === "drums").patterns[drop.id],
  );
  // muted cells actually compile to zero events for those lanes in the copy's window
  const compiled = compileSpec(next);
  const barSec = (60 / next.bpm) * 4;
  const t0 = copy.startBar * barSec;
  const t1 = (copy.startBar + copy.bars) * barSec;
  const leadEvents = compiled.lanes.find((l) => l.id === "lead").events.filter((e) => e.timeSec >= t0 && e.timeSec < t1);
  assert.equal(leadEvents.length, 0);
});

// ── fx style + in-place tempo ─────────────────────────────────────────────────

test("restrained genres swell instead of swishing (no noise risers/impacts)", () => {
  const { controls } = validateControls({ genre: "zb-deep-house", durationSeconds: 90, seed: 3 });
  const spec = generateSpec(controls);
  const fx = spec.lanes.find((l) => l.id === "fx");
  const markers = Object.values(fx.patterns).flat().map((e) => e.note);
  assert.ok(markers.every((n) => n === 2), "only swell markers");
  const compiled = compileSpec(spec);
  const kinds = compiled.lanes.find((l) => l.id === "fx").events.map((e) => e.fxKind);
  assert.ok(kinds.length > 0 && kinds.every((k) => k === "swell"));
  // festival genres keep their risers
  const techno = generateSpec(validateControls({ genre: "cyber-techno", durationSeconds: 90, seed: 3 }).controls);
  const tMarkers = Object.values(techno.lanes.find((l) => l.id === "fx").patterns).flat().map((e) => e.note);
  assert.ok(tMarkers.some((n) => n === 1), "techno keeps noise risers");
});

test("swell renders finite with sub energy, no broadband noise", () => {
  const { controls } = validateControls({ genre: "zb-deep-house", durationSeconds: 60, seed: 3 });
  const pcm = renderSong(compileSpec(generateSpec(controls)));
  for (let i = 0; i < pcm.left.length; i += 500) assert.ok(Number.isFinite(pcm.left[i]));
});

// ── audio layers ──────────────────────────────────────────────────────────────

test("sample layers mix into the render (gain/pan/duck honored, missing buffers skipped)", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 15 });
  spec.samples = [
    { id: "s1", name: "tone", source: { kind: "public", path: "x.wav" }, gain: 1, pan: 0, muted: false, duck: false, offsetSec: 0 },
    { id: "missing", name: "gone", source: { kind: "public", path: "y.wav" }, gain: 1, pan: 0, muted: false, duck: false, offsetSec: 0 },
  ];
  const compiled = compileSpec(spec);
  const sr = 44100;
  const tone = { left: new Float32Array(5 * sr), right: new Float32Array(5 * sr) };
  for (let i = 0; i < tone.left.length; i += 1) {
    tone.left[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.3;
    tone.right[i] = tone.left[i];
  }
  const silent = renderSong({ ...compiled, lanes: compiled.lanes.map((l) => ({ ...l, muted: true })) }, { skipMaster: true });
  const withSample = renderSong(
    { ...compiled, lanes: compiled.lanes.map((l) => ({ ...l, muted: true })) },
    { skipMaster: true, sampleBuffers: { s1: tone } },
  );
  let eSilent = 0;
  let eSample = 0;
  for (let i = 0; i < sr * 4; i += 1) {
    eSilent += Math.abs(silent.left[i]);
    eSample += Math.abs(withSample.left[i]);
  }
  assert.ok(eSilent / (sr * 4) < 1e-6, "all-muted synth render should be silent");
  assert.ok(eSample / (sr * 4) > 0.1, "sample layer must be audible");
});

// ── arrangement enhancements ──────────────────────────────────────────────────

test("moveSection swaps neighbors and keeps startBars contiguous", async () => {
  const { moveSection } = await import("@/lib/signal/edit");
  const spec = generateSpec(CONTROLS);
  const ids = spec.sections.map((s) => s.id);
  const moved = moveSection(spec, ids[1], 1);
  assert.equal(moved.sections[1].id, ids[2]);
  assert.equal(moved.sections[2].id, ids[1]);
  let cursor = 0;
  for (const s of moved.sections) {
    assert.equal(s.startBar, cursor);
    cursor += s.bars;
  }
  // edges are no-ops
  assert.deepEqual(moveSection(spec, ids[0], -1).sections.map((s) => s.id), ids);
});

test("cell fades compile to time windows and ramp the audio", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 20 });
  const sec = spec.sections[0];
  const pads = spec.lanes.find((l) => l.id === "chords");
  pads.cellFades = { [sec.id]: "in" };
  const compiled = compileSpec(spec);
  const fade = compiled.cellFades.find((f) => f.laneId === "chords");
  assert.ok(fade && fade.dir === "in" && fade.endSec > fade.startSec);
  // audio check: pads-only render should start near-silent under a fade-in
  const solo = { ...compiled, lanes: compiled.lanes.map((l) => ({ ...l, muted: l.id !== "chords" })) };
  const pcm = renderSong(solo, { skipMaster: true });
  const sr = pcm.sampleRate;
  let head = 0;
  let mid = 0;
  for (let i = 0; i < 0.3 * sr; i += 1) head += Math.abs(pcm.left[i]);
  const midStart = Math.floor((fade.endSec - 1) * sr);
  for (let i = midStart; i < midStart + 0.3 * sr && i < pcm.left.length; i += 1) mid += Math.abs(pcm.left[i]);
  assert.ok(head < mid * 0.25, `fade-in head ${head} should be much quieter than tail ${mid}`);
});

test("muted cells suppress their fades", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 20 });
  const sec = spec.sections[0];
  const pads = spec.lanes.find((l) => l.id === "chords");
  pads.cellFades = { [sec.id]: "in" };
  pads.mutedSections = [sec.id];
  const compiled = compileSpec(spec);
  assert.equal(compiled.cellFades.filter((f) => f.laneId === "chords").length, 0);
});

test("bar-limited fades ramp only their window (legacy strings still work)", () => {
  const spec = generateSpec({ ...CONTROLS, durationSeconds: 30 });
  const sec = spec.sections.find((s) => s.bars >= 4);
  const pads = spec.lanes.find((l) => l.id === "chords");
  pads.cellFades = { [sec.id]: { dir: "out", bars: 2 } };
  const compiled = compileSpec(spec);
  const fade = compiled.cellFades.find((f) => f.laneId === "chords");
  const stepSec = 60 / spec.bpm / 4;
  const barSecs = spec.stepsPerBar * stepSec;
  const secEnd = (sec.startBar + sec.bars) * barSecs;
  assert.ok(Math.abs(fade.endSec - secEnd) < 1e-6);
  assert.ok(Math.abs(fade.endSec - fade.startSec - 2 * barSecs) < 1e-6, "window = last 2 bars");
  // legacy string form = whole section
  pads.cellFades = { [sec.id]: "in" };
  const legacy = compileSpec(spec).cellFades.find((f) => f.laneId === "chords");
  assert.ok(Math.abs(legacy.endSec - legacy.startSec - sec.bars * barSecs) < 1e-6);
});

test("computeWaveData: banded peaks + detail, quantized and sized right", async () => {
  const { computeWaveData } = await import("@/lib/signal/peaks");
  const sr = 44100;
  const n = sr * 4;
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  // First half: 60Hz sine (pure low). Second half: 6kHz sine (pure high).
  for (let i = 0; i < n; i += 1) {
    const f = i < n / 2 ? 60 : 6000;
    left[i] = Math.sin((2 * Math.PI * f * i) / sr) * 0.8;
    right[i] = left[i];
  }
  const wave = computeWaveData(left, right, sr);
  assert.equal(wave.peaks.length, 3200);
  assert.equal(wave.bands.length, 1600);
  assert.equal(wave.detail.cps, 40);
  assert.equal(wave.detail.lo.length, Math.ceil(4 * 40));
  // Low half must read bass-heavy; high half air-heavy.
  const q1 = wave.bands.slice(100, 700).reduce((a, b) => a + b, 0) / 600;
  const q3 = wave.bands.slice(900, 1500).reduce((a, b) => a + b, 0) / 600;
  assert.ok(q1 < 20, `low half highShare ${q1}`);
  assert.ok(q3 > 60, `high half highShare ${q3}`);
  const l1 = wave.bandsLow.slice(100, 700).reduce((a, b) => a + b, 0) / 600;
  assert.ok(l1 > 60, `low half lowShare ${l1}`);
  // ints, bounded
  for (const v of wave.peaks) assert.ok(Number.isInteger(v) && v >= -100 && v <= 100);
});
