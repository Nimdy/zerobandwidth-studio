import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { createWholeTakeTimelineEdit } from "@/lib/projects/timeline-edit";
import { projectExportSource } from "@/lib/projects/export-source";

const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const stamp = "2026-10-22T00:47:18.288Z";
const turn = (id, text, conversation, role = "assistant") => ({ id, ts: stamp, role, text, shotId: null, shotLabel: null, conversation });

function cut(project, id, digest, enabled = false, trimmed = false) {
  const edits = project.shots.map(shot => ({ shotId: shot.id, number: shot.index, label: shot.label, expected: `take-${shot.id}`,
    edit: createWholeTakeTimelineEdit({ ref: shot.clip, clipRunId: shot.clipRunId, sha256: "d".repeat(64), byteLength: 1000, frameCount: 217, fpsNumerator: 24, fpsDenominator: 1 }, 24) }));
  if (trimmed) edits[0] = { ...edits[0], edit: { ...edits[0].edit, outFrame: 108 } };
  const effective = enabled ? { ...project, timelineEditMode: { version: 1, fps: 24 }, shots: project.shots.map((shot, index) => ({ ...shot, clipEdit: edits[index].edit })) } : project;
  return { messageId: id, sourceSha256: digest, projectId: project.id, expected: "current-cut-source", mode: { version: 1, fps: 24 },
    source: { fps: 24, timelineEditMode: effective.timelineEditMode ?? null, shots: effective.shots.map(({ id, index, clip, clipRunId, clipEdit, durationSeconds, audioStart, audioEnd }) => ({ id, index, clip, clipRunId, clipEdit, durationSeconds, audioStart, audioEnd })) },
    edits, totalSeconds: trimmed ? 31.625 : 217 * 4 / 24, enabled, exportSource: projectExportSource(effective) };
}

