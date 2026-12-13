import test from "node:test";
import assert from "node:assert/strict";

const RUN = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const source = filename => ({ filename, subfolder: "characters", type: "output" });
async function fixture() {
  const api = await import("@/lib/projects/ltx-msr-input-contract");
  const subjects = ["msrReference1", "msrReference2"].map((slot, index) => ({
    slot, characterId: `character-${index + 1}`, source: source(index ? "second.webp" : "first.PNG"),
    frozen: api.ltxMsrFrozenRef(RUN, slot, source(index ? "second.webp" : "first.PNG")),
    identity: { sha256: (index ? "b" : "a").repeat(64), byteLength: 100 + index },
  }));
  return { api, value: { version: 1, subjects } };
}

test("MSR input contract binds both ordered subjects to this Run's frozen input files", async () => {
  const { api, value } = await fixture();
  assert.equal(value.subjects[0].frozen.filename, `ltx_msr_${RUN}_1.png`);
  assert.equal(api.ltxMsrFrozenInputName(RUN, "msrReference2", source("no-extension")), `ltx_msr_${RUN}_2.png`);
  const parsed = api.parseLtxMsrInputs(value, RUN);
  assert.deepEqual(parsed, value);
  for (const part of [parsed, parsed.subjects, ...parsed.subjects.flatMap(subject => [subject, subject.source, subject.frozen, subject.identity])]) {
    assert.ok(Object.isFrozen(part), "validated subject authority is deeply immutable");
  }
  assert.equal(api.parseLtxMsrInputs(value, OTHER), null);
});

const malformed = [
  ["unknown contract key", value => { value.extra = true; }],
  ["unknown subject key", value => { value.subjects[0].extra = true; }],
  ["unknown source key", value => { value.subjects[0].source.extra = true; }],
  ["unknown frozen key", value => { value.subjects[0].frozen.extra = true; }],
  ["unknown identity key", value => { value.subjects[0].identity.extra = true; }],
  ["unsupported version", value => { value.version = 2; }],
  ["missing second subject", value => { value.subjects.pop(); }],
  ["third subject", value => { value.subjects.push(value.subjects[0]); }],
  ["reversed slots", value => { value.subjects.reverse(); }],
  ["duplicate slot", value => { value.subjects[1].slot = "msrReference1"; }],
  ["duplicate character", value => { value.subjects[1].characterId = value.subjects[0].characterId; }],
  ["blank character", value => { value.subjects[0].characterId = ""; }],
  ["source traversal", value => { value.subjects[0].source.subfolder = "../characters"; }],
  ["source filename traversal", value => { value.subjects[0].source.filename = "../first.PNG"; }],
  ["source filename separator", value => { value.subjects[0].source.filename = "nested/first.PNG"; }],
  ["source invalid type", value => { value.subjects[0].source.type = "temp"; }],
  ["frozen wrong namespace", value => { value.subjects[1].frozen.filename = "arbitrary.png"; }],
  ["frozen wrong folder", value => { value.subjects[1].frozen.subfolder = "nested"; }],
  ["frozen wrong type", value => { value.subjects[1].frozen.type = "output"; }],
  ["invalid digest", value => { value.subjects[1].identity.sha256 = "not-a-hash"; }],
  ["empty bytes", value => { value.subjects[1].identity.byteLength = 0; }],
  ["fractional bytes", value => { value.subjects[1].identity.byteLength = 1.5; }],
];
for (const [property, mutate] of malformed) {
  test(`MSR input contract refuses ${property}`, async () => {
    const { api, value } = await fixture();
    const malformedValue = structuredClone(value);
    mutate(malformedValue);
    assert.equal(api.parseLtxMsrInputs(malformedValue, RUN), null, property);
  });
}
