\\ H-CRYPTO-2 / H-ZK-1: FIELD INVARIANTS of K = Q[x]/(f), one JSON line (schema riemann-hzk-field/v1).
\\ Requires hzk-common.gp. Definitions (each feature's documented meaning lives in ../features.ts):
\\  - nfinit/nfdisc: d_K, the index [O_K : Z[alpha]] = sqrt(poldisc(f)/d_K), the signature (r1, r2).
\\  - bnfinit (GRH-CONDITIONAL: PARI's Buchmann algorithm assumes GRH for the Bach-type bound; bnfcertify is NOT
\\    run): h, the regulator R and w. Computed on polredbest(f) (the same field).
\\  - nfsubfields: every proper subfield (1 < [L:Q] < n) with its embedding; nfgaloisconj: the automorphism count.
\\  - is_cyclotomic: K isomorphic (nfisisom) to Q(zeta_m) for some m with eulerphi(m) = n.
\\  - polroots at realprecision 200: |sigma_i(alpha)| per archimedean place, the condition number kappa(V_f) of the
\\    real canonical-embedding Vandermonde M (rows: sigma_i(alpha^j) for real places; sqrt(2)*Re, sqrt(2)*Im for each
\\    complex pair, so M maps power-basis coefficients to coordinates in an ORTHONORMAL basis of H), and the tweak
\\    matrix T = M^-1 * D_t, t = f'(alpha): coefficients of t*e for e with H-coordinates z (Peikert 2016, Sec. 2.3.2:
\\    t*R^vee = Z[alpha] for the order Z[alpha], Euler's lemma Z[alpha]^vee = f'(alpha)^-1 Z[alpha]).
\\  - the expansion factor EF_2(f) = max_i sum_{j <= 2n-2} |coeff_i(x^j mod f)| (the exact infinity-operator norm of
\\    reduction mod f on polynomials of degree <= 2(n-1); Lyubashevsky-Micciancio 2006, k = 2).
\\  - a prime survey: for each prime 3 <= q <= surveyMax with q not dividing poldisc(f), the residue degrees of the
\\    primes above q (= the degrees of the irreducible factors of f mod q, since q is coprime to the index).
\\  - abdNorms: for each proper subfield L, the mean over the supplied key pairs of ||N_{K/L}(f)||^2 + ||N_{K/L}(g)||^2
\\    in nfinit(L)'s integral basis (the field-level expectation the ABD16 screen needs; keys come from a field-level
\\    PRNG stream, never from an instance).

