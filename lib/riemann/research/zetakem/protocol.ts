/**
 * H-CRYPTO-2 / H-ZK-1: THE PROTOCOL RECORD of the measurement engine (riemann-hzk-protocol/v1).
 *
 * Executes preregistration v2 (docs/riemann/research/H-CRYPTO-2-preregistration-v2-2026-12-02.md), which amends v1
 * (…-2026-12-02.md); v1 §§2–5 apply where v2 is silent. Every choice the preregistration left open is listed in
 * `choices` with its reason, so a reviewer reads them in one place. The grids, widths, constants and λ below are
 * FROZEN before the qualification run (`frozen` and `frozenAt`); a change is a new protocol version, never an edit.
 *
 * The record is pure data: the CLI (scripts/riemann/research/hzk-build.mjs) hashes it into the manifest, and a later
 * governed lane can wrap the same record the way lib/riemann/research/consequences/protocol.ts is wrapped.
 */

export const HZK_PROTOCOL_SCHEMA = "riemann-hzk-protocol/v1";
export const FROZEN_SEED = "H-CRYPTO-2/v1";

export type Study = "1N" | "1R" | "1M";
export type ErrorModel = "compliant" | "coefficient" | "narrow";
export type SplitClass = "split" | "inert" | "mixed";
export const STUDIES: readonly Study[] = ["1N", "1R", "1M"];
export const ERROR_MODELS: readonly ErrorModel[] = ["compliant", "coefficient", "narrow"];
export const SPLIT_CLASSES: readonly SplitClass[] = ["split", "inert", "mixed"];

export const ATTACKS: Readonly<Record<Study, readonly string[]>> = {
  "1N": ["A1", "A1full"],
  "1R": ["A2", "A3"],
  "1M": ["A2M", "A3M"],
};

