/**
 * THE NATIVE ARM64 LEAN EXPORT-CHECK ROUTE (P00-T04, docs/riemann/00-mathematical-foundation.md §10). Pure data,
 * browser-safe: the pinned toolchain, the closed checker set, the closed target set and the fixture.
 *
 * What the route establishes, and nothing more: an exported proof file whose bytes match a pinned hash was ACCEPTED (or
 * REFUSED) by a named kernel binary whose bytes match the pinned Lean v4.35.0 release. Its result name is "locally
 * checked published export". It is not a source rebuild (Stage D), it does not show that the publisher's export came
 * from the pinned source revision, and it does not show that a published challenge export matches the challenge
 * source. Those stay separate, unrun stages.
 *
 * The provider (scripts/riemann/providers/lean-provider.mjs) re-verifies every pinned binary and shared object before
 * it runs one, decompresses a published export while hashing both the compressed and the decompressed bytes, and runs
 * each checker as a child of the Riemann owned-process scope (systemd-run --user --scope with MemoryMax, CPUQuota,
 * TasksMax and RuntimeMaxSec). No metaprogram from a proof source is ever executed: only the fixture below is
 * elaborated, and it is ours.
 */

/** The official release asset, pinned by its GitHub release asset digest (leanprover publishes no signature). */
export const LEAN_TOOLCHAIN_PIN = {
  providerId: "lean/v4.35.0",
  version: "v4.35.0",
  platform: "linux-aarch64",
  releaseCommit: "eb6cafb7290e8bd5f2937522d8d804f58f02bafc",
  archive: {
    url: "https://github.com/leanprover/lean4/releases/download/v4.35.0/lean-4.35.0-linux_aarch64.tar.zst",
    sha256: "c8f0f8a3920e839718b1343e6781fd80a3e9b1024fbcd7078eb30f54e806b028",
    size: 594868592,
  },
  /** Relative to the provider root (RIEMANN_PROVIDER_ROOT, default $HOME/.local/share/zerobandwidth/riemann-providers). */
  distDir: "lean/v4.35.0/dist",
  distManifestSha256: "58030a94787b6bb7fa8bac2de7beef4b2f6c51658827fea33b85cddc6de4a258",
  /** Re-hashed by the provider before every run: the executables it starts and the shared objects they load. */
  files: [
    { path: "bin/lean", sha256: "72d674b469a5732f69b4d6408c215040c227cc25b4c6b7c7826c16fe19e088b3", size: 13824 },
    { path: "bin/leanchecker", sha256: "525f3825e509584271babe5dfc397197ff703153de9d227e26e5b8d0b8a8904c", size: 71864 },
    { path: "bin/leanexport", sha256: "51fbcd9a90f152d4a166984fe03416a007ba0e69ecd45352dbd1cc269225e5d2", size: 748560 },
    { path: "bin/lean4lean", sha256: "4ab53d0ecba43b6b30ac4e7b481addd3eba6b3d4363e2565a7c33d411d3c8285", size: 41865848 },
    { path: "bin/con-leche", sha256: "1e65ffc8b0b3028741ed18750b6938d3a0eb11f67ae42aea4bcea85ecbb3bd8f", size: 20635600 },
    { path: "bin/con-ron", sha256: "dffb74c9f1ef654d69948beacd7865746a2144d560fe37fcfb84d4d374ad52c8", size: 2893600 },
    { path: "bin/nanoda_bin", sha256: "c240b74c152a6b5f5a3abc51045d325effff746b6db40d2fe46b84a10bd63610", size: 1345896 },
    { path: "lib/lean/libInit_shared.so", sha256: "666ab507cd0de8e99a60e5a02a1bf8753fd05f9f215c733d87a525acbfbfc1a0", size: 7040 },
    { path: "lib/lean/libLake_shared.so", sha256: "04df57bb0d177d2eaf3f566f5daf5cb2403d867aef02be0f493756dbf6f3c4fd", size: 15723272 },
    { path: "lib/lean/libleanshared_1.so", sha256: "6684dce2d05249b4dc65949dc4afeb5dbb367654f1f4869cc3bde69ab299b044", size: 7040 },
    { path: "lib/lean/libleanshared_2.so", sha256: "884247dd0cbdf9e371e6b993aadc55749cf9b36cf8a07fdcb6af6a95d9da44d2", size: 7040 },
    { path: "lib/lean/libleanshared.so", sha256: "fd65313b39ab6fc7c13e3bea8fdf6c9ff39e1e4e6e845be208fb61b1bd8005b7", size: 253836400 },
  ],
} as const;

export type LeanCheckerId = "leanchecker" | "lean4lean" | "con-leche" | "con-ron" | "nanoda";

export interface LeanChecker {
  id: LeanCheckerId;
  label: string;
  /** Path relative to the toolchain dist directory. */
  binary: string;
  /** Fixed argv before the export path (nanoda takes a config file instead; the provider writes it). */
  args: readonly string[];
  /** A line the checker prints only when it accepts; exit 0 without it is not an acceptance. */
  acceptPattern: string;
  /**
   * What the checker prints when it REFUSES a declaration (observed on the corrupted fixture, 2026-12-01). A non-zero
   * exit without it is a checker error (verdict "inconclusive"), never a refusal of the proof: on the first Spark run
   * nanoda exited 1 because it could not open its pretty-printer file, and that is not a verdict on anything.
   */
  rejectPattern: string;
  implementation: string;
}

