/** The execution scope a bounded evaluation instance declares, so that its dashboard can say which installed
 * analyzers that instance authorizes. This is PRESENTATION ONLY: it never grants, enables or refuses execution.
 * Enforcement stays where it is (for F15, the evaluation bridge refuses every out-of-scope request before
 * native sees a byte, and the application records that as an ordinary refusal). Runtime availability is never
 * scientific qualification, and neither is authorization by a scope.
 *
 * Absent configuration means no scope, so an ordinary deployment is presented exactly as before. A scope is
 * honoured only on an evaluation instance (ZB_FORENSICS_EVALUATION=1). Anything malformed fails closed: the
 * scope authorizes nothing, so no analyzer is ever presented as authorized on the strength of a bad value. */

export const EXECUTION_SCOPE_SCHEMA = "forensics-execution-scope/v1";
const MAX_CONFIG_LENGTH = 4096;
const NAME = /^[A-Za-z0-9][A-Za-z0-9 .,·()/_-]{0,79}$/;

export interface ExecutionScopePresentation {
  readonly schema: typeof EXECUTION_SCOPE_SCHEMA;
  /** Short display name, such as "F15 evaluation scope". */
  readonly name: string;
  /** Analyzer ids this instance's scope authorizes. Everything else is refused by that scope. */
  readonly authorized: readonly string[];
  /** False when the configuration was present but unusable; such a scope authorizes nothing. */
  readonly valid: boolean;
}

const invalid = (): ExecutionScopePresentation => ({ schema: EXECUTION_SCOPE_SCHEMA, name: "Invalid execution scope", authorized: [], valid: false });

/** Reads FORENSICS_EXECUTION_SCOPE, a JSON object {schema, name, authorized}, against the analyzer ids this
 * build knows. Returns null when no scope is configured. */
export function executionScopeFrom(env: Readonly<Record<string, string | undefined>>, known: readonly string[]): ExecutionScopePresentation | null {
  const raw = env.FORENSICS_EXECUTION_SCOPE;
  if (raw === undefined || raw === "") return null;
  if (env.ZB_FORENSICS_EVALUATION !== "1" || raw.length > MAX_CONFIG_LENGTH) return invalid();
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return invalid(); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).sort().join(",") !== "authorized,name,schema" || record.schema !== EXECUTION_SCOPE_SCHEMA) return invalid();
  const { name, authorized } = record;
  if (typeof name !== "string" || !NAME.test(name) || !Array.isArray(authorized) || !authorized.length || authorized.length > known.length) return invalid();
  if (authorized.some(id => typeof id !== "string" || !known.includes(id)) || new Set(authorized).size !== authorized.length) return invalid();
  return { schema: EXECUTION_SCOPE_SCHEMA, name, authorized: Object.freeze([...authorized as string[]]), valid: true };
}

export type ScopeStanding = { readonly name: string; readonly authorized: boolean; readonly valid: boolean };

/** How one instrument (one or more analyzer ids) stands under a scope, or null when there is no scope or the
 * instrument executes nothing. An instrument is authorized when any of its analyzers is. */
export function scopeStanding(scope: ExecutionScopePresentation | null | undefined, analyzerIds: readonly string[]): ScopeStanding | null {
  if (!scope || !analyzerIds.length) return null;
  return { name: scope.name, authorized: scope.valid && analyzerIds.some(id => scope.authorized.includes(id)), valid: scope.valid };
}

/** The one-line runtime statement shown beside an instrument under a scope. */
export function scopeRuntimeStatement(standing: ScopeStanding, available: boolean): string {
  if (!standing.valid) return "This instance's execution scope configuration is invalid, so no analyzer is presented as authorized here; a run may be refused";
  if (!standing.authorized) return `${available ? "Installed and available in the native runtime, but outside" : "Unavailable, and outside"} this instance's ${standing.name}: a run is refused by that scope before any analysis starts and is recorded as a refusal. Availability is not qualification`;
  return `${available ? "Analyzer available" : "Analyzer unavailable"} · authorized by this instance's ${standing.name}. Authorization by a scope is not scientific qualification`;
}
