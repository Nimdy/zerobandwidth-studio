/**
 * Riemann Engine mathematical source registry (P00-T02, MATH-001). Pure data, browser-safe.
 *
 * Six INDEPENDENT dimensions per record (docs/riemann/00-mathematical-foundation.md §1). No field upgrades another:
 * a URL is not a verification, a repository licence is not a per-revision licence, a publisher's hash is not a
 * locally computed hash, an external check is not a local check.
 *
 * Observation scope of every record below (2026-12-01): the revision, commit date, tree object, lean-toolchain and
 * lake-manifest pins were READ FROM GITHUB'S API for the exact commit. No source bytes were acquired into research
 * storage, so `locallyComputedSha256` is null everywhere and `localVerification` is "not_run" or "resource_blocked".
 * A refresh of any of these creates a new record (new `sourceId` suffix); it never overwrites this one.
 */

export type SourceStatus = "unresolved" | "located" | "pinned" | "withdrawn";
export type StatementStatus = "unreviewed" | "matched" | "mismatch";
export type ExternalVerification = "none" | "reported" | "logs_archived";
export type LocalVerification = "not_run" | "partial" | "passed" | "failed" | "resource_blocked";
export type AlgorithmStatus = "none" | "specified" | "reference_checked" | "measured" | "rejected";
export type AdoptionStatus = "research_only" | "eligible" | "adopted" | "retired";
export type LicenseStatus = "unresolved" | "repository_declared" | "revision_file_observed" | "not_present_at_revision";

export interface SourceRecord {
  schemaVersion: 1;
  sourceId: string;
  /**
   * "research_document" (2026-12-03): this repository's own recorded research result, pinned by its commit.
   * "external_research_note" (2026-12-03): an unrefereed research note published outside this repository and pinned
   * by its commit, read as the first statement of a result this project credits (Theorem L: PR #17 of
   * MuncleUscles/post-quantum-signatures).
   */
  kind: "formal_source" | "formal_dependency" | "verification_report" | "endorsement" | "navigation_aid" | "reference_data" | "research_document" | "external_research_note";
  title: string;
  url: string;
  /** Full immutable commit SHA when the source is a git revision; null when not applicable or unknown. */
  revision: string | null;
  /** Git tree object of `revision`, as reported by the host. Identity of the tree, not a content hash we computed. */
  treeObject: string | null;
  committedAt: string | null;
  /** UTC instant this project read the metadata above. */
  observedAt: string;
  observationScope: string;
  toolchain: string | null;
  /** Key dependency pins as recorded in the revision's lake-manifest.json. */
  dependencyPins: ReadonlyArray<{ name: string; url: string; revision: string }>;
  publisherClaimedHash: { algorithm: "sha256"; value: string; claimedBy: string; observedByThisProject: boolean } | null;
  locallyComputedSha256: string | null;
  licenseExpression: string | null;
  licenseStatus: LicenseStatus;
  licenseNote: string;
  sourceStatus: SourceStatus;
  statementStatus: StatementStatus;
  externalVerification: ExternalVerification;
  localVerification: LocalVerification;
  localVerificationReason: string | null;
  algorithmStatus: AlgorithmStatus;
  adoptionStatus: AdoptionStatus;
  notes: string;
}

const OBSERVED = "2026-12-01T11:20:00Z";
const META_SCOPE = "GitHub API commit, tree, lean-toolchain and lake-manifest read for this exact revision; no bytes acquired, nothing built or checked locally.";

const MATHLIB_56A = "56a005855ea17e0b0958f73ec801ae140b0a1679";

/**
 * Why local replay is blocked on the DGX Spark today, each cause concrete and checkable. These block ONLY the local-
 * verification claim (and tasks that need it); they do not touch the external reports or baseline engineering.
 */
export const LOCAL_REPLAY_BLOCKERS: readonly string[] = [
  "The source-rebuild route (`lake comparator --paranoid`, and the end-to-end Schoenfeld project's judge) sandboxes the build with bubblewrap user namespaces, which AppArmor restricts on the Spark; host security policy is not changed for this program. That blocks Stage D (local rebuild) and anything that needs it.",
  "The export route (below) needs no sandbox and runs no metaprogram from a proof source, so it is NOT blocked: the pinned Lean v4.35.0 aarch64 toolchain installs into an isolated provider directory (scripts/riemann/providers/acquire-lean.sh; installed on the project's DGX Spark 2026-12-01; an installation without it refuses a check with that instruction). Its release ships all five checkers prebuilt, nanoda included (an earlier note here said nanoda had no build path on the Spark: superseded).",
  "No published export exists for the Schoenfeld equivalence repository or the end-to-end Schoenfeld project; checking them locally needs a source build (Mathlib, both repositories, their metaprograms) that this route excludes.",
  "Reported scale (MIT condensed page, not Spark forecasts): compact lean4lean ~7 GB; Lean's kernel on the readable export ~30 min under 8 GB; compact `comparator --paranoid` 2 h 11 min on a 192-core machine; readable lean4lean peak 332 GB.",
];

