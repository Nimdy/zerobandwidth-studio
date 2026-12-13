/**
 * P03-T03 — frozen train/development/held-out splits and the held-out access ledger.
 *
 * Splits are assigned per FAMILY by SOURCE GROUP, never by file or adjacent chunk: every file of one source group
 * lands in the same split (03 §6.1). The rule is a seeded hash order: within a family, source groups are sorted by
 * SHA-256("riemann-split/v1" \0 seed \0 family \0 group) and the lowest-ranked groups fill held_out, then development,
 * then train, by the rule's permille fractions (at least one group each once a family has three or more groups;
 * a family with fewer groups has no held_out, and verifySplits reports that rather than inventing one).
 *
 * The ledger is the only door to file selection by split. Held-out data opens only for purpose "qualification";
 * a "tuning" or "development_evaluation" request that names held_out is REFUSED and the refusal itself is recorded.
 * Every held-out request is an event; a report flags held_out granted more than once (03 §6.1: subsequent tuning
 * needs a new experiment and another untouched holdout).
 */
import { createHash } from "node:crypto";

import { RiemannContractError } from "../contracts.ts";

export const SPLITS = ["train", "development", "held_out"] as const;
export type Split = (typeof SPLITS)[number];
export const SPLIT_RULE_SCHEMA = "riemann-split-rule/v1" as const;

export interface SplitRule {
  schema: typeof SPLIT_RULE_SCHEMA;
  seed: string;
  /** Integer permille fractions summing to 1000. */
  permille: { train: number; development: number; held_out: number };
}

export function isSplit(value: unknown): value is Split {
  return typeof value === "string" && (SPLITS as readonly string[]).includes(value);
}

export function validateSplitRule(rule: SplitRule): void {
  const p = rule?.permille;
  const ok = rule?.schema === SPLIT_RULE_SCHEMA && typeof rule.seed === "string" && rule.seed.length >= 1 && rule.seed.length <= 200
    && p && [p.train, p.development, p.held_out].every((x) => Number.isInteger(x) && x >= 0 && x <= 1000)
    && p.train + p.development + p.held_out === 1000 && p.train > 0;
  if (!ok) throw new RiemannContractError("SPEC_INVALID", "Split rule is invalid.", { reason: "split_rule" });
}

function groupScore(rule: SplitRule, family: string, group: string): string {
  return createHash("sha256").update(`riemann-split/v1\u0000${rule.seed}\u0000${family}\u0000${group}`, "utf8").digest("hex");
}

export interface SplitSubject {
  family: string;
  sourceGroup: string;
}

/** Deterministic split for every (family, sourceGroup) pair. Key: `${family}\u0000${sourceGroup}`. */
export function assignSplits(rule: SplitRule, subjects: readonly SplitSubject[]): Map<string, Split> {
  validateSplitRule(rule);
  const byFamily = new Map<string, Set<string>>();
  for (const s of subjects) {
    if (!byFamily.has(s.family)) byFamily.set(s.family, new Set());
    (byFamily.get(s.family) as Set<string>).add(s.sourceGroup);
  }
  const out = new Map<string, Split>();
  for (const [family, groupSet] of byFamily) {
    const ranked = [...groupSet].map((g) => ({ g, score: groupScore(rule, family, g) }))
      .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.g < b.g ? -1 : a.g > b.g ? 1 : 0));
    const n = ranked.length;
    let held = 0;
    let dev = 0;
    if (n >= 3) {
      held = rule.permille.held_out > 0 ? Math.max(1, Math.round((n * rule.permille.held_out) / 1000)) : 0;
      dev = rule.permille.development > 0 ? Math.max(1, Math.round((n * rule.permille.development) / 1000)) : 0;
      while (held + dev > n - 1) { if (dev > 1 || (dev === 1 && held === 0)) dev--; else held--; }
    } else if (n === 2 && rule.permille.development > 0) {
      dev = 1;
    }
    ranked.forEach((r, i) => {
      out.set(`${family}\u0000${r.g}`, i < held ? "held_out" : i < held + dev ? "development" : "train");
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Held-out access ledger

export const ACCESS_PURPOSES = ["tuning", "development_evaluation", "qualification"] as const;
export type AccessPurpose = (typeof ACCESS_PURPOSES)[number];

export interface SplitAccessEvent {
  sequence: number;
  manifestSha256: string;
  label: string;
  purpose: AccessPurpose;
  splits: Split[];
  heldOut: boolean;
  outcome: "granted" | "refused";
  at: string;
}

export interface HeldOutSummary {
  grantedHeldOutAccesses: number;
  refusedHeldOutRequests: number;
  /** True when held_out of this manifest was granted more than once: the holdout is no longer untouched. */
  heldOutAccessedMoreThanOnce: boolean;
}

export class SplitAccessLedger {
  private readonly manifestSha256: string;
  private readonly log: SplitAccessEvent[];
  private readonly clock: () => string;

  /** `prior` carries earlier events for the same manifest (from the durable job owner) so repeats are visible. */
  constructor(manifestSha256: string, prior: readonly SplitAccessEvent[] = [], clock: () => string = () => new Date().toISOString()) {
    if (!/^[0-9a-f]{64}$/.test(manifestSha256)) throw new RiemannContractError("SPEC_INVALID", "Ledger needs a manifest SHA-256.");
    this.manifestSha256 = manifestSha256;
    this.clock = clock;
    this.log = [];
    for (const e of prior) {
      if (e.manifestSha256 !== manifestSha256) continue;
      this.log.push({ ...e, splits: [...e.splits], sequence: this.log.length });
    }
  }

  /**
   * Requests evaluation access to `splits`. Held-out opens only for "qualification". Every request naming held_out is
   * recorded, granted or refused; a refusal throws after it is recorded.
   */
  request(purpose: AccessPurpose, splits: readonly Split[], label: string): SplitAccessEvent {
    if (!(ACCESS_PURPOSES as readonly string[]).includes(purpose)) throw new RiemannContractError("SPEC_INVALID", "Unknown access purpose.", { reason: "purpose" });
    if (splits.length === 0 || !splits.every(isSplit) || new Set(splits).size !== splits.length) {
      throw new RiemannContractError("SPEC_INVALID", "Requested splits are invalid.", { reason: "splits" });
    }
    const heldOut = splits.includes("held_out");
    const refused = heldOut && purpose !== "qualification";
    const event: SplitAccessEvent = {
      sequence: this.log.length,
      manifestSha256: this.manifestSha256,
      label: String(label).slice(0, 200),
      purpose,
      splits: [...splits].sort(),
      heldOut,
      outcome: refused ? "refused" : "granted",
      at: this.clock(),
    };
    this.log.push(event);
    if (refused) {
      throw new RiemannContractError("SPEC_INVALID", "Held-out data cannot be evaluated inside a tuning or development call.", {
        reason: "held_out_refused", purpose,
      });
    }
    return event;
  }

  events(): SplitAccessEvent[] {
    return this.log.map((e) => ({ ...e, splits: [...e.splits] }));
  }

  summary(): HeldOutSummary {
    const granted = this.log.filter((e) => e.heldOut && e.outcome === "granted").length;
    const refused = this.log.filter((e) => e.heldOut && e.outcome === "refused").length;
    return { grantedHeldOutAccesses: granted, refusedHeldOutRequests: refused, heldOutAccessedMoreThanOnce: granted > 1 };
  }
}
