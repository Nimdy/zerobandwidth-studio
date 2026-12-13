#!/usr/bin/env python3
"""H-CRYPTO-2 / H-ZK-5 part C: SYNTHETIC-INPUT TOY REFERENCE of the certified-injective commitment (CIC).

Preregistration: H-CRYPTO-2-H-ZK-5-preregistration-2026-12-03.md, amendment C (frozen at 99a9db92).
RESEARCH ONLY. Toy primes, a toy hash-based QROM-style variant, no constant time, no production use, no hardness or
post-quantum security claim. It demonstrates the mechanism and checks the binding claim exhaustively on toy sets.

The class-group action is modelled exactly by the class group itself: cl(Z[sqrt(-p)]) is the form class group of
discriminant D = -4p, and acting on E0 (the class of the principal form) by a key x gives the class of
prod l_i^{x_i}. Its reduced form is the toy "public curve". (On real parameters this is one CSIDH-family action.)

  Params      (p, ells, K) with the H-ZK-4 certificate W(K) < p + 4 (checked here with injcert.certificate)
  Commit(m)   x <- K uniformly (secrets module); c = (form(x), SHA-256("CIC-toy" || enc(x)) XOR m)
  Open        x
  Verify      x in K, form(x) == c.form, H(x) XOR c.mask == m

Self-check (python3 -I cic_toy.py selfcheck): for each toy configuration
  (1) the certificate is computed;
  (2) EVERY key of K is enumerated and its class computed; binding holds iff no two keys share a class;
  (3) commit/open/verify round trips on random messages; a wrong message or a wrong x is rejected;
  (4) NEGATIVE CONTROL: on an uncertified set with a collision, two keys x != x' with form(x) == form(x') give one
      commitment value that opens to two different messages: binding fails exactly where the certificate does not
      hold.
"""
import hashlib
import itertools
import math
import os
import secrets
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import injcert as ic  # noqa: E402


# ------------------------------------------------------------------ binary quadratic forms, discriminant D < 0
def reduce_form(f):
    a, b, c = f
    while True:
        if a > c:
            a, b, c = c, -b, a
        if not (-a < b <= a):
            # normalise b into (-a, a]
            k = (a - b) // (2 * a)
            b, c = b + 2 * k * a, a * k * k + b * k + c
            continue
        if a == c and b < 0:
            b = -b
        if a > c:
            continue
        return (a, b, c)


