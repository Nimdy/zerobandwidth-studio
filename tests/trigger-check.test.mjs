/**
 * THE TRIGGER CHECK (2026-11-15, owner: "we need to figure out the trigger so users do not put triggers that end up
 * splitting anyways ... if I train with hband as the trigger... then it bad right?").
 *
 * The pieces come from LTX's own tokenizer (lib/qa/trigger_tokens.py reads it out of the text-encoder file); on the
 * Spark it splits "hband" into h + band, "hbandwidth" into h + bandwidth, "Bandwidth" into Band + width and
 * "bndwdth" into b + nd + wd + th (qualification/trigger-check-20261115). These tests hold what the app does with
 * those pieces:
 *  - a piece of three letters or more that the vocabulary holds as a word is a warning; a two-letter fragment is
 *    one only when it is a common short word; a one-piece word is "is-a-word";
 *  - candidates for a name are lower-case consonant skeletons, and only clean ones are offered;
 *  - the server asks the tokenizer once per trigger (cached), says "unavailable" when the encoder is missing or the
 *    script fails, and refuses a trigger with spaces;
 *  - the component shows the split, the warning and the clean suggestions, a pick only fills the box, and an
 *    existing set's clean trigger draws nothing.
 * Break-tested on the Spark, each restored: counting two-letter pieces as words fails the "nd" case; dropping the
 * clean-only filter offers candidates with "band" inside (the first version of this test could not see that: its
 * stub never returned a bad candidate); dropping the cache runs the tokenizer twice.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { triggerFinding, triggerCandidates, triggerAdvice } = await import("@/lib/training/trigger-check");
const { checkTrigger, TriggerCheckError } = await import("@/lib/training/trigger-check-server");

const piece = (text, word, start = false) => ({ piece: start ? `▁${text}` : text, text, word });
const tokens = (trigger, mid, start = mid) => ({ trigger, start, mid });
/* As the Spark's tokenizer answered (mid-sentence form; the start form drops the marker). */
const HBAND = tokens("hband", [piece("h", true, true), piece("band", true)]);
const BNDWDTH = tokens("bndwdth", [piece("b", true, true), piece("nd", true), piece("wd", false), piece("th", true)]);
const BANDWIDTH = tokens("Bandwidth", [piece("Band", true, true), piece("width", true)]);
const BOB = tokens("bob", [piece("bob", true, true)]);
const MYLO = tokens("mylo", [piece("my", true, true), piece("lo", true)]);

test("a piece that is a word is flagged, a fragment is not, and a one-piece word is a word", () => {
  assert.deepEqual({ ...triggerFinding(HBAND) }, { trigger: "hband", verdict: "word-inside", words: ["band"], split: "h · band" });
  assert.equal(triggerFinding(BNDWDTH).verdict, "clean", "b, nd, wd and th carry nothing: two-letter fragments are not flagged");
  assert.deepEqual(triggerFinding(BANDWIDTH).words, ["Band", "width"]);
  assert.equal(triggerFinding(BOB).verdict, "is-a-word");
  assert.deepEqual(triggerFinding(MYLO).words, ["my"], "a common two-letter word is flagged; \"lo\" is not on the list");
  assert.match(triggerAdvice(triggerFinding(HBAND)), /“band” is a word LTX knows/);
  assert.match(triggerAdvice(triggerFinding(BNDWDTH)), /No real word inside/);
});

test("candidates for a name are lower-case consonant skeletons of four to seven letters", () => {
  let seed = 7;
  const roll = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const list = triggerCandidates("Bandwidth", roll);
  assert.equal(list[0], "bndwdth", "the name's skeleton comes first");
  assert.ok(list.length >= 6);
  for (const candidate of list) assert.match(candidate, /^[a-z]{4,7}$/);
  assert.ok(triggerCandidates("Zo", roll).every((candidate) => candidate.length >= 4), "a short name is padded, never offered at two letters");
});

function modelsDir() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-trigger-check-"));
  mkdirSync(path.join(dir, "text_encoders"));
  writeFileSync(path.join(dir, "text_encoders", "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors"), "not read by the stub");
  return dir;
}

