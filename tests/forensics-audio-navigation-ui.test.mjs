import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { AUDIO_NAVIGATION_LIMITS, AUDIO_NAVIGATION_DECODER, AUDIO_NAVIGATION_SPECTROGRAM, AUDIO_NAVIGATION_RECIPE, AUDIO_NAVIGATION_INFERENCES } from "@/lib/forensics/audio-navigation-types";

const moduleName = "@/components/rnd/forensics/audio-navigation-workbench";
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const evidence = { id: id(1), caseId: id(3), originalFilename: "controlled-five-minute.wav", declaredMime: "audio/wav", receivedAt: "2026-10-28T00:00:00.000Z", original: { id: id(2), role: "encoded-original", storage: "originals", objectKey: "a".repeat(64), sha256: "a".repeat(64), byteLength: 57600044 } };
const detail = () => ({ case: { id: id(3), title: "Synthetic audio UI control", status: "open" }, evidence: [structuredClone(evidence)], receipts: [], experiments: [], attempts: [], acquisitions: [], audit: [] });
const control = (tree, label) => { const found = renderedNodes(tree, node => node.props["aria-label"] === label); assert.equal(found.length, 1, label); return found[0]; };
const hash = c => c.repeat(64);
const q = (n, d = 1) => { let a = BigInt(n), b = BigInt(d), x = a < 0n ? -a : a, y = b; while (y) [x, y] = [y, x % y]; return { numerator: String(a / x), denominator: String(b / x) }; };
const record = (basename, char, byteLength) => ({ basename, sha256: hash(char), byteLength });
const stats = (channelIndex, sampleCount) => { const v = channelIndex ? -2000 : 1000; return { channelIndex, sampleCount, minQ: String(v), maxQ: String(v), sumQ: String(v * sampleCount), sumSquaresQ: String(v * v * sampleCount), zeroCount: 0, scaleDenominator: "32768", peakExact: q(Math.abs(v), 32768), meanSquareExact: q(v * v, 32768 ** 2), rmsApprox: Math.abs(v) / 32768 }; };
/** Coherent numerical JSON for rendering controls only. No encoded source,
 * decoder execution, native receipt validity or browser playback is claimed. */