/**
 * The five checkers the v4.35.0 release ships in bin/ (all prebuilt by the release; none built here). They differ in
 * implementation language and code base, which is what makes agreement informative; they are not independent of the
 * export file they all read.
 */
export const LEAN_CHECKERS: readonly LeanChecker[] = [
  { id: "leanchecker", label: "Lean default kernel (leanchecker --from-export)", binary: "bin/leanchecker", args: ["--from-export"], acceptPattern: "^Lean default kernel accepts the solution$", rejectPattern: "^(Lean default kernel rejects the solution|Quotient post-check rejects the solution)", implementation: "Lean's own C++ kernel replaying the export into an empty environment, then a quotient post-check" },
  { id: "con-ron", label: "con-ron --verified", binary: "bin/con-ron", args: ["--verified"], acceptPattern: "^con-ron: accepted (\\d+) declarations", rejectPattern: "^con-ron: rejected: ", implementation: "Rust arena checker; its pipeline carries a Lean-proved no-False theorem under stated hypotheses" },
  { id: "con-leche", label: "con-leche --verified", binary: "bin/con-leche", args: ["--verified"], acceptPattern: "^con-leche: accepted (\\d+) declarations", rejectPattern: "^con-leche: (invalid|rejected): ", implementation: "Checker written in Lean with a proved main theorem for --verified mode" },
  { id: "nanoda", label: "nanoda 0.4.19 (permitted axioms enforced)", binary: "bin/nanoda_bin", args: [], acceptPattern: "^Checked (\\d+) declarations with no errors", rejectPattern: "^thread 'main' .*panicked at src/(tc|env|inductive|quot)\\.rs", implementation: "Independent Rust type checker (ammkrn/nanoda_lib)" },
  { id: "lean4lean", label: "lean4lean --import", binary: "bin/lean4lean", args: ["--import"], acceptPattern: "^checked (\\d+) declarations", rejectPattern: "\\(kernel\\) ", implementation: "Lean kernel reimplemented in Lean (digama0/lean4lean)" },
];

export function leanChecker(id: string): LeanChecker | null {
  return LEAN_CHECKERS.find((c) => c.id === id) ?? null;
}

/** The axiom policy the publisher's comparator.json names (grh-lean@72fead10). */
export const PERMITTED_AXIOMS = ["propext", "Classical.choice", "Quot.sound"] as const;

/** The five entry points the condensed edition's comparator.json names, as top-level declarations of the export. */
export const RH_ENTRY_POINTS = [
  "riemannHypothesis",
  "riemannZeta_eq_zero_re",
  "LFunction_ne_zero_of_half_lt_re",
  "LFunction_eq_zero_re",
  "LFunction_eq_zero_re_of_isPrimitive",
] as const;

/**
 * What nanoda pretty-prints from a published export: the five entry points, the four Prop aliases they are stated
 * through (grh-compact/src/Statements.lean at 72fead10) and Mathlib's RiemannHypothesis. The same list for the
 * challenge and the solution export, so their printed statements can be compared line for line.
 */
export const RH_STATEMENT_DECLARATIONS = [
  ...RH_ENTRY_POINTS,
  "RiemannHypothesis",
  "RiemannZetaZerosOnLine",
  "DirichletLNonvanishingRightOfHalf",
  "DirichletLZerosOnLine",
  "PrimitiveDirichletLZerosOnLine",
] as const;

/** The fixture: our own two theorems, elaborated by the pinned `lean`, exported by the pinned `leanexport`. */
export const LEAN_FIXTURE = {
  module: "ZbFixture",
  source: "theorem zb_fixture_two_add_two : 2 + 2 = 4 := rfl\ntheorem zb_fixture_add_comm (a b : Nat) : a + b = b + a := Nat.add_comm a b\n",
  declarations: ["zb_fixture_two_add_two", "zb_fixture_add_comm"],
  /**
   * The corruption: the one `natVal` "4" line becomes "5", so zb_fixture_two_add_two claims 2 + 2 = 5 with the proof
   * `rfl`. Every checker must refuse the corrupted copy; a checker that accepts it does not qualify the pipeline.
   */
  corruption: { from: "\"natVal\":\"4\"", to: "\"natVal\":\"5\"" },
} as const;

export type LeanTargetId = "fixture/v1" | "grh-compact-challenge@mit-20261125" | "grh-compact-solution@mit-20261125";

export interface LeanExportTarget {
  targetId: LeanTargetId;
  label: string;
  kind: "fixture" | "published";
  /** Relative to the provider root; null for the fixture (built inside the attempt directory). */
  exportPath: string | null;
  compressedSha256: string | null;
  uncompressedSha256: string | null;
  uncompressedBytes: number | null;
  /** Declarations whose statements nanoda pretty-prints and whose presence the inventory records. */
  declarations: readonly string[];
  /** "permitted": only PERMITTED_AXIOMS may be used (unpermitted ones are skipped and fail any use). "all": a challenge whose proofs are `sorry`. */
  axiomPolicy: "permitted" | "all";
  /** The registry record this target's bytes are identified by. */
  sourceId: string | null;
  profileId: "proof-fixture-cpu/v1" | "proof-export-cpu/v1";
  note: string;
}

