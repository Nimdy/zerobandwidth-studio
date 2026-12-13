import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_ANSWERS, sectionPlanAnswer } from "./director-planner-stub.mjs";
import { setPieceRuntime } from "./director-set-piece-harness.mjs";

/**
 * THE SECTION PLAN PLACES SET PIECES AND CODE OWNS THEIR TIME (the set-piece
 * design, 2026-09-26).
 *
 * `partitionBars` reserves a set piece's two cuts first: its bridge (slot 0),
 * whole bars nearest 8 s, within 6-12 s where the section allows it and never
 * outside 4.1-16.04 s, and its landing (slot 1); the rest are cut from the
 * pacing, and the slots add up to the section exactly. A section too short
 * for a bridge and a landing drops its set piece and says so. Through the
 * stage: a peak with no set piece is asked again once, one place past 40% of
 * the song is asked again once, and a set piece in a place outside its
 * section is refused.
 *
 * The stub's song (`song-reading-fixture.mjs`): 120 BPM, a 2 s bar, sections
 * of 8, 8, 2 and 14 bars, 64.25 s; the first two sections are its top two
 * energy ranks.
 */
const rt = await setPieceRuntime("director-set-piece-plan");
const { partitionBars, slotBarBounds, SET_PIECE_BRIDGE_SECONDS } = await import("@/lib/projects/planning/partition-bars");
const { STORYBOARD_MIN_HOLD_SECONDS } = await import("@/lib/projects/storyboard-board-types");
const { LTX25_MEASURED_SAFE_SECONDS } = await import("@/lib/comfy/ltx-timing");

const barAt = (bpm) => (60 / bpm) * 4;
const cut = (bars, bpm, extra = {}) => partitionBars({
  bars, barSeconds: barAt(bpm), energyRole: "build", pacing: null, slotCount: null, slotBars: null, runSeed: 7, key: `section|${bars}|${bpm}`, setPiece: {}, ...extra,
});
const sum = (slots) => slots.reduce((total, slot) => total + slot.bars, 0);
const EPSILON = 1e-6;

test("the set piece's bridge is slot 0, whole bars nearest 8 s: at 116 BPM four bars (8.28 s), then its landing, and the slots add up to the section exactly", () => {
  const result = cut(16, 116);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.setPieceSlot, 0);
  const bar = barAt(116);
  assert.equal(result.slots[0].bars, 4);
  const bridge = result.slots[0].bars * bar;
  assert.ok(bridge >= 6 && bridge <= 12, `the bridge holds ${bridge.toFixed(2)} s`);
  assert.equal(Number(bridge.toFixed(2)), 8.28);
  assert.ok(result.slots[1].bars >= slotBarBounds(bar).minBars, "the landing is a take of its own");
  assert.ok(Math.abs(sum(result.slots) - 16) < EPSILON, "T4: the slots end on the section's boundary");
  /* A pickup rides on the bridge, and a fraction on a later slot: still exact. */
  const lead = cut(12.5, 116, { leadBars: 0.25 });
  assert.equal(lead.ok, true, lead.error);
  assert.equal(lead.setPieceSlot, 0);
  assert.equal(Number((lead.slots[0].bars - 0.25).toFixed(6)) % 1, 0, "the bridge is whole bars after the pickup");
  assert.ok(Math.abs(sum(lead.slots) - 12.5) < EPSILON);
});

