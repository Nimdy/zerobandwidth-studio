/**
 * P03-T01 — the dataset manifest: canonical (RFC 8785 JCS) bytes, a manifest SHA-256 and a drift check.
 *
 * An entry binds one immutable whole file: project-relative fileId (never a host path), family, source group, split,
 * SHA-256, byte length (a Count), layout (dtype/byte order hint), provenance (a synthetic generator id+version+seed+
 * length, or a registered source with owner and license) and reconstructionBoundary "whole_file" — the only boundary
 * v1 measures. The manifest also records the frozen split rule; verifySplits recomputes it.
 *
 * Drift: any change to an entry's bytes (SHA-256), length or presence invalidates a run, and the drift report names the
 * entry. A benchmark never measures bytes that differ from the manifest it reports against.
 */
import { createHash } from "node:crypto";

import { isCount, isSha256, RiemannContractError, toCount, type Count, type Sha256 } from "../contracts.ts";
import { canonicalizeJcs, type JcsValue } from "../jcs.ts";
import { API_DATASET_ENTRIES_MAX, API_DATASET_MANIFEST_MAX } from "../limits.ts";
import { describeGenerator, generateFixture, LAYOUT_DTYPES, type LayoutDtype } from "./generators.ts";
import { assignSplits, isSplit, validateSplitRule, type Split, type SplitRule } from "./splits.ts";

export const DATASET_MANIFEST_SCHEMA = "riemann-dataset-manifest/v1" as const;

export interface SyntheticProvenance {
  kind: "synthetic";
  generatorId: string;
  generatorVersion: number;
  seed: string;
  length: number;
}
export interface RegisteredProvenance {
  kind: "registered";
  owner: string;
  license: string;
  acquisition: string;
}
export type EntryProvenance = SyntheticProvenance | RegisteredProvenance;

export interface DatasetEntry {
  fileId: string;
  family: string;
  sourceGroup: string;
  split: Split;
  sha256: Sha256;
  byteLength: Count;
  layout: { dtype: LayoutDtype; byteOrder: "little" | "none" };
  provenance: EntryProvenance;
  reconstructionBoundary: "whole_file";
}

export interface DatasetManifest {
  schema: typeof DATASET_MANIFEST_SCHEMA;
  datasetId: string;
  splitRule: SplitRule;
  entries: DatasetEntry[];
}

/**
 * Project-relative identifier: slash-separated segments of [A-Za-z0-9._-], each starting with an alphanumeric, so no
 * absolute path, drive letter, backslash, home "~", "." or ".." segment can appear in a manifest or exported report.
 */
const REL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){0,7}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function isProjectRelativeId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && REL_ID.test(value) && !value.split("/").some((s) => s === "." || s === ".." || /^\.+$/.test(s));
}

function fail(reason: string, message: string, details: Record<string, string | number | boolean | null> = {}): never {
  throw new RiemannContractError("SPEC_INVALID", message, { reason, ...details });
}