def ext_gcd(a, b):
    if b == 0:
        return (abs(a), (1 if a >= 0 else -1), 0)
    g, x, y = ext_gcd(b, a % b)
    return (g, y, x - (a // b) * y)


def _compose_general(f1, f2, D):
    """Dirichlet composition (e.g. Buell, Binary Quadratic Forms, §4.2): e = gcd(a1, a2, (b1+b2)/2); find B with
    B = b1 (mod 2a1/e), B = b2 (mod 2a2/e), B^2 = D (mod 4 a1 a2 / e^2); A = a1 a2 / e^2."""
    a1, b1, c1 = f1
    a2, b2, c2 = f2
    beta = (b1 + b2) // 2
    e, x1, x2 = ext_gcd3(a1, a2, beta)
    A = a1 * a2 // (e * e)
    # B = (x1*a1*b2 + x2*a2*b1 + x3*(b1*b2 + D)/2) / e  (mod 2A) with x1*a1 + x2*a2 + x3*beta = e
    u, v, w = x2
    B = (u * a1 * b2 + v * a2 * b1 + w * (b1 * b2 + D) // 2) // e
    B %= 2 * A
    C = (B * B - D) // (4 * A)
    assert B * B - 4 * A * C == D, "composition failed"
    return reduce_form((A, B, C))


def ext_gcd3(a, b, c):
    g1, s1, t1 = ext_gcd(a, b)
    g, s2, t2 = ext_gcd(g1, c)
    return g, None, (s2 * s1, s2 * t1, t2)


def identity(D):
    return reduce_form((1, 0, -D // 4)) if D % 4 == 0 else reduce_form((1, 1, (1 - D) // 4))


def prime_form(ell, D):
    """A reduced form of norm ell (D = -4p, ell odd split): b = 2*beta, beta^2 = -p (mod ell)."""
    p = -D // 4
    for beta in range(ell):
        if (beta * beta + p) % ell == 0:
            b = 2 * beta
            return reduce_form((ell, b, (b * b - D) // (4 * ell)))
    raise ValueError(f"{ell} does not split")


def power(f, k, D):
    if k < 0:
        a, b, c = f
        f, k = reduce_form((a, -b, c)), -k
    r = identity(D)
    while k:
        if k & 1:
            r = _compose_general(r, f, D)
        f = _compose_general(f, f, D)
        k >>= 1
    return r


def key_form(x, ells, D, cache):
    g = identity(D)
    for i, e in enumerate(x):
        if e:
            key = (i, e)
            if key not in cache:
                cache[key] = power(prime_form(ells[i], D), e, D)
            g = _compose_general(g, cache[key], D)
    return g


# ------------------------------------------------------------------------------------------------ the scheme
def enc(x):
    return ",".join(str(v) for v in x).encode()


def mask(x, n):
    out = b""
    ctr = 0
    while len(out) < n:
        out += hashlib.sha256(b"CIC-toy|" + enc(x) + b"|" + str(ctr).encode()).digest()
        ctr += 1
    return out[:n]


def commit(m, keys, ells, D, cache):
    x = keys[secrets.randbelow(len(keys))]
    f = key_form(x, ells, D, cache)
    return (f, bytes(a ^ b for a, b in zip(m, mask(x, len(m))))), x


def verify(c, m, x, keyset, ells, D, cache):
    f, h = c
    if tuple(x) not in keyset:
        return False
    if key_form(x, ells, D, cache) != f:
        return False
    return bytes(a ^ b for a, b in zip(m, mask(x, len(m)))) == h


def run_config(name, p, ells, blocks):
    D = -4 * p
    W, _, _ = ic.certificate(blocks)
    certified = W < p + 4
    keys = [tuple(k) for k in ic.enumerate_keys(blocks)]
    keyset = set(keys)
    cache = {}
    classes = {}
    for x in keys:
        classes.setdefault(key_form(x, ells, D, cache), []).append(x)
    collisions = [v for v in classes.values() if len(v) > 1]
    res = {"name": name, "p": p, "keys": len(keys), "classes": len(classes), "certified": certified,
           "log2W": round(ic.log2_int(W), 3), "log2bound": round(ic.log2_int(p + 4), 3),
           "collidingClasses": len(collisions)}
    # round trips
    ok = True
    for _ in range(25):
        m = secrets.token_bytes(32)
        c, x = commit(m, keys, ells, D, cache)
        ok &= verify(c, m, x, keyset, ells, D, cache)
        ok &= not verify(c, bytes([m[0] ^ 1]) + m[1:], x, keyset, ells, D, cache)
        other = keys[(keys.index(x) + 1) % len(keys)]
        ok &= (key_form(other, ells, D, cache) == c[0]) == verify(c, bytes(a ^ b for a, b in zip(c[1], mask(other, 32))), other, keyset, ells, D, cache)
    res["roundTrips"] = ok
    # binding check / negative control
    if collisions:
        x1, x2 = collisions[0][:2]
        f = key_form(x1, ells, D, cache)
        m1 = b"open-as-message-one".ljust(32, b".")
        c = (f, bytes(a ^ b for a, b in zip(m1, mask(x1, 32))))
        m2 = bytes(a ^ b for a, b in zip(c[1], mask(x2, 32)))
        res["doubleOpening"] = verify(c, m1, x1, keyset, ells, D, cache) and verify(c, m2, x2, keyset, ells, D, cache) and m1 != m2
    res["bindingHolds"] = not collisions
    res["consistent"] = (not certified) or res["bindingHolds"]
    return res


CONFIGS = [
    # (name, p, ells, family builder) on toy CSIDH-shaped primes p = 4 f prod(ell) - 1 (H-ZK-4 panel-T shapes)
    ("pm1 n=7", 19399379, [3, 5, 7, 11, 13, 17, 19], lambda E: [{"type": "perprime", "q": q, "S": [-1, 1]} for q in E]),
    ("wombat<=3 n=7", 19399379, [3, 5, 7, 11, 13, 17, 19], lambda E: [{"type": "wombat", "primes": E, "M": 3, "exact": False}]),
    ("ball r=2 n=7", 19399379, [3, 5, 7, 11, 13, 17, 19], lambda E: [{"type": "ball", "primes": E, "r": 2}]),
    ("box[-1,1] n=6", 3063059, [3, 5, 7, 11, 13, 17], lambda E: [{"type": "perprime", "q": q, "S": [-1, 0, 1]} for q in E]),
    ("NEGATIVE box[-2,2] n=3", 3359, [3, 5, 7], lambda E: [{"type": "perprime", "q": q, "S": [-2, -1, 0, 1, 2]} for q in E]),
]


def selfcheck():
    allok = True
    for name, p, ells, build in CONFIGS:
        r = run_config(name, p, ells, build(ells))
        print(r)
        allok &= r["roundTrips"] and r["consistent"]
        if name.startswith("NEGATIVE"):
            allok &= (not r["certified"]) and r.get("doubleOpening", False)
    print("SELFCHECK", "PASS" if allok else "FAIL")
    return 0 if allok else 1


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "selfcheck":
        sys.exit(selfcheck())
    print(__doc__)