test("the server asks the tokenizer once per trigger, offers only clean candidates, and says when it cannot read", async () => {
  const dir = modelsDir();
  const calls = [];
  const answers = { hband: HBAND, bndwdth: BNDWDTH };
  const run = async (args) => {
    calls.push(args.slice(2));
    /* Every candidate but bndwdth comes back with a word inside, so only bndwdth may be offered. */
    const results = args.slice(2).map((trigger) => answers[trigger] ?? tokens(trigger, [piece(trigger.slice(0, 2), false, true), piece("band", true)]));
    return { stdout: `loading chatter\n${JSON.stringify({ ok: true, encoder: { file: "x", vocab: 1 }, results })}\n` };
  };
  const first = await checkTrigger({ trigger: "hband", suggestFor: "Bandwidth" }, { modelsDir: dir, run });
  assert.equal(first.available, true);
  assert.equal(first.finding.verdict, "word-inside");
  assert.equal(first.encoder, "gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors");
  assert.deepEqual(first.suggestions.map((suggestion) => [suggestion.trigger, suggestion.verdict]), [["bndwdth", "clean"]], "only clean candidates are offered");
  assert.equal(calls.length, 1, "the trigger and its candidates go in one call");
  await checkTrigger({ trigger: "hband" }, { modelsDir: dir, run });
  assert.equal(calls.length, 1, "a trigger already read is not read again");

  const empty = mkdtempSync(path.join(os.tmpdir(), "zb-trigger-none-"));
  assert.deepEqual(await checkTrigger({ trigger: "zqxw" }, { modelsDir: empty, run }), { available: false, reason: "LTX's text encoder is not on this machine, so the split cannot be read." });
  const failed = await checkTrigger({ trigger: "qqzzx" }, { modelsDir: dir, run: async () => { throw new Error("no tokenizers module\nTraceback"); } });
  assert.deepEqual(failed, { available: false, reason: "The tokenizer could not be read: no tokenizers module" });
  await assert.rejects(checkTrigger({ trigger: "h band" }, { modelsDir: dir, run }), TriggerCheckError);
  await assert.rejects(checkTrigger({ trigger: "" }, { modelsDir: dir, run }), TriggerCheckError);
});

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });
function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { requests.push({ url: String(url), method: init.method ?? "GET" }); return handler(String(url)); };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("the component shows the split and the warning, offers clean triggers, and a pick only fills the box", async () => {
  const answer = { available: true, encoder: "gemma4.safetensors", tokens: HBAND, finding: triggerFinding(HBAND), suggestions: [triggerFinding(BNDWDTH)] };
  const requests = intercept(() => Response.json(answer));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/train/trigger-check"] });
  try {
    const { TriggerCheck } = await runtime.load("@/components/rnd/lab/train/trigger-check");
    const picked = [];
    const draw = () => runtime.render(TriggerCheck, { trigger: "hband", subjectName: "Bandwidth", onPick: (value) => picked.push(value) });
    draw(); await runtime.flushEffects(); await pause(520); await runtime.flushEffects();
    const tree = draw();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/api/training/trigger-check?trigger=hband&suggestFor=Bandwidth");
    const [box] = renderedNodes(tree, (node) => node.props?.["data-trigger-check"] === "word-inside");
    assert.ok(box, "the warning is drawn");
    assert.match(renderedText(box).replace(/\s+/g, " "), /LTX reads “hband” as h band/);
    const [chip] = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "bndwdth");
    await clickRendered(chip);
    assert.deepEqual(picked, ["bndwdth"]);
    assert.ok(requests.every((request) => request.method === "GET"), "nothing is written");
  } finally {
    runtime.dispose();
  }
});

test("an existing set's line is drawn only when its trigger hides a word", async () => {
  for (const [entry, drawn] of [[HBAND, true], [BNDWDTH, false]]) {
    intercept(() => Response.json({ available: true, encoder: "g", tokens: entry, finding: triggerFinding(entry), suggestions: [] }));
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/train/trigger-check"] });
    try {
      const { TriggerCheck } = await runtime.load("@/components/rnd/lab/train/trigger-check");
      const draw = () => runtime.render(TriggerCheck, { trigger: entry.trigger, compact: true });
      draw(); await runtime.flushEffects(); await pause(30); await runtime.flushEffects();
      const tree = draw();
      assert.equal(renderedNodes(tree, (node) => node.props?.["data-trigger-check"] !== undefined).length, drawn ? 1 : 0, entry.trigger);
      assert.equal(renderedNodes(tree, (node) => node.type === "button").length, 0, "an existing set's trigger offers no picks");
    } finally {
      runtime.dispose();
      restoreFetch?.(); restoreFetch = null;
    }
  }
});