/**
 * The native ARM64 export-check route (P00-T04; lib/riemann/research/proof/lean-route.ts owns its pins, and
 * lean-results.ts its recorded runs): the pinned aarch64 toolchain and the publisher's compact exports (hash-checked),
 * a self-made fixture first, then the solution export one checker per governed job, inside the Riemann owned-process
 * scope with explicit memory/disk/time budgets. Result scope: "locally checked published export" — distinct from a
 * local source rebuild and from full replay.
 */
export const ARM64_EXPORT_ROUTE: readonly string[] = [
  "Stage 0: toolchain lean-4.35.0-linux_aarch64.tar.zst (594,868,592 bytes, sha256 c8f0f8a3…e806b028 = the GitHub release asset digest; no signature published) into lean/v4.35.0/ under the provider root; 17,925 installed files pinned by one manifest hash; no PATH change.",
  "Stage 1: a self-made fixture (two toy theorems, elaborated and exported by the pinned lean/leanexport) checked by all five checkers, plus a corrupted copy (2 + 2 = 5) that each must refuse.",
  "Stage 2: challenge.ndjson.zst (sha256 ddc9f046…f970d0; decompressed 20eb99a0…fc41694, 354,827,875 bytes) and compact-solution.ndjson.zst (sha256 d558294b…bf2d3b; decompressed ab7b4223…c32115b, 5,172,274,528 bytes), verified against the publisher's SHA256SUMS and exports.sha256 on acquisition and again by the provider on every run.",
  "Stage 3: one governed job per checker on the solution export (Lean kernel, con-ron, con-leche, nanoda with the permitted-axiom list, lean4lean), each with the proof-export-cpu/v1 profile and a preflight that refuses when host memory or scratch cannot hold it.",
  "Out of scope of this route: rebuilding the source (Stage D), producing our own challenge export (needs Mathlib oleans), and a statement comparison by con-leche/con-ron --compare (their compare builds are not in the release).",
];

