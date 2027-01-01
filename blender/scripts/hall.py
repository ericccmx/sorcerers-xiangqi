# blender -b --python hall.py
# Procedural gothic stone hall that encloses the castle arena: clustered piers, blind arcades,
# lancet windows, a pointed ribbed vault, and a great portal + rose window behind the black army.
# Tileable ashlar / flagstone textures are generated in numpy; ambient occlusion is ray-cast into
# vertex colours.  Output: game/public/models/hall.glb  (Blender Z-up; glTF converts to Y-up)
import sys, os, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy, bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from texgrade import np_to_img

ROOT = "/Users/ericzhang/Claude/Chess"
FZ = -0.6          # hall floor height
W = 31.0           # inner face of the side walls  (x = ±W)
D = 36.0           # inner face of the end walls   (y = ±D)
SPR = 28.0         # cornice / vault springing above the floor
BAY = 9.0
VR = 1.15 * W      # vault arc radius (two-centred pointed arch)
TILE = 6.0          # metres per texture repeat
rng = np.random.default_rng(11)


# ------------------------------------------------------------------ geometry accumulator
class Acc:
    def __init__(self):
        self.v = []; self.f = []; self.m = []

    def add(self, verts, faces, desired, mat=0):
        """faces get flipped so their normal agrees with desired (callable(centre)->vec, a vector, or per-face list)"""
        V = np.asarray(verts, float)
        base = len(self.v)
        for k, f in enumerate(faces):
            p = V[list(f)]
            if len(f) == 4:
                n = np.cross(p[2] - p[0], p[3] - p[1])
            else:
                n = np.cross(p[1] - p[0], p[2] - p[0])
            if np.linalg.norm(n) < 1e-7:
                continue
            c = p.mean(0)
            d = desired(c) if callable(desired) else (desired[k] if isinstance(desired, list) else desired)
            if np.dot(n, d) < 0:
                f = f[::-1]
            self.f.append([base + i for i in f]); self.m.append(mat)
        self.v.extend(V.tolist())


STONE, FLOOR, GLASS, VOID = 0, 1, 2, 3
acc = Acc()


def strip(rings, wrap=False):
    """rings: list of (n,3); quads between consecutive rings; wrap closes each ring."""
    n = len(rings[0]); verts = np.concatenate(rings); faces = []
    for i in range(len(rings) - 1):
        for j in range(n if wrap else n - 1):
            j2 = (j + 1) % n
            faces.append((i * n + j, i * n + j2, (i + 1) * n + j2, (i + 1) * n + j))
    return verts, faces


class Frame:
    def __init__(self, o, U, V, N):
        self.o, self.U, self.V, self.N = map(lambda a: np.asarray(a, float), (o, U, V, N))

    def P(self, u, v, w=0.0):
        u, v, w = np.broadcast_arrays(np.asarray(u, float), np.asarray(v, float), np.asarray(w, float))
        return self.o + u[..., None] * self.U + v[..., None] * self.V + w[..., None] * self.N

    def inv(self, p):
        d = np.asarray(p) - self.o
        return d @ self.U, d @ self.V, d @ self.N


# ------------------------------------------------------------------ 2D outlines
def resample(poly, step, closed=False):
    P = np.asarray(poly, float)
    if closed:
        P = np.vstack([P, P[:1]])
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    L = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(math.ceil(L[-1] / step)) + 1)
    t = np.linspace(0, L[-1], n, endpoint=not closed) if not closed else np.linspace(0, L[-1], n)[:-1]
    return np.stack([np.interp(t, L, P[:, 0]), np.interp(t, L, P[:, 1])], -1)


def arch_path(a, spring, r, bottom=0.0, n_arc=24):
    """open path: up the left jamb, over the pointed arch, down the right jamb"""
    ta = math.acos((a - r) / r)
    left = [(-a + r + r * math.cos(t), spring + r * math.sin(t)) for t in np.linspace(math.pi, ta, n_arc)]
    right = [(a - r + r * math.cos(t), spring + r * math.sin(t)) for t in np.linspace(math.pi - ta, 0, n_arc)]
    pts = [(-a, bottom)] + left + right[1:] + [(a, bottom)]
    return np.array(pts)


def vault_arc(n=64):
    ta = math.acos((W - VR) / VR)
    left = [(-W + VR + VR * math.cos(t), SPR + VR * math.sin(t)) for t in np.linspace(math.pi, ta, n)]
    right = [(W - VR + VR * math.cos(t), SPR + VR * math.sin(t)) for t in np.linspace(math.pi - ta, 0, n)]
    return np.array(left + right[1:])


