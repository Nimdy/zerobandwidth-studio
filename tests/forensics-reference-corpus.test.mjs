import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PIXEL_DOMAIN_LIMITS } from "@/lib/forensics/pixel-types";
import { c2paReaderOpens } from "@/lib/forensics/source-eligibility";
import { parseForensicAnalyzerParameters } from "@/lib/forensics/analyzer-registry";

// The committed reference-corpus manifest is generated on the DGX by scripts/forensics-corpus/corpus.py from
// sources.json and derived.json. The media stay on the DGX; these checks hold the record itself honest:
// identities, licensing, parentage, the absence of verdict labels, and expectations that still agree with the
// application's own admission rules rather than with a copy of them.
const read = name => JSON.parse(readFileSync(new URL(`../docs/forensics/reference-corpus/${name}`, import.meta.url), "utf8"));
const manifest = read("manifest.json"), sources = read("sources.json"), derived = read("derived.json"), plan = read("instrument-plan.json");
const entries = new Map(manifest.entries.map(e => [e.id, e]));
const declared = new Map([...sources.originals, ...derived.derived].map(e => [e.id, e]));
const REFUSALS = ["pixel-limit", "pixel-minimum", "source-not-jpeg", "c2pa-format-unsupported", "byte-bound"];

test("every manifest entry has one unique id, an exact SHA-256 and a byte length", () => {
  assert.equal(manifest.schema, "forensics-reference-corpus-manifest/v1");
  assert.equal(entries.size, manifest.entries.length);
  assert.deepEqual(manifest.counts, { originals: sources.originals.length, derived: derived.derived.length });
  assert.equal(manifest.totalBytes, manifest.entries.reduce((sum, e) => sum + e.byteLength, 0));
  for (const e of manifest.entries) {
    assert.match(e.sha256, /^[0-9a-f]{64}$/, e.id);
    assert.ok(Number.isSafeInteger(e.byteLength) && e.byteLength > 0, e.id);
    assert.match(e.file, new RegExp(`^${e.role === "original" ? "originals" : "derived"}/${e.id}\\.[a-z0-9]+$`), e.id);
  }
  assert.equal(new Set(manifest.entries.map(e => e.sha256)).size, manifest.entries.length, "two entries share bytes");
});

test("the manifest is generated from the current declarations, with nothing missing, extra or stale", () => {
  assert.deepEqual([...entries.keys()].sort(), [...declared.keys()].sort());
  for (const [id, d] of declared) {
    const e = entries.get(id);
    assert.equal(e.purpose, d.purpose, id); assert.equal(e.kind, d.kind, id);
    if (e.role === "derived") { assert.equal(e.parent, d.parent, id); assert.deepEqual(e.construction, d.construction, id); }
  }
});

