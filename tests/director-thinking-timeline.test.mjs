/**
 * THE DIRECTOR'S STEPS, FROM ITS OWN PROGRESS ROWS (owner, 2026-11-16: "show ... the actual thoughts and processes
 * firing off"). Synthetic `planning.execution` meta in the order the runner and the stage kit write it; the steps,
 * their words, their times and how the durable job settles the last one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { observedTimeline, planningTimeline, plainReason, stepClock } from "@/lib/director/thinking-timeline";

const T0 = Date.parse("2026-11-16T10:00:00.000Z");
const at = (seconds) => new Date(T0 + seconds * 1_000).toISOString();
const meta = (patch = {}) => ({ version: 1, stage: "film-look", key: "", roomPassId: "room-1", page: 0, pageCount: 1, attempt: 1, callIndex: 0, calls: 1,
  retakes: 0, repair: false, phase: "reading", answerPieces: 0, thinkingPieces: 0, answerChars: 0, answerPreview: "", answerPreviewTruncated: false,
  model: "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf", updatedAt: "", provisional: true, maxAttempts: 3, ...patch });
const row = (seconds, patch) => ({ ts: at(seconds), progress: meta(patch) });
const job = (patch = {}) => ({ stage: "film-look", status: "running", createdAt: at(-5), updatedAt: at(0), error: null, ...patch });
const pitch = (letter, title) => ({ letter, title, logline: "", medium: { phrase: "" }, palette: [], places: [], keyFrameTitles: [], unvalidated: true });
const A = pitch("A", "The Sodium Hour"), B = pitch("B", "Paper Rain"), C = pitch("C", "Glass Weather");

/* One Film look pass as written: the runner's row, the pass reading, thinking, writing three looks, a check asking a
   retake, the retake, a refusal repaired, the save and the runner's completion. */
const pass = [
  row(0, { phase: "preparing", roomPassId: null, calls: 0, attempt: null, page: null, pageCount: null, callIndex: null }),
  row(20, { phase: "preparing", calls: 0, attempt: null, page: null, callIndex: null }),
  row(21, { phase: "preparing", calls: 0, provisionalPitches: [] }),
  row(22, { phase: "reading", provisionalPitches: [] }),
  row(30, { phase: "thinking", thinkingPieces: 5, provisionalPitches: [] }),
  row(32, { phase: "thinking", thinkingPieces: 9, provisionalPitches: [] }),
  row(120, { phase: "writing", answerPieces: 3, provisionalPitches: [] }),
  row(200, { phase: "writing", answerPieces: 300, provisionalPitches: [A] }),
  row(260, { phase: "writing", answerPieces: 600, provisionalPitches: [A, B] }),
  row(300, { phase: "writing", answerPieces: 900, provisionalPitches: [A, B, C] }),
  row(310, { phase: "validating", provisionalPitches: [A, B, C] }),
  row(311, { phase: "validating", findings: { block: 0, gate: 2, report: 1 } }),
  row(312, { phase: "retrying", retryReason: "- pitches[1].palette: Film pitches A and B propose the same visual design. Offer a meaningful alternative.\n- pitches[2].capture: This made medium needs its own surface description (matched: \"wash\")." }),
  row(313, { phase: "retrying", attempt: 2, retakes: 1, provisionalPitches: [], retryReason: "- pitches[1].palette: Film pitches A and B propose the same visual design." }),
  row(314, { phase: "reading", attempt: 2, retakes: 1, calls: 2, callIndex: 1, provisionalPitches: [] }),
  row(330, { phase: "thinking", attempt: 2, retakes: 1, calls: 2, callIndex: 1, provisionalPitches: [] }),
  row(400, { phase: "writing", attempt: 2, retakes: 1, calls: 2, callIndex: 1, provisionalPitches: [] }),
  row(450, { phase: "validating", attempt: 2, retakes: 1, calls: 2, callIndex: 1, validationError: "Film pitch B names an unavailable artist style (cinematic-01)." }),
  row(451, { phase: "retrying", attempt: 2, retakes: 1, calls: 2, repair: true, retryReason: "Film pitch B names an unavailable artist style (cinematic-01)." }),
  row(452, { phase: "reading", attempt: 2, retakes: 1, calls: 3, callIndex: 2, repair: true, provisionalPitches: [] }),
  row(470, { phase: "writing", attempt: 2, retakes: 1, calls: 3, callIndex: 2, repair: true, provisionalPitches: [A] }),
  row(500, { phase: "validating", attempt: 2, retakes: 1, calls: 3, repair: true, findings: { block: 0, gate: 0, report: 0 } }),
  row(505, { phase: "settling", attempt: 2, retakes: 1, calls: 3 }),
  row(506, { phase: "complete", attempt: 2, retakes: 1, calls: 3 }),
];