test("mounted Director Send preserves the displayed cut binding across refresh, ordinary Use, first-4.5-second trim and export", async context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const shots = [1, 2, 3, 4].map(index => ({ ...mkShot({ id: `cut-shot-${index}`, index, label: `Connected take ${index}`, clip: ref(`cut-${index}.mp4`) }), clipRunId: `clip-run-${index}`, durationSeconds: 9 }));
  const project = mkProject(shots, { id: "cut-ui-project", kind: "visual", song: null, castPolicy: "none", targetDurationSeconds: 36 });
  let current = { messages: [], question: null, summary: "Four current takes are available to inspect.", state: { planningStages: [], artifacts: [], proofAuthorizations: [], proofs: [], error: null } };
  const posts = [], allRequests = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const pathname = String(url).split("?")[0], method = init.method ?? "GET";
    allRequests.push({ pathname, method });
    if (pathname.endsWith("/director/proposals")) return Response.json({ proposals: [] });
    if (pathname.endsWith("/director") && method === "GET") return Response.json(current);
    if (pathname.endsWith("/director") && method === "POST") {
      const body = JSON.parse(init.body); posts.push(body);
      const id = `cut-answer-${posts.length}`, userMessage = turn(`cut-user-${posts.length}`, body.text, { kind: "reply", source: "agent" }, "user");
      const showing = /show me the current cut/i.test(body.text), exporting = /export this exact cut/i.test(body.text);
      const review = cut(project, id, (posts.length === 1 ? "a" : posts.length === 3 ? "b" : "c").repeat(64), posts.length > 1, posts.length >= 5);
      const packet = exporting
        ? { cutExport: { projectId: project.id, ref: ref("reviewed-cut.mp4"), clipCount: 4, sourceSha256: "c".repeat(64), exportId: "reserved-export", actor: "agent", totalSeconds: 31.625 } }
        : showing ? { cutReview: review } : {};
      const assistantMessage = turn(id, exporting ? "The exact cut is exported for review; no personal owner verdict was recorded." : showing ? "The exact current cut is ready to review." : "The cut edit was saved. Show the current cut to review its exact timing.", { kind: "reply", source: "system", ...packet });
      current = { ...current, messages: [...current.messages, userMessage, assistantMessage] };
      return Response.json({ project, userMessage, assistantMessage, conversation: current });
    }
    assert.equal(method, "GET", "all cut changes use the actual Director conversation rather than another endpoint");
    assert.equal(pathname, `/api/projects/${project.id}`);
    return Response.json({ project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation", "@/components/director/cut-review"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const draw = () => runtime.render(DirectorChat, { project, selectedShot: shots[2], onClearSelection() {}, onProjectUpdated() {} });
  const composer = () => renderedNodes(draw(), node => node.props["aria-label"] === "Director message composer")[0];
  async function until(check) {
    for (let tick = 0; tick < 100; tick++) { draw(); await runtime.flushEffects(); if (check(draw())) return; await new Promise(resolve => setImmediate(resolve)); }
    assert.fail(`Cut conversation did not settle: ${flat(draw())}`);
  }
  async function send(text) {
    const count = posts.length + 1;
    renderedNodes(composer(), node => node.type === "textarea")[0].props.onChange({ target: { value: text } });
    await clickRendered(renderedButton(composer(), "Send"));
    await until(tree => posts.length === count && renderedNodes(tree, node => node.props["data-director-message-id"] === `cut-answer-${count}`).length === 1);
    assert.equal(posts.at(-1).text, text, "ordinary artist wording and explicit simulated provenance are preserved verbatim");
  }
  async function refresh() {
    const count = allRequests.filter(row => row.pathname.endsWith("/director") && row.method === "GET").length;
    await clickRendered(renderedButton(draw(), "Refresh conversation"));
    await until(() => allRequests.filter(row => row.pathname.endsWith("/director") && row.method === "GET").length > count);
  }
  await until(tree => flat(tree).includes(current.summary));
  await send("As the simulated filmmaker, Show me the current cut.");
  const firstReview = renderedNodes(draw(), node => node.props["aria-label"] === "Cut review")[0];
  assert.ok(firstReview, "the actual Cut review leaf is mounted, not an opaque test stub");
  const sourcePlayers = renderedNodes(firstReview, node => node.type === "video");
  assert.equal(sourcePlayers.length, 4, "each selected take remains directly inspectable inside the conversation");
  for (const [index, player] of sourcePlayers.entries()) {
    assert.equal(new URL(player.props.src, "http://sandbox").searchParams.get("filename"), `cut-${index + 1}.mp4`);
    assert.equal(player.props.controls, true); assert.equal(player.props.preload, "metadata");
  }
  const disclosures = renderedNodes(firstReview, node => node.type === "details");
  assert.equal(disclosures.length, 5);
  assert.equal(renderedNodes(firstReview, node => node.type === "summary" && flat(node) === "Inspect source take").length, 4);
  assert.equal(renderedNodes(firstReview, node => node.type === "summary" && flat(node) === "Recorded cut identity").length, 1);
  assert.match(flat(firstReview), /Frames\s*\[\s*0\s*,\s*217\s*\)\s*of\s*217\b/);
  assert.ok(flat(firstReview).includes("clip-run-1"));
  assert.ok(flat(firstReview).includes("d".repeat(64)));
  assert.ok(flat(firstReview).includes("a".repeat(64)));
  assert.equal(posts.length, 1, "read-only players and identity disclosures cannot change the cut");
  await refresh();
  assert.equal(posts.length, 1, "refresh never enables, trims or exports");
  await send("As the simulated filmmaker, Use this exact cut.");
  assert.deepEqual(posts[1].cutReview, { messageId: "cut-answer-1", sourceSha256: "a".repeat(64) });
  await refresh();
  await send("As the simulated filmmaker, Show me the current cut.");
  await refresh();
  await send("As the simulated filmmaker, Keep only the first 4.5 seconds of Shot 1 at 1x.");
  assert.deepEqual(posts[3].cutReview, { messageId: "cut-answer-3", sourceSha256: "b".repeat(64) }, "trim is bound to the latest displayed cut, not the focused Shot or a hidden server refresh");
  await refresh();
  await send("As the simulated filmmaker, Show me the current cut.");
  await refresh();
  await send("As the simulated filmmaker, Export this exact cut.");
  assert.deepEqual(posts[5].cutReview, { messageId: "cut-answer-5", sourceSha256: "c".repeat(64) });
  await refresh();
  assert.equal(posts.length, 6, "reconnect and export display cannot encode again");
  assert.ok(renderedNodes(draw(), node => node.type === "video" && String(node.props.src).includes("reviewed-cut.mp4")).length, "the actual exported file is playable in chat");
  assert.match(flat(draw()), /Simulated filmmaker/);
  assert.doesNotMatch(flat(draw()), /owner.*accepted|artist.*accepted/i);
  assert.equal(allRequests.filter(row => row.method !== "GET" && !row.pathname.endsWith("/director")).length, 0);
});
