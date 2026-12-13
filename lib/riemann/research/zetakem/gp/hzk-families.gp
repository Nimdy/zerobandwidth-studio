\\ H-CRYPTO-2 / H-ZK-1: FAMILY GENERATION checks (requires hzk-common.gp).
\\ hzkSelect walks the TypeScript-drawn candidate list IN ORDER and accepts a candidate iff it is irreducible
\\ (polisirreducible) and its field is isomorphic neither to a field already accepted in this call nor to any field in
\\ `existing` (the other accepted fields). Isomorphism: fields with different nfdisc are non-isomorphic (the
\\ discriminant is an invariant); equal discriminants are decided by nfisisom. Prints the accepted 0-based indices.
hzkSelect(tag, cands, existing, k) = {
  my(acc = List(), accD = List(), idx = List(), tried = 0, exD = vector(#existing, j, nfdisc(existing[j])), isoCalls = 0);
  for (i = 1, #cands,
    if (#acc >= k, break);
    tried = i;
    my(f = cands[i], dup = 0, dK);
    if (!polisirreducible(f), next);
    dK = nfdisc(f);
    for (j = 1, #existing, if (exD[j] == dK && poldegree(existing[j]) == poldegree(f), isoCalls++; if (nfisisom(existing[j], f), dup = 1; break)));
    if (!dup, for (j = 1, #acc, if (accD[j] == dK, isoCalls++; if (nfisisom(acc[j], f), dup = 1; break))));
    if (!dup, listput(acc, f); listput(accD, dK); listput(idx, i - 1)));
  print(hzkObj(["tag", hzkS(tag), "accepted", hzkVN(Vec(idx)), "tried", Str(tried), "isomorphismCalls", Str(isoCalls)]));
}

\\ Every pair (a in A, b in B) of equal degree: "disc" (different nfdisc, non-isomorphic by the invariant) or
\\ "nfisisom" (decided by nfisisom); prints the isomorphic pairs (expected: none).
hzkCrossIsomorphism(tag, A, B) = {
  my(dA = apply(nfdisc, A), dB = apply(nfdisc, B), byDisc = 0, byIso = 0, iso = List());
  for (i = 1, #A, for (j = 1, #B, if (poldegree(A[i]) == poldegree(B[j]),
    if (dA[i] != dB[j], byDisc++, byIso++; if (nfisisom(A[i], B[j]), listput(iso, Str("[", i - 1, ",", j - 1, "]")))))));
  print(hzkObj(["tag", hzkS(tag), "pairsByDiscriminant", Str(byDisc), "pairsByNfisisom", Str(byIso), "isomorphic", Str("[", strjoin(Vec(iso), ","), "]")]));
}

\\ For a held-out field f: the largest degree of a proper subfield of f isomorphic to a subfield of some development
\\ field in `dev` (v2 E.3; 1 when there is none).
hzkSharedSubfield(tag, f, dev) = {
  my(n = poldegree(f), mine = [s[1] | s <- nfsubfields(f), poldegree(s[1]) > 1 && poldegree(s[1]) < n], best = 1, theirs = List());
  for (j = 1, #dev, foreach (nfsubfields(dev[j]), s, if (poldegree(s[1]) > 1, listput(theirs, s[1]))));
  theirs = Vec(theirs);
  for (i = 1, #mine, my(d = poldegree(mine[i])); if (d > best,
    for (j = 1, #theirs, if (poldegree(theirs[j]) == d && nfisisom(theirs[j], mine[i]), best = d; break))));
  print(hzkObj(["tag", hzkS(tag), "largestSharedSubfieldDegree", Str(best)]));
}

\\ PC-1 / PC-M helper: is f irreducible.
hzkIrreducible(tag, f) = print(hzkObj(["tag", hzkS(tag), "irreducible", hzkB(polisirreducible(f))]));
