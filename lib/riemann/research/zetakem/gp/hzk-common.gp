\\ H-CRYPTO-2 / H-ZK-1: shared GP helpers (JSON emission). Read by every hzk-*.gp script; hashed into the manifest.
\\ Reals are emitted as JSON STRINGS in PARI's %.17g form (PARI writes an exponent as " e-30"; the TypeScript reader
\\ removes the space), integers as JSON strings of their decimal digits (they can exceed 2^53).
hzkS(s) = Str("\"", s, "\"");
hzkR(x) = hzkS(Strprintf("%.17g", real(x) * 1.));
hzkI(x) = hzkS(Str(x));
hzkVR(v) = Str("[", strjoin(apply(hzkR, Vec(v)), ","), "]");
hzkVI(v) = Str("[", strjoin(apply(hzkI, Vec(v)), ","), "]");
hzkMR(M) = Str("[", strjoin(vector(#M~, i, hzkVR(M[i, ])), ","), "]");
hzkMI(M) = Str("[", strjoin(vector(#M~, i, hzkVI(M[i, ])), ","), "]");
hzkB(b) = if(b, "true", "false");
\\ One JSON object per line: hzkObj(["key", jsonText, ...]).
hzkObj(kv) = Str("{", strjoin(vector(#kv / 2, i, Str(hzkS(kv[2 * i - 1]), ":", kv[2 * i])), ","), "}");
\\ Coefficient vector (constant term first) of a polynomial of degree < n.
hzkCoeffs(p, n) = vector(n, i, polcoef(lift(p), i - 1));
hzkVN(v) = Str("[", strjoin(apply(t -> Str(t), Vec(v)), ","), "]");
\\ The subfield L of nfsubfields entry sub = [g, emb]: nfinit(L) in variable y, and the factor P of f over L with P(alpha) = 0.
hzkRelPol(f, sub) = {
  my(g = subst(sub[1], x, y), Lnf = nfinit(g), fa = nffactor(Lnf, f)[, 1], P = 0);
  for (i = 1, #fa, if (Mod(subst(lift(fa[i]), y, sub[2]), f) == 0, P = fa[i]; break));
  if (P == 0, error("hzk: no relative factor"));
  [Lnf, P];
}