function navigationView() {
  const source = { ...structuredClone(evidence), original: { ...evidence.original, byteLength: 76 } };
  const wave = (basename, char, n) => ({ ...record(basename, char, 68 + n * 4), container: "RIFF/WAVE", formatTag: 65534, subFormat: "PCM_INTEGER", sampleRate: 32000, channelCount: 2, scalarBits: 16, validBits: 16, channelMask: 3, blockAlign: 4, byteRate: 128000, dataOffset: 68, dataByteLength: n * 4, sampleFrames: n, dataSha256: hash(char === "b" ? "6" : "7"), timing: "concatenated-decoder-output-samples;timestamp-gaps-not-filled", chunks: [{ id: "fmt ", offset: 12, dataOffset: 20, byteLength: 40, paddedByteLength: 40 }, { id: "data", offset: 60, dataOffset: 68, byteLength: n * 4, paddedByteLength: n * 4 }] });
  const whole = wave("audio-navigation.wav", "b", 8), selection = wave("audio-selected.wav", "c", 6);
  const frameIndex = { schema: "forensic-audio-navigation-frame-index/v1", method: "audio-navigation/v1", sourceSha256: source.original.sha256, waveSha256: whole.sha256, frameCount: 2, sampleFrames: 8, sampleRate: 32000, channelCount: 2, nativeSampleFormat: "s16", packedSampleFormat: "s16", channelLayout: "stereo", probeTimeBase: q(1, 32000), sourceFilterTimeBase: q(1, 32000), packedFilterTimeBase: null,
    frames: [0, 1].map(i => ({ frameOrdinal: i, probeFrameOrdinal: i, firstSampleOrdinal: i * 4, sampleCount: 4, rawPts: String(i * 4), bestEffortTimestamp: String(i * 4), packetDts: String(i * 4), sourceFilterRawPts: String(i * 4), packedFilterRawPts: String(i * 4), nativeChecksum: "00000000", nativePlaneChecksums: ["00000000"], packedChecksum: "00000000", packedPlaneChecksums: ["00000000"], payloadSha256: hash(i ? "7" : "6"), waveByteOffset: 68 + i * 16, waveByteLength: 16 })) };
  const envelope = { schema: "forensic-audio-navigation-envelope/v1", method: "audio-navigation/v1", sourceSha256: source.original.sha256, waveSha256: whole.sha256, sampleFrames: 8, sampleRate: 32000, channelCount: 2, scalarBits: 16, scaleDenominator: "32768", binCount: 8, bins: Array.from({ length: 8 }, (_, i) => ({ binIndex: i, startSample: i, endSampleExclusive: i + 1, sampleCount: 1, channels: [stats(0, 1), stats(1, 1)] })) };
  const policy = { version: "audio-navigation/v1", streamIndex: 0, startSample: 1, sampleCount: 6 };
  const report = { schema: "forensic-audio-navigation/v1", method: "audio-navigation/v1", methodSourceSha256: hash("2"), input: { evidenceId: source.id, sha256: source.original.sha256, byteLength: source.original.byteLength }, policy,
    decoder: { ...AUDIO_NAVIGATION_DECODER }, declarations: { containerFormat: "wav", codecName: "pcm_s16le", sampleFormat: "s16", sampleRate: "32000", channels: 2, channelLayout: "stereo", bitsPerSample: 16, bitsPerRawSample: "16", timeBase: "1/32000", startPts: "0", durationTs: "8", nbFrames: null, interpretation: "retained-declarations;not-independent-capture-verification" },
    native: { sourcePcmCodec: "pcm_s16le", sourceBitsPerSample: 16, nativeSampleFormat: "s16", storedSampleFormat: "s16le", scalarBits: 16, scaleDenominator: "32768", sampleRate: 32000, channelCount: 2, channelLayout: "stereo", channelOrder: "native-decoder-order", byteOrder: "little-endian" },
    coverage: { decodedSampleFrames: 8, decodedAVFrames: 2, occupiedDurationSeconds: q(8, 32000), actualStartSample: 1, actualSampleCount: 6, sourceEndOfStream: "OBSERVED_TOOL_COMPLETION", selectionComplete: true, outsideSelection: "overview-only;not-selected-inspection" },
    timing: { sampleOrder: "continuous-decoder-output-from-source-start", sourceProbeOrigin: q(0), sourceFilterOrigin: q(0), intervalCounts: { probe: { AGREES: 1, GAP: 0, OVERLAP: 0, UNKNOWN: 0 }, sourceFilter: { AGREES: 1, GAP: 0, OVERLAP: 0, UNKNOWN: 0 } }, selected: { probeStart: q(1, 32000), probeEndExclusive: q(7, 32000), filterStart: q(1, 32000), filterEndExclusive: q(7, 32000), occupiedStartSeconds: q(1, 32000), occupiedDurationSeconds: q(6, 32000), captureTime: "UNKNOWN" }, playback: "occupied-sample-time;timestamp-gaps-not-filled" },
    selectionMap: [{ sourceFrameOrdinal: 0, firstSelectedSampleOrdinal: 1, offsetInSourceFrame: 1, sampleCount: 3, waveByteOffset: 72, selectedByteOffset: 0, byteLength: 12 }, { sourceFrameOrdinal: 1, firstSelectedSampleOrdinal: 4, offsetInSourceFrame: 0, sampleCount: 3, waveByteOffset: 84, selectedByteOffset: 12, byteLength: 12 }], selectedChannels: [stats(0, 6), stats(1, 6)], wholeChannels: [stats(0, 8), stats(1, 8)],
    artifacts: { wave: whole, selectedWave: selection, frameIndex: record("audio-frame-index.json", "e", 2000), envelope: record("audio-envelope.json", "d", 3000), spectrogram: { ...record("audio-spectrogram.png", "f", 512), width: 1280, height: 512, bitDepth: 8, colorType: 2, displayOnly: true, recipe: structuredClone(AUDIO_NAVIGATION_SPECTROGRAM) } }, retained: { probe: record("command-01.stdout", "8", 100), decoderLog: record("command-02.stderr", "9", 100) }, commandRecipe: structuredClone(AUDIO_NAVIGATION_RECIPE), inferences: { ...AUDIO_NAVIGATION_INFERENCES }, limits: { ...AUDIO_NAVIGATION_LIMITS }, limitations: ["Synthetic UI JSON, not native execution or acquisition evidence."] };
  const artifact = (n, rec, role) => ({ id: id(n), sha256: rec.sha256, objectKey: rec.sha256, byteLength: rec.byteLength, storage: "derived", role });
  const reportArtifact = artifact(7, record("audio-navigation-report.json", "1", 5000), "analysis-report");
  const wholeArtifact = artifact(8, whole, "native-decoded"), selectedArtifact = artifact(9, selection, "display-proxy"), spectrumArtifact = artifact(10, report.artifacts.spectrogram, "display-proxy");
  const analyzer = { id: "audio-navigation", version: "1", implementationSha256: hash("3"), environmentSha256: hash("4") };
  const specification = { id: id(4), schema: "forensic-experiment/v1", caseId: source.caseId, analyzer, inputs: [{ evidenceId: source.id, artifact: source.original, role: "source", ordinal: 0 }], parameters: { ...policy }, specSha256: hash("5"), parametersSha256: hash("6"), resources: { gpu: false, ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120 } };
  const receipt = { schema: "forensic-receipt/v1", id: id(5), caseId: source.caseId, experimentId: specification.id, attemptId: id(6), analyzer, specSha256: specification.specSha256, inputs: [source.original], outputs: [reportArtifact, wholeArtifact, selectedArtifact, spectrumArtifact, artifact(11, report.artifacts.envelope, "analysis-report"), artifact(12, report.artifacts.frameIndex, "analysis-report")], completion: "complete", receiptSha256: hash("7"), sealedAt: "2026-10-28T01:00:00.000Z", findings: [], limitations: [] };
  const media = a => ({ artifact: a, url: `/api/forensics/artifacts/${a.id}?caseId=${source.caseId}&display=audio-navigation&receiptId=${receipt.id}` });
  return { schema: "forensic-audio-navigation-view/v1", evidence: source, specification, receipt, report, reportArtifact: { ...reportArtifact, url: `/api/forensics/artifacts/${reportArtifact.id}?caseId=${source.caseId}` }, frameIndex, envelope, whole: media(wholeArtifact), selection: media(selectedArtifact), spectrogram: { artifact: spectrumArtifact, url: `/api/forensics/artifacts/${spectrumArtifact.id}?caseId=${source.caseId}&display=png&receiptId=${receipt.id}` } };
}
const detailFor = view => ({ ...detail(), evidence: [view.evidence], experiments: [view.specification], receipts: [view.receipt] });
async function mounted(props, responder) {
  const previous = globalThis.fetch, calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); assert.ok(!init.method || init.method === "GET", `No implicit mutation ${url}`); return responder(String(url), init); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [moduleName] });
  try { const module = await runtime.load(moduleName), draw = () => runtime.render(module.AudioNavigationWorkbench, props); return { props, module, calls, draw, async flush() { for (let i = 0; i < 5; i++) { draw(); await runtime.flushEffects(); } return draw(); }, dispose() { runtime.dispose(); globalThis.fetch = previous; } }; }
  catch (e) { runtime.dispose(); globalThis.fetch = previous; throw e; }
}
const propsFor = view => ({ detail: detailFor(view), evidenceId: view.evidence.id, analyzers: [{ id: "audio-navigation", available: true, reason: null }], refresh: async () => {}, onViewReceipt() {} });