hzkRealEmbedding(f) = {
  my(n = poldegree(f), rts = polroots(f), re = [], cx = [], M, D, fp = f');
  for (i = 1, #rts, if (imag(rts[i]) == 0, re = concat(re, [real(rts[i])]), if (imag(rts[i]) > 0, cx = concat(cx, [rts[i]]))));
  if (#re + 2 * #cx != n, error("hzk: root count mismatch"));
  M = matrix(n, n); D = matrix(n, n);
  for (i = 1, #re,
    for (j = 1, n, M[i, j] = re[i]^(j - 1));
    D[i, i] = subst(fp, x, re[i]));
  for (k = 1, #cx,
    my(a = #re + 2 * k - 1, b = a + 1, s = subst(fp, x, cx[k]));
    for (j = 1, n, my(p = cx[k]^(j - 1)); M[a, j] = sqrt(2) * real(p); M[b, j] = sqrt(2) * imag(p));
    D[a, a] = real(s); D[a, b] = -imag(s); D[b, a] = imag(s); D[b, b] = real(s));
  [M, D, concat(apply(abs, re), apply(abs, cx))];
}

\\ Singular values (descending) of a real matrix, from the eigenvalues of A~*A.
hzkSingular(A) = vecsort(apply(t -> sqrt(max(real(t), 0)), qfjacobi(A~ * A)[1]), , 4);

hzkExpansion2(f) = {
  my(n = poldegree(f), rows = vector(n));
  for (j = 0, 2 * n - 2, my(r = lift(Mod(x^j, f))); for (i = 1, n, rows[i] += abs(polcoef(r, i - 1))));
  vecmax(rows);
}

hzkIsCyclotomic(nf, n) = {
  for (m = 3, 4 * n^2 + 2, if (eulerphi(m) == n && m % 4 != 2, if (nfisisom(polcyclo(m), nf), return(m))));
  0;
}


hzkField(f, surveyMax, keys) = {
  localprec(200);
  my(n = poldegree(f), out, t0);
  if (!polisirreducible(f), print(hzkObj(["irreducible", "false"])); return);
  my(nf = nfinit(f), Df = poldisc(f), dK = nf.disc, idx = nf.index, sig = nf.sign);
  t0 = getabstime();
  my(bnf = bnfinit(polredbest(f)), bnfMs = getabstime() - t0);
  my(aut = #nfgaloisconj(nf), subs = nfsubfields(nf), proper = []);
  for (i = 1, #subs, my(d = poldegree(subs[i][1])); if (d > 1 && d < n, proper = concat(proper, [subs[i]])));
  my(emb = hzkRealEmbedding(f), M = emb[1], T = M^(-1) * emb[2], sM = hzkSingular(M), sT = hzkSingular(T));
  my(survey = List());
  forprime (q = 3, surveyMax, if (Df % q, my(fm = factormod(f, q, 1), degs = []);
    for (i = 1, #fm~, degs = concat(degs, vector(fm[i, 2], k, fm[i, 1])));
    listput(survey, Str("[", q, ",", hzkVN(vecsort(degs)), "]"))));
  my(abd = vector(#proper));
  for (s = 1, #proper,
    my(rp = hzkRelPol(f, proper[s]), Lnf = rp[1], P = rp[2], acc = 0.);
    for (k = 1, #keys,
      my(Nf = polresultant(P, keys[k][1], x), Ng = polresultant(P, keys[k][2], x));
      acc += norml2(nfalgtobasis(Lnf, Nf)) + norml2(nfalgtobasis(Lnf, Ng)));
    abd[s] = hzkObj(["deg", Str(poldegree(proper[s][1])), "pol", hzkS(proper[s][1]), "emb", hzkS(proper[s][2]),
      "meanNormSq", hzkR(if (#keys, acc / #keys, 0))]));
  print(hzkObj([
    "schema", hzkS("riemann-hzk-field/v1"),
    "irreducible", "true",
    "n", Str(n), "r1", Str(sig[1]), "r2", Str(sig[2]),
    "polDisc", hzkI(Df), "discSquarefree", hzkB(issquarefree(Df)),
    "dK", hzkI(dK), "index", hzkI(idx),
    "logAbsDK", hzkR(log(abs(dK))), "rootDisc", hzkR(abs(dK)^(1 / n)),
    "h", hzkI(bnf.no), "regulator", hzkR(bnf.reg), "w", hzkI(bnf.tu[1]), "grhConditional", "true", "bnfMs", Str(bnfMs),
    "automorphisms", Str(aut), "galois", hzkB(aut == n),
    "cyclotomicM", Str(hzkIsCyclotomic(nf, n)),
    "subfieldCount", Str(#proper),
    "largestSubfieldDegree", Str(if (#proper, vecmax(vector(#proper, i, poldegree(proper[i][1]))), 1)),
    "subfields", Str("[", strjoin(abd, ","), "]"),
    "absEmbeddings", hzkVR(emb[3]),
    "kappaV", hzkR(sM[1] / sM[n]),
    "tweakSingularMax", hzkR(sT[1]), "tweakSingularMin", hzkR(sT[n]),
    "tweak", hzkMR(T),
    "expansion2", hzkI(hzkExpansion2(f)),
    "normInf", hzkI(vecmax(apply(abs, Vec(f)))),
    "survey", Str("[", strjoin(Vec(survey), ","), "]")
  ]));
}