def circle(c, r, n=64):
    t = np.linspace(0, 2 * math.pi, n, endpoint=False)
    return np.stack([c[0] + r * np.cos(t), c[1] + r * np.sin(t)], -1)


def ray_hit(poly, c, ang):
    """first intersection of the ray from c at angle ang with closed polygon poly"""
    d = np.array([math.cos(ang), math.sin(ang)])
    A = poly; B = np.roll(poly, -1, 0); e = B - A
    den = d[0] * e[:, 1] - d[1] * e[:, 0]
    w = A - c
    with np.errstate(divide='ignore', invalid='ignore'):
        t = (w[:, 0] * e[:, 1] - w[:, 1] * e[:, 0]) / den
        s = (w[:, 0] * d[1] - w[:, 1] * d[0]) / den
    ok = (np.abs(den) > 1e-12) & (t > 1e-9) & (s >= -1e-9) & (s <= 1 + 1e-9)
    if not ok.any():
        return c
    return c + d * t[ok].min()


# ------------------------------------------------------------------ builders
def panel(fr, outer, inner, c2d, step=1.6, mat=STONE):
    """planar wall surface between an outer outline and a hole (both star-shaped about c2d)"""
    c2d = np.asarray(c2d, float)
    angs = np.concatenate([np.arctan2(p[:, 1] - c2d[1], p[:, 0] - c2d[0]) for p in (outer, inner)])
    angs = np.unique(np.round(np.sort(angs), 5))
    pi = np.array([ray_hit(inner, c2d, a) for a in angs])
    po = np.array([ray_hit(outer, c2d, a) for a in angs])
    k = max(1, int(math.ceil(np.linalg.norm(po - pi, axis=1).max() / step)))
    rings = [fr.P(*(pi + (po - pi) * t).T) for t in np.linspace(0, 1, k + 1)]
    v, f = strip(rings, wrap=True)
    acc.add(v, f, fr.N, mat)


def fill(fr, poly, c2d, w, step=1.6, mat=STONE):
    """fan-fill a star-shaped polygon (back of niches, glass)"""
    c2d = np.asarray(c2d, float)
    R = np.linalg.norm(poly - c2d, axis=1).max()
    k = max(1, int(math.ceil(R / step)))
    rings = [fr.P(*(c2d + (poly - c2d) * t).T, w) for t in np.linspace(1.0 / k, 1, k)]
    v, f = strip(rings, wrap=True)
    n = len(poly); ci = len(v)
    v = np.vstack([v, fr.P(c2d[0], c2d[1], w)[None]])
    f += [(ci, j, (j + 1) % n) for j in range(n)]
    acc.add(v, f, fr.N, mat)


def tunnel(fr, poly, c2d, w0, w1, step=1.6, mat=STONE):
    """sides of an opening: the polygon extruded into the wall from w0 to w1"""
    k = max(1, int(math.ceil(abs(w1 - w0) / step)))
    rings = [fr.P(poly[:, 0], poly[:, 1], w) for w in np.linspace(w0, w1, k + 1)]
    v, f = strip(rings, wrap=True)
    def des(c):
        u, vv, _ = fr.inv(c)
        return (c2d[0] - u) * fr.U + (c2d[1] - vv) * fr.V
    acc.add(v, f, des, mat)


def step_ring(fr, outer, inner, w, mat=STONE):
    """flat ring between two outlines with equal point counts (portal orders)"""
    v, f = strip([fr.P(inner[:, 0], inner[:, 1], w), fr.P(outer[:, 0], outer[:, 1], w)], wrap=True)
    acc.add(v, f, fr.N, mat)


def sweep(pts, A, B, prof, closed=False, mat=STONE):
    prof = np.asarray(prof, float)
    rings = [pts[i] + prof[:, :1] * A[i] + prof[:, 1:2] * B[i] for i in range(len(pts))]
    if closed:
        rings.append(rings[0])
    v, f = strip(rings, wrap=False)
    cen = [pts[i] + prof[:, 0].mean() * A[i] + prof[:, 1].mean() * B[i] for i in range(len(pts))]
    if closed:
        cen.append(cen[0])
    m = len(prof); des = []
    for i in range(len(rings) - 1):
        for j in range(m - 1):
            fc = (rings[i][j] + rings[i][j + 1] + rings[i + 1][j] + rings[i + 1][j + 1]) / 4
            des.append(fc - (cen[i] + cen[i + 1]) / 2)
    acc.add(v, f, des, mat)