test("an old native service cannot admit audio navigation, and changing a requested later window creates no job", async () => {
  const previous = globalThis.fetch, calls = [], admitted = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); throw Error("No recorded receipt exists; navigation must not make any request."); };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [moduleName] });
  try {
    const { AudioNavigationWorkbench } = await runtime.load(moduleName);
    const props = { detail: detail(), evidenceId: evidence.id, analyzers: [{ id: "audio-inspection", available: true, reason: null }], refresh: async () => {}, onViewReceipt() {}, onRunInspection: async (...args) => { admitted.push(args); } };
    const draw = () => runtime.render(AudioNavigationWorkbench, props);
    let tree = draw(); await runtime.flushEffects(); tree = draw();
    assert.match(renderedText(tree), /does not advertise audio-navigation\/v1/);
    assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, true);
    control(tree, "Requested start sample").props.onChange({ target: { value: "2880000" } });
    control(draw(), "Requested audio sample count").props.onChange({ target: { value: "32000" } });
    tree = draw(); await runtime.flushEffects(); tree = draw();
    assert.equal(control(tree, "Requested start sample").props.value, "2880000");
    assert.equal(control(tree, "Requested audio sample count").props.value, "32000");
    assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, true);
    assert.match(renderedText(tree), /60-second|60 seconds/);
    assert.deepEqual(admitted, []); assert.deepEqual(calls, []);
  } finally { runtime.dispose(); globalThis.fetch = previous; }
});

