/**
 * THE DIRECTOR'S AVATAR AND ITS LIVE BLOCK (owner, 2026-12-06: "the AI Director needs a avatar... anywhere the AI
 * director is in action we show that... also telemetry or show what is happening ... this needs to be standard where we
 * have waiting promises so the user can see the matrix and glass box").
 *
 * Held here:
 *   1. one of six states is chosen from what the page already reads (a pass's phase, the card's step, the Now strip);
 *   2. the canvas is decoration (aria-hidden) and draws every state at every size, its particles scaling with size;
 *   3. the live block says what the Director is doing, with its model, its counts and the words as they stream, said to
 *      be unvalidated and unapproved.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { DIRECTOR_AVATAR_STATES, directorAvatarForNow, directorAvatarForPass, directorAvatarForStep, directorCharsPerSecond } from "@/lib/director/director-avatar-state";

const flat = (node) => renderedText(node).replace(/\s+/g, " ").trim();

test("the avatar's state is read from the pass, the card's step and the Now strip, never invented", () => {
  assert.deepEqual(DIRECTOR_AVATAR_STATES, ["idle", "reading", "thinking", "writing", "waiting", "problem"]);
  assert.deepEqual(["preparing", "reading", "thinking", "writing", "validating", "retrying", "settling"].map((phase) => directorAvatarForPass(phase, "running")),
    ["reading", "reading", "thinking", "writing", "writing", "writing", "writing"]);
  assert.equal(directorAvatarForPass("writing", "failed"), "problem", "a failed job is a problem whatever its last phase said");
  assert.equal(directorAvatarForPass("complete", "running"), "idle");
  assert.deepEqual([directorAvatarForPass(null, "running"), directorAvatarForPass(null, "queued"), directorAvatarForPass(null, "done"), directorAvatarForPass(null, null)],
    ["thinking", "reading", "idle", "idle"]);
  assert.deepEqual(["working", "review", "choose", "start", "needs-change", "failed", "out-of-date", "done", undefined].map(directorAvatarForStep),
    ["thinking", "waiting", "waiting", "waiting", "waiting", "problem", "problem", "idle", "idle"]);
  assert.deepEqual([{ state: "working", problem: false }, { state: "needs-you", problem: false }, { state: "needs-you", problem: true }, { state: "ready", problem: false }, null].map(directorAvatarForNow),
    ["thinking", "waiting", "problem", "idle", "idle"]);
});

test("how fast it writes is read over the last seconds of the live record, and is never negative", () => {
  const at = (seconds) => new Date(Date.parse("2026-12-06T10:00:00Z") + seconds * 1000).toISOString();
  assert.equal(directorCharsPerSecond([]), null);
  assert.equal(directorCharsPerSecond([{ ts: at(0), chars: 10 }, { ts: at(0.5), chars: 50 }]), null, "two rows under a second apart tell nothing yet");
  assert.equal(directorCharsPerSecond([{ ts: at(10), chars: 500 }, { ts: at(0), chars: 100 }, { ts: at(5), chars: 300 }]), 40);
  assert.equal(directorCharsPerSecond([{ ts: at(0), chars: 0 }, { ts: at(20), chars: 400 }, { ts: at(30), chars: 600 }]), 20, "rows older than the window are left out");
  assert.equal(directorCharsPerSecond([{ ts: at(0), chars: 900 }, { ts: at(4), chars: 20 }]), 0, "a new attempt starts its counts again");
});

test("the avatar is a decorative canvas that carries its state, and draws every state at every size", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/director-avatar"] });
  context.after(() => runtime.dispose());
  const { DirectorAvatar, createAvatarEngine } = await runtime.load("@/components/director/director-avatar");
  for (const state of DIRECTOR_AVATAR_STATES) {
    const tree = runtime.render(DirectorAvatar, { state, size: 72 });
    assert.equal(tree.props["data-director-avatar"], state);
    const canvas = renderedNodes(tree, (node) => node.type === "canvas");
    assert.equal(canvas.length, 1);
    assert.equal(canvas[0].props["aria-hidden"], true, "the picture is decoration; the words around it say what happens");
    assert.equal(flat(tree), "", "the mark itself says nothing to a screen reader");
  }

  const colours = { accent: [34, 204, 255], violet: [139, 92, 246], magenta: [192, 92, 255], warm: [232, 196, 127], good: [44, 239, 199] };
  const arcs = (size, state) => {
    const counts = {}, values = {};
    const gradient = { addColorStop() {} };
    const ctx = new Proxy(values, {
      get: (target, name) => name in target ? target[name] : (...args) => { counts[name] = (counts[name] ?? 0) + 1; return String(name).startsWith("create") ? gradient : undefined; },
      set: (target, name, value) => { target[name] = value; return true; },
    });
    const engine = createAvatarEngine(size, colours, "idle");
    engine.setState(state);
    for (let i = 0; i < 90; i++) engine.step(1 / 30);
    engine.draw(ctx, 2);
    engine.settle();
    engine.draw(ctx, 1);
    return counts.arc ?? 0;
  };
  for (const state of DIRECTOR_AVATAR_STATES) {
    const small = arcs(28, state), large = arcs(160, state);
    assert.ok(small > 0, `${state} draws at 28 px`);
    assert.ok(large > small, `${state}: a larger avatar carries more particles (${small} at 28 px, ${large} at 160 px)`);
  }
});

const VIEW = {
  state: "writing", title: "Writing three looks for your film", step: "Writing look B", elapsed: "0:30", model: "Qwen3.6-35B-A3B-UD-Q4_K_M.gguf",
  thinkingChars: 5200, answerChars: 612, rate: 41, thoughts: "Look B should lean on the sodium light under the bridge.", thoughtsRolled: true,
  answer: '{"pitches":[{"letter":"A","title":"The Sodium Hour"', answerTruncated: false, live: true, note: null,
};

test("the live block says what the Director is doing, with its model, its counts and the words as they stream", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/director/director-at-work"] });
  context.after(() => runtime.dispose());
  const { DirectorAtWork } = await runtime.load("@/components/director/director-at-work");
  const tree = runtime.render(DirectorAtWork, { view: VIEW });
  assert.equal(tree.props["data-director-at-work"], "writing");
  const avatar = renderedNodes(tree, (node) => node.props?.component === "@/components/director/director-avatar:DirectorAvatar");
  assert.deepEqual(avatar.map((node) => [node.props.state, node.props.size]), [["writing", 72]]);
  assert.match(flat(tree), /^Director · live Writing three looks for your film Writing look B · 0:30/);
  const status = renderedNodes(tree, (node) => node.props?.role === "status");
  assert.deepEqual(status.map(flat), ["Writing look B"]);
  const chips = renderedNodes(tree, (node) => node.type === "li" && node.props["data-chip"]);
  assert.deepEqual(chips.map(flat), ["Qwen3.6-35B-A3B-UD-Q4_K_M", "5,200 thought", "612 written", "41 chars/s"]);
  const well = renderedNodes(tree, (node) => node.props?.role === "log")[0];
  assert.equal(well.props["aria-label"], "What the Director is writing · unvalidated and unapproved");
  assert.match(flat(well), /^thinking › … ?Look B should lean on the sodium light under the bridge\. The answer as it forms · unvalidated and unapproved \{"pitches"/);

  const quiet = runtime.render(DirectorAtWork, { view: { ...VIEW, thoughts: null, answer: null, rate: null, thinkingChars: null, answerChars: null, model: null, step: null }, compact: true });
  assert.match(flat(quiet), /Starting… · 0:30.*Waiting for its first words…/);
  assert.equal(renderedNodes(quiet, (node) => node.type === "li").length, 0, "no count is shown before there is one");
  assert.equal(renderedNodes(quiet, (node) => node.props?.component === "@/components/director/director-avatar:DirectorAvatar")[0].props.size, 44);
  const finished = runtime.render(DirectorAtWork, { view: { ...VIEW, live: false } });
  assert.doesNotMatch(flat(finished), /chars\/s/, "a speed is shown only while it writes");
  assert.equal(renderedNodes(finished, (node) => String(node.props?.className ?? "").includes("zb-ws-caret")).length, 0, "no caret once it has stopped");
});