def moulding2d(fr, path, c2d, prof, closed=False, step=0.5):
    """sweep a profile (p: in-plane away from the opening, q: out of the wall) along a 2D path on a wall"""
    path = resample(path, step, closed=closed)
    n = len(path)
    tg = np.gradient(path, axis=0) if not closed else (np.roll(path, -1, 0) - np.roll(path, 1, 0))
    tg /= np.linalg.norm(tg, axis=1, keepdims=True) + 1e-9
    m2 = np.stack([tg[:, 1], -tg[:, 0]], -1)
    away = path - np.asarray(c2d)
    m2 *= np.sign((m2 * away).sum(1, keepdims=True) + 1e-9)
    pts = fr.P(path[:, 0], path[:, 1])
    A = m2[:, :1] * fr.U + m2[:, 1:] * fr.V
    B = np.repeat(fr.N[None], n, 0)
    sweep(pts, A, B, prof, closed=closed)


ROLL = [(0.42 + 0.21 * math.cos(t), 0.21 * math.sin(t)) for t in np.linspace(0, math.pi, 9)] + [(0.0, 0.0)]
ROLL = [(0.63, 0.0)] + ROLL[1:]
CORNICE = [(-0.5, 0.0), (-0.5, 0.18), (-0.32, 0.3), (-0.12, 0.55), (0.1, 0.72), (0.3, 0.8), (0.45, 0.8), (0.45, 0.0)]
STRING = [(-0.28, 0.0), (-0.28, 0.12), (-0.1, 0.32), (0.12, 0.38), (0.22, 0.2), (0.22, 0.0)]


def course(fr, u0, u1, v, prof, step=1.5):
    us = np.linspace(u0, u1, max(2, int((u1 - u0) / step) + 1))
    pts = fr.P(us, np.full_like(us, v))
    A = np.repeat(fr.V[None], len(us), 0); B = np.repeat(fr.N[None], len(us), 0)
    sweep(pts, A, B, prof)


# clustered gothic pier
def cluster_outline(R=1.15, rc=0.36, ncol=8, n=56):
    out = []
    cs = [(R * math.cos(2 * math.pi * j / ncol + math.pi / ncol), R * math.sin(2 * math.pi * j / ncol + math.pi / ncol)) for j in range(ncol)]
    for k in range(n):
        a = 2 * math.pi * k / n; d = np.array([math.cos(a), math.sin(a)]); best = R
        for c in cs:
            c = np.array(c); dc = d @ c; disc = rc * rc - (c @ c - dc * dc)
            if disc >= 0:
                best = max(best, dc + math.sqrt(disc))
        out.append(d * best)
    return np.array(out)


PIER = cluster_outline()
PIER_RINGS = [(2.2, 1.12), (2.35, 1.22), (2.6, 1.24), (2.85, 1.1), (3.0, 1.0)] + \
             [(z, 1.0) for z in np.linspace(4.5, SPR - 3.2, 14)] + \
             [(SPR - 2.9, 1.0), (SPR - 2.8, 1.09), (SPR - 2.6, 1.09), (SPR - 2.5, 1.0), (SPR - 1.7, 1.18),
              (SPR - 1.0, 1.42), (SPR - 0.75, 1.52), (SPR - 0.45, 1.52), (SPR - 0.42, 1.4), (SPR, 1.4)]


def pier(x, y):
    c = np.array([x, y])
    rings = [np.column_stack([c + PIER * s, np.full(len(PIER), FZ + z)]) for z, s in PIER_RINGS]
    v, f = strip(rings, wrap=True)
    acc.add(v, f, lambda p: np.array([p[0] - x, p[1] - y, 0.0]))
    # octagonal plinth
    oc = np.array([(math.cos(a), math.sin(a)) for a in np.arange(8) * math.pi / 4 + math.pi / 8]) / math.cos(math.pi / 8)
    prings = [(0.0, 1.95), (0.25, 2.05), (0.4, 1.9), (1.9, 1.9), (2.05, 1.75), (2.2, 1.6)]
    rings = [np.column_stack([c + oc * r, np.full(8, FZ + z)]) for z, r in prings]
    v, f = strip(rings, wrap=True)
    acc.add(v, f, lambda p: np.array([p[0] - x, p[1] - y, 0.0]))
    top = np.column_stack([c + oc * 1.6, np.full(8, FZ + 2.2)])
    acc.add(np.vstack([top, [x, y, FZ + 2.2]]), [(8, j, (j + 1) % 8) for j in range(8)], np.array([0, 0, 1.0]))