const INITIAL_SOURCE_RECORDS: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "rh-community-original@40e56bab",
    kind: "formal_source",
    title: "Lean community riemann-hypothesis: original submission mirror",
    url: "https://github.com/leanprover-community/riemann-hypothesis/tree/40e56bab026552e089d7afcfeff08d2defb9c005",
    revision: "40e56bab026552e089d7afcfeff08d2defb9c005",
    treeObject: "e517b335d21898fd2506ad538a1e1775c0aaa4e4",
    committedAt: "2026-11-20T14:36:09Z",
    observedAt: OBSERVED,
    observationScope: META_SCOPE,
    toolchain: "leanprover/lean4:v4.33.1",
    dependencyPins: [
      { name: "mathlib", url: "https://github.com/leanprover-community/mathlib4", revision: "0df444a360eaa60ab8c11dca51a86af692955474" },
      { name: "batteries", url: "https://github.com/leanprover-community/batteries", revision: "4488d40d070b9700d4d5a6aa342f0d40c31b2a2d" },
      { name: "Qq", url: "https://github.com/leanprover-community/quote4", revision: "92c15be17b7caf78c2ad767ec40f89052d908d81" },
      { name: "aesop", url: "https://github.com/leanprover-community/aesop", revision: "3448c0bcc5ce01b2d1546e483ec3620e32df3d0e" },
    ],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "not_present_at_revision",
    licenseNote: "GitHub reports Apache-2.0 for the repository's current default branch, but the tree at this revision has no LICENSE/NOTICE file (top level: lake-manifest.json, lakefile.toml, lean-toolchain, src/). Terms for this revision are unresolved; nothing is vendored. Licence of the quoted text (owner decision D11, 2026-12-06): every statement the catalog quotes with this location is verbatim in grh-lean@72fead10 (Apache-2.0, LICENSE blob 261eeb9e), whose grh-compact/src/Statements.lean is the same Git blob (1cd1bce9) as src/Statements.lean here; the quotes are taken under that licence and this revision is cited as a location only.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "resource_blocked",
    localVerificationReason: "Blocked on this host (see why local replay is blocked here). The readable original is the most expensive edition; it is not the first local candidate.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "Commit message 'Mirror the submission exactly as published'. src/Statements.lean and src/Main.lean read; Main proves the five entry points from Supplements.Kernels.MainTheoremsAll.",
  },
  {
    schemaVersion: 1,
    sourceId: "grh-lean-condensed@72fead10",
    kind: "formal_source",
    title: "grh-lean (Sernau): readable grh/ and compact grh-compact/ Lake projects",
    url: "https://github.com/lsernau/grh-lean/tree/72fead102f663d5c7a407964a13dc0cf9d977207",
    revision: "72fead102f663d5c7a407964a13dc0cf9d977207",
    treeObject: "5eb1240f03e791edd3fc7aa84a3a7d8dc3997b7f",
    committedAt: "2026-11-25T20:38:07Z",
    observedAt: OBSERVED,
    observationScope: META_SCOPE,
    toolchain: "leanprover/lean4:v4.35.0 (both grh/ and grh-compact/)",
    dependencyPins: [
      { name: "mathlib", url: "https://github.com/leanprover-community/mathlib4", revision: MATHLIB_56A },
      { name: "batteries", url: "https://github.com/leanprover-community/batteries", revision: "66e469188fe07963e5cf666c7d4433f45b8131c5" },
      { name: "Qq", url: "https://github.com/leanprover-community/quote4", revision: "dce0ad79c486cb1fb504af04f953c3466b0c6db8" },
      { name: "aesop", url: "https://github.com/leanprover-community/aesop", revision: "4a174c490d8707121c4a9290800489f105d85e07" },
    ],
    publisherClaimedHash: {
      algorithm: "sha256",
      value: "9138cf2f5862e64f823ed676e8d37333c0717e1a13cd8f74f6b735ab2d1ba57c",
      claimedBy: "MIT condensed checking report (https://math.mit.edu/~drew/shortgrh/), as relayed in the owner's 2026-12-01 kickoff",
      observedByThisProject: false,
    },
    locallyComputedSha256: null,
    licenseExpression: "Apache-2.0",
    licenseStatus: "revision_file_observed",
    licenseNote: "LICENSE (Apache 2.0 text) present at the revision root and in grh/ and grh-compact/; each also carries NOTICE and ATTRIBUTION.md, not yet reviewed. Dependencies' terms not reviewed.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "resource_blocked",
    localVerificationReason: "Blocked on this host (see why local replay is blocked here). grh-compact/ is the first local candidate; its published exports can be checked by the ARM64 export route.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "grh/Challenge.lean and grh-compact/Challenge.lean are byte-identical (diffed 2026-12-01). comparator.json names the five entry points, permitted axioms propext, Quot.sound, Classical.choice, enable_nanoda true. Statements.lean definitions are textually identical to the original's; equivalence of the underlying Mathlib definitions across 0df444a3 and 56a00585 is NOT established.",
  },
  {
    schemaVersion: 1,
    sourceId: "mathlib4@56a00585",
    kind: "formal_dependency",
    title: "Mathlib 4 at the v4.35.0 toolchain bump",
    url: `https://github.com/leanprover-community/mathlib4/tree/${MATHLIB_56A}`,
    revision: MATHLIB_56A,
    treeObject: "0db52fa68e6b0c5b917c22bc6383325391a00610",
    committedAt: "2026-10-13T13:08:46Z",
    observedAt: OBSERVED,
    observationScope: META_SCOPE,
    toolchain: "leanprover/lean4:v4.35.0",
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: "Apache-2.0",
    licenseStatus: "repository_declared",
    licenseNote: "Repository-level declaration only; the revision's own LICENSE file was not read.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "Owns the definitions RiemannHypothesis, riemannZeta, DirichletCharacter.LFunction, Chebyshev.psi used by the condensed and Schoenfeld statements.",
  },
  {
    schemaVersion: 1,
    sourceId: "schoenfeld-rh-lean@0e52d7b1",
    kind: "formal_source",
    title: "schoenfeld-rh-lean (Sutherland): Schoenfeld's bound is equivalent to RH",
    url: "https://github.com/AndrewVSutherland/schoenfeld-rh-lean/tree/0e52d7b1a83fb548f6395546828a923a2e3d9627",
    revision: "0e52d7b1a83fb548f6395546828a923a2e3d9627",
    treeObject: "82a00a5359033c51e28ea3fade48f9dc02d85007",
    committedAt: "2026-11-26T17:06:44Z",
    observedAt: OBSERVED,
    observationScope: META_SCOPE,
    toolchain: "leanprover/lean4:v4.35.0",
    dependencyPins: [
      { name: "mathlib", url: "https://github.com/leanprover-community/mathlib4", revision: MATHLIB_56A },
      { name: "PrimeNumberTheoremAnd (vendored, byte-identical per THIRD_PARTY.md)", url: "https://github.com/AlexKontorovich/PrimeNumberTheoremAnd", revision: "a4fb6989b07e9c76b511807ae93e33e25b820e9b" },
      { name: "rh-prime-error Converse.lean (vendored with provenance comment)", url: "https://github.com/AIOvernight/rh-prime-error", revision: "c55887da891944dc9f9cc42de53b2216744e746b" },
    ],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: "Apache-2.0",
    licenseStatus: "revision_file_observed",
    licenseNote: "LICENSE, NOTICE and THIRD_PARTY.md present at the revision; THIRD_PARTY.md states all vendored code is Apache-2.0 and that no GPL-3.0 or unlicensed file is included. Not independently audited.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "resource_blocked",
    localVerificationReason: "Blocked on this host (see why local replay is blocked here): its published recipe rebuilds the source under bubblewrap, which needs user namespaces the Spark restricts.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "THIS REVISION PROVES ONLY THE EQUIVALENCE schoenfeld_strict_bound_iff_riemannHypothesis; it does not import an RH proof. The unconditional bound needs that equivalence composed with a proof of RiemannHypothesis (e.g. the condensed revision); that composition is the separately published end-to-end project (schoenfeld-bound-end-to-end@mit-20261126), externally reported.",
  },
  {
    schemaVersion: 1,
    sourceId: "rh-community-current@1bba94a5",
    kind: "formal_source",
    title: "Lean community riemann-hypothesis: current main (moving maintenance lineage)",
    url: "https://github.com/leanprover-community/riemann-hypothesis/tree/1bba94a5c23c5e4186a856d805d746fe3125cef2",
    revision: "1bba94a5c23c5e4186a856d805d746fe3125cef2",
    treeObject: "a762398adf9af5c00c9a4df5c42d96e2e1d53bff",
    committedAt: "2026-12-01T11:06:09Z",
    observedAt: OBSERVED,
    observationScope: "GitHub API commit and tree read only.",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: "Apache-2.0",
    licenseStatus: "repository_declared",
    licenseNote: "Repository-level declaration; revision files not read.",
    sourceStatus: "located",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "A different tree from the checked revisions. No external check result is attributed to this lineage.",
  },
  {
    schemaVersion: 1,
    sourceId: "lean-fro-mathlib-joint-statement",
    kind: "endorsement",
    title: "Lean FRO / Mathlib Initiative joint statement on the RH formalization",
    url: "https://leanprover-community.github.io/blog/posts/riemann-hypothesis/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: OBSERVED,
    observationScope: "URL recorded from the owner kickoff and the blueprint; page content not re-read by this record.",
    toolchain: null, dependencyPins: [], publisherClaimedHash: null, locallyComputedSha256: null,
    licenseExpression: null, licenseStatus: "unresolved", licenseNote: "Not redistributed; linked only.",
    sourceStatus: "located", statementStatus: "unreviewed", externalVerification: "reported",
    localVerification: "not_run", localVerificationReason: null, algorithmStatus: "none", adoptionStatus: "research_only",
    notes: "An endorsement of correctness, not a local verification and not an algorithm.",
  },
  {
    schemaVersion: 1,
    sourceId: "mit-original-check-report",
    kind: "verification_report",
    title: "Sutherland: independent check of the original submission",
    url: "https://math.mit.edu/~drew/grh/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: OBSERVED,
    observationScope: "URL recorded; report content not archived by this project.",
    toolchain: null, dependencyPins: [], publisherClaimedHash: null, locallyComputedSha256: null,
    licenseExpression: null, licenseStatus: "unresolved", licenseNote: "Linked only.",
    sourceStatus: "located", statementStatus: "unreviewed", externalVerification: "reported",
    localVerification: "not_run", localVerificationReason: null, algorithmStatus: "none", adoptionStatus: "research_only",
    notes: "Reported (kickoff): readable original's lean4lean stage ~332 GB. External scope only.",
  },
  {
    schemaVersion: 1,
    sourceId: "mit-condensed-schoenfeld-report",
    kind: "verification_report",
    title: "Sutherland: condensed GRH and Schoenfeld check reports",
    url: "https://math.mit.edu/~drew/shortgrh/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: OBSERVED,
    observationScope: "URL recorded; report content not archived by this project.",
    toolchain: null, dependencyPins: [], publisherClaimedHash: null, locallyComputedSha256: null,
    licenseExpression: null, licenseStatus: "unresolved", licenseNote: "Linked only.",
    sourceStatus: "located", statementStatus: "unreviewed", externalVerification: "reported",
    localVerification: "not_run", localVerificationReason: null, algorithmStatus: "none", adoptionStatus: "research_only",
    notes: "Reported (kickoff): compact lean4lean ~7 GB, full compact check ~2.5 h on an external 16-core desktop. Not Spark forecasts.",
  },
  {
    schemaVersion: 1,
    sourceId: "rh-lean-roadmap",
    kind: "navigation_aid",
    title: "RH Lean roadmap (exposition)",
    url: "https://rh-lean-roadmap.github.io/rh-lean-roadmap/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: OBSERVED,
    observationScope: "URL recorded.",
    toolchain: null, dependencyPins: [], publisherClaimedHash: null, locallyComputedSha256: null,
    licenseExpression: null, licenseStatus: "unresolved", licenseNote: "Linked only.",
    sourceStatus: "located", statementStatus: "unreviewed", externalVerification: "none",
    localVerification: "not_run", localVerificationReason: null, algorithmStatus: "none", adoptionStatus: "research_only",
    notes: "Navigation only; not an independent proof check.",
  },
];