export const LEAN_EXPORT_TARGETS: readonly LeanExportTarget[] = [
  {
    targetId: "fixture/v1", label: "Self-made fixture (two toy theorems) and a corrupted copy", kind: "fixture",
    exportPath: null, compressedSha256: null, uncompressedSha256: null, uncompressedBytes: null,
    declarations: LEAN_FIXTURE.declarations, axiomPolicy: "permitted", sourceId: null, profileId: "proof-fixture-cpu/v1",
    note: "Qualifies the pipeline: each checker must accept the fixture and refuse its corrupted copy.",
  },
  {
    targetId: "grh-compact-challenge@mit-20261125", label: "Published challenge export (statements with sorry proofs)", kind: "published",
    exportPath: "grh-compact-exports/mit-20261125/challenge.ndjson.zst",
    compressedSha256: "ddc9f046c1f4f60954fad7e903075016488385fdccd3f571495a6250b7a15a05",
    uncompressedSha256: "20eb99a04b40f6afe1b44931e7ee82b15208542517dc588ace9634acffc41694",
    uncompressedBytes: 354827875,
    declarations: RH_STATEMENT_DECLARATIONS, axiomPolicy: "all", sourceId: "grh-compact-exports@mit-20261125-acquired", profileId: "proof-export-cpu/v1",
    note: "Its proofs are sorry: acceptance means the statements and the Mathlib definitions they use are well typed, not that anything is proved.",
  },
  {
    targetId: "grh-compact-solution@mit-20261125", label: "Published compact solution export (the five entry points and their proofs)", kind: "published",
    exportPath: "grh-compact-exports/mit-20261125/compact-solution.ndjson.zst",
    compressedSha256: "d558294b0c2c659b76118cc8af8aa24c42464a22e1c0180440fa46997a4518c3",
    uncompressedSha256: "ab7b4223b9bd748a1aa68bdb63afb6d6264121fc834aadba7ba3d3796c32115b",
    uncompressedBytes: 5172274528,
    declarations: RH_STATEMENT_DECLARATIONS, axiomPolicy: "permitted", sourceId: "grh-compact-exports@mit-20261125-acquired", profileId: "proof-export-cpu/v1",
    note: "Acceptance means every declaration in the published file type-checks with only the permitted axioms (nanoda enforces the list). It does not show the file came from grh-lean@72fead10.",
  },
];

export function leanExportTarget(id: string): LeanExportTarget | null {
  return LEAN_EXPORT_TARGETS.find((t) => t.targetId === id) ?? null;
}

/** The checks a request may ask for: the fixture runs every checker in one job; a published target, one checker per job. */
export const LEAN_FIXTURE_CHECKERS: readonly LeanCheckerId[] = LEAN_CHECKERS.map((c) => c.id);

/** The body of POST /api/riemann/computations for one Lean export check (the fixture takes no checker). */
export interface LeanCheckRequest {
  readonly apiVersion: "riemann-api/v1";
  readonly kind: "lean-export-check";
  readonly target: LeanTargetId;
  readonly checker?: LeanCheckerId;
}

/** A request from the closed target and checker sets, or the reason there is none. */
export function buildLeanCheckRequest(targetId: string, checker: string | null): { ok: true; request: LeanCheckRequest } | { ok: false; problem: string } {
  const target = leanExportTarget(targetId);
  if (!target) return { ok: false, problem: "Choose a target." };
  if (target.kind === "fixture") return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "lean-export-check", target: target.targetId } };
  const named = checker ? leanChecker(checker) : null;
  if (!named) return { ok: false, problem: "A published export is checked by one checker per run: choose a checker." };
  return { ok: true, request: { apiVersion: "riemann-api/v1", kind: "lean-export-check", target: target.targetId, checker: named.id } };
}

/**
 * What a check costs before it is admitted, in words. The export figures are the proof-export-cpu/v1 profile (20 GiB
 * RSS cap, 8 GiB scratch) plus the preflight's protected reserves, and the times the development runs measured on the
 * DGX Spark (lean-results.ts: 1,301–1,706 s per checker on the solution export).
 */
export function leanCheckCost(targetId: string): string {
  const target = leanExportTarget(targetId);
  if (!target) return "";
  if (target.kind === "fixture") return "Small: proof-fixture-cpu/v1 (2 GiB memory cap, 1 GiB scratch); one job runs every checker on the fixture and on its corrupted copy, in seconds.";
  return `${target.profileId}: needs about 28 GiB of free host memory and 9 GiB of scratch, and takes about 20–30 minutes per checker on the DGX Spark (the challenge export, under a minute). One checker per run, in the shared lane. The guardian may refuse it when host memory or scratch cannot hold it; then nothing starts.`;
}