test("partitionBars around a set piece at 90, 116, 128 and 175 BPM: exact sections, holds that render, the bridge within its band, and a drop only when nothing fits", () => {
  let held = 0;
  let dropped = 0;
  for (const bpm of [90, 116, 128, 175]) {
    const bar = barAt(bpm);
    const { minBars } = slotBarBounds(bar);
    for (const bars of [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 16, 18.5, 20, 24, 28, 32]) {
      for (const leadBars of [0, 0.25]) {
        if (leadBars >= bars) continue;
        const result = cut(bars, bpm, { leadBars });
        const label = `${bars} bars at ${bpm} BPM, pickup ${leadBars}`;
        assert.equal(result.ok, true, `${label}: ${result.error}`);
        assert.ok(Math.abs(sum(result.slots) - bars) < EPSILON, `${label}: the slots add up to the section`);
        for (const slot of result.slots) {
          const seconds = slot.bars * bar;
          assert.ok(seconds >= STORYBOARD_MIN_HOLD_SECONDS - 1e-9 && seconds <= LTX25_MEASURED_SAFE_SECONDS + 1e-9, `${label}: a ${seconds.toFixed(3)} s hold renders`);
        }
        /* Could the section hold a bridge of whole bars in the accepted band and a landing of its own? */
        const whole = Math.floor(bars - leadBars + EPSILON);
        const hold = (k) => (k + leadBars) * bar;
        const within = (seconds, [low, high]) => seconds >= low - 1e-9 && seconds <= high + 1e-9;
        const fits = Array.from({ length: Math.max(0, whole - minBars) }, (_, index) => index + 1);
        const accepted = fits.filter((k) => within(hold(k), SET_PIECE_BRIDGE_SECONDS.accepted));
        const preferred = fits.filter((k) => within(hold(k), SET_PIECE_BRIDGE_SECONDS.preferred));
        if (result.setPieceSlot === 0) {
          held += 1;
          const bridge = result.slots[0].bars * bar;
          assert.ok(within(bridge, SET_PIECE_BRIDGE_SECONDS.accepted), `${label}: the bridge holds ${bridge.toFixed(2)} s`);
          assert.ok(Math.abs(((result.slots[0].bars - leadBars) % 1)) < EPSILON, `${label}: the bridge is whole bars`);
          if (preferred.length) assert.ok(within(bridge, SET_PIECE_BRIDGE_SECONDS.preferred), `${label}: 6-12 s was possible and the bridge holds ${bridge.toFixed(2)} s`);
          assert.ok(result.slots.length >= 2, `${label}: the landing follows`);
        } else {
          dropped += 1;
          assert.equal(typeof result.setPieceDropped, "string", `${label}: a drop is said`);
          assert.deepEqual(accepted, [], `${label}: dropped though a ${accepted[0]}-bar bridge fits`);
        }
      }
    }
  }
  assert.ok(held > 100 && dropped > 0, `both branches ran (${held} held, ${dropped} dropped)`);
  /* The design's own case: three bars at 175 BPM (4.11 s) cannot hold a bridge and a landing. */
  const short = cut(3, 175);
  assert.equal(short.ok, true);
  assert.equal(short.setPieceSlot, null);
  assert.match(short.setPieceDropped, /too short to hold a set piece/);
});

/** The stub's plan, with `change(sectionIndex, row)` applied to each section of the first `times` answers. */
function answering(change, times = Infinity) {
  let calls = 0;
  const original = DEFAULT_ANSWERS["section-plan"];
  DEFAULT_ANSWERS["section-plan"] = (messages) => {
    calls += 1;
    const answer = sectionPlanAnswer(messages);
    return calls <= times ? { ...answer, sections: answer.sections.map((row) => change(row.sectionIndex, row, answer.sections)) } : answer;
  };
  return { calls: () => calls, restore: () => { DEFAULT_ANSWERS["section-plan"] = original; } };
}

test("through the stage: every set piece is in its own section's places, its bridge is its first cut, a 2-bar section says its set piece was dropped, and the plan holds the song to the frame", async () => {
  const project = await rt.designedProject();
  const plan = await rt.settle(project.id, "section-plan");
  const sections = plan.content.sections;
  const total = sections.reduce((all, section) => all + section.slots.reduce((sum, slot) => sum + slot.bars * section.barSeconds, 0), 0);
  assert.ok(Math.abs(total - 64.25) < 1e-6, `T3: ${total} s against a 64.25 s song`);
  for (const section of sections) {
    const planned = section.slots.reduce((all, slot) => all + slot.bars, 0);
    assert.ok(Math.abs(planned - section.bars) < 1e-6, `T4: section ${section.sectionIndex}`);
    if (!section.setPiece) continue;
    assert.ok(section.placeIds.includes(section.setPiece.placeId));
    assert.equal(section.setPiece.slot, 0);
    const bridge = section.slots[0].bars * section.barSeconds;
    assert.ok(bridge >= 6 && bridge <= 12, `section ${section.sectionIndex}'s bridge holds ${bridge} s`);
  }
  const stop = sections.find((section) => section.bars === 2);
  assert.equal(stop.setPiece, null, "the 2-bar section cannot hold one");
  assert.ok(plan.findings.some((finding) => finding.code === "SETPIECE-SHORT" && finding.severity === "report" && finding.path === `sections[${stop.sectionIndex}].setPiece`), JSON.stringify(plan.findings.map((finding) => finding.code)));
});

