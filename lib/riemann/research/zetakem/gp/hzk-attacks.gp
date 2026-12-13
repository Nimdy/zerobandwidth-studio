\\ H-CRYPTO-2 / H-ZK-1: the LATTICE ATTACKS (PARI qflll, default LLL parameters), one JSON line per instance.
\\ Requires hzk-common.gp. Success criteria (protocol record C18 and v1 §3):
\\  A3 / A3-M (primal, Bai-Galbraith embedding with Kannan constant t): the secret is recovered EXACTLY, i.e. some
\\    column of the LLL-reduced basis equals +-(s, e, t).
\\  A1-full: some reduced column (x, y) of the 2n-dimensional NTRU lattice with x != 0, ||(x, y)||^2 <= q and
\\    x*g == y*f exactly in Z[x]/(phi) (a vector of the key sublattice).
\\  A1 (Albrecht-Bai-Ducas 2016): for each proper subfield L (nfsubfields), the relative norm N(h) = Res_x(P, h)
\\    (P the minimal polynomial of alpha over L), the 2[L:Q]-dimensional lattice {(x, y) in O_L^2: y = N(h) x mod q}
\\    in nfinit(L)'s integral basis, LLL, and every reduced column with x != 0 and ||(x, y)||^2 <= q is LIFTED:
\\    X = D*x in Z[alpha] (D its denominator), Y = centred X*h mod (phi, q); success iff X*g == Y*f exactly.

hzkMulMat(a, phi, q) = {
  my(n = poldegree(phi), M = matrix(n, n), cur = Mod(lift(a), phi));
  for (j = 1, n, my(c = lift(cur)); for (i = 1, n, M[i, j] = polcoef(c, i - 1) % q); cur *= x);
  M;
}
hzkCentre(v, q) = apply(c -> my(r = c % q); if (r > (q - 1) / 2, r - q, r), v);

\\ Primal embedding for k equation blocks and l secret blocks over R = Z[x]/(phi):
\\ Amat a k x l matrix of polynomials, bvec (k polys), svec (l polys, the secret, for the success check).
hzkPrimal(id, phi, q, Amat, bvec, svec, t) = {
  my(n = poldegree(phi), k = #bvec, l = #svec, dimS = l * n, dimE = k * n, D = dimS + dimE + 1, B = matrix(D, D), t0 = getabstime());
  for (bi = 1, k, for (bj = 1, l, my(M = hzkMulMat(Amat[bi, bj], phi, q));
    for (i = 1, n, for (j = 1, n, B[dimS + (bi - 1) * n + i, (bj - 1) * n + j] = (-M[i, j]) % q))));
  for (j = 1, dimS, B[j, j] = 1);
  for (j = 1, dimE, B[dimS + j, dimS + j] = q);
  for (bi = 1, k, my(c = lift(Mod(lift(bvec[bi]), phi))); for (i = 1, n, B[dimS + (bi - 1) * n + i, D] = polcoef(c, i - 1) % q));
  B[D, D] = t;
  my(R = B * qflll(B), s = concat(vector(l, j, hzkCoeffs(svec[j], n))), ok = 0, best = -1);
  for (c = 1, D, my(col = R[, c], sg = col[D]);
    if (sg == t || sg == -t, my(cand = vector(dimS, i, col[i] * sign(sg))); if (cand == s, ok = 1));
    my(nn = norml2(col)); if (nn > 0 && (best < 0 || nn < best), best = nn));
  print(hzkObj(["id", hzkS(id), "attack", hzkS(if (l == 1, "A3", "A3M")), "dimension", Str(D), "success", hzkB(ok),
    "shortestNormSq", hzkI(best), "ms", Str(getabstime() - t0)]));
}

\\ NTRU: h = g/f mod (q, phi); keys f, g for the exact checks. subs: the field's proper subfields (from nfsubfields,
\\ prepared once by hzkNtruPrepare).
hzkNtruPrepare(phi) = {
  my(n = poldegree(phi), subs = nfsubfields(phi), out = List());
  for (i = 1, #subs, my(d = poldegree(subs[i][1])); if (d > 1 && d < n, listput(out, concat(hzkRelPol(phi, subs[i]), [subs[i][2], d]))));
  Vec(out);
}

hzkKeyCheck(X, Y, f, g, phi) = (Mod(X * g - Y * f, phi) == 0);

hzkLift(X, h, phi, q) = {
  my(D = denominator(content(X)), Xi = lift(Mod(D * X, phi)), Y = Pol(0));
  my(c = hzkCentre(hzkCoeffs(Mod(Xi * h, phi), poldegree(phi)), q));
  Y = Pol(Vecrev(c));
  [Xi, Y];
}

hzkNtru(id, phi, q, h, f, g, prep, runA1) = {
  my(n = poldegree(phi), t0 = getabstime(), full = 0, fullBest = -1);
  \\ A1-full
  my(Mh = hzkMulMat(h, phi, q), B = matrix(2 * n, 2 * n));
  for (i = 1, n, B[i, i] = 1; B[n + i, n + i] = q; for (j = 1, n, B[n + i, j] = Mh[i, j]));
  my(R = B * qflll(B));
  for (c = 1, 2 * n, my(col = R[, c], xv = col[1..n], yv = col[n + 1..2 * n], nn = norml2(col));
    if (nn > 0 && (fullBest < 0 || nn < fullBest), fullBest = nn);
    if (xv != 0 && nn <= q, my(X = Pol(Vecrev(xv)), Y = Pol(Vecrev(yv))); if (hzkKeyCheck(X, Y, f, g, phi), full = 1)));
  my(fullMs = getabstime() - t0, t1 = getabstime(), a1 = 0, a1deg = 0, tried = 0);
  if (runA1, for (s = 1, #prep,
    my(Lnf = prep[s][1], P = prep[s][2], emb = prep[s][3], d = prep[s][4], Nh, NhB, M, BL, RL);
    tried++;
    Nh = polresultant(P, lift(h), x);
    NhB = nfalgtobasis(Lnf, Nh);
    my(cols = vector(d, j, nfalgtobasis(Lnf, nfeltmul(Lnf, NhB, vectorv(d, k, k == j)))));
    M = matrix(d, d, i, j, cols[j][i] % q);
    BL = matrix(2 * d, 2 * d);
    for (i = 1, d, BL[i, i] = 1; BL[d + i, d + i] = q; for (j = 1, d, BL[d + i, j] = M[i, j]));
    RL = BL * qflll(BL);
    for (c = 1, 2 * d, my(col = RL[, c], xv = col[1..d], nn = norml2(col));
      if (xv != 0 && nn <= q,
        my(Xl = lift(nfbasistoalg(Lnf, xv)), X = lift(Mod(subst(Xl, y, emb), phi)), XY = hzkLift(X, h, phi, q));
        if (XY[1] != 0 && hzkKeyCheck(XY[1], XY[2], f, g, phi), a1 = 1; a1deg = max(a1deg, d))));
    if (a1, break)));
  print(hzkObj(["id", hzkS(id), "A1full", hzkB(full), "A1fullShortestNormSq", hzkI(fullBest), "A1fullMs", Str(fullMs),
    "A1", hzkB(a1), "A1applicable", hzkB(runA1 && #prep > 0), "A1subfieldsTried", Str(tried), "A1successDegree", Str(a1deg),
    "A1ms", Str(getabstime() - t1)]));
}
