/**
 * CHANGE TRIGGER (2026-11-15, owner: "users are going to get confused because we set the trigger word in the plan...
 * and we can't change it... we need something").
 *
 * Against the isolated database (tests/setup.mjs), through the real request logic:
 *  - the word is swapped only where it stands as a word of its own and exactly as typed, in every caption and in the
 *    brief's judging words; nothing is added to a caption that did not carry it;
 *  - "rename" changes the set itself while nothing has trained on it, and is refused (409) once a run used it;
 *  - "copy" makes a new set with the same pictures, positions, roles, reasons, whys, tags and lineage, and leaves the
 *    original set (and so its runs' frozen manifests) byte for byte as it was;
 *  - a bad request is refused by name.
 * Break-tested on the Spark, each restored: dropping the run count lets a trained set be renamed; replacing with a
 * plain string replace rewrites "hbandwidth" inside a caption; dropping tags_json from the copy loses the tags;
 * letting a newer set that has its own run displace the selected Run's set fails the set-in-hand test and the Train
 * tab's own "follows the selected Run's set".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const { cockpitDb } = await import("@/lib/server/sqlite");
const { insertTrainingSet, insertTrainingItem, readTrainingSet, readTrainingSetSnapshot, updateTrainingItem, updateTrainingSetBrief } = await import("@/lib/training/training-set-store");
const { retriggerTrainingSetFromRequest } = await import("@/lib/training/training-set-server");
const { captionWithTrigger } = await import("@/lib/training/training-contract");

function seed() {
  const subjectId = randomUUID();
  const set = insertTrainingSet({ name: "Bandwidth · hband", subjectId, subjectName: "Bandwidth", trigger: "hband" });
  const add = (caption, role = "train", n = 1) => insertTrainingItem(set.setId, {
    kind: "take-still", source: { runId: randomUUID(), takeSha256: String(n).repeat(64).slice(0, 64) },
    bytesSha256: randomUUID().replaceAll("-", "").padEnd(64, "0"), byteLength: 100 + n, extension: "png", caption, role, droppedReason: null,
    lineage: { rootRunId: randomUUID(), madeBy: "ltx-drawn", chain: [] },
  });
  const a = add("hband stands at a window. She wears a coat.", "train", 1);
  const b = add("A close-up of hband, calm; the hbandwidth sign is not hband's.", "train", 2);
  const c = add("An empty street at night.", "held-out", 3);
  updateTrainingItem(set.setId, a.itemId, { caption: a.caption, role: "train", droppedReason: null, why: "calm and sharp", tags: { angle: { value: "front", by: "owner" }, framing: { value: "chest", by: "instrument" } } });
  updateTrainingSetBrief(set.setId, { judging: [{ prompt: "hband walks through a market, waist up.", label: "market", source: "typed" }], seeds: [424242, 77], lookTargetRunIds: [], beforeReelRunIds: [], updatedAt: new Date().toISOString() });
  return { set: readTrainingSet(set.setId), items: [a, b, c] };
}

function trainedOn(setId) {
  const at = new Date().toISOString();
  cockpitDb().prepare(`INSERT INTO subject_training_runs (run_id, set_id, set_digest, manifest_json, subject_id, subject_name, trigger_word, recipe_id, recipe_version, recipe_digest, recipe_json, backend_id, run_dir, status, created_at, updated_at)
    VALUES (?, ?, ?, '{}', 's', 'Bandwidth', 'hband', 'r', 1, ?, '{}', 'ltx-trainer', '/nowhere', 'succeeded', ?, ?)`).run(randomUUID(), setId, "a".repeat(64), "b".repeat(64), at, at);
}

test("the trigger is swapped only as a word of its own, exactly as typed", () => {
  assert.equal(captionWithTrigger("hband stands; hbandwidth glows; Hband waits; (hband).", "hband", "bndwdth"), "bndwdth stands; hbandwidth glows; Hband waits; (bndwdth).");
  assert.equal(captionWithTrigger("An empty street.", "hband", "bndwdth"), "An empty street.", "nothing is added where it was not");
});

test("rename changes the set itself while nothing has trained on it: name, captions and judging words", () => {
  const { set } = seed();
  const result = retriggerTrainingSetFromRequest(set.setId, { trigger: "bndwdth", mode: "rename" });
  assert.equal(result.mode, "rename");
  assert.equal(result.changedCaptions, 2);
  assert.equal(result.set.setId, set.setId);
  assert.equal(result.set.trigger, "bndwdth");
  assert.equal(result.set.name, "Bandwidth · bndwdth", "a default name follows the trigger");
  assert.deepEqual(result.set.items.map((item) => item.caption), [
    "bndwdth stands at a window. She wears a coat.",
    "A close-up of bndwdth, calm; the hbandwidth sign is not bndwdth's.",
    "An empty street at night.",
  ]);
  assert.equal(result.set.brief.judging[0].prompt, "bndwdth walks through a market, waist up.");
  assert.equal(result.set.items[0].why, "calm and sharp");
});

test("rename is refused once a run used the set; copy makes a new set and leaves the original byte for byte", () => {
  const { set } = seed();
  trainedOn(set.setId);
  const before = readTrainingSetSnapshot(set.setId);
  assert.throws(() => retriggerTrainingSetFromRequest(set.setId, { trigger: "bndwdth", mode: "rename" }), (error) => error.status === 409 && /answer to "hband"/.test(error.message) && /Copy it to a new set/.test(error.message));
  const copied = retriggerTrainingSetFromRequest(set.setId, { trigger: "bndwdth", mode: "copy" });
  assert.equal(copied.mode, "copy");
  assert.notEqual(copied.set.setId, set.setId);
  assert.equal(copied.set.subjectId, set.subjectId);
  assert.equal(copied.set.trigger, "bndwdth");
  assert.equal(copied.set.name, "Bandwidth · bndwdth");
  const original = readTrainingSet(set.setId);
  assert.deepEqual(readTrainingSetSnapshot(set.setId), before, "the original set's snapshot and digest are unchanged");
  assert.equal(original.trigger, "hband");
  assert.equal(copied.set.items.length, original.items.length);
  copied.set.items.forEach((item, index) => {
    const from = original.items[index];
    assert.equal(item.position, from.position);
    assert.equal(item.kind, from.kind);
    assert.deepEqual(item.source, from.source);
    assert.equal(item.bytesSha256, from.bytesSha256);
    assert.equal(item.role, from.role);
    assert.equal(item.why, from.why);
    assert.deepEqual(item.tags, from.tags);
    assert.deepEqual(item.lineage, from.lineage);
    assert.equal(item.caption, captionWithTrigger(from.caption, "hband", "bndwdth"));
    assert.notEqual(item.itemId, from.itemId);
  });
  assert.equal(copied.set.brief.judging[0].prompt, "bndwdth walks through a market, waist up.");
});

test("a bad change is refused by name", () => {
  const { set } = seed();
  const refused = (body, pattern) => assert.throws(() => retriggerTrainingSetFromRequest(set.setId, body), (error) => pattern.test(error.message));
  refused({ trigger: "hband", mode: "rename" }, /already "hband"/);
  refused({ trigger: "bndwdth", mode: "move" }, /mode is "rename"/);
  refused({ trigger: " bndwdth", mode: "rename" }, /spaces around it/);
  refused({ trigger: "bndwdth", mode: "rename", captions: [] }, /has no captions/);
  assert.throws(() => retriggerTrainingSetFromRequest(randomUUID(), { trigger: "bndwdth", mode: "rename" }), (error) => error.status === 404);
});

test("the set in hand: a choice, else an untrained set worked on since the Run, else the Run's own, else the newest", async () => {
  const { trainingSetInHand } = await import("@/lib/training/train-link");
  const round2 = { setId: "round2", updatedAt: "2026-11-15T15:00:00Z" };
  const old = { setId: "old", updatedAt: "2026-11-13T18:00:00Z" };
  const run = { setId: "old", createdAt: "2026-11-13T18:38:00Z" };
  const none = new Set(["old"]);
  assert.equal(trainingSetInHand({ sets: [round2, old], chosenSetId: null, run, trainedSetIds: none }), "round2", "an untrained set worked on since the Run is the one in hand");
  assert.equal(trainingSetInHand({ sets: [round2, old], chosenSetId: null, run, trainedSetIds: new Set(["old", "round2"]) }), "old", "a newer set that has its own run does not displace this Run's");
  assert.equal(trainingSetInHand({ sets: [round2, old], chosenSetId: "old", run, trainedSetIds: none }), "old", "an explicit choice wins");
  assert.equal(trainingSetInHand({ sets: [{ ...round2, updatedAt: "2026-11-13T10:00:00Z" }, old], chosenSetId: null, run, trainedSetIds: none }), "old", "an older set does not displace the Run's own");
  assert.equal(trainingSetInHand({ sets: [old], chosenSetId: null, run, trainedSetIds: none }), "old");
  assert.equal(trainingSetInHand({ sets: [round2, old], chosenSetId: null, run: null, trainedSetIds: new Set() }), "round2", "with no Run, the newest");
  assert.equal(trainingSetInHand({ sets: [], chosenSetId: null, run, trainedSetIds: none }), null);
});

test("the Change trigger control says what will happen, renames a set nothing trained on, and copies a trained one", async () => {
  const { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } = await import("./component-runtime.mjs");
  const view = (setId, trigger, captions) => ({ setId, name: `Bandwidth · ${trigger}`, subjectKind: "character", subjectId: "s", subjectName: "Bandwidth", trigger, digest: "d".repeat(64),
    counts: { train: captions.length, "held-out": 0, dropped: 0 }, createdAt: "2026-11-15T10:00:00Z", updatedAt: "2026-11-15T10:00:00Z", brief: null,
    items: captions.map((caption, index) => ({ itemId: `i${index}`, position: index + 1, kind: "take-still", source: {}, bytesSha256: String(index).repeat(64), byteLength: 1, extension: "png", caption, role: "train", droppedReason: null, lint: [], why: null, tags: {}, lineage: null, createdAt: "", updatedAt: "" })) });
  const set = view("S", "hband", ["hband at a window.", "hband in the rain.", "A street."]);
  for (const [runsOnSet, mode, label, plan] of [[0, "rename", "Change to “bndwdth”", /changes in place: “hband” becomes the new word in 2 of 3 captions/], [2, "copy", "Copy to a new set with “bndwdth”", /2 training runs have used this set.*new set with the same 3 pictures.*in 2 captions; this set and its runs stay as they are/]]) {
    const requests = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      requests.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
      if (String(url).startsWith("/api/training/trigger-check")) return Response.json({ available: false, reason: "test" });
      return Response.json({ set: view(mode === "copy" ? "S2" : "S", "bndwdth", ["bndwdth at a window.", "bndwdth in the rain.", "A street."]), mode, changedCaptions: 2 });
    };
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/train/change-trigger", "@/components/rnd/lab/train/trigger-check"] });
    try {
      const { ChangeTrigger } = await runtime.load("@/components/rnd/lab/train/change-trigger");
      const changed = [];
      const draw = () => runtime.render(ChangeTrigger, { set, runsOnSet, subjectName: "Bandwidth", onChanged: (next) => changed.push(next.setId) });
      await clickRendered(renderedButton(draw(), "Change trigger…"));
      let tree = draw();
      const [input] = renderedNodes(tree, (node) => node.props?.["aria-label"] === "New trigger");
      input.props.onChange({ target: { value: "bndwdth" } });
      tree = draw();
      const [planLine] = renderedNodes(tree, (node) => node.props?.["data-change-trigger-plan"] !== undefined);
      assert.match(renderedText(planLine).replace(/\s+/g, " "), plan);
      await clickRendered(renderedButton(tree, label));
      await runtime.flushEffects();
      const posts = requests.filter((request) => request.method === "POST");
      assert.deepEqual(posts, [{ url: "/api/training/sets/S/trigger", method: "POST", body: { trigger: "bndwdth", mode } }]);
      assert.deepEqual(changed, [mode === "copy" ? "S2" : "S"]);
    } finally {
      runtime.dispose();
      globalThis.fetch = original;
    }
  }
});