# ------------------------------------------------------------------ side wall bay (niche + lancet)
NICHE = dict(a=2.55, spring=9.6, r=5.1)
WIN = dict(a=1.55, spring=23.2, r=3.1, bottom=16.6)


def side_bay(fr):
    # lower zone: blind arcade niche, 0 .. 15
    hole = resample(arch_path(NICHE['a'], NICHE['spring'], NICHE['r']), 0.45, closed=True)
    c = (0.0, 6.0)
    rect = resample([(-BAY / 2, 0), (-BAY / 2, 15), (BAY / 2, 15), (BAY / 2, 0)], 1.0, closed=True)
    panel(fr, rect, hole, c)
    tunnel(fr, hole, c, 0.0, -1.9)
    fill(fr, hole, c, -1.9)
    moulding2d(fr, arch_path(NICHE['a'], NICHE['spring'], NICHE['r']), c, ROLL)
    # upper zone: lancet window, 15 .. SPR
    wp = arch_path(WIN['a'], WIN['spring'], WIN['r'], bottom=WIN['bottom'])
    hole = resample(wp, 0.4, closed=True)
    c = (0.0, 20.5)
    rect = resample([(-BAY / 2, 15), (-BAY / 2, SPR), (BAY / 2, SPR), (BAY / 2, 15)], 1.0, closed=True)
    panel(fr, rect, hole, c)
    tunnel(fr, hole, c, 0.0, -1.5)
    fill(fr, hole, c, -1.5, mat=GLASS)
    moulding2d(fr, wp, c, ROLL)
    # mullion + transom
    for (u0, u1, v0, v1) in [(-0.16, 0.16, WIN['bottom'], WIN['spring'] + 2.0), (-WIN['a'], WIN['a'], WIN['spring'] - 0.15, WIN['spring'] + 0.15)]:
        box(fr, u0, u1, v0, v1, -1.35, -0.9)


def box(fr, u0, u1, v0, v1, w0, w1, mat=STONE):
    cu, cv, cw = (u0 + u1) / 2, (v0 + v1) / 2, (w0 + w1) / 2
    corners = np.array([[u, v, w] for w in (w0, w1) for v in (v0, v1) for u in (u0, u1)])
    V = fr.P(corners[:, 0], corners[:, 1], corners[:, 2])
    F = [(0, 1, 3, 2), (4, 5, 7, 6), (0, 1, 5, 4), (2, 3, 7, 6), (0, 2, 6, 4), (1, 3, 7, 5)]
    centre = fr.P(cu, cv, cw)
    acc.add(V, F, lambda p: p - centre, mat)