export const HZK_PROTOCOL = {
  schema: HZK_PROTOCOL_SCHEMA,
  protocolId: "h-zk-1-engine/v1",
  preregistration: {
    v1: "docs/riemann/research/H-CRYPTO-2-preregistration-2026-12-02.md (commit add32686)",
    v2: "docs/riemann/research/H-CRYPTO-2-preregistration-v2-2026-12-02.md (commit 81269df5)",
  },
  seed: FROZEN_SEED,
  /** Frozen after the development run of 2026-12-02 (grids, widths, constants, λ); a change is a new version. */
  frozen: true,
  frozenAt: "2026-12-02" as string | null,

  families: {
    /** Ring degrees n of studies 1N and 1R (v1 §2: 16 ≤ n ≤ 32). */
    degrees: [16, 24, 32],
    /** Study 1M: base rings of degree n/2. */
    moduleDegrees: [8, 12, 16],
    development: {
      D1: { rule: "x^n + 1", n1R: [16, 32], n1M: [8, 16] },
      D2: { rule: "Phi_p", p1R: [17], p1M: [17] },
      D3: { rule: "x^p - x - 1", p1R: [17, 23, 31], p1M: [11, 13] },
      D4: { rule: "x^n + a*x^k + b irreducible, 0 < |a|, |b| <= 5, 1 <= k < n", perDegree: 6, coefficientBound: 5 },
      D5: { rule: "g(x^2), g monic random irreducible of degree n/2, coefficients in [-3, 3], g(0) != 0", perDegree: 4, coefficientBound: 3 },
    },
    heldOut: {
      H1: { rule: "Phi_m, m neither a power of two nor prime", m1R: { 16: [40, 48, 60], 24: [35, 45, 56, 72], 32: [51, 80, 96, 120] }, m1M: { 8: [15, 20, 24], 12: [21, 28, 36], 16: [40, 48, 60] } },
      H2: { rule: "x^n + a*x^i + b*x^j + c*x^k + d irreducible, n > i > j > k >= 1, a, b, c, d in [-3, 3] \\ {0}", perDegree: 6, coefficientBound: 3 },
      H3: { rule: "one tower g(x^3), g monic random irreducible of degree n/3 (coefficients in [-3, 3], g(0) != 0), and x^n - c, c in {2, 3, 5}", towerDegree1R: 24, towerDegree1M: 12, towers: 1, pureC: [2, 3, 5] },
    },
    /** Candidate draws per accepted random field before the generator gives up (recorded, never silent). */
    maxCandidates: 10_000,
  },

  /** Peikert 2016 (ePrint 2016/351) Condition (5.1): Gaussian parameter r >= 2 in the canonical embedding of R^vee,
   *  rho_r(x) = exp(-pi ||x||^2 / r^2) (his Sec. 2.1), so each real coordinate has standard deviation r / sqrt(2 pi). */
  peikertWidth: 2,

  errorModels: {
    /** E-compliant: dual form, spherical D_r on H at r = peikertWidth, tweaked by t = f'(alpha) into Z[alpha], rounded
     *  coordinate-wise. Secret: the same distribution (normal form). */
    compliantR: 2,
    /** E-coefficient: spherical continuous Gaussian on the COEFFICIENTS with parameter 2·sqrt(n) (equal to the compliant
     *  tweaked error exactly when f = x^n + 1, and to the plain-LWE width of Peikert's Thm 5.1), rounded. */
    coefficientParameterPerSqrtN: 2,
    /** E-narrow: E-coefficient scaled by nu < 1 (below Peikert's width). */
    narrowNu: 0.25,
    /** NTRU keys. E-compliant: fixed-weight ternary of weight round(density·n); E-coefficient: rounded Gaussian with the
     *  same variance (i.i.d. coefficients); E-narrow: fixed-weight ternary of weight round(ntruNarrowDensity·n). f is
     *  redrawn until invertible mod q and g until nonzero (counts recorded). */
    ntruDensity: 2 / 3,
    ntruNarrowDensity: 1 / 3,
  },

  moduli: {
    /** Primes considered: 3 <= q <= surveyMax with q not dividing poldisc(f) (unramified, coprime to the index). */
    surveyMax: 65536,
    /** Primes per (field, error model, hardness bin, decomposition class): the closest to the bin centre. */
    primesPerCell: 3,
    /** 1R / 1M: bins of the primal required root-Hermite factor (ADPS16 at beta = 2); [centre, half-width]. */
    primalDeltaBins: [[1.0225, 0.0025], [1.0275, 0.0025], [1.0325, 0.0025], [1.0375, 0.0025]] as [number, number][],
    /** 1M: its own primal bins (the module primal lattice has d = 2n + 1; LLL's transition sits higher). */
    modulePrimalDeltaBins: [[1.0275, 0.0025], [1.0325, 0.0025], [1.0375, 0.0025], [1.0425, 0.0025]] as [number, number][],
    /** 1N: bins of the overstretch ratio log q / log q* (Ducas–van Woerden fatigue point q*); [centre, half-width]. */
    fatigueRatioBins: [[1.5, 0.1], [2.0, 0.1], [2.5, 0.1], [3.0, 0.1], [3.5, 0.1], [4.5, 0.1]] as [number, number][],
  },

  samples: {
    /** 1R primal: m = 2n coefficient equations (two ring samples), v1 §3 A3. */
    primalRingSamples1R: 2,
    /** 1M primal: A in R_q^{2x2} (v2 §A). */
    primalModuleRows1M: 2,
    /** A2 / A2-M: samples given to the chi-square distinguisher. */
    chiSquareSamples: 2048,
    /** Expected count per chi-square cell: cells = min(q, floor(samples / this)). */
    chiSquareMinExpected: 10,
    /** Kannan embedding constant t of the primal lattice. */
    embeddingT: 1,
  },

  attacks: {
    /** A2 / A2-M: family-wise level over guesses and roots (Bonferroni), v1 §3. */
    chiSquareAlpha: 0.001,
    /** LLL (PARI qflll, default parameters delta = 0.99) is the reduction of A1, A1-full, A3, A3-M. */
    lll: "qflll(M) with PARI defaults",
    /** Wall budget per attack per instance (ms); an attack that exceeds it is recorded as a failure with reason. */
    budgetMs: { A1: 120_000, A1full: 60_000, A2: 60_000, A3: 60_000, A2M: 120_000, A3M: 60_000 },
    /** A2 / A2-M are not started when guesses × roots × samples × 2 (the uniform check) exceeds this (label 0,
     *  recorded as "over the operation budget"); the wall budget above still applies to every run. */
    chiSquareMaxOps: 4e10,
  },

  estimators: {
    /** Ducas–van Woerden 2021 concrete fatigue point, general-secret form q* = 0.0058 · sigma^2 · n^2.484
     *  (= 0.004 · n^2.484 for ternary sigma^2 = 2/3). */
    fatigueConstant: 0.0058,
    fatigueExponent: 2.484,
    /** Dual: Micciancio–Regev 2009 / Lindner–Peikert 2011 closed form at distinguishing advantage epsilon. */
    dualEpsilon: 0.01,
    /** ADPS16 block size for LLL. */
    primalBeta: 2,
    /** Key pairs drawn per field (field-level stream) for the ABD16 expected subfield norm. */
    abdKeyDraws: 16,
  },

  controls: {
    /** PC-1 / PC-M: f = x^n + q − 1 with q − 1 squarefree (Eisenstein, so irreducible), under E-narrow. */
    pc1Degrees: [16, 32],
    pcmDegrees: [8, 16],
    pc1PrimesPerDegree: 3,
    pc1InstancesPerPrime: 2,
    /** PC-2: x^n + 1 NTRU at the largest fatigue-ratio bin. */
    pc2Degrees: [16, 32],
    pc2InstancesPerDegree: 6,
    /** NC-3: per family, the count of E-compliant A2 distinguishes must not be significantly above the nominal
     *  family-wise size: one-sided binomial P(Binom(N, alpha) >= S) > nc3Level. Every distinguish is listed. */
    nc3Level: 0.001,
  },

  /**
   * Endpoint informativeness (preregistration v3 amendment, owner 2026-12-02; analysis.ts informativeness(), the
   * checker's identical rule). Evaluated on development E-compliant instances: a hardness bin is kept iff at least
   * 10 fields have both outcomes in it and the minority class is at least 10 % of its instances; the kept bins pooled
   * must pass the same tests; otherwise the endpoint's verdict is "uninformative at the tested parameter scale".
   * `developmentOutcome` is the result on the frozen development data (2026-12-02); the build refuses a qualification
   * whose development data gives a different outcome.
   */
  informativeness: {
    minFieldsWithBoth: 10,
    minMinorityFraction: 0.1,
    developmentOutcome: {
      "1N/A1": { analysable: false, keptBins: [] as number[] },
      "1N/A1full": { analysable: true, keptBins: [0] },
      "1R/A2": { analysable: false, keptBins: [] as number[] },
      "1R/A3": { analysable: true, keptBins: [1] },
      "1M/A2M": { analysable: false, keptBins: [] as number[] },
      "1M/A3M": { analysable: true, keptBins: [0, 1, 2] },
    },
  },

  /**
   * Held-out design (preregistration v3 §5, recorded by the lead 2026-12-03 BEFORE held-out access): option A, the
   * planned families H1/H2/H3 with their v2 generation rules and the 2-of-3 family rule. No feasible design reached
   * power >= 0.8 and null resolution >= 0.8 (power study §2.3), so every Tier-2 outcome carries the achieved values
   * below and the label "underpowered". Values: development-only power study, 3 x 11 cell, 200 simulations.
   */
  heldOutDesign: {
    option: "A",
    preregistration: "H-CRYPTO-2-preregistration-v3-2026-12-02.md",
    label: "underpowered",
    achieved: {
      "1N/A1full": { power: 0.1, nullResolution: 0.32 },
      "1R/A3": { power: 0.05, nullResolution: 0.01 },
      "1M/A3M": { power: 0.17, nullResolution: 0.13 },
    } as Record<string, { power: number; nullResolution: number }>,
    reading:
      "A no-added-value or inconclusive verdict is not evidence that zeta invariants carry no information: H-ZK-1 as designed cannot distinguish a negative result from an underpowered one at this scale.",
  },

  analysis: {
    seed: "18225097394578061733",
    lambda: 1.0,
    bootstrap: 2000,
    permutations: 200,
  },

  power: {
    /** v2 grid (owner 2026-12-02): held-out families × fields per family. */
    families: [3, 4, 5, 6],
    fieldsPerFamily: [6, 11, 20, 35, 60, 120, 200],
    simulations: 200,
    injectedDeltaAuc: 0.05,
    seed: "H-CRYPTO-2/v1/power",
    /** The owner's adequacy rule: POWER >= 0.8 AND NULL RESOLUTION >= 0.8 at the planned size. */
    adequacy: 0.8,
  },
} as const;