/** Added 2026-12-01 (owner direction): the end-to-end Schoenfeld project and the published exports. */
export const SOURCE_RECORDS_ADDENDUM: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "schoenfeld-bound-end-to-end@mit-20261126",
    kind: "formal_source",
    title: "Sutherland: end-to-end project proving the Schoenfeld bound from the compact RH proof",
    url: "https://math.mit.edu/~drew/shortgrh/schoenfeld-bound.tar.gz",
    revision: null, treeObject: null, committedAt: null,
    observedAt: "2026-12-01T12:40:00Z",
    observationScope: "Described on https://math.mit.edu/~drew/shortgrh/ (page updated 2026-11-27 17:27 UTC), read 2026-12-01. Archive (2,727 bytes per the page) not downloaded; the page gives no SHA-256.",
    toolchain: "leanprover/lean4:v4.35.0",
    dependencyPins: [
      { name: "grh-lean (unmodified)", url: "https://github.com/lsernau/grh-lean", revision: "72fead102f663d5c7a407964a13dc0cf9d977207" },
      { name: "schoenfeld-rh-lean (unmodified)", url: "https://github.com/AndrewVSutherland/schoenfeld-rh-lean", revision: "0e52d7b1a83fb548f6395546828a923a2e3d9627" },
    ],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "Archive not read; its terms are unknown here. Both cloned repositories are Apache-2.0 at their revisions.",
    sourceStatus: "located",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "Challenge, one-line solution, config and a setup script that clones both repositories unmodified; the judge compiles both from source. Reported: lake comparator --paranoid 'Your solution is okay!', exit 0 at 2026-11-26 19:51:20 UTC, 2 h 26 min on a 16-core desktop, 9,929 build jobs, 206,292 declarations. Proves `schoenfeld_strict_bound` using `riemannHypothesis` from the compact edition.",
  },
  {
    schemaVersion: 1,
    sourceId: "grh-compact-exports@mit-20261125",
    kind: "reference_data",
    title: "Published lean4export exports of the compact GRH proof and its challenge",
    url: "https://math.mit.edu/~drew/shortgrh/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: "2026-12-01T12:40:00Z",
    observationScope: "Hashes and sizes as printed on the MIT condensed page; nothing downloaded.",
    toolchain: "leanprover/lean4:v4.35.0",
    dependencyPins: [{ name: "grh-lean", url: "https://github.com/lsernau/grh-lean", revision: "72fead102f663d5c7a407964a13dc0cf9d977207" }],
    publisherClaimedHash: {
      algorithm: "sha256",
      value: "ab7b4223b9bd748a1aa68bdb63afb6d6264121fc834aadba7ba3d3796c32115b",
      claimedBy: "MIT condensed page: compact-solution.ndjson.zst (664.1 MB; 5,172,274,528 bytes unpacked). challenge.ndjson.zst sha256 20eb99a04b40f6afe1b44931e7ee82b15208542517dc588ace9634acffc41694 (same for both editions).",
      observedByThisProject: true,
    },
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "Exports derive from Apache-2.0 sources; the files' own terms are not stated on the page.",
    sourceStatus: "located",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "not_run",
    localVerificationReason: "Deferred by the owner until after baseline integration; see ARM64_EXPORT_ROUTE.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "The export route checks published proof objects with a kernel without rebuilding the source. Its result would be 'locally checked export', never 'local source rebuild' or 'full replay'.",
  },
];

