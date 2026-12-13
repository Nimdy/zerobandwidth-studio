import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { adoptedAudioNavigation } from "./fixtures/audio-navigation-adopted.mjs";
import { readAudioNavigation } from "@/lib/forensics/audio-navigation-read-server";

const moduleName = "@/components/rnd/forensics/audio-navigation-workbench";
const control = (tree, label) => { const nodes = renderedNodes(tree, node => node.props["aria-label"] === label); assert.equal(nodes.length, 1, label); return nodes[0]; };

async function mountReaderView(f, view) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    assert.equal(init.method ?? "GET", "GET", "opening a retained overview never submits an inspection");
    assert.equal(String(url), `/api/forensics/audio-navigation/${view.receipt.id}?caseId=${f.c.id}`);
    return Response.json(view);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [moduleName] });
  try {
    const module = await runtime.load(moduleName);
    const props = { detail: { case: f.c, evidence: [f.evidence], experiments: [f.spec], receipts: [f.receipt], attempts: [f.attempt], acquisitions: [], audit: [] }, evidenceId: f.evidence.id, analyzers: [{ id: "audio-navigation", available: true, reason: null }], refresh: async () => {}, onViewReceipt() {} };
    const draw = () => runtime.render(module.AudioNavigationWorkbench, props);
    return { module, props, calls, draw, async flush() { for (let i = 0; i < 5; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = previous; } };
  } catch (error) { runtime.dispose(); globalThis.fetch = previous; throw error; }
}

test("the actual sealed reader's receipt-bound spectrogram loads in the investigator overview", async () => {
  // Real isolated custody and the public retained-output reader. Constructed
  // PCM/command records are not native execution or physical capture evidence.
  const f = await adoptedAudioNavigation(), view = await readAudioNavigation(f.receipt.id, f.c.id), mounted = await mountReaderView(f, view);
  try {
    const tree = await mounted.flush();
    const images = renderedNodes(tree, node => node.type === "img");
    assert.equal(images.length, 1, "a complete canonical reader result must display its retained spectrogram");
    assert.equal(images[0].props.src, view.spectrogram.url);
    assert.match(images[0].props.src, new RegExp(`&receiptId=${f.receipt.id}$`));
    assert.equal(renderedNodes(tree, node => node.type === "audio").length, 2);
    assert.equal(mounted.calls.length, 1);
  } finally { mounted.dispose(); }
});

test("occupied seconds stage exact native samples while fractional-sample requests cannot run or change the sealed selection", async () => {
  const f = await adoptedAudioNavigation(), view = await readAudioNavigation(f.receipt.id, f.c.id), mounted = await mountReaderView(f, view), seal = JSON.stringify(f.receipt);
  try {
    let tree = await mounted.flush();
    assert.equal(control(tree, "Requested occupied start seconds").props.value, "0.00003125");
    assert.equal(control(tree, "Requested occupied duration seconds").props.value, "0.0001875");
    control(tree, "Requested occupied start seconds").props.onChange({ target: { value: "0.000125" } });
    control(mounted.draw(), "Requested occupied duration seconds").props.onChange({ target: { value: "0.0000625" } });
    tree = mounted.draw();
    assert.equal(control(tree, "Requested start sample").props.value, "1", "seconds remain an unapplied request until explicitly staged");
    assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, true);
    await clickRendered(renderedButton(tree, "Use occupied-seconds request"));
    tree = mounted.draw();
    assert.equal(control(tree, "Requested start sample").props.value, "4");
    assert.equal(control(tree, "Requested audio sample count").props.value, "2");
    assert.match(renderedText(tree), /Requested selection differs from the sealed measurements/);
    assert.equal(control(tree, "Governed selected audio display").props.src, view.selection.url);
    assert.deepEqual(renderedNodes(tree, n => n.props["data-occupied-axis-sample"] !== undefined).map(n => [n.props["data-occupied-axis-sample"], n.props["data-occupied-axis-time"]]), [[0, "0 s"], [2, "0.0000625 s"], [4, "0.000125 s"], [6, "0.0001875 s"], [8, "0.00025 s"]]);
    control(tree, "Requested occupied start seconds").props.onChange({ target: { value: "0.00001" } });
    tree = mounted.draw();
    assert.equal(control(tree, "Requested start sample").props.value, "4", "0.32 samples must not be rounded into a different request");
    assert.equal(renderedButton(tree, "Use occupied-seconds request").props.disabled, true);
    assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, true);
    assert.match(renderedText(tree), /whole native sample|not representable/i);
    assert.equal(control(tree, "Governed selected audio display").props.src, view.selection.url);
    await clickRendered(renderedButton(tree, "Discard occupied-seconds draft"));
    tree = mounted.draw();
    assert.equal(control(tree, "Requested start sample").props.value, "4");
    assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, false);
    control(tree, "Navigation audio stream index").props.onChange({ target: { value: "1" } });
    tree = mounted.draw();
    assert.equal(control(tree, "Requested occupied start seconds").props.disabled, true, "stream zero's native rate cannot establish stream one's sample clock");
    assert.equal(JSON.stringify(f.receipt), seal);
    assert.equal(mounted.calls.length, 1);
  } finally { mounted.dispose(); }
});

test("the canonical PNG URL cannot lose its receipt or substitute a case, original or display artifact", async () => {
  const f = await adoptedAudioNavigation(), view = await readAudioNavigation(f.receipt.id, f.c.id), mounted = await mountReaderView(f, view);
  try {
    for (const mutate of [v => { v.spectrogram.url = v.spectrogram.url.replace(`&receiptId=${f.receipt.id}`, ""); }, v => { v.spectrogram.url = v.spectrogram.url.replace(f.receipt.id, f.c.id); }, v => { v.spectrogram.url = v.spectrogram.url.replace(f.c.id, f.evidence.id); }, v => { v.spectrogram.url = v.spectrogram.url.replace(v.spectrogram.artifact.id, f.evidence.original.id); }, v => { v.spectrogram.artifact.sha256 = "0".repeat(64); }, v => { v.spectrogram.artifact.role = "native-decoded"; }, v => { v.evidence.id = f.c.id; }]) {
      const wrong = structuredClone(view); mutate(wrong);
      assert.throws(() => mounted.module.validateAudioNavigationView(wrong, mounted.props.detail, f.evidence.id, f.receipt.id), /audio|source|receipt/i);
    }
    assert.deepEqual(mounted.calls, []);
  } finally { mounted.dispose(); }
});

test("occupied decimal conversion preserves whole samples and exposes nonterminating boundaries without rounding", async () => {
  const runtime = await componentRuntime({ clientModules: [moduleName] });
  try {
    const { audioNavigationOccupiedSecondsToSamples: samples, audioNavigationSampleSeconds: seconds } = await runtime.load(moduleName);
    assert.equal(samples("240", 32000), 7680000);
    assert.equal(samples("2", 32000), 64000);
    assert.equal(samples("0.00003125", 32000), 1);
    assert.equal(samples("0.01", 44100), 441);
    assert.equal(seconds(1, 32000), "0.00003125");
    assert.equal(seconds(1, 44100), null, "a repeating fraction cannot become an approximate editable request");
    assert.equal(seconds(441, 44100), "0.01");
    for (const value of ["0.00001", "0.000022675736961451", "1e-3", "-0", "Infinity", "9007199254740992"]) assert.throws(() => samples(value, 32000), /whole native sample|decimal|integer range/i);
  } finally { runtime.dispose(); }
});
