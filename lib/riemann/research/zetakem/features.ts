/**
 * THE FEATURES of H-ZK-1 (preregistration v2 §C, which moved v1's published screens into B⁺). Every feature's
 * definition is in FEATURE_DEFINITIONS; the feature sets per study are FEATURE_SETS (written into the dataset).
 * Sentinels for "not defined" are part of the definition and stated there; no feature encodes family identity.
 */
import { abdDeltaReq, dualDeltaReq, fatigueRatio, ntruPrimalDeltaReq, primalDeltaReq } from "./estimators.ts";
import type { FieldInvariants } from "./fields.ts";
import { orderMod, rootsMod } from "./poly.ts";
import { HZK_PROTOCOL, type ErrorModel, type SplitClass, type Study } from "./protocol.ts";
import { complianceRatio, ntruKeyVariance, rmsSigma, type FieldGeometry } from "./samplers.ts";

export const FEATURE_DEFINITIONS: Readonly<Record<string, string>> = {
  n: "Secret dimension over Z: the ring degree (1N, 1R) or rank × base degree = 2d (1M).",
  log2q: "log2 of the modulus q.",
  sigma: "RMS coefficient standard deviation of the instance's discrete error (1R, 1M; continuous variance + 1/12 for rounding) or of the NTRU key coefficients (1N).",
  samples: "Coefficient equations given to the primal attack (m = 2n for 1R, 2d·2 for 1M, n for NTRU's single h). Constant within a study, so the model drops it (listed).",
  delta_primal: "Primal uSVP required root-Hermite factor, ADPS16 at beta = 2 (estimators.ts primalDeltaReq; NTRU: ntruPrimalDeltaReq). Larger = easier.",
  delta_dual: "Dual required root-Hermite factor, MR09/LP11 closed form at eps = 0.01 (estimators.ts dualDeltaReq); NTRU treated as LWE with n samples.",
  log2_expansion: "log2 of the Lyubashevsky–Micciancio expansion factor EF_2(f) (exact infinity-operator norm of reduction mod f on degree <= 2n-2).",
  log2_norm_inf: "log2 of ||f||_inf.",
  is_cyclotomic: "1 iff K is isomorphic (nfisisom) to some Q(zeta_m) of degree n.",
  has_proper_subfield: "1 iff nfsubfields finds a subfield L with 1 < [L:Q] < n (the ABD16 / NTRU Prime screen).",
  largest_subfield_degree: "Degree of the largest proper subfield (1 when there is none).",
  split_full: "NTT splitting class: 1 iff q splits completely (every prime above q has residue degree 1).",
  split_inert: "1 iff q is in the field's inert class (C14; inert, or the largest minimum residue degree available).",
  fatigue_ratio: "1N: log q / log q*, q* = 0.0058·sigma^2·n^2.484 (Ducas–van Woerden 2021).",
  abd_delta: "1N: ABD16 predicted subfield-lattice delta_req, max over proper subfields of (sqrt(q)/E||(Nf,Ng)||)^(1/(2[L:Q])); 1.0 (impossible for any reduction) when K has no proper subfield.",
  compliance_ratio: "1R/1M: Peikert's compliance ratio r_min/2 (C10).",
  root_pm1: "1R/1M: 1 iff f has the root 1 or -1 mod q (the ELOS condition f(1) = 0 or f(-1) = 0 mod q).",
  log2_min_root_order: "1R/1M: log2 of the smallest multiplicative order of a NONZERO root of f mod q; log2(q-1) when f has no nonzero root mod q (sentinel: the largest possible order). A root 0 (q | f(0)) is carried by min_root_abs_frac = 0.",
  min_root_abs_frac: "1R/1M: smallest |centred root| / q over the roots of f mod q; 0.5 when f has no root mod q (sentinel: the largest possible value).",
  log10_kappa: "1R/1M: log10 of the condition number kappa(V_f) of the canonical-embedding Vandermonde (Rosca–Stehlé–Wallet conversion quantity).",
  z1_num_primes: "Z1: number of primes of K above q.",
  z1_num_deg1: "Z1: number of degree-1 primes above q.",
  z1_min_resdeg: "Z1: smallest residue degree above q.",
  z1_max_resdeg: "Z1: largest residue degree above q.",
  z2_log_abs_dK: "Z2: log |d_K| (nfdisc).",
  z2_root_disc: "Z2: root discriminant |d_K|^(1/n).",
  z2_log_index: "Z2: log of the index [O_K : Z[alpha]].",
  z3_log_min_abs_root: "Z3: log of min_i |sigma_i(alpha)| (archimedean places, polroots at 200 digits).",
  z3_log_root_spread: "Z3: log(max_i |sigma_i(alpha)| / min_i |sigma_i(alpha)|).",
  z4_log_h: "Z4: log of the class number h (bnfinit; GRH-CONDITIONAL value, not certified).",
  z4_log_R: "Z4: log of the regulator R (bnfinit; GRH-conditional).",
  z4_log_hR: "Z4: log(h·R), the zeta_K residue normalised by 2^r1 (2 pi)^r2 / (w sqrt|d_K|) (GRH-conditional).",
  z5_num_subfields: "Z5: number of proper subfields (nfsubfields).",
  z5_galois: "Z5: 1 iff K/Q is Galois (#nfgaloisconj = n).",
};