# ------------------------------------------------------------------ end walls (portal + rose)
def end_wall(fr, far):
    # centre: great portal with three receding orders
    orders = [(6.4, 14.0, 12.8, 0.0), (5.4, 13.6, 10.8, -1.3), (4.4, 13.2, 8.8, -2.6)]
    npts = 90
    outl = [resample(arch_path(a, s, r), 0.4, closed=True) for a, s, r, _ in orders]
    # equal point counts for the step rings
    outl = [np.array([ray_hit(o, np.array([0.0, 8.0]), t) for t in np.linspace(-math.pi, math.pi, npts, endpoint=False)]) for o in outl]
    rect = resample([(-10, 0), (-10, SPR), (10, SPR), (10, 0)], 1.0, closed=True)
    panel(fr, rect, outl[0], (0.0, 8.0))
    for i, (a, s, r, w) in enumerate(orders):
        nxt = orders[i + 1][3] if i + 1 < len(orders) else w - 1.3
        tunnel(fr, outl[i], (0.0, 8.0), w, nxt)
        if i + 1 < len(orders):
            step_ring(fr, outl[i], outl[i + 1], nxt)
        moulding2d(Frame(fr.P(0, 0, w), fr.U, fr.V, fr.N), arch_path(a, s, r), (0.0, 8.0), ROLL)
    last = orders[-1][3] - 1.3
    tunnel(fr, outl[-1], (0.0, 8.0), last, last - 14.0)       # dark passage beyond the portal
    fill(fr, outl[-1], (0.0, 8.0), last - 14.0, mat=VOID)
    # flanking bays with niches
    for sgn in (-1, 1):
        cx = sgn * (10 + (W - 10) / 2)
        sub = Frame(fr.P(cx, 0), fr.U, fr.V, fr.N)
        hole = resample(arch_path(3.4, 11.0, 6.8), 0.45, closed=True)
        half = (W - 10) / 2
        rect = resample([(-half, 0), (-half, SPR), (half, SPR), (half, 0)], 1.0, closed=True)
        panel(sub, rect, hole, (0.0, 7.0))
        tunnel(sub, hole, (0.0, 7.0), 0.0, -2.2)
        fill(sub, hole, (0.0, 7.0), -2.2)
        moulding2d(sub, arch_path(3.4, 11.0, 6.8), (0.0, 7.0), ROLL)
    # tympanum above the cornice with the rose window
    va = vault_arc()
    outer = resample(np.vstack([va, [(-W, SPR)]]), 1.2, closed=True)
    rc = np.array([0.0, SPR + 14.5]); R = 7.2
    rose = circle(rc, R, 96)
    panel(fr, outer, rose, rc)
    tunnel(fr, rose, rc, 0.0, -1.4)
    fill(fr, rose, rc, -1.4, mat=GLASS)
    moulding2d(fr, rose, rc, ROLL, closed=True)
    ring_in = circle(rc, 2.1, 40)
    moulding2d(Frame(fr.P(0, 0, -1.0), fr.U, fr.V, fr.N), ring_in, rc, [(-0.3, 0), (-0.3, 0.3), (0.3, 0.3), (0.3, 0)], closed=True)
    for k in range(12):
        a = 2 * math.pi * k / 12
        p0 = rc + 2.1 * np.array([math.cos(a), math.sin(a)]); p1 = rc + (R - 0.1) * np.array([math.cos(a), math.sin(a)])
        sub = Frame(fr.P(*p0), fr.U * math.cos(a) + fr.V * math.sin(a), -fr.U * math.sin(a) + fr.V * math.cos(a), fr.N)
        box(sub, 0, R - 2.2, -0.17, 0.17, -1.3, -0.75)
        # foils between the spokes
        fa = a + math.pi / 12
        fc = rc + 4.9 * np.array([math.cos(fa), math.sin(fa)])
        moulding2d(Frame(fr.P(0, 0, -1.05), fr.U, fr.V, fr.N), circle(fc, 1.05, 28), fc, [(-0.12, 0), (-0.12, 0.25), (0.12, 0.25), (0.12, 0)], closed=True)


# ------------------------------------------------------------------ assemble the hall
pier_ys = np.arange(-D, D + 0.01, BAY)
for sx in (-1, 1):
    N = np.array([-sx, 0, 0.0])
    U = np.array([0, sx, 0.0])          # consistent handedness not required (faces are oriented explicitly)
    for i in range(len(pier_ys) - 1):
        yc = (pier_ys[i] + pier_ys[i + 1]) / 2
        side_bay(Frame([sx * W, yc, FZ], U, [0, 0, 1], N))
    wall = Frame([sx * W, 0, FZ], U, [0, 0, 1], N)
    course(wall, -D, D, 15.0, STRING)
    course(wall, -D, D, SPR - 0.5, CORNICE)
    for y in pier_ys:
        pier(sx * (W - 0.85), float(np.clip(y, -D + 0.85, D - 0.85)))

for sy in (-1, 1):
    N = np.array([0, -sy, 0.0])
    fr = Frame([0, sy * D, FZ], [1, 0, 0], [0, 0, 1], N)
    end_wall(fr, sy > 0)
    course(fr, -W, W, 15.0, STRING)
    course(fr, -W, W, SPR - 0.5, CORNICE)
    for x in (-10.0, 10.0):
        pier(x, sy * (D - 0.85))

