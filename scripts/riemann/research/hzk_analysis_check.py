#!/usr/bin/env python3
"""H-CRYPTO-2 / H-ZK-1: the INDEPENDENT analysis checker (Python stdlib only).

The provider computes the frozen analysis in TypeScript; this file recomputes it from the same dataset, written
separately and from the specification alone, and the verdict requires the two to agree to 1e-6 on every AUC
(preregistration v1 section 5, v2 section D). Usage:

    python3 -I hzk_analysis_check.py dataset.json > check.json

THE FROZEN ANALYSIS (shared specification; the TypeScript implementation must follow it exactly)
  PRNG       splitmix64: state += 0x9E3779B97F4A7C15; z = state; z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9;
             z = (z ^ (z >> 27)) * 0x94D049BB133111EB; return z ^ (z >> 31) (all mod 2^64). Seeded with the
             dataset's analysis.seed (an unsigned 64-bit decimal). uniform index in [0, k): next() % k.
  Standardise each feature by the development mean and population standard deviation (a zero deviation: the
             column is dropped from that model and listed).
  Model      logistic regression with an unpenalised intercept and L2 penalty (lambda / 2)·||w||^2 on the weights,
             minimising the SUM of log losses; Newton's method from zero until max|step| < 1e-12 or 100
             iterations; the linear system solved by Gaussian elimination with partial pivoting.
  AUC        Mann-Whitney: P(score_pos > score_neg) + 0.5·P(equal); undefined when a class is empty.
  Log loss   mean of -[y·ln p + (1-y)·ln(1-p)], p clipped to [1e-15, 1 - 1e-15].
  Bootstrap  R resamples of held-out FIELDS with replacement (k = number of distinct held-out fields; each draw
             index = next() % k over the fields sorted by fieldId); every instance of a drawn field is included once
             per draw. A resample with one class only is skipped and counted. Percentile interval: sorted values v
             (n kept), lo = v[floor(0.025·(n-1))], hi = v[ceil(0.975·(n-1))].
  Conditional permutation null
             P permutations. Strata = (is_cyclotomic, has_proper_subfield, split_class) read from the instance.
             Within each stratum, separately for development and for held-out instances, the rows of the Z block are
             permuted by Fisher-Yates driven by the PRNG (for i from m-1 down to 1: j = next() % (i+1); swap i, j),
             strata visited in sorted key order, development before held-out. The B+ + Z_perm model is retrained on
             development and its held-out AUC taken; null statistic = AUC(B+ + Z_perm) - AUC(B+). 95th percentile =
             sorted[ceil(0.95·(P-1))].
  Order of PRNG use: ONE stream for the whole dataset. For each [study, attack] in analysis.comparisons, in order:
             the tier-1 bootstrap (R·k draws, drawn even when a resample is then skipped), the tier-2 bootstrap, then
             the P permutations. Per-family AUCs use no randomness.
  Instances  only errorModel == "compliant" enter the primary analysis (v2 section B); development trains,
             heldout evaluates.
  Informativeness (preregistration v3 amendment, owner 2026-12-02; applied only when analysis.informativeness is
             present): on the DEVELOPMENT instances of the comparison, for every hardness bin b (instance field "bin",
             visited in ascending order): F_b = number of fields with both outcomes among their instances in bin b,
             M_b = min(positives, negatives) / instances in bin b. Bin b is KEPT iff F_b >= minFieldsWithBoth and
             M_b >= minMinorityFraction. The same two quantities over the kept bins pooled must also pass. Otherwise
             status = "uninformative" and tier2Verdict = "uninformative at the tested parameter scale" (neither
             evidence of security nor a negative predictive result); no randomness is used. When it passes, development
             AND held-out instances are restricted to the kept bins before anything else. Order of checks: no
             development instance -> insufficient; the rule -> uninformative; then the v1 insufficiency checks.

DATASET (riemann-hzk-dataset/v1)
  analysis: { seed: "<u64 decimal>", lambda: 1.0, bootstrap: R, permutations: P, comparisons: [[study, attack], ...] }
  featureSets: { B: {study: [names]}, Bplus: {study: [names]}, Z: {study: [names]} }
  instances: [{ study: "1N"|"1R"|"1M", split: "development"|"heldout", family, fieldId, errorModel, splitClass,
                features: {name: number, ...; is_cyclotomic and has_proper_subfield always present},
                labels: {attack: 0|1, ...} }]
"""
import json
import math
import sys