const COMMON_B = ["n", "log2q", "sigma", "samples", "delta_primal", "delta_dual", "log2_expansion", "log2_norm_inf"];
const COMMON_BPLUS_EXTRA = ["is_cyclotomic", "has_proper_subfield", "largest_subfield_degree", "split_full", "split_inert"];
const Z_ALL = ["z1_num_primes", "z1_num_deg1", "z1_min_resdeg", "z1_max_resdeg", "z2_log_abs_dK", "z2_root_disc", "z2_log_index",
  "z3_log_min_abs_root", "z3_log_root_spread", "z4_log_h", "z4_log_R", "z4_log_hR", "z5_num_subfields", "z5_galois"];
export const Z_GROUPS: Readonly<Record<string, string[]>> = {
  Z1: Z_ALL.filter((z) => z.startsWith("z1_")), Z2: Z_ALL.filter((z) => z.startsWith("z2_")), Z3: Z_ALL.filter((z) => z.startsWith("z3_")),
  Z4: Z_ALL.filter((z) => z.startsWith("z4_")), Z5: Z_ALL.filter((z) => z.startsWith("z5_")),
};

export const FEATURE_SETS: { B: Record<Study, string[]>; Bplus: Record<Study, string[]>; Z: Record<Study, string[]> } = {
  B: { "1N": COMMON_B, "1R": COMMON_B, "1M": COMMON_B },
  Bplus: {
    "1N": [...COMMON_B, ...COMMON_BPLUS_EXTRA, "fatigue_ratio", "abd_delta"],
    "1R": [...COMMON_B, ...COMMON_BPLUS_EXTRA, "compliance_ratio", "root_pm1", "log2_min_root_order", "min_root_abs_frac", "log10_kappa"],
    "1M": [...COMMON_B, ...COMMON_BPLUS_EXTRA, "compliance_ratio", "root_pm1", "log2_min_root_order", "min_root_abs_frac", "log10_kappa"],
  },
  Z: { "1N": Z_ALL, "1R": Z_ALL, "1M": Z_ALL },
};

export function geometryOf(inv: FieldInvariants): FieldGeometry {
  return { n: inv.n, tweak: inv.tweak, tweakSingularMax: inv.tweakSingularMax, tweakSingularMin: inv.tweakSingularMin };
}