test("only the explicit preparation action admits the exact later native sample window once", async () => {
  const admitted = []; let release;
  const props = { detail: detail(), evidenceId: evidence.id, analyzers: [{ id: "audio-navigation", available: true, reason: null }], refresh: async () => {}, onViewReceipt() {}, onRunInspection: (name, parameters) => { admitted.push({ name, parameters }); return new Promise(resolve => { release = resolve; }); } };
  const p = await mounted(props, () => { throw Error("No recorded receipt exists"); });
  try { let tree = await p.flush(); control(tree, "Requested start sample").props.onChange({ target: { value: "7680000" } }); control(p.draw(), "Requested audio sample count").props.onChange({ target: { value: "64000" } }); tree = p.draw(); assert.deepEqual(admitted, []); assert.equal(renderedButton(tree, "Prepare audio overview & inspect selection").props.disabled, false);
    const button = renderedButton(tree, "Prepare audio overview & inspect selection"); button.props.onClick(); button.props.onClick(); assert.deepEqual(admitted, [{ name: "audio-navigation", parameters: { version: "audio-navigation/v1", streamIndex: 0, startSample: 7680000, sampleCount: 64000 } }]); release(); await p.flush(); assert.deepEqual(p.calls, []);
  } finally { p.dispose(); }
});

test("recorded whole playback, native selected loop, channel envelope and zoom remain source-bound and submit nothing", async () => {
  const view = navigationView(), p = await mounted(propsFor(view), () => Response.json(view));
  try { let tree = await p.flush(); const whole = control(tree, "Governed whole-recording audio display"), selected = control(tree, "Governed selected audio display"); assert.equal(whole.props.src, view.whole.url); assert.equal(selected.props.src, view.selection.url); assert.equal(whole.props.preload, "none"); assert.equal(selected.props.loop, false);
    assert.equal(control(tree, "Requested start sample").props.value, "1"); assert.equal(control(tree, "Requested audio sample count").props.value, "6"); assert.match(renderedText(tree), /outside.*overview only/i); assert.equal(renderedNodes(tree, n => n.props["data-native-bin"] !== undefined).length, 8);
    control(tree, "Loop recorded selection").props.onChange({ target: { checked: true } }); tree = p.draw(); assert.equal(control(tree, "Governed selected audio display").props.loop, true);
    control(tree, "Inspect navigation channel").props.onChange({ target: { value: "1" } }); tree = p.draw(); assert.match(renderedText(tree), /Channel 1/); assert.equal(control(tree, "Governed whole-recording audio display").props.src, view.whole.url, "channel selection never silently remaps playback");
    control(tree, "Requested start sample").props.onChange({ target: { value: "4" } }); control(p.draw(), "Requested audio sample count").props.onChange({ target: { value: "2" } }); tree = p.draw(); assert.match(renderedText(tree), /Requested selection differs from the sealed measurements/); assert.equal(control(tree, "Governed selected audio display").props.src, view.selection.url, "draft edits never relabel or replace recorded selected PCM");
    await clickRendered(renderedButton(tree, "Zoom to requested selection")); tree = p.draw(); assert.equal(renderedNodes(tree, n => n.props["data-native-bin"] !== undefined).length, 2); assert.match(renderedText(tree), /does not invent finer measurements/);
    const svg = control(tree, "Recorded channel amplitude envelope; drag to request samples"); const dom = { getScreenCTM: () => ({ inverse: () => ({}) }), createSVGPoint() { const p = { x: 0, y: 0, matrixTransform() { return { x: p.x, y: p.y }; } }; return p; }, setPointerCapture() {} };
    svg.props.onPointerDown({ clientX: 514, clientY: 90, pointerId: 1, currentTarget: dom }); svg.props.onPointerUp(); tree = p.draw(); assert.equal(control(tree, "Requested start sample").props.value, "5");
    whole.props.onTimeUpdate({ currentTarget: { currentTime: 99 } }); tree = p.draw(); assert.equal(control(tree, "Requested start sample").props.value, "5", "browser time cannot silently choose a native sample"); assert.equal(p.calls.length, 1); assert.ok(p.calls.every(c => !c.init.method));
  } finally { p.dispose(); }
});

test("new-method media guards reject generic native/original playback, wrong receipt/case and substituted artifacts", async () => {
  const view = navigationView(), p = await mounted(propsFor(view), () => Response.json(view));
  try { const guard = p.module.audioNavigationMediaUrl; assert.equal(guard(view, "whole"), view.whole.url); assert.equal(guard(view, "selection"), view.selection.url); assert.equal(guard(view, "spectrogram"), view.spectrogram.url);
    for (const mutate of [v => { v.receipt.analyzer.id = "native-frames"; }, v => { v.whole.artifact.role = "encoded-original"; }, v => { v.whole.artifact.storage = "originals"; }, v => { v.whole.url = v.whole.url.replace(v.receipt.id, id(99)); }, v => { v.whole.url = v.whole.url.replace(v.evidence.caseId, id(98)); }, v => { v.whole.artifact.sha256 = hash("9"); }, v => { v.receipt.outputs = []; }, v => { v.whole.url = "https://example.invalid/source.wav"; }]) { const wrong = structuredClone(view); mutate(wrong); assert.equal(guard(wrong, "whole"), null); }
    for (const mutate of [v => { v.selection.artifact.role = "native-decoded"; }, v => { v.selection.artifact.sha256 = hash("9"); }]) { const wrong = structuredClone(view); mutate(wrong); assert.equal(guard(wrong, "selection"), null); }
  } finally { p.dispose(); }
});