/**
 * Added 2026-12-01 (P00-T04): the bytes of the published exports and of the end-to-end Schoenfeld archive, ACQUIRED
 * and hashed here. These supersede the identity fields of grh-compact-exports@mit-20261125 and
 * schoenfeld-bound-end-to-end@mit-20261126 above, which stay as they were recorded. CORRECTION: the record above names
 * ab7b4223… as the hash of compact-solution.ndjson.zst; it is the hash of the DECOMPRESSED export (the page's
 * exports.sha256). The .zst file's own hash is d558294b… (the page's SHA256SUMS). Both were verified on acquisition.
 */
export const SOURCE_RECORDS_ACQUIRED: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "grh-compact-exports@mit-20261125-acquired",
    kind: "reference_data",
    title: "Published compact GRH exports, acquired and hashed (challenge and compact solution)",
    url: "https://math.mit.edu/~drew/shortgrh/",
    revision: null, treeObject: null, committedAt: null,
    observedAt: "2026-12-01T20:08:04Z",
    observationScope: "Downloaded over HTTPS into riemann-providers/grh-compact-exports/mit-20261125/ by scripts/riemann/providers/acquire-lean.sh --exports; every byte hashed locally, compressed and decompressed.",
    toolchain: "leanprover/lean4:v4.35.0 (lean4export 3.1.0 format, lean githash eb6cafb7, read from the exports' first line)",
    dependencyPins: [{ name: "grh-lean (per the page)", url: "https://github.com/lsernau/grh-lean", revision: "72fead102f663d5c7a407964a13dc0cf9d977207" }],
    publisherClaimedHash: {
      algorithm: "sha256",
      value: "ab7b4223b9bd748a1aa68bdb63afb6d6264121fc834aadba7ba3d3796c32115b",
      claimedBy: "exports.sha256 on the MIT condensed page (the DECOMPRESSED compact solution; the challenge's is 20eb99a0…fc41694). Both equal the locally computed SHA-256 of the decompressed streams.",
      observedByThisProject: true,
    },
    locallyComputedSha256: "d558294b0c2c659b76118cc8af8aa24c42464a22e1c0180440fa46997a4518c3",
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "Exports derive from Apache-2.0 sources; the files' own terms are not stated on the page. Kept outside the repository; not redistributed.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "partial",
    localVerificationReason: "Development record (P00-T04, 2026-12-01/02, governed runs on the project's DGX Spark; not run on another installation): the compact solution export was accepted by all five bundled checkers — con-ron --verified and con-leche --verified (204,583 declarations each), leanchecker, lean4lean, and nanoda with only propext, Classical.choice and Quot.sound permitted — and declares only those three axioms; the challenge export was accepted by Lean's kernel, lean4lean and nanoda with every axiom permitted (its proofs are sorry: well-typedness only). Locally checked published export, not a source rebuild. Results: lib/riemann/research/proof/lean-results.ts.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "locallyComputedSha256 is compact-solution.ndjson.zst (664,051,500 bytes), equal to its SHA256SUMS line. challenge.ndjson.zst: 46,679,352 bytes, sha256 ddc9f046c1f4f60954fad7e903075016488385fdccd3f571495a6250b7a15a05 (= SHA256SUMS). Decompressed: compact 5,172,274,528 bytes sha256 ab7b4223…; challenge 354,827,875 bytes sha256 20eb99a0…. Neither SHA256SUMS nor exports.sha256 is signed; both are pinned by our own hash in scripts/riemann/dependency-lock.json.",
  },
  {
    schemaVersion: 1,
    sourceId: "schoenfeld-bound-end-to-end@mit-20261126-acquired",
    kind: "formal_source",
    title: "End-to-end Schoenfeld project archive, acquired and read",
    url: "https://math.mit.edu/~drew/shortgrh/schoenfeld-bound.tar.gz",
    revision: null, treeObject: null, committedAt: null,
    observedAt: "2026-12-01T20:08:04Z",
    observationScope: "Archive (2,727 bytes) downloaded and hashed; its eight files read (BoundChallenge.lean, BoundSolution.lean, comparator.json, lakefile.toml, lake-manifest.json, lean-toolchain, setup.sh, README.md). Nothing built.",
    toolchain: "leanprover/lean4:v4.35.0",
    dependencyPins: [
      { name: "grh-lean (cloned by setup.sh, grh-compact)", url: "https://github.com/lsernau/grh-lean", revision: "72fead102f663d5c7a407964a13dc0cf9d977207" },
      { name: "schoenfeld-rh-lean (cloned by setup.sh)", url: "https://github.com/AndrewVSutherland/schoenfeld-rh-lean", revision: "0e52d7b1a83fb548f6395546828a923a2e3d9627" },
      { name: "mathlib", url: "https://github.com/leanprover-community/mathlib4", revision: MATHLIB_56A },
    ],
    publisherClaimedHash: null,
    locallyComputedSha256: "0c1fcdea71d15fa40abfadda964e654eddb1961596f095335314a14cb1d62ee6",
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "The archive carries no licence file; both repositories it clones are Apache-2.0 at their revisions. Owner decision D11 (2026-12-06): nothing from the archive is quoted; the strict bound's proposition is quoted from schoenfeld-rh-lean@0e52d7b1 (Apache-2.0).",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "reported",
    localVerification: "resource_blocked",
    localVerificationReason: "No export of this project is published, so the export route cannot check it; a local check needs the source build its judge runs (Mathlib cache, both repositories' metaprograms) inside bubblewrap, which the Spark's AppArmor policy blocks and this program does not change.",
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "The SHA-256 equals the archive's line in the page's SHA256SUMS (the page itself prints none; the earlier record said 'no published hash' — SHA256SUMS lists it). comparator.json: theorem_names [schoenfeld_strict_bound], permitted_axioms propext, Quot.sound, Classical.choice. BoundSolution proves it as SchoenfeldRH.schoenfeldBoundStrict_iff_riemannHypothesis.mpr riemannHypothesis. BoundChallenge's statement is textually the catalog's statementSource.",
  },
];