const words = (timeline) => timeline.steps.map((step) => step.label);

test("a whole Film look pass reads as plain steps with their own times, settled by the durable job", () => {
  const shuffled = [...pass].reverse();
  const timeline = planningTimeline(shuffled, job({ status: "done", updatedAt: at(507) }));
  assert.equal(timeline.partial, false);
  assert.deepEqual(words(timeline), [
    "Waiting for the planner",
    "Getting the planner ready",
    "Reading your story notes",
    "Thinking it through",
    "Writing look A",
    "Writing look B",
    "Writing look C",
    "Finishing the looks",
    "Checking the draft (3 findings)",
    "Retake 2 of 3: fixing “Film pitches A and B propose the same visual design” and 1 more",
    "Thinking it through",
    "Writing look A",
    "Checking the draft",
    "Repairing the format",
    "Checking the draft",
    "Saving the draft",
    "Done",
  ]);
  const step = (label, nth = 0) => timeline.steps.filter((entry) => entry.label === label)[nth];
  const now = T0 + 999_000;
  assert.equal(stepClock(step("Waiting for the planner"), now), "0:05");
  assert.equal(stepClock(step("Getting the planner ready"), now), "0:20");
  assert.equal(stepClock(step("Reading your story notes"), now), "0:10", "the pass's preparing rows and its first reading are one step");
  assert.equal(stepClock(step("Thinking it through"), now), "1:30");
  assert.equal(stepClock(step("Writing look A"), now), "1:20");
  assert.equal(stepClock(step("Retake 2 of 3: fixing “Film pitches A and B propose the same visual design” and 1 more"), now), "0:18",
    "the retake's announcement, its attempt row and its reading are one step");
  assert.equal(stepClock(step("Repairing the format"), now), "0:49", "a repair's reading and writing are the repair");
  assert.deepEqual([step("Writing look A").detail, step("Writing look B").detail, step("Writing look C").detail],
    ["“The Sodium Hour”", "“Paper Rain”", "“Glass Weather”"], "each look is named on the step that wrote it, once it closed");
  assert.equal(step("Writing look A", 1).detail, null, "the retake's look A had not closed when the checks refused it");
  assert.equal(step("Repairing the format").detail, "“Film pitch B names an unavailable artist style”");
  assert.ok(timeline.steps.slice(0, -1).every((entry) => entry.state === "done" && entry.endedAt !== null));
  assert.deepEqual({ state: timeline.steps.at(-1).state, ended: timeline.steps.at(-1).endedAt }, { state: "done", ended: T0 + 506_000 },
    "the runner's completion row is the end; the job's settled status names it");
  assert.equal(new Set(timeline.steps.map((entry) => entry.id)).size, timeline.steps.length, "every step has its own id");
  const all = JSON.stringify(timeline);
  assert.doesNotMatch(all, /pitches\[|cinematic-01|matched:/, "plain words, never paths, ids or match codes");
});

test("while the pass runs the newest step is in progress and its time keeps counting", () => {
  const running = planningTimeline(pass.slice(0, 8), job());
  assert.deepEqual(words(running).slice(-2), ["Writing look A", "Writing look B"]);
  const last = running.steps.at(-1);
  assert.equal(last.state, "current");
  assert.equal(last.endedAt, null);
  assert.equal(stepClock(last, T0 + 245_000), "0:45");
  assert.ok(running.steps.slice(0, -1).every((entry) => entry.state === "done"));
});

test("a stopped or failed job settles the last step in its own words, whatever the newest row says", () => {
  const stopped = planningTimeline(pass.slice(0, 7), job({ status: "cancelled", updatedAt: at(150) }));
  assert.deepEqual(words(stopped).slice(-2), ["Writing look A", "Stopped"]);
  assert.equal(stopped.steps.at(-1).state, "stopped");
  assert.equal(stepClock(stopped.steps.at(-2), T0 + 999_000), "0:30", "the step it was on ends when the job was stopped");
  const failedRow = [...pass.slice(0, 7), row(160, { phase: "failed", validationError: "The planning pass was cancelled." })];
  const failed = planningTimeline(failedRow, job({ status: "failed", updatedAt: at(161), error: "No usable answer in 3 attempts and 1 repair. attempt 1: invalid (pitches[0].title must be a string)" }));
  assert.deepEqual({ label: failed.steps.at(-1).label, detail: failed.steps.at(-1).detail, state: failed.steps.at(-1).state },
    { label: "Failed", detail: "“No usable answer in 3 attempts and 1 repair”", state: "failed" });
  assert.equal(failed.steps.filter((entry) => entry.label === "Failed").length, 1, "the pass's own failed row and the job are one end");
});

test("a window that lost the pass's first rows says so, and a job with no rows waits in plain words", () => {
  const window = planningTimeline(pass.slice(15), job());
  assert.equal(window.partial, true);
  assert.equal(window.steps[0].label, "Thinking it through", "no queue step is invented before rows it cannot see");
  const queued = planningTimeline([], job({ status: "queued" }));
  assert.deepEqual(queued.steps.map((entry) => [entry.label, entry.state, entry.startedAt]), [["Waiting for the planner", "current", T0 - 5_000]]);
  assert.deepEqual(planningTimeline([], job({ status: "done", updatedAt: at(9) })).steps, [], "a finished job with no rows shows no invented steps");
});

test("other stages read their own material, and a paged stage names its part", () => {
  const notes = planningTimeline([row(0, { stage: "film-notes", phase: "reading", provisionalPitches: undefined })], job({ stage: "film-notes" }));
  assert.equal(notes.steps.at(-1).label, "Reading your words");
  const paged = planningTimeline([row(0, { stage: "film-shots", phase: "writing", page: 1, pageCount: 3, answerPieces: 4 })], job({ stage: "film-shots" }));
  assert.equal(paged.steps.at(-1).label, "Writing a draft · part 2 of 3");
  const unknown = planningTimeline([row(0, { stage: "a-stage-added-later", phase: "reading" })], job({ stage: "a-stage-added-later" }));
  assert.equal(unknown.steps.at(-1).label, "Reading what you gave it");
});

test("a reason is the checks' first sentence in plain words, never the planner's answer or a code", () => {
  assert.equal(plainReason("- The last answer ran past its length limit and was cut off, so it was thrown away unread."), "an answer that ran too long");
  assert.equal(plainReason("The planner brain ran out of its 6000-token budget (thinking and answer together) before finishing."), "an answer that ran too long");
  assert.equal(plainReason("- The last answer could not be used: the JSON object does not parse (Unexpected token } in JSON at position 41)"), "an answer that could not be read");
  assert.equal(plainReason("- The last answer could not be used: Film pitch C names the medium's substrate (paper); name the medium without it."),
    "“Film pitch C names the medium's substrate; name the medium without it”");
  assert.equal(plainReason("- pitches[0].capture: SURFACE-MISSING This made medium needs its own surface description before it can be previewed."),
    "“This made medium needs its own surface description before it can be previewed”");
  assert.equal(plainReason(`- pitches[2].logline: ${"a very long reason ".repeat(10)}`, 40), "“a very long reason a very long reason a…”");
  assert.equal(plainReason(""), null);
  assert.equal(plainReason("- pitches[1]: "), null);
  const retake = planningTimeline([row(0, { phase: "retrying", retryReason: "- pitches[1]: " })], job());
  assert.equal(retake.steps[0].label, "Retake 2 of 3: fixing what the checks found");
});

test("a reply's observed states become steps: one step per state in a row, settled by the reply's end", () => {
  const seen = [
    { key: "sending", label: "Sending message", at: T0 },
    { key: "reading-context", label: "Reading project context", at: T0 + 1_000 },
    { key: "reading-context", label: "Reading project context", at: T0 + 2_000 },
    { key: "model-processing", label: "Model processing the prompt", at: T0 + 3_000 },
    { key: "generating", label: "Generating a reply", at: T0 + 9_000 },
  ];
  const live = observedTimeline(seen, null);
  assert.deepEqual(live.map((step) => [step.label, step.state, stepClock(step, T0 + 15_000)]), [
    ["Sending message", "done", "0:01"], ["Reading project context", "done", "0:02"], ["Model processing the prompt", "done", "0:06"], ["Generating a reply", "current", "0:06"],
  ]);
  const failed = observedTimeline([...seen, { key: "failed", label: "Model request timed out", at: T0 + 20_000 }], { at: T0 + 20_000, state: "failed" });
  assert.deepEqual(failed.map((step) => step.state).slice(-2), ["done", "failed"]);
  assert.equal(stepClock(failed.at(-2), T0 + 99_000), "0:11");
  assert.deepEqual(observedTimeline([], null), []);
});