test("a peak with no set piece is asked again once, then kept and said (SETPIECE-PEAK)", async () => {
  const project = await rt.designedProject();
  const plain = answering((_, row) => ({ ...row, setPiece: null }));
  try {
    const plan = await rt.settle(project.id, "section-plan");
    assert.equal(plain.calls(), 2, "asked again once, and no more");
    const peaks = plan.findings.filter((finding) => finding.code === "SETPIECE-PEAK");
    assert.deepEqual(peaks.map((finding) => [finding.severity, finding.path]), [["gate", "sections[0].setPiece"], ["gate", "sections[1].setPiece"]]);
    assert.match(rt.planner.completionsFor("section-plan").at(-1).body.messages[1].content, /SETPIECE-PEAK|set piece/);
  } finally {
    plain.restore();
  }
  /* With them, nothing is asked again. */
  const other = await rt.designedProject();
  const before = rt.planner.completionsFor("section-plan").length;
  const plan = await rt.settle(other.id, "section-plan");
  assert.equal(rt.planner.completionsFor("section-plan").length - before, 1);
  assert.ok(!plan.findings.some((finding) => finding.code === "SETPIECE-PEAK"));
});

test("one place past 40% of the song is asked again once (PLACE-SHARE)", async () => {
  const project = await rt.designedProject();
  const one = answering((_, row) => ({ ...row, placeIds: [row.placeIds[0] === "the-pylon-orchard" ? row.placeIds[0] : "the-pylon-orchard"], setPiece: row.setPiece ? { ...row.setPiece, placeId: "the-pylon-orchard" } : null }));
  try {
    const plan = await rt.settle(project.id, "section-plan");
    assert.equal(one.calls(), 2, "asked again once");
    const shares = plan.findings.filter((finding) => finding.code === "PLACE-SHARE");
    assert.deepEqual(shares.map((finding) => [finding.severity, finding.match]), [["gate", "100%"]]);
  } finally {
    one.restore();
  }
});

test("on a machine with no bridge (the 5090) a set piece is two cuts, said once, and its landing is still the opening's edit", async () => {
  const { project } = await rt.plannedProject();
  const shots = await rt.settle(project.id, "shots", "0");
  const [opening, landing] = shots.content.shots;
  assert.equal(opening.lane, "i2v", "no bridge here");
  assert.ok(landing.landing, "the landing is still derived");
  const host = shots.findings.filter((finding) => finding.code === "SETPIECE-HOST");
  assert.deepEqual(host.map((finding) => [finding.severity, finding.path]), [["report", "shots[0].lane"]]);
  assert.ok(!shots.findings.some((finding) => finding.code === "SETPIECE-UNSHOT"), "never retaken for a lane this machine lacks");
});

test("a set piece in a place outside its section is refused and asked again", async () => {
  const project = await rt.designedProject();
  const outside = answering((index, row, all) => (index === 0
    ? { ...row, setPiece: { ...row.setPiece, placeId: all.map((entry) => entry.placeIds[0]).find((id) => !row.placeIds.includes(id)) } }
    : row), 1);
  try {
    const plan = await rt.settle(project.id, "section-plan");
    assert.equal(outside.calls(), 2, "the refused answer was asked again");
    assert.match(rt.planner.completionsFor("section-plan").at(-1).body.messages[1].content, /not one of this section's places/);
    assert.ok(plan.content.sections[0].placeIds.includes(plan.content.sections[0].setPiece.placeId));
  } finally {
    outside.restore();
  }
});