# vault: barrel of the pointed arc + transverse ribs + ridge rib
va = vault_arc(48)
va = resample(va, 1.6)
ys = np.linspace(-D, D, int(2 * D / 1.6) + 1)
rings = [np.column_stack([va[:, 0], np.full(len(va), y), FZ + va[:, 1]]) for y in ys]
v, f = strip(rings)
acc.add(v, f, lambda p: np.array([-p[0], 0.0, (FZ + SPR) - p[2]]))
arc3 = vault_arc(60)
tg = np.gradient(arc3, axis=0); tg /= np.linalg.norm(tg, axis=1, keepdims=True)
inward = np.stack([tg[:, 1], -tg[:, 0]], -1)
inward *= np.sign(((np.array([0.0, SPR]) - arc3) * inward).sum(1, keepdims=True))
RIB = [(-0.15, -0.5), (0.55, -0.5), (0.8, -0.3), (0.95, 0.0), (0.8, 0.3), (0.55, 0.5), (-0.15, 0.5)]
for y in pier_ys:
    yy = float(np.clip(y, -D + 0.6, D - 0.6))
    pts = np.column_stack([arc3[:, 0], np.full(len(arc3), yy), FZ + arc3[:, 1]])
    A = np.column_stack([inward[:, 0], np.zeros(len(arc3)), inward[:, 1]])
    B = np.repeat(np.array([[0, 1.0, 0]]), len(arc3), 0)
    sweep(pts, A, B, RIB)
apex = FZ + arc3[:, 1].max()
yl = np.linspace(-D, D, 40)
sweep(np.column_stack([np.zeros(40), yl, np.full(40, apex)]), np.repeat([[0, 0, -1.0]], 40, 0), np.repeat([[1.0, 0, 0]], 40, 0), RIB)

# floor
xs = np.linspace(-W, W, 32); ysf = np.linspace(-D, D, 37)
rings = [np.column_stack([xs, np.full(len(xs), y), np.full(len(xs), FZ)]) for y in ysf]
v, f = strip(rings)
acc.add(v, f, np.array([0, 0, 1.0]), FLOOR)
print("[hall] verts", len(acc.v), "faces", len(acc.f))


# ------------------------------------------------------------------ textures (tileable, numpy)
def tnoise(N, cy, cx, seed):
    r = np.random.default_rng(seed).random((cy, cx))
    def axis(n, c):
        x = np.arange(n) / n * c; i0 = np.floor(x).astype(int); f = x - i0; f = f * f * (3 - 2 * f)
        return i0 % c, (i0 + 1) % c, f
    y0, y1, fy = axis(N, cy); x0, x1, fx = axis(N, cx)
    top = r[np.ix_(y0, x0)] * (1 - fx) + r[np.ix_(y0, x1)] * fx
    bot = r[np.ix_(y1, x0)] * (1 - fx) + r[np.ix_(y1, x1)] * fx
    return top * (1 - fy[:, None]) + bot * fy[:, None]


