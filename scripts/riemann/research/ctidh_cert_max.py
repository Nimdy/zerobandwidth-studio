"""Upper bound: the largest CTIDH-style (consecutive batches, per-batch 1-norm bound m_b) key set at a given p whose
injectivity certificate can hold. Necessary condition used (relaxed, so the bound is an UPPER bound on what is
certifiable): sum_b (2 m_b log2 lmax_b) - max_b (log2 lmax_b - log2 l2nd_b) < log2(p+4), from the H-ZK-4 closed
form W >= prod_b lmax_b^{2 m_b} / (lmax_{b*} / l2nd_{b*}). We relax further by allowing 16 bits of slack.
DP over primes (sorted), batch length <= LMAX, m_b <= MMAX, budget discretised UP in 1/8-bit units (relaxation)."""
import json, math, sys
from math import comb
def phi(N, m):
    return sum(comb(N, k) * 2**k * comb(m, k) for k in range(0, min(N, m) + 1))
params = json.load(open(sys.argv[1]))["schemes"]
name = sys.argv[2]; LMAX = int(sys.argv[3]); MMAX = int(sys.argv[4])
s = next(x for x in params if x["name"].startswith(name))
p = int(s["p"]); ells = sorted(set(q for q in s["ell_list_for_form"] if q % 2 and (p + 1) % q == 0))
U = 8
budget = math.floor((math.log2(p + 4) + 16) * U)          # relaxed (+16 bits)
n = len(ells)
NEG = float("-inf")
best = [[NEG] * (budget + 1) for _ in range(n + 1)]       # best[i][c] = max log2 count using primes[0:i], cost c
best[0][0] = 0.0
for i in range(n):
    row = best[i]
    for c in range(budget + 1):
        v = row[c]
        if v == NEG: continue
        # skip prime i (unkeyed)
        if best[i+1][c] < v: best[i+1][c] = v
        for L in range(1, LMAX + 1):
            j = i + L
            if j > n: break
            lmax = ells[j-1]
            w = 2 * math.log2(lmax)
            for m in range(1, MMAX + 1):
                cost = c + math.floor(m * w * U)               # floor = relaxation (cheaper than true)
                if cost > budget: break
                val = v + math.log2(phi(L, m))
                if best[j][cost] < val: best[j][cost] = val
print(json.dumps({"set": s["name"], "pBits": p.bit_length(), "n": n, "LMAX": LMAX, "MMAX": MMAX,
                  "maxLog2KeysUpperBound": round(max(max(r) for r in best), 3)}))
