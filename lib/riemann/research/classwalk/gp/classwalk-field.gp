\\ H-CRYPTO-2 / H-ZK-3': the CLASS DATA of K = Q(sqrt(d)), d < 0 fundamental, one JSON line (schema
\\ riemann-classwalk-field/v1). Requires ../../zetakem/gp/hzk-common.gp (JSON helpers). Hashed into every manifest.
\\  - bnfinit(quadpoly(d, y), 1), then bnfcertify(bnf) on THAT bnf (certified = 1 makes h, cyc and every discrete log
\\    unconditional). The caller's provider timeout is the frozen per-field budget (protocol choice PC-4).
\\  - For every prime p <= Bmax with kronecker(d, p) = 1: the class of ONE prime above p, bnfisprincipal(bnf, pr, 0)
\\    on bnf.gen (the other prime is its inverse; checked for p <= conjCheckMax, both primes computed).
\\  - The inert primes p with p^2 <= Bmax (their class is trivial).
\\  - B*_gen computed independently of the TypeScript engine: the least split p at which the lattice spanned by the
\\    logs and diag(cyc) has determinant 1 (mathnf), 0 when h = 1.
cwVecStr(v) = Str("[", strjoin(apply(t -> Str(t), Vec(v)), ","), "]");

cwField(d, Bmax, conjCheckMax, doCertify) = {
  my(t0, bnf, cyc, h, cert = -1, tInit, tCert = -1, tLogs, split = List(), logs = List(), inert = List(), conjOk = 1,
     H, bgen = 0, done = 0, pr, v, v2);
  t0 = getabstime();
  bnf = bnfinit(quadpoly(d, y), 1);
  tInit = getabstime() - t0;
  if (bnf.nf.disc != d, error("cw: discriminant mismatch"));
  cyc = bnf.cyc; h = bnf.no;
  if (doCertify, t0 = getabstime(); cert = bnfcertify(bnf); tCert = getabstime() - t0);
  t0 = getabstime();
  H = matdiagonal(cyc);
  if (h == 1, done = 1);
  forprime (p = 2, Bmax,
    my(k = kronecker(d, p));
    if (k == 1,
      pr = idealprimedec(bnf, p);
      v = bnfisprincipal(bnf, pr[1], 0);
      listput(split, Str(p));
      listput(logs, cwVecStr(v));
      if (p <= conjCheckMax,
        v2 = bnfisprincipal(bnf, pr[2], 0);
        for (j = 1, #cyc, if ((v[j] + v2[j]) % cyc[j] != 0, conjOk = 0)));
      if (!done, H = mathnf(concat(H, v)); if (matdet(H) == 1, bgen = p; done = 1)),
      if (k == -1 && p^2 <= Bmax, listput(inert, Str(p)))));
  tLogs = getabstime() - t0;
  print(hzkObj([
    "schema", hzkS("riemann-classwalk-field/v1"),
    "d", hzkI(d), "h", hzkI(h), "cyc", hzkVI(cyc), "gens", hzkS(Str(bnf.gen)),
    "certified", Str(cert), "bnfinitMs", Str(tInit), "certifyMs", Str(tCert), "logsMs", Str(tLogs),
    "bMax", Str(Bmax), "conjugateCheckMax", Str(conjCheckMax), "conjugateOk", hzkB(conjOk), "bGenGp", Str(bgen),
    "split", Str("[", strjoin(Vec(split), ","), "]"),
    "logs", Str("[", strjoin(Vec(logs), ","), "]"),
    "inert", Str("[", strjoin(Vec(inert), ","), "]")
  ]));
}