def fbm(N, c, oct, seed, aniso=1):
    v = np.zeros((N, N)); a = 0.5; tot = 0
    for o in range(oct):
        v += a * tnoise(N, max(1, c * 2 ** o // aniso), c * 2 ** o, seed + o); tot += a; a *= 0.5
    return v / tot


def masonry(N, rows, lmin, lmax, mortar, bevel, base, seed, worn=False):
    r = np.random.default_rng(seed)
    H = N // rows
    d = np.zeros((N, N)); tint = np.zeros((N, N)); tilt = np.zeros((N, N))
    for row in range(rows):
        start = r.uniform(0, N); cum = [0.0]
        while cum[-1] < N:
            cum.append(cum[-1] + r.uniform(lmin, lmax) * N / TILE)
        cum[-1] = N
        if cum[-1] - cum[-2] < lmin * N / TILE * 0.5 and len(cum) > 2:
            cum.pop(-2)
        cum = np.array(cum)
        xs = (np.arange(N) - start) % N
        idx = np.searchsorted(cum, xs, side='right') - 1
        dx = np.minimum(xs - cum[idx], cum[idx + 1] - xs)
        ys = np.arange(H)
        dy = np.minimum(ys, H - 1 - ys)
        d[row * H:(row + 1) * H] = np.minimum(dx[None, :], dy[:, None])
        tv = r.uniform(0.72, 1.18, len(cum)); tt = r.uniform(-1, 1, len(cum))
        tint[row * H:(row + 1) * H] = tv[idx][None, :]
        tilt[row * H:(row + 1) * H] = tt[idx][None, :] * (ys[:, None] / H - 0.5)
    edge = fbm(N, 16, 4, seed + 1) - 0.5
    dp = d + edge * bevel * 0.9
    face = np.clip(dp / bevel, 0, 1); face = 1 - (1 - face) ** 2.2
    fine = fbm(N, 64, 4, seed + 2)
    chip = np.clip((fbm(N, 48, 3, seed + 3) - 0.62) * 6, 0, 1) * (dp < bevel * 2.2)
    h = face * (0.82 + 0.18 * fine) - 0.45 * chip * face + 0.06 * tilt
    mort = dp < mortar
    h = np.where(mort, 0.04 + 0.05 * fine, h)
    low = fbm(N, 6, 3, seed + 4)
    streak = fbm(N, 8, 4, seed + 5, aniso=8)
    alb = np.array(base)[None, None, :] * (tint * (0.78 + 0.4 * low) * (0.82 + 0.3 * streak))[..., None]
    alb *= (0.5 + 0.5 * np.clip(h * 1.15, 0, 1))[..., None]
    alb = np.where(mort[..., None], np.array(base)[None, None, :] * 0.42 * (0.8 + 0.4 * fine[..., None]), alb)
    alb += ((fbm(N, 256, 2, seed + 6) - 0.5) * 0.05)[..., None]
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5; gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5
    S = 5.0
    n = np.stack([-gx * S * N / 512, gy * S * N / 512, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    rough = np.clip(0.8 + 0.12 * fine - (0.22 * face * low if worn else 0) + 0.1 * mort, 0.3, 1)
    mr = np.stack([np.ones_like(h), rough, np.zeros_like(h)], -1)
    flip = lambda a: np.flipud(a)
    rgba = lambda a: np.concatenate([a, np.ones(a.shape[:2] + (1,))], -1)
    return rgba(flip(np.clip(alb, 0, 1))), rgba(flip(n * 0.5 + 0.5)), rgba(flip(mr))


NT = 2048
st = masonry(NT, 8, 1.0, 2.3, 5, 20, (0.215, 0.212, 0.205), 21)
fl = masonry(NT, 4, 1.2, 2.4, 7, 26, (0.18, 0.176, 0.17), 37, worn=True)
print("[hall] textures done")


def make_mat(name, tex=None, emit=None, base=(0.02, 0.02, 0.02)):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    if tex:
        alb, nrm, mr = tex
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = np_to_img(alb, name + '_base')
        nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
        t2 = nt.nodes.new('ShaderNodeTexImage'); t2.image = np_to_img(mr, name + '_mr', 'Non-Color')
        sep = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(t2.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], b.inputs['Roughness']); nt.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
        t3 = nt.nodes.new('ShaderNodeTexImage'); t3.image = np_to_img(nrm, name + '_normal', 'Non-Color')
        nm = nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(t3.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], b.inputs['Normal'])
    else:
        b.inputs['Base Color'].default_value = (*base, 1)
        b.inputs['Roughness'].default_value = 0.6
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1)
        b.inputs['Emission Strength'].default_value = 1.0
    return m


# ------------------------------------------------------------------ build the mesh
bpy.ops.wm.read_factory_settings(use_empty=True)
me = bpy.data.meshes.new('hall')
me.from_pydata(acc.v, [], acc.f)
me.update()
me.polygons.foreach_set('material_index', np.array(acc.m, np.int32))
for m in (make_mat('hall_stone', st), make_mat('hall_floor', fl),
          make_mat('hall_glass', emit=(0.30, 0.40, 0.62), base=(0.01, 0.012, 0.02)),
          make_mat('hall_void', base=(0.0, 0.0, 0.0))):
    me.materials.append(m)
ob = bpy.data.objects.new('hall', me)
bpy.context.scene.collection.objects.link(ob)
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.004)
bm.to_mesh(me); bm.free(); me.update()

# box-projected UVs (TILE metres per repeat)
uvl = me.uv_layers.new(name='UVMap')
nf = len(me.polygons)
nrm = np.empty(nf * 3); me.polygons.foreach_get('normal', nrm); nrm = nrm.reshape(-1, 3)
ls = np.empty(nf, np.int32); me.polygons.foreach_get('loop_start', ls)
lt = np.empty(nf, np.int32); me.polygons.foreach_get('loop_total', lt)
lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get('vertex_index', lv)
co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
ax = np.abs(nrm).argmax(1)
face_of_loop = np.repeat(np.arange(nf), lt)
p = co[lv]; a = ax[face_of_loop]
uv = np.where(a[:, None] == 0, p[:, [1, 2]], np.where(a[:, None] == 1, p[:, [0, 2]], p[:, [0, 1]])) / TILE
uvl.data.foreach_set('uv', uv.astype(np.float32).ravel())

