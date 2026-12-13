/**
 * THE STUDIO EVIDENCE CONTRACT (#290 P1; docs/DIRECTOR_FOUNDATION.md "Design" 1). Pure: strict decoding at a boundary,
 * scope isolation with no wildcard, the claim-basis table (acceptance is human, execution is the system's own record,
 * model-origin evidence supports neither, unread is unknown and never "none", a superseded acceptance is history and
 * never current), two synthetic domains on the one contract without any domain runtime, and the file's own imports.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kernel = await import("@/lib/studio/kernel/evidence");
const { EVIDENCE_SCHEMA, CLAIM_BASIS, CLAIM_CLASSES, EVIDENCE_ORIGINS, decodeEvidenceItem, evidenceId, evidenceItem, evidenceSupports, inScope, EvidenceContractError } = kernel;

const SHA = "a".repeat(64);
const FILM = { domain: "film", containerId: "p1" }, FILM_2 = { domain: "film", containerId: "p2" }, CASE = { domain: "case", containerId: "c1" };
const make = (fields = {}) => evidenceItem({ scope: FILM, entity: { kind: "planning", id: "film-notes:", version: 3 }, kind: "decision", standing: "current", origin: "human",
  actor: "artist", source: { owner: "planning_artifacts", ref: "notes-v3", revision: 3, sha256: SHA }, payload: { status: "accepted" }, ...fields });
const raw = (fields = {}) => ({ ...JSON.parse(JSON.stringify(make())), ...fields });
const rejected = (value, reason) => assert.deepEqual(decodeEvidenceItem(value), { ok: false, reason }, reason);

test("an item built by an adapter decodes back to itself, with a deterministic canonical id", () => {
  const item = make();
  assert.equal(item.schema, EVIDENCE_SCHEMA);
  assert.deepEqual(decodeEvidenceItem(JSON.parse(JSON.stringify(item))), { ok: true, item });
  assert.equal(item.id, evidenceId(item), "the id is its identity's");
  assert.equal(make().id, item.id, "the same identity gives the same id");
  assert.notEqual(make({ scope: FILM_2 }).id, item.id, "another container is another item");
  assert.notEqual(evidenceId({ ...item, scope: { domain: "film/p1", containerId: "x" } }), evidenceId({ ...item, scope: { domain: "film", containerId: "p1/x" } }), "a delimiter inside a name cannot forge another identity");
  const cut = make({ payload: { error: "x".repeat(1000), dropped: undefined } });
  assert.equal(cut.payload.error.length, kernel.EVIDENCE_PAYLOAD_MAX_CHARS, "a long owner string is cut to its bound");
  assert.ok(!Object.hasOwn(cut.payload, "dropped"), "an undefined value is no key");
});

test("strict decoding refuses every malformed identity, and never defaults or invents a sha", () => {
  rejected(null, "not-object");
  rejected([], "not-object");
  rejected(raw({ schema: "studio-evidence-v0" }), "schema");
  rejected(raw({ scope: undefined }), "scope");
  rejected(raw({ scope: { domain: "film" } }), "scope");
  rejected(raw({ scope: { domain: "film", containerId: "" } }), "scope");
  rejected(raw({ scope: { domain: "  ", containerId: "p1" } }), "scope");
  rejected(raw({ entity: { kind: "planning", id: "", version: 3 } }), "entity");
  rejected(raw({ entity: { kind: "planning", id: "x", version: -1 } }), "entity");
  rejected(raw({ kind: "accepted" }), "kind");
  rejected(raw({ standing: "idle" }), "standing");
  rejected(raw({ origin: "artist" }), "origin");
  rejected(raw({ actor: "" }), "actor");
  rejected(raw({ source: { owner: "planning_artifacts", ref: "", revision: 3, sha256: SHA } }), "source");
  for (const sha of ["abc", "A".repeat(64), `${"a".repeat(63)}g`, 7, ""]) rejected(raw({ source: { owner: "o", ref: "r", revision: null, sha256: sha } }), "sha256");
  rejected(raw({ readAt: "yesterday" }), "time");
  rejected(raw({ effectiveAt: "2026-11-26 10:00:00" }), "time");
  rejected(raw({ derivation: { algorithm: "", parents: [] } }), "derivation");
  rejected(raw({ payload: null }), "payload-shape");
  rejected(raw({ payload: Object.fromEntries(Array.from({ length: kernel.EVIDENCE_PAYLOAD_MAX_KEYS + 1 }, (_, n) => [`k${n}`, n])) }), "payload-overflow");
  rejected(raw({ payload: { nested: { a: 1 } } }), "payload-value");
  rejected(raw({ payload: { long: "x".repeat(kernel.EVIDENCE_PAYLOAD_MAX_CHARS + 1) } }), "payload-value");
  rejected(raw({ payload: { n: Number.NaN } }), "payload-value");
  rejected(raw({ id: "ev1:forged" }), "id");
  rejected(raw({ scope: FILM_2 }), "id", "an item moved to another project no longer matches its id");
  assert.throws(() => make({ scope: { domain: "film", containerId: "" } }), error => error instanceof EvidenceContractError && error.reason === "scope");
  assert.ok(kernel.EVIDENCE_REJECTIONS.length > 0 && kernel.EVIDENCE_SUPPORT_FAILURES.length > 0, "reason codes are finite lists");
});

test("scope is exact: a missing or empty scope matches nothing, and two projects with the same names never support each other", () => {
  const p1 = make(), p2 = make({ scope: FILM_2, source: { owner: "planning_artifacts", ref: "notes-v3", revision: 3, sha256: SHA } });
  assert.equal(inScope(p1, FILM), true);
  assert.equal(inScope(p1, FILM_2), false);
  assert.equal(inScope(p1, null), false);
  assert.equal(inScope(p1, undefined), false);
  assert.equal(inScope(p1, { domain: "", containerId: "" }), false, "an empty scope is not all");
  assert.equal(inScope({ scope: { domain: "", containerId: "" } }, { domain: "", containerId: "" }), false, "two empty scopes do not match each other");
  assert.equal(inScope(p1, { domain: "case", containerId: "p1" }), false, "the same container id in another domain is another scope");
  const entity = { kind: "planning", id: "film-notes:", version: 3 };
  assert.deepEqual(evidenceSupports("accepted", [p1], FILM_2, entity), { ok: false, reason: "out-of-scope" });
  const both = evidenceSupports("accepted", [p1, p2], FILM_2, entity);
  assert.equal(both.ok, true);
  assert.deepEqual(both.basis.map(row => row.scope.containerId), ["p2"], "only the asked project's item is the basis");
  assert.deepEqual(evidenceSupports("accepted", [p1], null, entity), { ok: false, reason: "out-of-scope" });
});

test("the claim table: acceptance is the artist's, execution is the system's own record, model origin supports neither", () => {
  const notes = { kind: "planning", id: "film-notes:", version: 3 };
  const ok = (claim, item, entity = notes) => assert.equal(evidenceSupports(claim, [item], FILM, entity).ok, true, `${claim} on ${item.kind}/${item.origin}/${item.standing}`);
  const no = (claim, item, reason, entity = notes) => assert.deepEqual(evidenceSupports(claim, [item], FILM, entity), { ok: false, reason }, `${claim} refused: ${reason}`);

  ok("accepted", make());
  no("accepted", make({ origin: "model" }), "origin");                     // a model saying "I accepted the notes"
  no("accepted", make({ origin: "system", actor: "agent" }), "origin");    // an agent's decision is not the artist's acceptance
  no("accepted", make({ kind: "proposal" }), "kind");
  ok("current", make({ origin: "system", actor: "agent" }));               // ...but it is the recorded current version
  no("current", make({ origin: "model" }), "origin");

  /* A superseded acceptance is history: still accepted (said as history), never current. */
  const old = make({ standing: "superseded", entity: { kind: "planning", id: "film-notes:", version: 2 } }), v2 = { ...notes, version: 2 };
  ok("accepted", old, v2);
  ok("superseded", old, v2);
  no("current", old, "standing", v2);
  no("accepted", make(), "no-entity", v2);

  const run = (status, fields = {}) => make({ kind: "execution", origin: "system", actor: null, entity: { kind: "planning-job", id: "job-1", version: null },
    source: { owner: "planning_jobs", ref: "job-1", revision: null, sha256: null }, payload: { status }, ...fields });
  const job = { kind: "planning-job", id: "job-1" };
  for (const status of ["queued", "running", "completed", "failed", "cancelled"]) {
    ok(status, run(status), job);
    no(status, run(status, { origin: "model" }), "origin", job);
    for (const other of ["queued", "running", "completed", "failed", "cancelled"].filter(row => row !== status)) no(other, run(status), "status", job);
  }
  /* Unread is unknown, never "none": a read that failed supports no "nothing changed" and no state. */
  ok("unchanged", run("none"), job);
  no("unchanged", run("none", { origin: "model" }), "origin", job);
  no("unchanged", run(undefined, { standing: "unread" }), "standing", job);
  no("running", run("running", { standing: "unread" }), "standing", job);
  ok("unknown", run(undefined, { standing: "unread" }), job);
  ok("unknown", run(undefined, { standing: "missing" }), job);
  no("unknown", run("queued"), "standing", job);

  const intent = make({ kind: "intent", entity: { kind: "planning-press", id: "film-notes:", version: null } }), press = { kind: "planning-press", id: "film-notes:" };
  ok("requested", intent, press);
  no("requested", make({ kind: "intent", origin: "model", entity: { ...press, version: null } }), "origin", press);
  ok("proposed", make({ kind: "proposal", origin: "model" }));
  no("proposed", make({ kind: "proposal", origin: "model", standing: "stale" }), "standing");
  const machine = { kind: "machine", id: "ledger" };
  ok("observed", make({ kind: "observation", origin: "system", entity: { ...machine, version: null } }), machine);
  no("observed", make({ kind: "observation", origin: "system", standing: "unread", entity: { ...machine, version: null } }), "standing", machine);

  /* Synthetic and shadow evidence supports no claim at all; a conflicting record refuses all but "unknown". */
  for (const origin of ["synthetic", "shadow"]) for (const claim of CLAIM_CLASSES) assert.equal(CLAIM_BASIS[claim].origins.includes(origin), false, `${origin} → ${claim}`);
  no("accepted", make({ standing: "conflicting" }), "conflicting");
  ok("unknown", make({ standing: "unread" }));
  for (const claim of ["accepted", "queued", "running", "completed", "failed", "cancelled", "unchanged"]) assert.equal(CLAIM_BASIS[claim].origins.includes("model"), false, `model → ${claim}`);
  assert.deepEqual(evidenceSupports("approved", [make()], FILM), { ok: false, reason: "unknown-claim" });
  assert.deepEqual(evidenceSupports("constructor", [make()], FILM), { ok: false, reason: "unknown-claim" });
  assert.deepEqual(evidenceSupports("accepted", [], FILM), { ok: false, reason: "out-of-scope" });
  assert.ok(EVIDENCE_ORIGINS.includes("shadow"));
});