MASK = (1 << 64) - 1


class SplitMix64:
    def __init__(self, seed: int):
        self.state = seed & MASK

    def next(self) -> int:
        self.state = (self.state + 0x9E3779B97F4A7C15) & MASK
        z = self.state
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK
        return z ^ (z >> 31)

    def index(self, k: int) -> int:
        return self.next() % k


def solve(a, b):
    """Gaussian elimination with partial pivoting; a is n×n, b length n (copied)."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(m[r][col]))
        if abs(m[piv][col]) < 1e-300:
            raise ValueError("singular system")
        m[col], m[piv] = m[piv], m[col]
        for r in range(col + 1, n):
            f = m[r][col] / m[col][col]
            if f != 0.0:
                for c in range(col, n + 1):
                    m[r][c] -= f * m[col][c]
    x = [0.0] * n
    for r in range(n - 1, -1, -1):
        s = m[r][n] - sum(m[r][c] * x[c] for c in range(r + 1, n))
        x[r] = s / m[r][r]
    return x


def sigmoid(t: float) -> float:
    if t >= 0:
        return 1.0 / (1.0 + math.exp(-t))
    e = math.exp(t)
    return e / (1.0 + e)


def fit_logistic(rows, ys, lam):
    """rows: standardised feature vectors (no intercept). Returns (intercept, weights, iterations)."""
    d = len(rows[0]) if rows else 0
    beta = [0.0] * (d + 1)  # beta[0] intercept
    for it in range(1, 101):
        grad = [0.0] * (d + 1)
        hess = [[0.0] * (d + 1) for _ in range(d + 1)]
        for x, y in zip(rows, ys):
            xi = [1.0] + x
            p = sigmoid(sum(b * v for b, v in zip(beta, xi)))
            w = p * (1.0 - p)
            for i in range(d + 1):
                grad[i] += (p - y) * xi[i]
                for j in range(d + 1):
                    hess[i][j] += w * xi[i] * xi[j]
        for i in range(1, d + 1):
            grad[i] += lam * beta[i]
            hess[i][i] += lam
        step = solve(hess, grad)
        beta = [b - s for b, s in zip(beta, step)]
        if max(abs(s) for s in step) < 1e-12:
            return beta[0], beta[1:], it
    return beta[0], beta[1:], 100


def auc(scores, ys):
    pos = [s for s, y in zip(scores, ys) if y == 1]
    neg = [s for s, y in zip(scores, ys) if y == 0]
    if not pos or not neg:
        return None
    # O(n log n): rank-based Mann-Whitney with average ranks for ties.
    pairs = sorted(zip(scores, ys))
    rank_sum_pos = 0.0
    i = 0
    n = len(pairs)
    while i < n:
        j = i
        while j + 1 < n and pairs[j + 1][0] == pairs[i][0]:
            j += 1
        avg = (i + j) / 2.0 + 1.0
        for k in range(i, j + 1):
            if pairs[k][1] == 1:
                rank_sum_pos += avg
        i = j + 1
    n_pos, n_neg = len(pos), len(neg)
    return (rank_sum_pos - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)


def log_loss(probs, ys):
    total = 0.0
    for p, y in zip(probs, ys):
        p = min(max(p, 1e-15), 1 - 1e-15)
        total += -(y * math.log(p) + (1 - y) * math.log(1 - p))
    return total / len(ys) if ys else None


class Model:
    def __init__(self, dev, features, label, lam):
        cols = []
        dropped = []
        for f in features:
            vals = [inst["features"][f] for inst in dev]
            mean = sum(vals) / len(vals)
            sd = math.sqrt(sum((v - mean) ** 2 for v in vals) / len(vals))
            if sd == 0.0:
                dropped.append(f)
            else:
                cols.append((f, mean, sd))
        self.cols, self.dropped = cols, dropped
        rows = [self.vector(inst) for inst in dev]
        ys = [inst["labels"][label] for inst in dev]
        self.intercept, self.weights, self.iterations = fit_logistic(rows, ys, lam)

    def vector(self, inst, override=None):
        src = override if override is not None else inst["features"]
        return [(src[f] - m) / s for f, m, s in self.cols]

    def prob(self, inst, override=None):
        x = self.vector(inst, override)
        return sigmoid(self.intercept + sum(w * v for w, v in zip(self.weights, x)))


def percentile_interval(values):
    v = sorted(values)
    n = len(v)
    if n == 0:
        return None
    return [v[math.floor(0.025 * (n - 1))], v[math.ceil(0.975 * (n - 1))]]


def _both_and_minority(rows, label):
    seen = {}
    for i in rows:
        seen.setdefault(i["fieldId"], set()).add(i["labels"][label])
    both = sum(1 for v in seen.values() if len(v) == 2)
    pos = sum(i["labels"][label] for i in rows)
    n = len(rows)
    return both, (min(pos, n - pos) / n if n else 0.0), n


def informativeness(dev, label, rule):
    min_f, min_m = rule["minFieldsWithBoth"], rule["minMinorityFraction"]
    bins = {}
    kept = []
    for b in sorted({i["bin"] for i in dev}):
        f, m, n = _both_and_minority([i for i in dev if i["bin"] == b], label)
        ok = f >= min_f and m >= min_m
        bins[str(b)] = {"fieldsWithBoth": f, "minorityFraction": m, "instances": n, "kept": ok}
        if ok:
            kept.append(b)
    f, m, n = _both_and_minority([i for i in dev if i["bin"] in set(kept)], label)
    pooled_ok = bool(kept) and f >= min_f and m >= min_m
    return {"bins": bins, "keptBins": kept, "pooled": {"fieldsWithBoth": f, "minorityFraction": m, "instances": n},
            "analysable": pooled_ok}


def analyse(study, label, dataset, rng):
    cfg = dataset["analysis"]
    lam = cfg["lambda"]
    sets = dataset["featureSets"]
    insts = [i for i in dataset["instances"] if i["study"] == study and i["errorModel"] == "compliant" and label in i["labels"]]
    dev = [i for i in insts if i["split"] == "development"]
    held = [i for i in insts if i["split"] == "heldout"]
    out = {"study": study, "attack": label, "development": len(dev), "heldout": len(held)}
    rule = cfg.get("informativeness")
    if rule is not None and dev:
        info = informativeness(dev, label, rule)
        out["informativeness"] = info
        if not info["analysable"]:
            out["status"] = "uninformative"
            out["tier2Verdict"] = "uninformative at the tested parameter scale"
            out["note"] = "neither evidence of security nor a negative predictive result"
            return out
        kept = set(info["keptBins"])
        dev = [i for i in dev if i["bin"] in kept]
        held = [i for i in held if i["bin"] in kept]
        out["development"], out["heldout"] = len(dev), len(held)
    if not dev or not held or len({i["labels"][label] for i in dev}) < 2:
        out["status"] = "insufficient"
        return out
    B, Bp, Z = sets["B"][study], sets["Bplus"][study], sets["Z"][study]
    yh = [i["labels"][label] for i in held]
    models = {name: Model(dev, feats, label, lam) for name, feats in (("B", B), ("B+Z", B + Z), ("B+", Bp), ("B++Z", Bp + Z))}
    probs = {name: [m.prob(i) for i in held] for name, m in models.items()}
    out["auc"] = {name: auc(p, yh) for name, p in probs.items()}
    out["logLoss"] = {name: log_loss(p, yh) for name, p in probs.items()}
    out["dropped"] = {name: m.dropped for name, m in models.items()}
    out["iterations"] = {name: m.iterations for name, m in models.items()}

    fields = sorted({i["fieldId"] for i in held})
    by_field = {f: [k for k, i in enumerate(held) if i["fieldId"] == f] for f in fields}
    for tier, (base, full) in (("tier1", ("B", "B+Z")), ("tier2", ("B+", "B++Z"))):
        d_auc, d_ll, skipped = [], [], 0
        for _ in range(cfg["bootstrap"]):
            idx = []
            for _ in range(len(fields)):
                idx.extend(by_field[fields[rng.index(len(fields))]])
            ys = [yh[k] for k in idx]
            a0 = auc([probs[base][k] for k in idx], ys)
            a1 = auc([probs[full][k] for k in idx], ys)
            if a0 is None or a1 is None:
                skipped += 1
                continue
            d_auc.append(a1 - a0)
            d_ll.append(log_loss([probs[full][k] for k in idx], ys) - log_loss([probs[base][k] for k in idx], ys))
        out[tier] = {
            "deltaAuc": out["auc"][full] - out["auc"][base] if out["auc"][full] is not None and out["auc"][base] is not None else None,
            "deltaAucCi": percentile_interval(d_auc),
            "deltaLogLossCi": percentile_interval(d_ll),
            "skipped": skipped,
        }

    # Conditional permutation null (tier 2 only).
    def stratum(i):
        f = i["features"]
        return (int(f["is_cyclotomic"]), int(f["has_proper_subfield"]), str(i["splitClass"]))

    null = []
    base_auc = out["auc"]["B+"]
    for _ in range(cfg["permutations"]):
        overrides = {}
        for part in (dev, held):
            groups = {}
            for k, inst in enumerate(part):
                groups.setdefault(stratum(inst), []).append(k)
            for key in sorted(groups):
                members = groups[key]
                perm = members[:]
                for a in range(len(perm) - 1, 0, -1):
                    b = rng.index(a + 1)
                    perm[a], perm[b] = perm[b], perm[a]
                for dst, src in zip(members, perm):
                    feats = dict(part[dst]["features"])
                    for z in Z:
                        feats[z] = part[src]["features"][z]
                    overrides[(id(part), dst)] = feats
        dev_perm = [dict(i, features=overrides[(id(dev), k)]) for k, i in enumerate(dev)]
        m = Model(dev_perm, Bp + Z, label, lam)
        p = [m.prob(i, overrides[(id(held), k)]) for k, i in enumerate(held)]
        a = auc(p, yh)
        if a is not None and base_auc is not None:
            null.append(a - base_auc)
    null.sort()
    out["tier2"]["conditionalNull95"] = null[math.ceil(0.95 * (len(null) - 1))] if null else None

    out["perFamily"] = {}
    for fam in sorted({i["family"] for i in held}):
        k = [n for n, i in enumerate(held) if i["family"] == fam]
        ys = [yh[n] for n in k]
        a0, a1 = auc([probs["B+"][n] for n in k], ys), auc([probs["B++Z"][n] for n in k], ys)
        out["perFamily"][fam] = None if a0 is None or a1 is None else a1 - a0

    t2 = out["tier2"]
    ci, llci = t2["deltaAucCi"], t2["deltaLogLossCi"]
    fam_pos = sum(1 for v in out["perFamily"].values() if v is not None and v > 0)
    positive = bool(ci and llci and ci[0] > 0.02 and llci[1] < 0 and t2["conditionalNull95"] is not None
                    and t2["deltaAuc"] is not None and t2["deltaAuc"] > t2["conditionalNull95"] and fam_pos >= 2)
    null_result = bool(ci and -0.02 < ci[0] and ci[1] < 0.02)
    out["tier2Verdict"] = "added-value" if positive else ("no-added-value" if null_result else "inconclusive")
    out["status"] = "analysed"
    return out


def main():
    dataset = json.load(open(sys.argv[1]) if len(sys.argv) > 1 else sys.stdin)
    rng = SplitMix64(int(dataset["analysis"]["seed"]))
    results = [analyse(study, label, dataset, rng) for study, label in dataset["analysis"]["comparisons"]]
    json.dump({"schema": "riemann-hzk-analysis-check/v1", "results": results}, sys.stdout, indent=1, sort_keys=True)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