/** Parameters the hardness estimators use for one (study, field, model, q). */
export function hardness(study: Study, inv: FieldInvariants, model: ErrorModel, q: number): { n: number; m: number; sigma: number; deltaPrimal: number; deltaDual: number; fatigue: number | null } {
  if (study === "1N") {
    const v = ntruKeyVariance(model);
    return { n: inv.n, m: inv.n, sigma: Math.sqrt(v), deltaPrimal: ntruPrimalDeltaReq(inv.n, q, v), deltaDual: dualDeltaReq({ n: inv.n, q, sigma: Math.sqrt(v) }), fatigue: fatigueRatio(q, inv.n, v) };
  }
  const sigma = rmsSigma(model, geometryOf(inv));
  const n = study === "1R" ? inv.n : 2 * inv.n;
  const m = study === "1R" ? HZK_PROTOCOL.samples.primalRingSamples1R * inv.n : HZK_PROTOCOL.samples.primalModuleRows1M * inv.n;
  return { n, m, sigma, deltaPrimal: primalDeltaReq({ n, m, q, sigmaS: sigma, sigmaE: sigma }), deltaDual: dualDeltaReq({ n, q, sigma }), fatigue: null };
}

export function instanceFeatures(study: Study, inv: FieldInvariants, phi: readonly number[], model: ErrorModel, q: number, splitClass: SplitClass): Record<string, number> {
  const hd = hardness(study, inv, model, q);
  const degs = inv.survey[String(q)];
  if (!degs) throw new Error(`${inv.fieldId}: q = ${q} not in the survey`);
  const abs = inv.absEmbeddings;
  const minAbs = Math.min(...abs);
  const maxAbs = Math.max(...abs);
  const f: Record<string, number> = {
    n: hd.n,
    log2q: Math.log2(q),
    sigma: hd.sigma,
    samples: hd.m,
    delta_primal: hd.deltaPrimal,
    delta_dual: hd.deltaDual,
    log2_expansion: Math.log2(Number(inv.expansion2)),
    log2_norm_inf: Math.log2(Number(inv.normInf)),
    is_cyclotomic: inv.cyclotomicM > 0 ? 1 : 0,
    has_proper_subfield: inv.subfieldCount > 0 ? 1 : 0,
    largest_subfield_degree: inv.largestSubfieldDegree,
    split_full: splitClass === "split" ? 1 : 0,
    split_inert: splitClass === "inert" ? 1 : 0,
    z1_num_primes: degs.length,
    z1_num_deg1: degs.filter((d) => d === 1).length,
    z1_min_resdeg: degs[0],
    z1_max_resdeg: degs[degs.length - 1],
    z2_log_abs_dK: inv.logAbsDK,
    z2_root_disc: inv.rootDisc,
    z2_log_index: Math.log(Number(inv.index)),
    z3_log_min_abs_root: Math.log(minAbs),
    z3_log_root_spread: Math.log(maxAbs / minAbs),
    z4_log_h: Math.log(Number(inv.h)),
    z4_log_R: Math.log(inv.regulator),
    z4_log_hR: Math.log(Number(inv.h)) + Math.log(inv.regulator),
    z5_num_subfields: inv.subfieldCount,
    z5_galois: inv.galois ? 1 : 0,
  };
  if (study === "1N") {
    f.fatigue_ratio = hd.fatigue as number;
    f.abd_delta = abdDeltaReq(q, inv.subfields) ?? 1;
  } else {
    const roots = rootsMod(phi, q);
    f.compliance_ratio = complianceRatio(model, geometryOf(inv));
    f.root_pm1 = roots.includes(1) || roots.includes(q - 1) ? 1 : 0;
    const nonzero = roots.filter((r) => r !== 0);
    f.log2_min_root_order = nonzero.length ? Math.log2(Math.min(...nonzero.map((r) => orderMod(r, q)))) : Math.log2(q - 1);
    f.min_root_abs_frac = roots.length ? Math.min(...roots.map((r) => Math.min(r, q - r) / q)) : 0.5;
    f.log10_kappa = Math.log10(inv.kappaV);
  }
  for (const [k, v] of Object.entries(f)) if (!Number.isFinite(v)) throw new Error(`${inv.fieldId} q=${q}: feature ${k} is not finite`);
  return f;
}
