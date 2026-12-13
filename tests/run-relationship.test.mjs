import assert from "node:assert/strict";
import { test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  createRunRelationship,
  parseStoredRunRelationship,
  parseStoredRunRelationshipJson,
  planRunRelationshipSet,
  RUN_RELATIONSHIP_KINDS,
} from "@/lib/receipts/run-relationship";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const D = "44444444-4444-4444-8444-444444444444";

test("closed Run relationship vocabulary creates immutable content-addressed evidence", () => {
  assert.deepEqual(RUN_RELATIONSHIP_KINDS, [
    "member-of",
    "retry-of",
    "variant-of",
  ]);
  const relationship = createRunRelationship({
    parentRunId: A,
    childRunId: B,
    relation: "retry-of",
  });
  const { relationshipSha256, ...material } = relationship;

  assert.equal(relationshipSha256, stableJsonSha256(material));
  assert.ok(Object.isFrozen(relationship));
  assert.deepEqual(parseStoredRunRelationship(relationship), relationship);
  assert.deepEqual(
    parseStoredRunRelationshipJson(JSON.stringify(relationship)),
    relationship,
  );
});

test("rejects unsupported relations, non-Run ids, self-parenting, and hash drift", () => {
  assert.throws(
    () => createRunRelationship({ parentRunId: A, childRunId: B, relation: "experiment-of" }),
    /supported relation/i,
  );
  assert.throws(
    () => createRunRelationship({ parentRunId: "experiment-1", childRunId: B, relation: "member-of" }),
    /Run UUIDs/i,
  );
  assert.throws(
    () => createRunRelationship({ parentRunId: A, childRunId: A, relation: "variant-of" }),
    /own lineage parent/i,
  );

  const valid = createRunRelationship({ parentRunId: A, childRunId: B, relation: "retry-of" });
  assert.equal(
    parseStoredRunRelationship({ ...valid, parentRunId: C }),
    null,
  );
  assert.equal(parseStoredRunRelationship({ ...valid, extra: true }), null);
});

test("canonical set manifest is independent of caller order", () => {
  const first = createRunRelationship({ parentRunId: A, childRunId: B, relation: "member-of" });
  const second = createRunRelationship({ parentRunId: B, childRunId: C, relation: "retry-of" });
  const third = createRunRelationship({ parentRunId: A, childRunId: D, relation: "variant-of" });
  const forward = planRunRelationshipSet([first, second, third]);
  const permuted = planRunRelationshipSet([third, first, second]);

  assert.deepEqual(permuted, forward);
  assert.equal(forward.manifestSha256, stableJsonSha256(forward.manifest));
  assert.ok(Object.isFrozen(forward));
  assert.ok(Object.isFrozen(forward.manifest));
  assert.ok(Object.isFrozen(forward.manifest.relationships));
});

test("a child has at most one parent per relation but may carry distinct relations", () => {
  const member = createRunRelationship({ parentRunId: A, childRunId: C, relation: "member-of" });
  const retry = createRunRelationship({ parentRunId: B, childRunId: C, relation: "retry-of" });
  assert.doesNotThrow(() => planRunRelationshipSet([member, retry]));

  const conflictingMember = createRunRelationship({
    parentRunId: D,
    childRunId: C,
    relation: "member-of",
  });
  assert.throws(
    () => planRunRelationshipSet([member, conflictingMember]),
    /more than one member-of parent/i,
  );
  assert.throws(
    () => planRunRelationshipSet([member, member]),
    /more than one member-of parent/i,
  );
});

test("rejects direct, transitive, and mixed-relation lineage cycles", () => {
  const aToB = createRunRelationship({ parentRunId: A, childRunId: B, relation: "member-of" });
  const bToA = createRunRelationship({ parentRunId: B, childRunId: A, relation: "retry-of" });
  assert.throws(() => planRunRelationshipSet([aToB, bToA]), /lineage cycle/i);

  const bToC = createRunRelationship({ parentRunId: B, childRunId: C, relation: "retry-of" });
  const cToA = createRunRelationship({ parentRunId: C, childRunId: A, relation: "variant-of" });
  assert.throws(
    () => planRunRelationshipSet([aToB, bToC, cToA]),
    /lineage cycle/i,
  );
});
