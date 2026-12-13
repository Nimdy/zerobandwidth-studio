\\ H-CRYPTO-2 / H-ZK-3': control C-2, an INDEPENDENT route to the eigenvalues (schema riemann-classwalk-gchar/v1).
\\ Requires hzk-common.gp. The Hecke characters of modulus 1 come from gcharinit(bnf, 1) (Molin-Page); the finite-order
\\ ones are the characters of Cl_K (their components on the free part of gc.cyc are zero). For each requested character
\\ (seed vector s, reduced mod the finite part of gc.cyc):
\\  - its coordinates k on bnf.gen: k_j = gchareval(gc, chi, bnf.gen[j], 0) * cyc_j (checked integral), so the TypeScript
\\    side can find the same character in its own FFT indexing;
\\  - for each B in Blist, lambda = |P_B|^-1 * sum over EVERY prime ideal of norm <= B not dividing d (both primes above
\\    a split p evaluated separately, inert p with p^2 <= B) of exp(2 pi i gchareval(gc, chi, pr, 0)).
\\ Nothing here calls bnfisprincipal; the sums never see the TypeScript histogram or DFT.
cwGchar(d, seeds, Blist) = {
  my(bnf = bnfinit(quadpoly(d, y), 1), gc = gcharinit(bnf, 1), gcyc = gc.cyc, fin = [], cyc = bnf.cyc, out = List(),
     Bmax = vecmax(Blist), ideals = List(), maxInert = 0.);
  if (bnf.nf.disc != d, error("cw: discriminant mismatch"));
  for (i = 1, #gcyc, if (type(gcyc[i]) == "t_INT" && gcyc[i] > 0, fin = concat(fin, [i])));
  forprime (p = 2, Bmax,
    my(k = kronecker(d, p));
    if (k == 1, my(pr = idealprimedec(bnf, p)); listput(ideals, [p, pr[1]]); listput(ideals, [p, pr[2]]),
      if (k == -1 && p^2 <= Bmax, listput(ideals, [p^2, idealprimedec(bnf, p)[1]]))));
  for (s = 1, #seeds,
    my(chi = vectorv(#gcyc), kv = vector(#cyc), lam = vector(#Blist), cnt = vector(#Blist));
    for (t = 1, #fin, chi[fin[t]] = seeds[s][t] % gcyc[fin[t]]);
    for (j = 1, #cyc,
      my(val = gchareval(gc, chi, bnf.gen[j], 0) * cyc[j], r = round(val));
      if (abs(val - r) > 1e-20, error("cw: non-integral character coordinate"));
      kv[j] = r % cyc[j]);
    for (i = 1, #ideals,
      my(N = ideals[i][1], e = exp(2 * Pi * I * gchareval(gc, chi, ideals[i][2], 0)));
      if (!isprime(N), maxInert = max(maxInert, abs(e - 1)));
      for (b = 1, #Blist, if (N <= Blist[b], lam[b] += e; cnt[b] += 1)));
    listput(out, hzkObj(["k", hzkVI(kv), "chi", hzkVI(chi),
      "re", hzkVR(vector(#Blist, b, real(lam[b]) / cnt[b])), "im", hzkVR(vector(#Blist, b, imag(lam[b]) / cnt[b])),
      "count", hzkVI(cnt)])));
  print(hzkObj(["schema", hzkS("riemann-classwalk-gchar/v1"), "d", hzkI(d), "gcCyc", hzkS(Str(gcyc)), "finite", hzkVI(fin),
    "cyc", hzkVI(cyc), "inertMaxDeviation", hzkR(maxInert), "chars", Str("[", strjoin(Vec(out), ","), "]")]));
}