/**
 * This repository's own research documents a theorem record reads its statement from (2026-12-03): pinned by the
 * commit that recorded them, never an external publisher's word.
 */
export const SOURCE_RECORDS_RESEARCH: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "h-crypto-2-h-zk-4-results@87081eb2",
    kind: "research_document",
    title: "H-CRYPTO-2 / H-ZK-4 results: Theorem T, its proof, and the recorded certificates",
    url: "docs/riemann/research/H-CRYPTO-2-H-ZK-4-results-2026-12-03.md",
    revision: "87081eb2fb874414f7a9197f8db109d217bd30ce",
    treeObject: null,
    committedAt: "2026-12-03",
    observedAt: "2026-12-03T14:00:00Z",
    observationScope: "This repository's own document at the commit that recorded it; §1 states and proves Theorem T, §2–§4 record the offline qualification run qual-80e1f2d8.",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "The repository's own document; licensing is paused (owner, 2026-12-02).",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "reference_checked",
    adoptionStatus: "research_only",
    notes: "Superseded as the proof's home by the Theorem T research note (h-crypto-2-theorem-t-note@99a9db92); this record is kept as the statement as first recorded. A paper proof, not formalized. The certificate's two implementations (scripts/riemann/research/injcert.py and injcert-closed.gp) agreed on all 184 evaluated published sets; the Lab's TypeScript port (lib/riemann/research/atlas/key-space.ts) reproduces every recorded W exactly (tests/riemann-key-space.test.mjs).",
  },
];

