"""Exact synthetic sheet queries; no images, optimizer, GPU or runtime access.

All operands are the exact rational values of their binary64 inputs. The second
checker uses axis-coordinate intervals instead of the primary quad projection.
"""
import math
from fractions import Fraction

NEAR = Fraction.from_float(.05)
PARALLEL = Fraction.from_float(1e-12)


def rational(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError('Oracle geometry requires finite binary64 operands')
    return Fraction.from_float(float(value))


def vector(value):
    if len(value) != 3:
        raise ValueError('Oracle geometry requires three coordinates')
    return tuple(rational(x) for x in value)


def dot(a, b):
    return sum((x*y for x, y in zip(a, b)), Fraction(0))


def cross(a, b):
    return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])


def first_hit(center, direction, surfaces):
    c, d = vector(center), vector(direction)
    selected = None
    rejected = {'parallelOrCoplanar': 0, 'near': 0, 'outsideBounds': 0}
    for index, surface in enumerate(surfaces):
        if surface['surfaceId'] != index:
            raise ValueError('Source surface order differs')
        o, u, v = (vector(surface[k]) for k in ('origin', 'u', 'v'))
        uu, vv = dot(u, u), dot(v, v)
        if not uu or not vv or dot(u, v):
            raise ValueError('Only nonzero orthogonal rectangular sheets are supported')
        n = cross(u, v); den = dot(d, n)
        if abs(den) <= PARALLEL:
            rejected['parallelOrCoplanar'] += 1
            continue
        t = dot(tuple(o[k]-c[k] for k in range(3)), n)/den
        if t <= NEAR:
            rejected['near'] += 1
            continue
        point = tuple(c[k]+t*d[k] for k in range(3))
        w = tuple(point[k]-o[k] for k in range(3))
        a, b = dot(w, u)/uu, dot(w, v)/vv
        if not (0 <= a <= 1 and 0 <= b <= 1):
            rejected['outsideBounds'] += 1
            continue
        if selected is None or t < selected['depth']:
            selected = {'surfaceId': index, 'depth': t, 'point': point, 'ties': [index]}
        elif t == selected['depth']:
            selected['ties'].append(index)
    return {**(selected or {'surfaceId': -1, 'depth': None, 'point': None, 'ties': []}), 'rejections': rejected}


def axis_first_hit(center, direction, surfaces):
    """Independent formulation for the pinned axis-aligned sheets only."""
    c = tuple(Fraction.from_float(float(x)) for x in center)
    d = tuple(Fraction.from_float(float(x)) for x in direction)
    accepted = []
    for index, surface in enumerate(surfaces):
        if surface['surfaceId'] != index:
            raise ValueError('Source surface order differs')
        o = tuple(Fraction.from_float(float(x)) for x in surface['origin'])
        u = tuple(Fraction.from_float(float(x)) for x in surface['u'])
        v = tuple(Fraction.from_float(float(x)) for x in surface['v'])
        us, vs = [k for k in range(3) if u[k]], [k for k in range(3) if v[k]]
        if len(us) != 1 or len(vs) != 1 or us == vs:
            raise ValueError('Independent checker requires axis-aligned sheets')
        ua, va = us[0], vs[0]; normal_axis = next(k for k in range(3) if k not in (ua, va))
        # Magnitude of the UNNORMALIZED normal, before canceling it in t.
        if abs(d[normal_axis]*u[ua]*v[va]) <= Fraction.from_float(1e-12):
            continue
        t = (o[normal_axis]-c[normal_axis])/d[normal_axis]
        if t <= Fraction.from_float(.05):
            continue
        point = tuple(c[k]+t*d[k] for k in range(3))
        if all(min(o[k], o[k]+edge[k]) <= point[k] <= max(o[k], o[k]+edge[k])
               for k, edge in ((ua, u), (va, v))):
            accepted.append((t, index, point))
    if not accepted:
        return {'surfaceId': -1, 'depth': None, 'point': None, 'ties': []}
    accepted.sort(key=lambda item: (item[0], item[1])); depth, sid, point = accepted[0]
    return {'surfaceId': sid, 'depth': depth, 'point': point,
            'ties': [i for t, i, _ in accepted if t == depth]}