test("substituted source, window or envelope refuses playback before any media is shown", async () => {
  for (const mutate of [v => { v.report.input.sha256 = hash("9"); }, v => { v.report.policy.startSample = 2; }, v => { v.envelope.waveSha256 = hash("9"); }, v => { v.frameIndex.sourceSha256 = hash("9"); }, v => { v.receipt.caseId = id(99); }]) {
    const view = navigationView(), wrong = structuredClone(view); mutate(wrong); const p = await mounted(propsFor(view), () => Response.json(wrong));
    try { const tree = await p.flush(); assert.equal(renderedNodes(tree, n => n.type === "audio" || n.type === "img").length, 0); assert.ok(renderedNodes(tree, n => n.props.role === "alert").length); assert.ok(p.calls.every(c => !c.init.method)); } finally { p.dispose(); }
  }
});

test("pending requests survive recorded-receipt navigation and cannot repaint a switched source", async () => {
  const view = navigationView(), later = structuredClone(view); later.receipt.id = id(51); later.specification.id = id(52); later.receipt.experimentId = later.specification.id; later.receipt.sealedAt = "2026-10-28T00:00:00.000Z"; for (const part of [later.whole, later.selection, later.spectrogram]) part.url = part.url.replace(view.receipt.id, later.receipt.id);
  const props = propsFor(view); props.detail.receipts.push(later.receipt); props.detail.experiments.push(later.specification);
  const p = await mounted(props, url => Response.json(url.includes(later.receipt.id) ? later : view));
  try { let tree = await p.flush(); control(tree, "Requested start sample").props.onChange({ target: { value: "4" } }); control(p.draw(), "Requested audio sample count").props.onChange({ target: { value: "2" } }); props.selectedReceiptId = later.receipt.id; tree = await p.flush(); assert.equal(control(tree, "Recorded audio navigation").props.value, later.receipt.id); assert.equal(control(tree, "Requested start sample").props.value, "4"); assert.equal(control(tree, "Requested audio sample count").props.value, "2");
    const different = { ...view.evidence, id: id(91), originalFilename: "different.wav", original: { ...view.evidence.original, id: id(92), sha256: hash("9") } }; props.detail = { ...props.detail, evidence: [...props.detail.evidence, different] }; props.evidenceId = different.id; tree = await p.flush(); assert.equal(renderedNodes(tree, n => n.type === "audio" || n.type === "img").length, 0); assert.ok(p.calls.every(c => !c.init.method));
  } finally { p.dispose(); }
});

test("registered WAVE navigation preserves legacy F10.1 guidance for unavailable methods and non-WAVE recordings", async () => {
  const toolsName = "@/components/rnd/forensics/analyst-tools", runtime = await componentRuntime({ clientModules: [toolsName] });
  try { const { analystTools, recommendedToolId } = await runtime.load(toolsName), registered = [{ id: "audio-navigation", available: true, reason: null, resources: { gpu: false }, capabilities: { maxInputBytes: 134217728 } }, { id: "audio-inspection", available: true, reason: null, resources: { gpu: false }, capabilities: { maxInputBytes: 134217728 } }, { id: "container", available: true, reason: null, resources: { gpu: false } }];
    assert.equal(recommendedToolId(evidence, analystTools(registered), registered, detail()), "audio-navigation");
    const oldNative = registered.map(a => a.id === "audio-navigation" ? { ...a, available: false, reason: "Method unavailable" } : a);
    assert.equal(recommendedToolId(evidence, analystTools(oldNative), oldNative, detail()), "audio-inspection");
    assert.equal(recommendedToolId({ ...evidence, originalFilename: "recording.mp3", declaredMime: "audio/mpeg" }, analystTools(registered), registered, detail()), "audio-inspection");
    assert.equal(recommendedToolId({ ...evidence, originalFilename: "conflicting.wav", declaredMime: "audio/mpeg" }, analystTools(registered), registered, detail()), "audio-inspection", "a meaningful conflicting MIME must not become a WAVE claim");
  } finally { runtime.dispose(); }
});