test("two synthetic domains share the one contract without importing either runtime, and never support each other", () => {
  /* A Film project's accepted notes and a forensic case's accepted finding: the same entity names, two domains. */
  const film = evidenceItem({ scope: FILM, entity: { kind: "record", id: "r1", version: 1 }, kind: "decision", standing: "current", origin: "human",
    source: { owner: "film:records", ref: "r1", revision: 1, sha256: null } });
  const forensic = evidenceItem({ scope: CASE, entity: { kind: "record", id: "r1", version: 1 }, kind: "decision", standing: "current", origin: "human",
    source: { owner: "case:records", ref: "r1", revision: 1, sha256: "b".repeat(64) } });
  const caseRun = evidenceItem({ scope: CASE, entity: { kind: "analysis", id: "a1", version: null }, kind: "execution", standing: "current", origin: "system",
    source: { owner: "case:analyses", ref: "a1", revision: null, sha256: null }, payload: { status: "completed" }, readAt: "2026-11-26T10:00:00.000Z" });
  const items = [film, forensic, caseRun];
  for (const row of items) assert.deepEqual(decodeEvidenceItem(JSON.parse(JSON.stringify(row))), { ok: true, item: row });
  const entity = { kind: "record", id: "r1", version: 1 };
  assert.deepEqual(evidenceSupports("accepted", items, FILM, entity).basis.map(row => row.source.owner), ["film:records"]);
  assert.deepEqual(evidenceSupports("accepted", items, CASE, entity).basis.map(row => row.source.owner), ["case:records"]);
  assert.deepEqual(evidenceSupports("completed", items, FILM, { kind: "analysis", id: "a1" }), { ok: false, reason: "no-entity" });
  assert.equal(evidenceSupports("completed", items, CASE, { kind: "analysis", id: "a1" }).ok, true);
});

test("the kernel file imports nothing outside lib/studio/kernel: no Director, Film, store, model, scheduler or filesystem", () => {
  const source = readFileSync(new URL("../lib/studio/kernel/evidence.ts", import.meta.url), "utf8");
  const specifiers = [...source.matchAll(/\b(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']/g)]
    .map(match => match[1] ?? match[2] ?? match[3]);
  assert.deepEqual(specifiers.filter(row => !row.startsWith("./")), [], "only sibling kernel modules may be imported");
  assert.doesNotMatch(source, /@\/lib\/(?:director|projects|brain|film|forensics|server)|node:|server-only|Date\.now\(|Math\.random\(/, "no domain, store or clock reference");
});