# ambient occlusion (ray-cast, cosine hemisphere) + grime gradient into vertex colours
bvh = BVHTree.FromObject(ob, bpy.context.evaluated_depsgraph_get())
vn = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('normal', vn); vn = vn.reshape(-1, 3)
K = 12
gr = (1 + 5 ** 0.5) / 2
dirs = []
for i in range(K):
    z = 1 - (i + 0.5) / K; r_ = math.sqrt(1 - z * z); phi = 2 * math.pi * i / gr
    dirs.append((r_ * math.cos(phi), r_ * math.sin(phi), z))
dirs = np.array(dirs)
ao = np.ones(len(co))
for i in range(len(co)):
    n = vn[i]
    t1 = np.cross(n, [0, 0, 1.0] if abs(n[2]) < 0.9 else [1.0, 0, 0]); t1 /= np.linalg.norm(t1); t2 = np.cross(n, t1)
    o = Vector(co[i] + n * 0.03); occ = 0.0
    for d in dirs:
        w = d[0] * t1 + d[1] * t2 + d[2] * n
        hit = bvh.ray_cast(o, Vector(w), 9.0)
        if hit[0] is not None:
            occ += 1.0 - hit[3] / 9.0 * 0.6
    ao[i] = 1.0 - occ / K
z = co[:, 2] - FZ
grime = (1 - 0.3 * np.exp(-z / 1.8)) * (1 - 0.35 * np.clip((z - 18) / 40, 0, 1))
val = np.clip(ao ** 1.4 * grime, 0.08, 1)
col = me.color_attributes.new('AO', 'FLOAT_COLOR', 'POINT')
col.data.foreach_set('color', np.column_stack([val, val, val, np.ones_like(val)]).astype(np.float32).ravel())
me.color_attributes.active_color = col
print("[hall] ao done, mean", float(ao.mean()))

# baked fire light (direct, ray-traced shadows) from the wall torches and the portal fire bowls.
# Stored /LSCALE in a second colour attribute; the game adds it as flickering emission.
LSCALE = 6.0
lights = []
for sx in (-1, 1):
    for k in range(1, 8):
        lights.append(((sx * (W - 0.85 - 1.95), -D + BAY * k, FZ + 12.1), 60.0))
for sy in (-1, 1):
    for x in (-10.0, 10.0):
        lights.append(((x, sy * (D - 0.85 - 1.95), FZ + 12.1), 60.0))
    for x in (-7.5, 7.5):
        lights.append(((x, sy * (D - 5.0), FZ + 6.2), 150.0))
fire_col = np.array([1.0, 0.52, 0.2])
L = np.zeros(len(co))
for (lp, I) in lights:
    lp = np.array(lp)
    dv = lp - co; d2 = (dv * dv).sum(1); d = np.sqrt(d2)
    near = np.nonzero(d < 34.0)[0]
    for i in near:
        ldir = dv[i] / d[i]
        ndl = float(vn[i] @ ldir)
        if ndl <= 0.0:
            continue
        o = Vector(co[i] + vn[i] * 0.04)
        hit = bvh.ray_cast(o, Vector(ldir), d[i] - 0.35)
        if hit[0] is not None:
            continue
        L[i] += I * ndl / (d2[i] + 1.0)
bake = np.clip(L[:, None] * fire_col[None, :] / LSCALE, 0, 1)
col2 = me.color_attributes.new('Fire', 'FLOAT_COLOR', 'POINT')
col2.data.foreach_set('color', np.column_stack([bake, np.ones(len(co))]).astype(np.float32).ravel())
me.color_attributes.active_color = col
print("[hall] fire bake done, max", float(L.max()), "mean", float(L.mean()))

bpy.context.view_layer.objects.active = ob; ob.select_set(True)
bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
bpy.ops.export_scene.gltf(filepath=ROOT + "/game/public/models/hall.glb", export_format='GLB', use_selection=True,
                          export_image_format='WEBP', export_image_quality=85,
                          export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
                          export_draco_position_quantization=14, export_draco_normal_quantization=10,
                          export_draco_texcoord_quantization=14, export_draco_color_quantization=8,
                          export_vertex_color='ACTIVE', export_all_vertex_colors=True,
                          export_yup=True, export_apply=True, export_animations=False, export_cameras=False, export_lights=False)
bpy.ops.wm.save_as_mainfile(filepath=ROOT + "/blender/work/hall.blend")
print("[hall] exported")