/** The Theorem T research note after its independent review (appended 2026-12-03, H-ZK-5 integration). */
export const SOURCE_RECORDS_RESEARCH_NOTES: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "h-crypto-2-theorem-t-note@99a9db92",
    kind: "research_document",
    title: "Theorem T research note: statement, proof as revised after independent review, verification and novelty",
    url: "docs/riemann/research/H-CRYPTO-2-theorem-T-note-2026-12-03.md",
    revision: "99a9db923fbda5526100ba82e6e419fdb7e3a3eb",
    treeObject: null,
    committedAt: "2026-12-03",
    observedAt: "2026-12-03T16:00:00Z",
    observationScope: "This repository's own note at the commit that last revised it; §8 answers the independent review (docs/riemann/research/H-CRYPTO-2-theorem-T-review-2026-12-03.md, commit 14560cb2).",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "The repository's own document; licensing is paused (owner, 2026-12-02).",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "reference_checked",
    adoptionStatus: "research_only",
    notes: "Independent review (an agent that did not share the derivation): correct; bound attained with equality at p = 23, ℓ = 3; citation slips fixed; odd-ℓ scope added. Novelty: ingredients published (Hedayat–Arpin–Scheidler 2025 one-prime case, Onuki–Aikawa–Takagi 2020 mechanism); the multi-prime certificate and its application to deployed sets not found. A paper proof, not formalized.",
  },
];

const THEOREM_L_LICENCE_NOTE = "The repository's own document; licensing is paused (owner, 2026-12-02).";

/**
 * The sources of Theorems L, G and N (appended 2026-12-03, programme closure): the public note that first stated
 * Theorem L, and this repository's manuscript and independent review.
 */
