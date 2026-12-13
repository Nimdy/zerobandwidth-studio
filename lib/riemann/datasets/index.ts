/**
 * Riemann datasets (P03-T01..T03): seeded control generators, the canonical dataset manifest with drift checks, and
 * frozen splits with a held-out access ledger. Pure TypeScript over node:crypto (and node:zlib for the
 * already-compressed control); no filesystem, database or network access.
 */
export { PRNG_ID, SeededRng, seedDigest } from "./prng.ts";
export {
  FLOAT_SPECIAL_CLASSES,
  GENERATOR_IDS,
  GENERATOR_MAX_LENGTH,
  GENERATOR_ROLES,
  LAYOUT_DTYPES,
  LONG_PERIOD_BYTES,
  classifyF32,
  classifyF64,
  describeGenerator,
  floatSpecialCoverage,
  generateFixture,
  listGenerators,
} from "./generators.ts";
export type { FloatSpecialClass, GeneratedFixture, GeneratorDescriptor, GeneratorRole, LayoutDtype } from "./generators.ts";
export {
  DATASET_MANIFEST_SCHEMA,
  assertNoDrift,
  buildSyntheticDataset,
  canonicalManifestBytes,
  checkDrift,
  isProjectRelativeId,
  manifestSha256,
  regenerateSyntheticEntry,
  validateEntry,
  validateManifest,
  verifySplits,
} from "./manifest.ts";
export type {
  DatasetEntry,
  DatasetManifest,
  DriftFinding,
  DriftKind,
  DriftReport,
  EntryProvenance,
  RegisteredProvenance,
  SplitFinding,
  SyntheticFamilySpec,
  SyntheticProvenance,
} from "./manifest.ts";
export {
  ACCESS_PURPOSES,
  SPLITS,
  SPLIT_RULE_SCHEMA,
  SplitAccessLedger,
  assignSplits,
  isSplit,
  validateSplitRule,
} from "./splits.ts";
export type { AccessPurpose, HeldOutSummary, Split, SplitAccessEvent, SplitRule, SplitSubject } from "./splits.ts";
