import "server-only";

import { revokeIdentityHandle, type IdentityHandleOperation } from "./crypto/identities-server";

/**
 * FRESH IDENTITY AUTHORIZATION FOR ONE ADMITTED RUN (docs/riemann/04 §3, 06 §2–3).
 *
 * POST /api/riemann/runs, admitting an encrypted pack or the restore of a `.zre.age`, issues an identity authorization
 * (crypto/identities-server `issueIdentityHandle`, bound to the identity, the operation and the exact input digest,
 * 30 minutes) and leaves it HERE, keyed by the new run ID, for the executor to resolve. This map is the handle's only
 * home outside the identity owner: it never reaches the browser, the request or response body, the frozen spec, the
 * cockpit_jobs payload or result, riemann_events, receipts, the trace or a log. Only the nonsecret
 * `decryptionIdentityId` is persisted.
 *
 * Consequences, by design:
 *  - a restart (or any other process) holds no entry: the run fails KEY_UNAVAILABLE and the operator authorizes again
 *    by submitting a new request. The persisted identity ID never renews authority, and no other identity is used;
 *  - the executor releases (revokes) the authorization as soon as its one envelope step ends, and on any terminal
 *    settlement.
 *
 * Process-global on purpose (globalThis): the route that admits and the worker that executes may be different Next
 * module graphs inside one server process. Nothing here serializes an entry, and `toJSON`/inspection of the map's
 * values is never performed by any caller.
 */

export interface RunAuthorization {
  readonly identityId: string;
  readonly operation: Extract<IdentityHandleOperation, "pack" | "restore">;
  /** The exact input digest the authorization is bound to (the source for pack, the ciphertext for restore). */
  readonly inputSha256: string;
  readonly handle: string;
}

/** How long an admitted run may wait in the shared lane before its authorization expires. */
export const RUN_AUTHORIZATION_TTL_MS = 30 * 60 * 1000;

const TABLE_KEY = Symbol.for("zerobandwidth.riemann.runAuthorizations.v1");

function table(): Map<string, RunAuthorization> {
  const g = globalThis as Record<symbol, unknown>;
  let held = g[TABLE_KEY] as Map<string, RunAuthorization> | undefined;
  if (!held) {
    held = new Map<string, RunAuthorization>();
    g[TABLE_KEY] = held;
  }
  return held;
}

/** Keep a freshly issued authorization for the run that was just admitted. */
export function holdRunAuthorization(runId: string, authorization: RunAuthorization): void {
  table().set(runId, Object.freeze({ ...authorization }));
}

/** The authorization this process holds for a run, or null (never issued here, released, or lost to a restart). */
export function runAuthorization(runId: string): RunAuthorization | null {
  return table().get(runId) ?? null;
}

/** End a run's authorization: revoke its grant and forget it. Idempotent. */
export function releaseRunAuthorization(runId: string): void {
  const held = table().get(runId);
  if (!held) return;
  table().delete(runId);
  revokeIdentityHandle(held.handle);
}

/**
 * TESTS ONLY: what a Next/worker restart does to this process's authority — every held authorization is forgotten and
 * its grant revoked. Returns how many were held.
 */
export function forgetAllRunAuthorizationsForTests(): number {
  if (!process.env.NODE_TEST_CONTEXT) throw new Error("forgetAllRunAuthorizationsForTests runs only inside the test runner.");
  const held = [...table().keys()];
  for (const runId of held) releaseRunAuthorization(runId);
  return held.length;
}