export type HzkProtocol = typeof HZK_PROTOCOL;

/**
 * Choices beyond the preregistration's text, each with its reason (reported to the lead; any change is a new
 * protocol version recorded BEFORE qualification).
 */
export const HZK_CHOICES: readonly { id: string; choice: string; reason: string }[] = [
  { id: "C01-degrees", choice: "Studies 1N/1R use n in {16, 24, 32}; 1M base degrees d = n/2 in {8, 12, 16}.", reason: "v1 lists H1 at n = 16, 24, 32 and D4/D5 'per n'; 1M is 'base rings of degree n/2' (v2 task)." },
  { id: "C02-H3", choice: "H3 = one tower g(x^3) at n = 24 plus x^24 - c for c in {2, 3, 5} (4 fields; 1M: d = 12).", reason: "Reads '(n in {24})' as applying to the whole H3 line; gives 11 + 18 + 4 = 33 held-out fields, the lead's planned count." },
  { id: "C03-1M-families", choice: "1M families at d in {8, 12, 16}: D1 x^d+1 (d = 8, 16); D2 Phi_17; D3 x^p-x-1, p in {11, 13}; D4/D5 6/4 per d; H1 Phi_m for every m with phi(m) = d, m neither prime nor a power of two, m != 2 mod 4 ({15,20,24}, {21,28,36}, {40,48,60}); H2 6 per d; H3 one tower at d = 12 and x^12 - c.", reason: "The preregistration names only the degree; each family keeps its generation rule at the module's base degree." },
  { id: "C04-distinct", choice: "Within the development set no two fields are isomorphic (nfisisom); a random candidate isomorphic to an accepted one is rejected and the next drawn.", reason: "f(x) and f(-x) give the same field; a duplicated field would count twice." },
  { id: "C05-random-coefficients", choice: "D5 and H3-tower g: monic, other coefficients uniform in [-3, 3], g(0) != 0, g(x^k) irreducible.", reason: "v1 says 'g random irreducible' without a coefficient law." },
  { id: "C06-peikert-width", choice: "Peikert's width = Condition (5.1) of Peikert 2016: r = 2 for D_r on H (rho_r = exp(-pi||x||^2/r^2)); E-compliant uses exactly r = 2.", reason: "His Theorem 5.2: for any ideal of norm <= 2^n and r >= 2, the error mod qR^vee is within 2^-2n of uniform." },
  { id: "C07-order", choice: "R = Z[x]/(f) (the order Z[alpha], as the preregistration defines instances over Z_q[x]/(f)); dual Z[alpha]^vee = f'(alpha)^-1 Z[alpha] (Euler); tweak t = f'(alpha). Moduli are coprime to poldisc(f), so every prime above q is coprime to the conductor; Peikert's Thm 5.2 proof then applies verbatim (for x in P^-1, xP O_K is in O_K, so |N(x)| >= N(P)^-1).", reason: "Monogenic O_K is not required by the preregistration; this keeps every family." },
  { id: "C08-secret", choice: "RLWE/MLWE secrets are drawn from the error distribution of the instance's model (normal form).", reason: "The standard normal form (ACPS09, LPR13); keeps primal secret and error comparable." },
  { id: "C09-coefficient-models", choice: "E-coefficient: coefficient Gaussian of parameter 2 sqrt(n) (std 2 sqrt(n)/sqrt(2 pi)), rounded; E-narrow: nu = 1/4 of that.", reason: "E-coefficient equals E-compliant for x^n+1 exactly, as v2 §B states it should." },
  { id: "C10-compliance-ratio", choice: "Peikert's compliance ratio = r_min / 2, r_min the smallest Gaussian parameter of the instance's error over all directions of H in R^vee coordinates (an elliptical Gaussian dominates the spherical D_rmin).", reason: "v2: 'error width over the bound in his theorem'; defined for every error model." },
  { id: "C11-primal", choice: "Primal delta_req: ADPS16 condition sqrt(beta/d)·||target|| <= delta^(2beta-d)·Vol^(1/d) at beta = 2 (LLL), Bai–Galbraith embedding d = n + m + 1, Vol = q^m·t, ||target||^2 = n sigma_s^2 + m sigma_e^2 + t^2, sigma = RMS coefficient std of the instance's model (including rounding).", reason: "v2 names ADPS16; LLL is the attack's reduction, so beta = 2 gives a closed form." },
  { id: "C12-dual", choice: "Dual delta_req: MR09/LP11 closed form lg delta = lg^2(c)/(4 n lg q), c = (q/s)·sqrt(ln(1/eps)/pi), s = sqrt(2 pi)·sigma, eps = 0.01.", reason: "The lattice-estimator's dual estimate optimises beta and m numerically with a cost model; its root-Hermite requirement at optimal m is this closed form." },
  { id: "C13-bins", choice: "Matched hardness for 1R/1M binned on the PRIMAL delta_req only (dual recorded as a B feature); q chosen per (field, error model, bin, class).", reason: "q is the only free parameter per cell; primal and dual move together in q." },
  { id: "C14-classes", choice: "Decomposition class from the residue degrees of the primes above q: split = all degree 1; inert = the field's most inert pattern available (largest minimum residue degree in the prime survey; = n when an inert prime exists); mixed = everything else.", reason: "v1 'inert or largest residue degree available'; fully split primes do not exist in range for S_n fields, so classes are 'where they exist'." },
  { id: "C15-samples", choice: "A3: m = 2n (two ring samples); A3-M: the 2x2 module instance; A2/A2-M: 2048 further samples under the same secret; cells = min(q, floor(2048/10)).", reason: "The chi-square test needs many samples; v1/v2 fix the primal sample counts only." },
  { id: "C16-A2M", choice: "A2-M guesses the pair (s1(alpha), s2(alpha)) in Z_q^2 at each root; Bonferroni over q^2·(#roots).", reason: "'Applied per component at each root': each module row b_k = a_k1 s1 + a_k2 s2 + e_k is evaluated at the root." },
  { id: "C17-ntru-keys", choice: "NTRU E-compliant keys: fixed weight round(2n/3) ternary (DvW's sigma^2 = 2/3); E-coefficient: i.i.d. rounded Gaussian of std sqrt(2/3); E-narrow: fixed weight round(n/3) ternary (variance 1/3); f redrawn until invertible mod q, g until nonzero (counts recorded).", reason: "v2 fixes 'ternary at a fixed density'; the two other NTRU strata are not specified. (A first development scan with E-narrow = rounded Gaussian of std 0.41 produced g = 0 and other degenerate keys; changed before any frozen run.)" },
  { id: "C18-A1-success", choice: "A1 / A1-full success: some LLL basis vector (x, y) with x != 0 and ||(x, y)||^2 <= q whose lift (D·x, centred D·x·h mod q) satisfies D·x·g = y'·f EXACTLY in Z[x]/(f) (a vector of the key sublattice), D the denominator of x in the power basis.", reason: "v1's criterion; 'the lift is verified' made exact." },
  { id: "C19-abd-screen", choice: "ABD16 predicted delta_req = max over proper subfields L of (sqrt(q)/E||(N f, N g)||)^(1/(2[L:Q])), the expectation over 16 field-level key draws in nfinit(L)'s integral basis.", reason: "ABD16's sufficient condition (a vector shorter than q/||(Nf,Ng)|| lies in the key sublattice) with LLL modelled as delta^(2d)·det^(1/(2d)); the paper text could not be fetched (HTTP 403), to be checked by the lead." },
  { id: "C20-fatigue", choice: "q* = 0.0058·sigma^2·n^2.484 (DvW21's general-secret concrete fatigue point; = 0.004·n^2.484 at sigma^2 = 2/3); ratio = log q / log q*. Fitted at far larger n than 16–32: used as the matching axis only.", reason: "v2 §B." },
  { id: "C21-KF17", choice: "No Kirchner–Fouque 2017 criterion is included: it is asymptotic and gives no computable threshold at n <= 32.", reason: "v2 §C leaves it to development; decided before any data." },
  { id: "C22-NC3", choice: "NC-3 passes iff in every family the number of E-compliant A2 distinguishes S satisfies P(Binom(N, 0.001) >= S) > 0.001; every distinguish is listed.", reason: "A per-instance test at level 0.001 run on ~10^3 instances has expected false positives near 1; zero is not a valid requirement of a size-0.001 test." },
  { id: "C23-PC", choice: "PC-1, PC-M and PC-2 pass only if EVERY control instance is broken.", reason: "Positive controls validate the attack code; a partial break is reported as INVALID." },
  { id: "C24-NC12", choice: "NC-1 and NC-2 (analysis-level) are computed only when held-out data exists (qualification), with their own streams, outside the checker's PRNG order.", reason: "They need held-out ΔAUC; the checker's frozen stream order must not change." },
  { id: "C25-H1-1R-list", choice: "H1 for 1N/1R keeps v1's explicit m lists.", reason: "Frozen in v1." },
  { id: "C26-B-dual", choice: "B (Tier 1 baseline) includes the dual delta_req beside v1's list (n, log2 q, sigma, samples, primal delta_req, expansion factor, ||f||_inf).", reason: "v2 §C names the dual estimate as conventional screening; B is a subset of B+." },
  { id: "C27-PC2-n32", choice: "PC-2 at n = 32 uses the largest ratio the q <= 65,536 survey reaches (3.63), not 4.5.", reason: "q* = 21 at n = 32, so ratio 4.5 needs q near 10^6, outside the survey and the 2^26 arithmetic bound." },
  { id: "C28-informativeness", choice: "Endpoint informativeness rule and the resulting bin restrictions (protocol `informativeness`), proposed as preregistration v3 §§1-2.", reason: "Owner requirement 2026-12-02; development-only evidence in H-CRYPTO-2-power-study-2026-12-02.md." },
];
