\\ H-CRYPTO-2 / H-ZK-3': H3'-e, the zeros of the Hecke L-function L(s, chi) of a class-group character chi (schema
\\ riemann-classwalk-zeros/v1). Requires hzk-common.gp. HEURISTIC (PARI documents lfun results as not proven): an
\\ explanatory covariate only, never a verdict input.
\\  - The field is recomputed and checked to be the SAME basis as the class data: equal cyc, and bnfisprincipal of the
\\    given check primes equal to the given logs.
\\  - bnr = bnrinit(bnf, 1, 1); its generators must be bnf.gen (bnrisprincipal(bnr, bnf.gen[j], 0) = e_j), so the
\\    character k on bnf.gen is the bnr character k.
\\  - lfunzeros(lfuncreate([bnr, k]), [-T, T]): every zero 1/2 + i*gamma with |gamma| <= T.
cwZeros(d, k, T, checkPrimes, checkLogs) = {
  my(bnf = bnfinit(quadpoly(d, y), 1), bnr, L, z, t0);
  if (bnf.nf.disc != d, error("cw: discriminant mismatch"));
  for (i = 1, #checkPrimes,
    if (bnfisprincipal(bnf, idealprimedec(bnf, checkPrimes[i])[1], 0) != checkLogs[i]~, error("cw: basis differs from the class data")));
  bnr = bnrinit(bnf, 1, 1);
  if (bnr.cyc != bnf.cyc, error("cw: bnr cyc differs"));
  for (j = 1, #bnf.cyc, my(e = vectorv(#bnf.cyc, i, i == j)); if (bnrisprincipal(bnr, bnf.gen[j], 0) != e, error("cw: bnr generators differ")));
  t0 = getabstime();
  L = lfuncreate([bnr, k]);
  z = lfunzeros(L, [-T, T]);
  print(hzkObj(["schema", hzkS("riemann-classwalk-zeros/v1"), "d", hzkI(d), "k", hzkVI(k), "T", Str(T),
    "zeros", hzkVR(z), "ms", Str(getabstime() - t0)]));
}