test("originals carry their pinned source, licence and attribution; rejected sources say why", () => {
  for (const e of manifest.entries.filter(e => e.role === "original")) {
    const source = manifest.sources[e.source];
    assert.ok(source, `${e.id} names no recorded source`);
    // A source serving files under different licences states each file's own licence.
    assert.equal(e.license, declared.get(e.id).license ?? source.license, e.id); assert.equal(e.attribution, source.attribution, e.id);
    assert.ok(e.license && e.attribution, e.id);
    assert.doesNotMatch(e.license, / and /, `${e.id} carries a combined licence instead of its own`);
    assert.match(e.url, /^https:\/\//, e.id);
    if (e.url.startsWith("https://raw.githubusercontent.com/")) assert.ok(e.url.includes(`/${source.revision}/`), `${e.id} is not pinned to its revision`);
  }
  for (const rejected of manifest.rejectedSources) {
    assert.ok(rejected.source && rejected.reason && ["rejected", "deferred", "not used"].includes(rejected.decision), JSON.stringify(rejected));
  }
});

test("each derived control names an original parent by exact bytes and inherits its licence", () => {
  for (const e of manifest.entries.filter(e => e.role === "derived")) {
    const parent = entries.get(e.parent);
    assert.equal(parent?.role, "original", e.id);
    assert.equal(e.parentSha256, parent.sha256, e.id);
    assert.equal(e.license, parent.license, e.id);
    assert.ok(e.attribution.startsWith(parent.attribution), e.id);
    assert.ok(e.command.length > 0 && e.construction.length > 0, e.id);
    assert.notEqual(e.sha256, parent.sha256, `${e.id} is byte-identical to its parent`);
  }
});

test("expectations are admission outcomes only, never authenticity or detector verdicts", () => {
  const allowed = new Set(["eligible", "eligible-not-applicable", ...REFUSALS.map(code => `refused:${code}`)]);
  for (const e of manifest.entries) {
    for (const [instrument, value] of Object.entries(e.expect)) assert.ok(allowed.has(value), `${e.id} ${instrument}: ${value}`);
    const described = [e.purpose, ...(e.construction ?? []), ...Object.values(e.documented ?? {})].join(" ");
    assert.doesNotMatch(described, /\b(authentic|inauthentic|fake|genuine|tamper\w*|forge\w*|forged|manipulated|deepfake|ai-generated|synthetic image|verdict|ground truth)\b/i, e.id);
    for (const key of Object.keys(e)) assert.doesNotMatch(key, /authentic|verdict|label|truth|qualified/i, e.id);
  }
});

test("resolved Pixel Structure expectations agree with the application's own limits", () => {
  const resolved = sources.originals.concat(derived.derived).filter(d => d.expect["pixel-domain"] === "by-dimensions");
  assert.ok(resolved.length >= 8);
  for (const d of resolved) {
    const e = entries.get(d.id), video = e.probe.streams.find(s => s.codec_type === "video" && s.width);
    assert.ok(video, `${d.id} has no probed dimensions`);
    const { width: w, height: h } = video, L = PIXEL_DOMAIN_LIMITS;
    const expected = w * h > L.maxPixels || w > L.maxDimension || h > L.maxDimension ? "refused:pixel-limit"
      : w < L.minDimension || h < L.minDimension ? "refused:pixel-minimum" : "eligible";
    assert.equal(e.expect["pixel-domain"], expected, `${d.id} ${w}x${h}`);
  }
  const outcomes = new Set(resolved.map(d => entries.get(d.id).expect["pixel-domain"]));
  assert.deepEqual([...outcomes].sort(), ["eligible", "refused:pixel-limit", "refused:pixel-minimum"], "the corpus no longer spans the boundary");
});

test("resolved C2PA expectations for ISO media agree with the reader's own brand rule", () => {
  const resolved = sources.originals.concat(derived.derived).filter(d => d.expect.c2pa === "by-mp4-brand");
  assert.ok(resolved.length >= 4);
  for (const d of resolved) {
    const e = entries.get(d.id);
    const head = new Uint8Array(16);
    if (e.mp4Brand !== null) { head.set([0, 0, 0, 16]); head.set([..."ftyp", ...e.mp4Brand].map(c => c.charCodeAt(0)), 4); }
    assert.equal(e.expect.c2pa, c2paReaderOpens(head) ? "eligible" : "refused:c2pa-format-unsupported", `${d.id} brand ${JSON.stringify(e.mp4Brand)}`);
  }
});

test("the instrument plan names real corpus entries and runs Cockpit's own default parameters unless a run states its window", () => {
  for (const [analyzer, value] of Object.entries(plan.defaults)) assert.deepEqual(value, parseForensicAnalyzerParameters(analyzer, undefined), `${analyzer} defaults drifted from analyzer-registry.ts`);
  for (const run of plan.runs) {
    assert.ok(entries.has(run.entry), `unknown corpus entry ${run.entry}`);
    assert.ok(plan.defaults[run.analyzer], `no defaults for ${run.analyzer}`);
    assert.ok(run.question.length > 10 && !/authentic|manipulat|tamper|fake|genuine/i.test(run.question), run.question);
    if (run.parameters) assert.match(run.question, /window|ordinal/i, "a non-default window says so in its question");
  }
});