export const SOURCE_RECORDS_THEOREM_L: readonly SourceRecord[] = [
  {
    schemaVersion: 1,
    sourceId: "pqsig-pr17-note@150bce99",
    kind: "external_research_note",
    title: "post-quantum-signatures PR #17: sharp average-cost, dominance-security and proof-friendly aggregation limits for hash-chain encodings (note)",
    url: "https://github.com/MuncleUscles/post-quantum-signatures/blob/150bce9924226df29612b62132b4b4c16996a902/research/notes/average-cost-dominance-security-limits.md",
    revision: "150bce9924226df29612b62132b4b4c16996a902",
    treeObject: null,
    committedAt: "2026-11-28T21:35:51Z",
    observedAt: "2026-12-03T00:00:00Z",
    observationScope: "The note at the merge commit of PR #17 (by Amarudinn, base branch research, head 9f7f226d08b0e3b6d6341a7bafad7aced9cf346f), fetched through gh api on 2026-12-03 (time of day not recorded) and read in full; the file has one commit on the research branch, so it was not edited after the merge. docs/riemann/research/theorem-L/PR17-COMPARISON.md §1.",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: "486a8b10c6745ccc5c3f57a0b3d3d1cb01ceaa27f85618512b0c610e3431f2fe",
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: "Not read; the note is cited and credited, never redistributed by this repository.",
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "An unrefereed note that says it is not Lean-checked; its submission JSON says of ePrint 2025/889 that only the public abstract or summary was read. Its Theorem 2 is the inequality and the floor of Theorem L at G = 1, which this project credits to it. locallyComputedSha256 is the copy in the DGX research library (qualification/research-library-20261203/data/pqsig-pr17-average-cost-dominance-security-limits.md), byte-identical to the note at the merge commit.",
  },
  {
    schemaVersion: 1,
    sourceId: "theorem-l-manuscript@81209dfd",
    kind: "research_document",
    title: "Theorem L manuscript: a verification floor for incomparable chain encodings, with the PR #17 comparison",
    url: "docs/riemann/research/theorem-L/MANUSCRIPT.md",
    revision: "81209dfd1877574a8c0a9049db9cb91b9d48ff9f",
    treeObject: null,
    committedAt: "2026-12-04T01:25:04Z",
    observedAt: "2026-12-04T01:25:04Z",
    observationScope: "This repository's own private working manuscript and its line-by-line comparison with PR #17 (docs/riemann/research/theorem-L/PR17-COMPARISON.md), at the commit that narrowed the priority claims; tables computed on the DGX Spark by docs/riemann/research/theorem-L/scripts/.",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: THEOREM_L_LICENCE_NOTE,
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "Private, not for publication or submission. Theorem L at G = 1 is credited to PR #17 (SAME); Theorems G and N are stronger forms of statements in that note (WEAKER IN THE NOTE); the comparison with KKW25 Theorem 1, the w-cap finding and the non-antichain counterexamples are this project's (OURS ONLY). No prototype was built (CONSTRUCTIVE-ASSESSMENT.md). Paper proofs, not formalized.",
  },
  {
    schemaVersion: 1,
    sourceId: "theorem-l-review@f328e01e",
    kind: "research_document",
    title: "Independent review of Theorem L (discovery round 2)",
    url: "docs/riemann/research/theorem-L/REVIEW-independent.md",
    revision: "f328e01e292c92ce0a6dd21eeea4433deb9b3508",
    treeObject: null,
    committedAt: "2026-12-03T23:22:00Z",
    observedAt: "2026-12-03T23:22:00Z",
    observationScope: "This repository's record of an independent AI reviewer agent's attempt to break Theorem L as stated in discovery round 2 (R2-hash-ots.md §2); its computations ran on the DGX Spark (qualification/theorem-L-review-20261203/). It predates the manuscript's Theorems G and N.",
    toolchain: null,
    dependencyPins: [],
    publisherClaimedHash: null,
    locallyComputedSha256: null,
    licenseExpression: null,
    licenseStatus: "unresolved",
    licenseNote: THEOREM_L_LICENCE_NOTE,
    sourceStatus: "pinned",
    statementStatus: "unreviewed",
    externalVerification: "none",
    localVerification: "not_run",
    localVerificationReason: null,
    algorithmStatus: "none",
    adoptionStatus: "research_only",
    notes: "Verdict: correct with three small repairs; no counterexample among strictly incomparable codes; the floor fails for codes that are not antichains (nine small cases); the grinding identity holds only as an inequality (Wald), which is Theorem G's key step. An AI review, not an external peer review or a formal proof check.",
  },
];

/** Every record, oldest first. A refresh appends a new record; it never rewrites one above. */
export const SOURCE_RECORDS: readonly SourceRecord[] = [...INITIAL_SOURCE_RECORDS, ...SOURCE_RECORDS_ADDENDUM, ...SOURCE_RECORDS_ACQUIRED, ...SOURCE_RECORDS_RESEARCH, ...SOURCE_RECORDS_RESEARCH_NOTES, ...SOURCE_RECORDS_THEOREM_L];

export function sourceRecord(sourceId: string): SourceRecord | null {
  return SOURCE_RECORDS.find((r) => r.sourceId === sourceId) ?? null;
}