function exactKeys(obj: object, keys: readonly string[], where: string): void {
  const have = Object.keys(obj).sort();
  const want = [...keys].sort();
  if (have.length !== want.length || have.some((k, i) => k !== want[i])) fail("manifest_shape", `${where} has missing or out-of-schema fields.`);
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function validateEntry(entry: DatasetEntry): void {
  if (typeof entry !== "object" || entry === null) fail("manifest_shape", "Entry must be an object.");
  exactKeys(entry, ["fileId", "family", "sourceGroup", "split", "sha256", "byteLength", "layout", "provenance", "reconstructionBoundary"], "Entry");
  if (!isProjectRelativeId(entry.fileId)) fail("file_id", "fileId must be a project-relative identifier, never a host path.", { fileId: String(entry.fileId).slice(0, 80) });
  if (typeof entry.family !== "string" || !LABEL.test(entry.family)) fail("family", "family must be a short label.", { fileId: entry.fileId });
  if (!isProjectRelativeId(entry.sourceGroup)) fail("source_group", "sourceGroup must be a project-relative identifier.", { fileId: entry.fileId });
  if (!isSplit(entry.split)) fail("split", "split must be train, development or held_out.", { fileId: entry.fileId });
  if (!isSha256(entry.sha256)) fail("sha256", "sha256 must be 64 lowercase hex characters.", { fileId: entry.fileId });
  if (!isCount(entry.byteLength)) fail("byte_length", "byteLength must be a canonical Count.", { fileId: entry.fileId });
  if (entry.reconstructionBoundary !== "whole_file") fail("boundary", "v1 measures whole-file reconstruction only.", { fileId: entry.fileId });
  exactKeys(entry.layout ?? {}, ["dtype", "byteOrder"], "Entry layout");
  if (!(LAYOUT_DTYPES as readonly string[]).includes(entry.layout.dtype) || !["little", "none"].includes(entry.layout.byteOrder)) {
    fail("layout", "layout dtype/byteOrder is not recognised.", { fileId: entry.fileId });
  }
  const p = entry.provenance;
  if (p?.kind === "synthetic") {
    exactKeys(p, ["kind", "generatorId", "generatorVersion", "seed", "length"], "Synthetic provenance");
    const g = describeGenerator(p.generatorId);
    if (!g || g.version !== p.generatorVersion) fail("generator", "Synthetic provenance names an unknown generator or version.", { fileId: entry.fileId });
    if (typeof p.seed !== "string" || p.seed.length < 1 || p.seed.length > 200 || !Number.isSafeInteger(p.length) || p.length < 0) {
      fail("generator_params", "Synthetic provenance seed/length is invalid.", { fileId: entry.fileId });
    }
  } else if (p?.kind === "registered") {
    exactKeys(p, ["kind", "owner", "license", "acquisition"], "Registered provenance");
    for (const k of ["owner", "license", "acquisition"] as const) {
      if (typeof p[k] !== "string" || p[k].length < 1 || p[k].length > 200 || /[\\]|^\/|^~|^[A-Za-z]:/.test(p[k])) {
        fail("registered_provenance", "Registered provenance fields must be short labels without host paths.", { fileId: entry.fileId });
      }
    }
  } else fail("provenance", "provenance.kind must be synthetic or registered.", { fileId: entry.fileId });
}

/** Full structural validation: schema, unique fileIds in sorted order, limits, split rule. */
export function validateManifest(manifest: DatasetManifest): void {
  if (typeof manifest !== "object" || manifest === null) fail("manifest_shape", "Manifest must be an object.");
  exactKeys(manifest, ["schema", "datasetId", "splitRule", "entries"], "Manifest");
  if (manifest.schema !== DATASET_MANIFEST_SCHEMA) fail("schema", "Unknown dataset manifest schema.");
  if (!isProjectRelativeId(manifest.datasetId)) fail("dataset_id", "datasetId must be a project-relative identifier.");
  validateSplitRule(manifest.splitRule);
  exactKeys(manifest.splitRule, ["schema", "seed", "permille"], "Split rule");
  exactKeys(manifest.splitRule.permille, ["train", "development", "held_out"], "Split rule permille");
  if (!Array.isArray(manifest.entries) || manifest.entries.length > API_DATASET_ENTRIES_MAX) fail("entries", `A manifest holds at most ${API_DATASET_ENTRIES_MAX} entries.`);
  let prev = "";
  for (const e of manifest.entries) {
    validateEntry(e);
    if (e.fileId <= prev) fail("entry_order", "Entries must be unique and sorted by fileId.", { fileId: e.fileId });
    prev = e.fileId;
  }
  const bytes = canonicalizeJcs(manifest as unknown as JcsValue);
  if (bytes.length > API_DATASET_MANIFEST_MAX) throw new RiemannContractError("MANIFEST_LIMIT", "Dataset manifest exceeds 1 MiB.", { reason: "manifest_size" });
}

export function canonicalManifestBytes(manifest: DatasetManifest): Uint8Array {
  validateManifest(manifest);
  return canonicalizeJcs(manifest as unknown as JcsValue);
}

export function manifestSha256(manifest: DatasetManifest): Sha256 {
  return sha256Hex(canonicalManifestBytes(manifest));
}

// ---------------------------------------------------------------------------------------------------------------
// Drift

export type DriftKind = "missing" | "byte_length" | "sha256" | "unexpected";
export interface DriftFinding {
  fileId: string;
  kind: DriftKind;
  expected: string | null;
  observed: string | null;
}
export interface DriftReport {
  manifestSha256: Sha256;
  ok: boolean;
  checkedEntries: number;
  findings: DriftFinding[];
}

/**
 * Compares the observed bytes with every manifest entry in `fileIds` (default: all). Missing bytes, a changed length
 * and a changed digest are each named; bytes offered for a fileId outside the manifest are "unexpected".
 */
export function checkDrift(manifest: DatasetManifest, observed: ReadonlyMap<string, Uint8Array>, fileIds?: readonly string[]): DriftReport {
  const sha = manifestSha256(manifest);
  const wanted = new Set(fileIds ?? manifest.entries.map((e) => e.fileId));
  const findings: DriftFinding[] = [];
  let checked = 0;
  for (const e of manifest.entries) {
    if (!wanted.has(e.fileId)) continue;
    checked++;
    const bytes = observed.get(e.fileId);
    if (!bytes) { findings.push({ fileId: e.fileId, kind: "missing", expected: e.sha256, observed: null }); continue; }
    if (toCount(bytes.length) !== e.byteLength) findings.push({ fileId: e.fileId, kind: "byte_length", expected: e.byteLength, observed: toCount(bytes.length) });
    const h = sha256Hex(bytes);
    if (h !== e.sha256) findings.push({ fileId: e.fileId, kind: "sha256", expected: e.sha256, observed: h });
  }
  const known = new Set(manifest.entries.map((e) => e.fileId));
  for (const id of [...observed.keys()].sort()) {
    if (!known.has(id)) findings.push({ fileId: id, kind: "unexpected", expected: null, observed: null });
  }
  return { manifestSha256: sha, ok: findings.length === 0, checkedEntries: checked, findings };
}

/** Throws SOURCE_CHANGED naming the first drifted entry. */
export function assertNoDrift(report: DriftReport): void {
  if (report.ok) return;
  const f = report.findings[0];
  throw new RiemannContractError("SOURCE_CHANGED", `Manifest drift: ${f.fileId} (${f.kind}); the run is invalid.`, {
    reason: "manifest_drift", fileId: f.fileId, kind: f.kind, findings: report.findings.length,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Splits recheck and synthetic dataset construction

export interface SplitFinding {
  fileId: string;
  kind: "split_rule_mismatch" | "group_split_conflict" | "content_leak";
  detail: string;
}

/**
 * Recomputes every split from the frozen rule; also refuses a source group in two splits and identical bytes
 * (same SHA-256) in two different splits — exact leakage.
 */
export function verifySplits(manifest: DatasetManifest): { ok: boolean; findings: SplitFinding[]; familiesWithoutHeldOut: string[] } {
  validateManifest(manifest);
  const assigned = assignSplits(manifest.splitRule, manifest.entries);
  const findings: SplitFinding[] = [];
  const groupSplit = new Map<string, Split>();
  const shaSplit = new Map<string, { split: Split; fileId: string }>();
  for (const e of manifest.entries) {
    const key = `${e.family}\u0000${e.sourceGroup}`;
    if (assigned.get(key) !== e.split) findings.push({ fileId: e.fileId, kind: "split_rule_mismatch", detail: `recorded ${e.split}, rule gives ${assigned.get(key)}` });
    const g = groupSplit.get(key);
    if (g && g !== e.split) findings.push({ fileId: e.fileId, kind: "group_split_conflict", detail: `group ${e.sourceGroup} also in ${g}` });
    groupSplit.set(key, e.split);
    const s = shaSplit.get(e.sha256);
    if (s && s.split !== e.split) findings.push({ fileId: e.fileId, kind: "content_leak", detail: `identical bytes to ${s.fileId} in ${s.split}` });
    if (!s) shaSplit.set(e.sha256, { split: e.split, fileId: e.fileId });
  }
  const families = [...new Set(manifest.entries.map((e) => e.family))].sort();
  const familiesWithoutHeldOut = families.filter((f) => !manifest.entries.some((e) => e.family === f && e.split === "held_out"));
  return { ok: findings.length === 0, findings, familiesWithoutHeldOut };
}

export interface SyntheticFamilySpec {
  generatorId: string;
  files: number;
  length: number;
}

/**
 * Builds a synthetic manifest and its bytes. Each file is its own source group (`<generatorId>/g<i>`), seeded
 * `${seed}/${generatorId}/${i}`; splits come from the frozen rule. Entries are sorted by fileId.
 */
export function buildSyntheticDataset(input: {
  datasetId: string;
  seed: string;
  splitRule: SplitRule;
  families: readonly SyntheticFamilySpec[];
}): { manifest: DatasetManifest; files: Map<string, Uint8Array> } {
  validateSplitRule(input.splitRule);
  const drafts: { entry: Omit<DatasetEntry, "split">; bytes: Uint8Array }[] = [];
  for (const spec of input.families) {
    const g = describeGenerator(spec.generatorId);
    if (!g) fail("unknown_generator", "Unknown fixture generator.", { generatorId: spec.generatorId });
    if (!Number.isInteger(spec.files) || spec.files < 1 || spec.files > 256) fail("files", "files must be 1–256 per family spec.");
    for (let i = 0; i < spec.files; i++) {
      const seed = `${input.seed}/${g.generatorId}/${i}`;
      const fx = generateFixture(g.generatorId, g.version, seed, spec.length);
      drafts.push({
        bytes: fx.bytes,
        entry: {
          fileId: `${g.family}/${g.generatorId}-${String(i).padStart(3, "0")}`,
          family: g.family,
          sourceGroup: `${g.generatorId}/g${i}`,
          sha256: sha256Hex(fx.bytes),
          byteLength: toCount(fx.bytes.length),
          layout: { dtype: g.dtype, byteOrder: /le$/.test(g.dtype) ? "little" : "none" },
          provenance: { kind: "synthetic", generatorId: g.generatorId, generatorVersion: g.version, seed, length: spec.length },
          reconstructionBoundary: "whole_file",
        },
      });
    }
  }
  const splits = assignSplits(input.splitRule, drafts.map((d) => d.entry));
  const entries: DatasetEntry[] = drafts
    .map((d) => {
      const e = d.entry;
      return {
        fileId: e.fileId, family: e.family, sourceGroup: e.sourceGroup,
        split: splits.get(`${e.family}\u0000${e.sourceGroup}`) as Split,
        sha256: e.sha256, byteLength: e.byteLength, layout: e.layout, provenance: e.provenance,
        reconstructionBoundary: e.reconstructionBoundary,
      };
    })
    .sort((a, b) => (a.fileId < b.fileId ? -1 : a.fileId > b.fileId ? 1 : 0));
  const manifest: DatasetManifest = { schema: DATASET_MANIFEST_SCHEMA, datasetId: input.datasetId, splitRule: input.splitRule, entries };
  validateManifest(manifest);
  const files = new Map<string, Uint8Array>();
  for (const d of drafts) files.set(d.entry.fileId, d.bytes);
  return { manifest, files };
}

/** Regenerates the bytes of a synthetic entry from its recorded provenance (no stored payload needed). */
export function regenerateSyntheticEntry(entry: DatasetEntry): Uint8Array {
  if (entry.provenance.kind !== "synthetic") fail("not_synthetic", "Only synthetic entries can be regenerated.", { fileId: entry.fileId });
  const p = entry.provenance;
  return generateFixture(p.generatorId, p.generatorVersion, p.seed, p.length).bytes;
}
