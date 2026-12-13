/**
 * The Exports view's post-quantum hybrid choice (age-mlkem768x25519/v1, 2026-12-02): pure view models only.
 *
 * Held here: the pack body carries the chosen profile (and exactly the classical one when none is chosen); the page's
 * blocker refuses a classical recovery identity or a classical recipient under the hybrid profile, and the reverse;
 * the capabilities reading offers the hybrid profile only when the route lists it available; a run's displayed profile
 * is only a known id the server read from the header; hybrid recipients and identities parse.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const vm = await import("@/lib/riemann/ui/view-model");
const envelopeUi = await import("@/lib/riemann/ui/envelope");

const PQ = "age-mlkem768x25519/v1";
const CLASSICAL = "age-x25519/v1";
const ID_P = "aaaaaaaa-1111-4222-8333-444444444444";
const ID_X = "bbbbbbbb-1111-4222-8333-444444444444";
const REC_P = "aaaaaaaa-5555-4666-8777-888888888888";
const REC_Q = "bbbbbbbb-5555-4666-8777-888888888888";
const REC_X = "cccccccc-5555-4666-8777-888888888888";
const AGE_P = `age1pq1${"q".repeat(1952)}`;
const AGE_Q = `age1pq1${"p".repeat(1952)}`;
const AGE_X = `age1${"z".repeat(58)}`;
const identityP = { identityId: ID_P, label: "pq recovery", recipient: AGE_P, fingerprint: "1".repeat(64), synthetic: true, createdAt: null };
const identityX = { identityId: ID_X, label: "classical", recipient: AGE_X, fingerprint: "2".repeat(64), synthetic: true, createdAt: null };
const record = (recipientId, recipient, fingerprint, label) => ({ recipientId, recipient, fingerprint, shortFingerprint: `SHA256:${fingerprint.slice(0, 16)}`, label, retired: false, createdAt: null });
const recipients = [record(REC_P, AGE_P, "1".repeat(64), "pq recovery"), record(REC_Q, AGE_Q, "3".repeat(64), "pq colleague"), record(REC_X, AGE_X, "2".repeat(64), "classical")];
const artifact = { artifactId: "dddddddd-1111-4222-8333-444444444444", sha256: "e".repeat(64) };

test("the pack body carries the chosen profile; with none chosen it is exactly the classical body", () => {
  const pq = vm.buildPackRequest(artifact, { codecId: "zstd/v1", level: 3 }, envelopeUi.envelopeChoice(true, ID_P, [REC_Q, REC_P], PQ));
  assert.deepEqual(pq.envelope, { profileId: PQ, recipientIds: [REC_P, REC_Q] });
  assert.equal(pq.decryptionIdentityId, ID_P);
  const classical = vm.buildPackRequest(artifact, { codecId: "zstd/v1", level: 3 }, envelopeUi.envelopeChoice(true, ID_X, [REC_X]));
  assert.deepEqual(classical.envelope, { profileId: CLASSICAL, recipientIds: [REC_X] });
  assert.deepEqual(envelopeUi.envelopeChoice(true, ID_X, [REC_X]), { identityId: ID_X, recipientIds: [REC_X] }, "no profile field unless one is chosen");
});

test("the blocker never lets a profile mix kinds: classical recovery or recipient under the hybrid profile, and the reverse", () => {
  const identities = [identityP, identityX];
  assert.equal(envelopeUi.envelopeBlocker(ID_P, [REC_P, REC_Q], identities, recipients, PQ), null);
  assert.match(envelopeUi.envelopeBlocker(ID_X, [REC_X], identities, recipients, PQ), /post-quantum \(age1pq1…\) recovery identity/);
  assert.match(envelopeUi.envelopeBlocker(ID_P, [REC_P, REC_X], identities, recipients, PQ), /classical is a classical X25519 recipient; with the post-quantum hybrid profile every recipient must be post-quantum/);
  assert.match(envelopeUi.envelopeBlocker(ID_P, [REC_P], identities, recipients, CLASSICAL), /belongs to the post-quantum hybrid profile/);
  assert.match(envelopeUi.envelopeBlocker(ID_X, [REC_X, REC_Q], identities, recipients), /pq colleague is a post-quantum recipient/);
  assert.equal(envelopeUi.envelopeBlocker(ID_X, [REC_X], identities, recipients), null, "the classical default is unchanged");
  assert.match(envelopeUi.envelopeBlocker(null, [], [identityX], recipients, PQ), /No post-quantum \(age1pq1…\) recovery identity is registered/);
});

test("capabilities: the hybrid profile is offered only when the route lists it available", () => {
  const listed = vm.parseCapabilities({ envelope: { profileId: CLASSICAL, available: true, reason: null, profiles: [{ profileId: CLASSICAL, available: true, reason: null }, { profileId: PQ, available: true, reason: null }] } });
  assert.deepEqual(listed.postQuantumEnvelope, { available: true, reason: null });
  const refused = vm.parseCapabilities({ envelope: { profileId: CLASSICAL, available: true, reason: null, profiles: [{ profileId: PQ, available: false, reason: "The pinned age reports v1.2.1; the hybrid post-quantum profile needs v1.3.2 or later." }] } });
  assert.deepEqual(refused.postQuantumEnvelope, { available: false, reason: "The pinned age reports v1.2.1; the hybrid post-quantum profile needs v1.3.2 or later." });
  const older = vm.parseCapabilities({ envelope: { profileId: CLASSICAL, available: true, reason: null } });
  assert.equal(older.postQuantumEnvelope.available, false, "an older server that does not list it");
  assert.ok(older.postQuantumEnvelope.reason);
  assert.equal(vm.LOADING_CAPABILITIES.postQuantumEnvelope.available, false);
});

test("a run shows only a known profile id the server read from the header; hybrid recipients and identities parse", () => {
  const base = { runId: "eeeeeeee-1111-4222-8333-444444444444", state: "completed" };
  assert.equal(vm.parseRunView({ run: { ...base, envelopeProfileId: PQ } }).envelopeProfileId, PQ);
  assert.equal(vm.parseRunView({ run: { ...base, envelopeProfileId: "age-scrypt/v1" } }).envelopeProfileId, null);
  assert.equal("envelopeProfileId" in vm.parseRunView({ run: base }), false);
  assert.equal(vm.envelopeProfileLabel(PQ), "Post-quantum hybrid, ML-KEM-768 + X25519 (age-mlkem768x25519/v1)");
  assert.equal(vm.envelopeProfileLabel(CLASSICAL), "Classical X25519 (age-x25519/v1)");
  assert.equal(vm.envelopeProfileLabel(null), "Not reported");
  assert.equal(envelopeUi.parseRecipient(recipients[0])?.recipient, AGE_P);
  assert.equal(envelopeUi.parseRecipient({ ...recipients[0], recipient: AGE_P.slice(0, -1) }), null);
  assert.deepEqual(envelopeUi.parseIdentities({ items: [identityP, identityX] }).map((i) => i.identityId), [ID_P, ID_X]);
  assert.equal(envelopeUi.recipientKindView(AGE_P), "mlkem768x25519");
  assert.equal(envelopeUi.recipientKindView(AGE_X), "x25519");
});
