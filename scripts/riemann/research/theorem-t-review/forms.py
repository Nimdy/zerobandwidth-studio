"""Independent sanity check of Theorem T on tiny primes via binary quadratic forms of disc -4p.
Stdlib only. Class of l_i=(l, pi-1) <-> form (l, -2, (p+1)/l); conj <-> (l, 2, (p+1)/l)."""
import itertools, math, random, sys

def isprime(n):
    if n < 2: return False
    for q in range(2, int(n**0.5)+1):
        if n % q == 0: return False
    return True

def xgcd(a, b):
    x0, y0, x1, y1 = 1, 0, 0, 1
    while b:
        q = a // b
        a, b = b, a - q*b
        x0, x1 = x1, x0 - q*x1
        y0, y1 = y1, y0 - q*y1
    return a, x0, y0

def reduce(f):
    a, b, c = f
    while True:
        # normalize b into (-a, a]
        if not (-a < b <= a):
            k = (a - b) // (2*a)
            b2 = b + 2*k*a
            c = (b2*b2 - (b*b - 4*a*c)) // (4*a)
            b = b2
        if a > c:
            a, b, c = c, -b, a
            continue
        if a == c and b < 0:
            b = -b
        return (a, b, c)

def compose(f1, f2):
    # Cohen Alg 5.4.7 (Shanks), forms (a,b,c) with b^2-4ac = D
    a1, b1, c1 = f1; a2, b2, c2 = f2
    if a1 > a2:
        a1, b1, c1, a2, b2, c2 = a2, b2, c2, a1, b1, c1
    s = (b1 + b2) // 2
    n = b2 - s
    if a2 % a1 == 0:
        y1 = 0; d = a1
    else:
        d, u, v = xgcd(a2, a1); y1 = u
    if s % d == 0:
        y2 = -1; x2 = 0; d1 = d
    else:
        d1, x2, y2 = xgcd(s, d); y2 = -y2
    v1 = a1 // d1; v2 = a2 // d1
    r = (y1*y2*n - x2*c2) % v1
    b3 = b2 + 2*v2*r
    a3 = v1*v2
    c3 = (c2*d1 + r*(b2 + v2*r)) // v1
    assert b3*b3 - 4*a3*c3 == b1*b1 - 4*a1*c1, (f1, f2)
    return reduce((a3, b3, c3))

def inv(f):
    a, b, c = f
    return reduce((a, -b, c))

def power(f, e, one):
    if e < 0: f, e = inv(f), -e
    r = one
    while e:
        if e & 1: r = compose(r, f)
        f = compose(f, f); e >>= 1
    return r

def classgroup(D):
    forms = []
    a = 1
    while 3*a*a <= -D:
        for b in range(-a+1, a+1):
            if (b*b - D) % (4*a) == 0:
                c = (b*b - D)//(4*a)
                if c >= a and math.gcd(math.gcd(a, b), c) == 1:
                    if reduce((a, b, c)) == (a, b, c):
                        forms.append((a, b, c))
        a += 1
    return forms

def order(f, one):
    k, g = 1, f
    while g != one:
        g = compose(g, f); k += 1
    return k

def run(p, E, maxn=4):
    D = -4*p
    one = (1, 0, p)
    cg = classgroup(D)
    h = len(cg)
    ells = [l for l in range(3, p+2, 2) if (p+1) % l == 0 and isprime(l)][:maxn]
    if not ells: return None
    L = [reduce((l, -2, (p+1)//l)) for l in ells]
    # check l * lbar trivial
    for l, f in zip(ells, L):
        assert compose(f, reduce((l, 2, (p+1)//l))) == one
    best = None
    for u in itertools.product(range(-E, E+1), repeat=len(ells)):
        if all(x == 0 for x in u): continue
        g = one
        for f, e in zip(L, u):
            g = compose(g, power(f, e, one))
        if g == one:
            N = 1
            for l, e in zip(ells, u): N *= l**abs(e)
            if best is None or N < best[0]: best = (N, u)
    return h, ells, best

if __name__ == '__main__':
    random.seed(1)
    viol = 0; tight = []
    # random group-law sanity: associativity
    for p in [103, 107, 3359]:
        cg = classgroup(-4*p)
        for _ in range(200):
            f, g, k = (random.choice(cg) for _ in range(3))
            assert compose(compose(f, g), k) == compose(f, compose(g, k))
            assert compose(f, inv(f)) == (1, 0, p)
    print('group law ok')
    for p in range(7, 1200):
        if not isprime(p) or p % 4 != 3: continue
        res = run(p, 4 if p < 400 else 3)
        if res is None: continue
        h, ells, best = res
        assert h % 2 == 1, (p, h)
        if best is not None:
            N, u = best
            if N < p + 4:
                viol += 1; print('VIOLATION', p, ells, u, N)
            tight.append((N - (p+4), p, ells, u, N))
    tight.sort()
    print('violations', viol)
    print('tightest (N-(p+4), p, ells, u, N):')
    for t in tight[:10]: print(t)
