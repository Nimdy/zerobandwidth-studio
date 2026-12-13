/**
 * H-CRYPTO-2 / H-ZK-3′: THE PROTOCOL RECORD of the class-group-walk engine (riemann-classwalk-protocol/v1).
 *
 * Executes the FROZEN preregistration docs/riemann/research/H-CRYPTO-2-H-ZK-3-preregistration-2026-12-03.md (commit
 * fab146a3), which governs. Where it is ambiguous or infeasible, the smallest faithful interpretation is listed below
 * as a numbered protocol choice (id, choice, reason); the same list is the protocol record
 * docs/riemann/research/H-CRYPTO-2-H-ZK-3-protocol-record-2026-12-03.md, committed BEFORE panel P0 is measured. The
 * record is pure data; the CLI hashes it into every manifest.
 */

export const CW_SEED = "H-CRYPTO-2/H-ZK-3/v1";

export const CW_PROTOCOL = {
  schema: "riemann-classwalk-protocol/v1",
  protocolId: "h-zk-3-classwalk/v1",
  preregistration: "docs/riemann/research/H-CRYPTO-2-H-ZK-3-preregistration-2026-12-03.md (commit fab146a3, FROZEN)",
  literature: "docs/riemann/research/H-CRYPTO-2-H-ZK-3-literature-2026-12-03.md",
  seed: CW_SEED,
  panel: {
    /** PC-1: 20 half-decade bins [⌈10^{j/2}⌉, ⌈10^{(j+1)/2}⌉), j = 6 … 25, three fields each = 60. */
    bins: Array.from({ length: 20 }, (_, i) => i + 6),
    seededPerBin: 2,
    /** Candidate depth per slot: the pick plus up to depth − 1 frozen replacements. */
    candidateDepth: 8,
    minCertified: 40,
  },
  development: {
    bins: [6, 7, 8, 9, 10, 11],
    perBin: 4,
    /** Every P0 candidate of these bins (all slots, full depth) is excluded from D. */
  },
  /** PC-4: the frozen per-field budget = the whole field GP call (bnfinit + bnfcertify + discrete logs), wall clock. */
  fieldBudgetMs: 600_000,
  bMax: 1_000_000,
  grid: [100, 1_000, 10_000, 100_000, 1_000_000],
  deltas: [0.5, 0.25],
  epsilons: [{ id: "1/4", value: 0.25 }, { id: "2^-20", value: 2 ** -20 }],
  lambdaTolerance: 1e-12,
  conjugateCheckMax: 1000,
  hypotheses: {
    a: { minB: 1000, threshold: 1 },
    b: { ratioPositive: 2, positiveShare: 0.8, ratioNegative: 4, negativeShare: 0.5, minCells: 30, epsilon: "1/4", delta: 0.5 },
    d: { likelihoodRatio: 10 },
    e: { maxAbsD: 100_000_000, T: 50, top: 5, bottom: 5, random: 10, topRank: 3, positiveShare: 0.7, negativeShare: 0.4, uninformativeShare: 0.3, budgetMs: 120_000 },
  },
  nThm: {
    /** PC-9: Theorem 3.3 at r = 0, n = 2, Vol(Pic⁰_K) = h; ε (L1) = 2^-n of Cor. 3.4; k = ⌊log|d| / (2 (log n)²)⌋. */
    n: 2,
    epsilonL1: 0.25,
  },
  controls: {
    c1: { fields: 10, maxH: 500, maxN: 50, tolerance: 1e-9 },
    c2: { fields: 10, characters: 20, bList: [1_000, 10_000], tolerance: 1e-9 },
    c4: { fields: 5, maxH: 500, maxN: 20, bList: [100, 1_000, 10_000], tolerance: 1e-12 },
    c5: { trials: 1, failureProbability: 0.01 },
  },
  checker: { maxH: 1024, lambdaTolerance: 1e-9 },
  choices: [
    { id: "PC-1", choice: "60 fields = 20 half-decade bins [⌈10^{j/2}⌉, ⌈10^{(j+1)/2}⌉), j = 6…25 (|d| from 10³ to 10¹³), three fields per bin in the frozen order (worst case, then two seeded picks). H3′-d uses the 20 bin worst cases.", reason: "§1 says both '60 fields' and 'three per decade over 10³…10¹²' (10 decades = 30 fields), and fixes the 40-certified threshold against 60. Halving the bin keeps 60, the 40 threshold, the three-per-bin order and the panel's one-third worst-case composition; only the bin width changes." },
    { id: "PC-2", choice: "Seeded pick: the stream `H-CRYPTO-2/H-ZK-3/v1/P0/bin<j>` (splitmix64 via FNV-1a, the H-ZK-1 Stream) draws u uniform in the bin; the pick is the smallest fundamental |d| ≥ u not already taken (wrapping); each pick draws its own u. A slot's replacements continue upward from its pick.", reason: "'the two smallest |d| ≥ 10^k chosen by the seeded generator' read as the smallest |d| at or above a seeded point; independent draws per pick." },
    { id: "PC-3", choice: "Worst case: the 25 primes p < 100 including 2 (inert iff d ≡ 5 mod 8). If some fundamental |d| in the bin has all 25 inert, the order is those |d| increasing (CRT sieve on 8·3·…·23); otherwise an exhaustive scan ranked by (inert count desc, |d| asc). Replacements follow the same order. A bin wider than 10⁹ that holds fewer than 8 all-inert |d| keeps those (the exact head of the order) as its whole candidate list; a bin of width ≤ 10⁹ with fewer than 8 is ranked exhaustively.", reason: "A full scan of the high bins (up to 6.8·10¹²) is infeasible; when 25 is attainable the maximum is 25 and the sieve finds every such |d| in order, so the head of the order equals the exhaustive one. Certification costs seconds at this size, so a replacement beyond that head is not expected; if one were needed the slot would be recorded as failed." },
    { id: "PC-4", choice: "Frozen per-field budget: 600 s wall clock (the provider maximum) for one GP call doing bnfinit + bnfcertify + all discrete logs. A field fails if the call times out or bnfcertify ≠ 1; it is replaced by the next candidate of its slot (up to 7 replacements), each recorded.", reason: "Certification and the logs must be on the same bnf; the logs cost seconds, so the budget is in effect the certification budget." },
    { id: "PC-5", choice: "P_B uses the class of one prime above each split p (bnfisprincipal(…, 0)); the conjugate is its negative, verified directly for every split p ≤ 1000.", reason: "Halves the discrete-log cost; the check makes the inverse relation an observed fact." },
    { id: "PC-6", choice: "The fine grid is every distinct prime-ideal norm ≤ 10⁶ in increasing order (split p, inert p²). B*_mix(δ) and B*_gen are reported as that norm, or as censored (> 10⁶) when no grid point qualifies.", reason: "'All primes in order' leaves open how inert primes enter; they enter at their norm p², as in P_B." },
    { id: "PC-7", choice: "Generation and parity are decided exactly (HNF over Z). When P_B does not generate Cl_K, the walk cannot mix on Cl_K: N*, N*_low and N*_up are null (reported as 'not generating'); λ* is the literal max over χ ≠ 1 (= 1). Under the parity obstruction, N runs over even values and TV is measured to the even-step stationary law (uniform on the index-2 subgroup); λ*_eff drops χ0.", reason: "§2 defines mixing only for a generating set and prescribes the even-step chain under parity." },
    { id: "PC-8", choice: "Comparisons λ ≤ δ allow +1e-12 (λ of a real character is a rational that can equal δ exactly). TV ≤ ε is a plain floating comparison.", reason: "Exact ties at δ are possible for order-2 characters; floating rounding must not decide them." },
    { id: "PC-9", choice: "N_thm = ⌈(½·log h + log(1/ε) + 1)/(k·log 2)⌉: dBDPMW20 Theorem 3.3 (LNCS 12171 p. 259, the displayed bound N ≥ ((r/2)·log(1/s′) + ½·log Vol(Pic⁰_K) + log(1/ε) + 1)/(k·log n)) at r = 0, n = 2, Vol(Pic⁰_K) = h, so s and s′ drop out. ε = 2^{-n} = 1/4 in L1 (Corollary 3.4's error; Theorem 3.3 is an L1 statement, thesis Cor. 5.8 uses ε = 2^{-n} in L1). k = max(1, ⌊log|d|/(2(log n)²)⌋), inferred from Corollary 3.4's B = Õ(Δ^{1/log n}) = Õ(n^{2k}) and its N formula, whose second term has the denominator k·log n = log Δ/(2 log n); the conference version prints no k. N_thm(k = 1) is reported beside it.", reason: "The prereg asks for 'the frozen k, s, ε of Corollary 3.4'; the conference text states ε (SD ≤ 2^{-n}) and B but not k. Both readings are reported; neither decides a verdict (H3′-c has no gate)." },
    { id: "PC-10", choice: "Cells are (field, B) for B on the grid {10², …, 10⁶}. H3′-a uses the cells with B ≥ 10³; H3′-b the cells with B ≥ B*_mix(1/2) (censored B*_mix: no cell); a cell meeting neither the positive nor the negative rule leaves H3′-b 'neither'.", reason: "§3 states positive, negative and uninformative only; the gap between them is named rather than forced." },
    { id: "PC-11", choice: "H3′-d: least squares on log B*_mix(1/2) = log c + log f(|d|) over the 20 bin worst cases (censored ones dropped and counted), f = log|d|·log log|d| or log²|d| (natural logs); Gaussian errors with MLE variance, so the likelihood ratio is (RSS₂/RSS₁)^{n/2}. Positive iff the log·loglog fit wins by ≥ 10.", reason: "§3 names a likelihood ratio without a noise model; multiplicative errors fit a positive quantity spanning orders of magnitude, and both models have one parameter." },
    { id: "PC-12", choice: "H3′-e: characters are taken modulo conjugation (χ and χ̄ share λ and, for a class-group character of an imaginary quadratic field, the same L-function). Per cell the set is the bottleneck, the 5 largest |λ| (bottleneck included), the 5 smallest |λ|, and 10 classes drawn per field from the stream `H-CRYPTO-2/H-ZK-3/v1/H3e/<|d|>`; ties by index. A_χ = Σ_{|γ|≤50} (1 − (γ/50)²)² / |½ + iγ| over the zeros of lfunzeros(lfuncreate([bnrinit(bnf,1,1), χ]), [−50, 50]). Budget 120 s per character; a cell counts as not computable if any of its characters fails. Rank = 1 + #{χ in the set: A_χ > A_bottleneck}.", reason: "§3 fixes w, T, the set and the 70/40/30 % rules; the conjugation reduction, budget and tie rule are the open details." },
    { id: "PC-13", choice: "C-5: for each development field and grid B, the classes of P_B are replaced by |P_B| independent uniform classes (seeded); valid iff every λ*_shuffled ≤ t with (h−1)·4·exp(−|P|t²/4) = 0.01 (Hoeffding on real and imaginary parts, union bound). The development fields are ordered with non-cyclic Cl_K first (panel order), then cyclic (panel order); C-1 and C-4 take the first 10 (resp. 5) of that order with h ≤ 500, C-2 the first 10.", reason: "§4 asks C-5 to land 'within the random-walk expectation' without a numeric rule; this is a one-sided 99 % envelope that a correct engine passes. Non-cyclic groups first so that the multi-axis transform is inside every control." },
    { id: "PC-14", choice: "Development panel D: 4 fields per half-decade bin j = 6…11 (|d| from 10³ to 10⁶) by the PC-2 rule on the stream `H-CRYPTO-2/H-ZK-3/v1/D/bin<j>`, excluding every P0 candidate (all slots, full candidate depth) of those bins.", reason: "§1: D is |d| < 10⁶ and disjoint from P0, including P0's possible replacements." },
    { id: "PC-15", choice: "The Python checker recomputes λ* and N*(1/4), N*(2^-20) for every cell of every field with h ≤ 1024, and λ* at B = 10² for every field; it evaluates H3′-a, H3′-b and H3′-d from the exported table. Agreement: |Δλ*| ≤ 1e-9, N* exact, verdicts identical; a panel run refuses its verdicts otherwise.", reason: "The checker runs in CPython (O(h²) per transform), so its subset is bounded by h; B = 10² keeps a check on every field's largest transforms." },
    { id: "PC-16", choice: "A panel run first re-measures D and re-runs C-1…C-5 in the same build and refuses to measure P0 unless they are VALID; C-3 is also evaluated on every P0 field. The '< 40 certified fields' rule makes H3′-a and H3′-b uninformative; H3′-d and H3′-e keep their own rules.", reason: "§4 makes the run INVALID on any failed control; repeating them inside the panel build ties the validity to the exact code that measured P0." },
  ],
} as const;

export type Purpose = "development" | "panel";
