"""Piece-specific geometry fixes. Each fix_<id>(ob) may return an XY centre for the new pedestal."""
import bpy, bmesh, numpy as np
from mathutils import Vector, Matrix


def verts(me):
    co = np.empty(len(me.vertices) * 3, dtype=np.float32); me.vertices.foreach_get("co", co); return co.reshape(-1, 3)


def set_verts(me, v):
    me.vertices.foreach_set("co", np.ascontiguousarray(v, dtype=np.float32).ravel()); me.update()


def delete_verts(ob, mask):
    bm = bmesh.new(); bm.from_mesh(ob.data); bm.verts.ensure_lookup_table()
    idx = np.nonzero(mask)[0]
    bmesh.ops.delete(bm, geom=[bm.verts[i] for i in idx], context='VERTS')
    bm.to_mesh(ob.data); bm.free(); ob.data.update()


def delete_small_islands(ob, min_faces=40):
    """remove floating debris left by region deletes (merge-by-distance connectivity)."""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    # weld seams temporarily via spatial hash to compute geometric islands
    co = np.array([v.co[:] for v in bm.verts]); key = np.round(co / 1e-4).astype(np.int64)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.ravel()
    parent = np.arange(inv.max() + 1)
    e = np.array([[inv[ed.verts[0].index], inv[ed.verts[1].index]] for ed in bm.edges])
    lab = parent.copy()
    while True:
        m = np.minimum(lab[e[:, 0]], lab[e[:, 1]])
        new = lab.copy(); np.minimum.at(new, e[:, 0], m); np.minimum.at(new, e[:, 1], m)
        new = new[new]; new = new[new]
        if np.array_equal(new, lab): break
        lab = new
    vlab = lab[inv]
    flab = np.array([vlab[f.verts[0].index] for f in bm.faces])
    u, cnt = np.unique(flab, return_counts=True)
    small = set(u[cnt < min_faces].tolist())
    bm.faces.ensure_lookup_table()
    kill = [f for f, l in zip(bm.faces, flab) if l in small]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bm.to_mesh(ob.data); bm.free()
    return len(kill)


# ---------------------------------------------------------------- 黑士: remove the baroque pillar, centre the knight
def fix_b_advisor(ob):
    v = verts(ob.data)
    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    pillar = (z > -0.60) & (
        (y > 0.045) |                                              # column body behind the knight
        ((z > 0.63) & (y > -0.2) & (x < 0.27)) |                   # capital, acanthus fan, broken plume
        ((z > 0.40) & (y > -0.04) & ((x < -0.04) | (x > 0.28)))    # scroll edges flanking the head
    )
    delete_verts(ob, pillar)
    delete_small_islands(ob, 350)
    v = verts(ob.data)
    feet = v[(v[:, 2] > -0.60) & (v[:, 2] < -0.50) & (v[:, 1] > -0.25)]
    c = (feet[:, :2].min(0) + feet[:, :2].max(0)) / 2
    print("[b_advisor] feet centre", c)
    return c


# ================================================================ helpers for adding geometry that reuses the piece texture
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc
import math, random


class Surf:
    def __init__(self, ob):
        self.ob = ob; me = ob.data
        self.bvh = BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [p.vertices[:] for p in me.polygons])
        self.me = me

    def ray(self, o, d, skip=None, maxd=2.0):
        o = Vector(o); d = Vector(d).normalized()
        for _ in range(8):
            loc, nor, idx, dist = self.bvh.ray_cast(o, d, maxd)
            if loc is None: return None
            if skip and skip(loc):
                o = loc + d * 1e-4; continue
            return loc, nor, idx
        return None

    def uv_at(self, p):
        loc, nor, idx, dist = self.bvh.find_nearest(Vector(p))
        poly = self.me.polygons[idx]
        cos = [self.me.vertices[i].co for i in poly.vertices]
        w = poly_3d_calc(cos, loc)
        uvl = self.me.uv_layers.active.data
        uv = Vector((0, 0))
        for wi, li in zip(w, poly.loop_indices): uv += uvl[li].uv * wi
        return uv


def append_bmesh(ob, bm_parts):
    """bm_parts: list of (bmesh, uv_fn(vertex_co)->(u,v)) appended into ob mesh."""
    bm = bmesh.new(); bm.from_mesh(ob.data)
    uvl = bm.loops.layers.uv.active
    pl = bm.faces.layers.int.get('part') or bm.faces.layers.int.new('part')
    for item in bm_parts:
        src, uvfn = item[0], item[1]; pid = item[2] if len(item) > 2 else 0
        vmap = {}
        for v in src.verts: vmap[v] = bm.verts.new(v.co)
        for f in src.faces:
            try: nf = bm.faces.new([vmap[v] for v in f.verts])
            except ValueError: continue
            nf.smooth = True; nf[pl] = pid
            for l in nf.loops: l[uvl].uv = uvfn(l.vert.co)
        src.free()
    bm.to_mesh(ob.data); bm.free(); ob.data.update()


def patch_uv(center, scale):
    c = Vector(center)
    def f(co):
        return (c.x + (co.x + co.z * 0.37) * scale, c.y + (co.y * 0.5 + co.z) * scale)
    return f


def tassel(apex, up=Vector((0, 0, 1)), n=110, length=(0.06, 0.095), spread=0.9, droop=1.0, r0=0.0024, seed=1):
    """Chinese 红缨 horse-hair tassel: tapered strands fountaining out and drooping."""
    rnd = random.Random(seed)
    bm = bmesh.new()
    apex = Vector(apex)
    for i in range(n):
        az = rnd.random() * math.tau
        L = rnd.uniform(*length)
        out = Vector((math.cos(az), math.sin(az), 0))
        el = rnd.uniform(0.25, 0.75) * spread
        start = apex + out * rnd.uniform(0, 0.006)
        seg = 7; pts = []
        p = start.copy(); d = (up * 0.7 + out * el * 1.3).normalized()
        for s in range(seg + 1):
            pts.append(p.copy())
            d = (d + Vector((0, 0, -0.42 * droop)) + out * 0.05 + Vector((rnd.uniform(-.05, .05), rnd.uniform(-.05, .05), 0))).normalized()
            p = p + d * (L / seg)
        rings = []
        for s, c in enumerate(pts):
            t = s / seg
            r = r0 * (1 - 0.8 * t) * rnd.uniform(0.7, 1.2)
            tng = (pts[min(s + 1, seg)] - pts[max(s - 1, 0)]).normalized()
            a = tng.orthogonal().normalized(); b = tng.cross(a)
            ring = [bm.verts.new(c + (a * math.cos(k * math.tau / 4) + b * math.sin(k * math.tau / 4)) * r) for k in range(4)]
            rings.append(ring)
        for s in range(seg):
            for k in range(4):
                bm.faces.new([rings[s][k], rings[s][(k + 1) % 4], rings[s + 1][(k + 1) % 4], rings[s + 1][k]])
        tip = bm.verts.new(pts[-1] + (pts[-1] - pts[-2]).normalized() * 0.003)
        for k in range(4): bm.faces.new([rings[-1][k], rings[-1][(k + 1) % 4], tip])
    return bm


def finial(base, height=0.03, r=0.007):
    """small gilt spike + knob the tassel hangs from"""
    bm = bmesh.new(); base = Vector(base)
    prof = [(r * 1.4, 0), (r * 1.6, height * 0.12), (r * 0.9, height * 0.25), (r * 1.3, height * 0.42), (r * 0.6, height * 0.6), (r * 0.25, height * 0.95), (0.0005, height)]
    segs = 16; rings = []
    for (rr, hh) in prof:
        rings.append([bm.verts.new(base + Vector((math.cos(k * math.tau / segs) * rr, math.sin(k * math.tau / segs) * rr, hh))) for k in range(segs)])
    for a, b in zip(rings[:-1], rings[1:]):
        for k in range(segs):
            bm.faces.new([a[k], a[(k + 1) % segs], b[(k + 1) % segs], b[k]])
    return bm


def rivet(p, n, r=0.0035):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=5, radius=r)
    q = Vector((0, 0, 1)).rotation_difference(Vector(n))
    for v in bm.verts:
        v.co = q @ Vector((v.co.x, v.co.y, v.co.z * 0.55)) + Vector(p)
    return bm


# ================================================================ 兵: riveted face plate + red tassel
def fix_r_pawn(ob):
    S = Surf(ob)
    helm_uv = S.uv_at(S.ray((0.06, -0.03, 1.2), (0, 0, -1))[0])
    cape_uv = S.uv_at(S.ray((0.13, -0.4, 0.64), (0, 1, 0))[0])
    print('[r_pawn] uv helm', helm_uv, 'cape', cape_uv)
    # --- face plate: grid projected onto face, depth smoothed into a stylised mask
    x0, x1, z0, z1 = -0.052, 0.100, 0.692, 0.818
    NX, NZ = 52, 44
    nasal = lambda p: (0.0 < p.x < 0.045) and p.z > 0.762 and p.y < -0.098
    D = np.full((NZ, NX), np.nan)
    for j in range(NZ):
        for i in range(NX):
            x = x0 + (x1 - x0) * i / (NX - 1); z = z0 + (z1 - z0) * j / (NZ - 1)
            h = S.ray((x, -0.4, z), (0, 1, 0), skip=nasal)
            if h: D[j, i] = h[0].y
    # fill + smooth
    m = np.isnan(D); D[m] = np.nanmax(D)
    def blur(a, k):
        for _ in range(k):
            a = a.copy(); a[1:-1, 1:-1] = (a[1:-1, 1:-1] * 4 + a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:]) / 8
        return a
    # upper envelope (front-most surface) so the plate never dips behind nose/cheeks
    E = D.copy()
    for _ in range(4):
        P = np.pad(E, 1, mode='edge')
        E = np.minimum.reduce([P[1:-1, 1:-1], P[:-2, 1:-1], P[2:, 1:-1], P[1:-1, :-2], P[1:-1, 2:]])
    D = np.minimum(blur(E, 40) * 0.75 + blur(E, 8) * 0.25, D) - 0.0045
    cx = 0.024; cz = 0.757
    def inside(x, z):
        t = (z - z0) / (z1 - z0)                     # 0 chin .. 1 brow
        half = 0.046 + 0.030 * min(1, t * 1.6)        # narrow chin, wide cheeks
        e = abs((x - cx) / half) ** 2.6
        if e > 1: return False
        if z > z1 - 0.002: return False
        for ex in (-0.006, 0.054):                  # eye slits
            if ((x - ex) / 0.021) ** 2 + ((z - 0.799) / 0.0062) ** 2 < 1: return False
        for k in range(5):                           # breathing holes
            bx = cx + (k - 2) * 0.012
            if ((x - bx) / 0.0028) ** 2 + ((z - 0.731) / 0.0028) ** 2 < 1: return False
        return True
    bm = bmesh.new(); V = {}
    for j in range(NZ):
        for i in range(NX):
            x = x0 + (x1 - x0) * i / (NX - 1); z = z0 + (z1 - z0) * j / (NZ - 1)
            V[j, i] = bm.verts.new((x, D[j, i], z))
    for j in range(NZ - 1):
        for i in range(NX - 1):
            xs = x0 + (x1 - x0) * (i + .5) / (NX - 1); zs = z0 + (z1 - z0) * (j + .5) / (NZ - 1)
            if inside(xs, zs):
                bm.faces.new([V[j, i], V[j, i + 1], V[j + 1, i + 1], V[j + 1, i]])
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    # thickness
    ret = bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.0028)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # rivets along outline
    parts = [(bm, patch_uv(helm_uv, 0.25), 1)]
    for k in range(14):
        a = k / 14 * math.tau
        rx = cx + math.cos(a) * 0.064; rz = cz + math.sin(a) * 0.054
        if rz > z1 - 0.008: continue
        h = S.ray((rx, -0.4, rz), (0, 1, 0), skip=nasal)
        if h and inside(rx, rz):
            jj = int(round((rz - z0) / (z1 - z0) * (NZ - 1))); ii = int(round((rx - x0) / (x1 - x0) * (NX - 1)))
            parts.append((rivet((rx, D[jj, ii] - 0.003, rz), (0, -1, 0), 0.0032), patch_uv(helm_uv, 0.25), 2))
    # --- 红缨 tassel on helmet apex
    top = S.ray((0.015, 0.0, 1.3), (0, 0, -1))[0]
    parts.append((finial(top - Vector((0, 0, 0.004)), 0.032, 0.0065), patch_uv(helm_uv, 0.25), 2))
    parts.append((tassel(top + Vector((0, 0, 0.022)), n=260, length=(0.06, 0.1), spread=1.25, droop=1.5, r0=0.003), patch_uv(cape_uv, 0.02), 3))
    append_bmesh(ob, parts)   # face attribute 'part': 1 plate, 2 rivets/finial, 3 tassel
    return None


def find_uv(img, pred, blur_px=6):
    """centre of the most uniform region where pred(h,s,v) holds on a texture."""
    import texgrade as tg
    a = tg.img_to_np(img, 512)[..., :3]
    hsv = tg.rgb_to_hsv(a)
    m = pred(hsv[..., 0], hsv[..., 1], hsv[..., 2]).astype(np.float32)
    for _ in range(blur_px):
        P = np.pad(m, 1, mode='edge'); m = np.minimum.reduce([P[1:-1, 1:-1], P[:-2, 1:-1], P[2:, 1:-1], P[1:-1, :-2], P[1:-1, 2:]])
    j, i = np.unravel_index(np.argmax(m + 1e-3 * hsv[..., 2]), m.shape)
    return Vector(((i + 0.5) / m.shape[1], (j + 0.5) / m.shape[0])), m.max()


def set_part_uv(ob, part, uv, jitter=0.002, seed=0):
    rnd = random.Random(seed); me = ob.data; uvl = me.uv_layers.active.data
    att = me.attributes['part'].data
    for p in me.polygons:
        if att[p.index].value != part: continue
        o = Vector((rnd.uniform(-jitter, jitter), rnd.uniform(-jitter, jitter)))
        for li in p.loop_indices: uvl[li].uv = uv + o


def set_part_planar_uv(ob, part, uv, scale):
    me = ob.data; uvl = me.uv_layers.active.data; att = me.attributes['part'].data
    sel = [p for p in me.polygons if att[p.index].value == part]
    if not sel: return
    co = np.array([me.vertices[i].co[:] for p in sel for i in p.vertices]); c = co.mean(0)
    for p in sel:
        for li, vi in zip(p.loop_indices, p.vertices):
            v = me.vertices[vi].co
            uvl[li].uv = (uv.x + (v.x - c[0]) * scale, uv.y + (v.z - c[2]) * scale)


def base_image(ob):
    nt = ob.active_material.node_tree
    return next(n.image for n in nt.nodes if n.type == 'TEX_IMAGE' and n.image.name.endswith('_base'))


def post_r_pawn(ob):
    img = base_image(ob)
    crimson, q1 = find_uv(img, lambda h, s, v: (np.abs(((h - 0.985 + .5) % 1) - .5) < 0.04) & (s > 0.5) & (v > 0.28) & (v < 0.75), 3)
    steel, q2 = find_uv(img, lambda h, s, v: (s < 0.12) & (v > 0.3) & (v < 0.52))
    print('[r_pawn] crimson uv', crimson, q1, 'steel uv', steel, q2)
    set_part_uv(ob, 3, crimson, 0.002)
    set_part_planar_uv(ob, 1, steel, 0.12)
    set_part_uv(ob, 2, steel, 0.0)


# ================================================================ 红士: red tassel on the great helm (+ texture recolour in process.py)
def fix_r_advisor(ob):
    S = Surf(ob)
    top = S.ray((0.0, 0.0, 1.4), (0, 0, -1))[0]
    print('[r_advisor] helm apex', top)
    parts = [(finial(top - Vector((0, 0, 0.004)), 0.04, 0.009), lambda co: (0.5, 0.5), 2),
             (tassel(top + Vector((0, 0, 0.03)), n=300, length=(0.08, 0.13), spread=1.3, droop=1.5, r0=0.0036, seed=3), lambda co: (0.5, 0.5), 3)]
    append_bmesh(ob, parts)
    return None


def post_r_advisor(ob):
    img = base_image(ob)
    crimson, _ = find_uv(img, lambda h, s, v: (np.abs(((h - 0.985 + .5) % 1) - .5) < 0.04) & (s > 0.5) & (v > 0.28) & (v < 0.75), 3)
    gold, _ = find_uv(img, lambda h, s, v: (np.abs(h - 0.11) < 0.04) & (s > 0.45) & (v > 0.45), 3)
    set_part_uv(ob, 3, crimson, 0.002)
    set_part_uv(ob, 2, gold, 0.0)


# ================================================================ 黑车: bigger dragon, smaller orb
def fit_sphere(P):
    A = np.c_[2 * P, np.ones(len(P))]
    b = (P ** 2).sum(1)
    x = np.linalg.lstsq(A, b, rcond=None)[0]
    c = x[:3]; R = np.sqrt(x[3] + (c ** 2).sum())
    return c, R


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)


def fix_b_chariot(ob, shrink=0.62, grow=1.42):
    v = verts(ob.data)
    c0 = np.array([0.0, -0.14, -0.03])
    d = np.linalg.norm(v - c0, axis=1)
    cand = v[(d > 0.22) & (d < 0.34)]
    c, R = fit_sphere(cand)
    for _ in range(4):                       # refine on inliers
        dd = np.linalg.norm(v - c, axis=1)
        inl = v[np.abs(dd - R) < 0.008]
        c, R = fit_sphere(inl)
    print('[b_chariot] orb centre', c, 'R', R, 'inliers', len(inl))
    r2 = R * shrink
    z_contact = c[2] - 0.88 * R
    c2 = np.array([c[0], c[1], z_contact + 0.88 * r2])
    piv, piv2 = c + np.array([0, 0, R]), c2 + np.array([0, 0, r2])
    rel = v - c; dist = np.linalg.norm(rel, axis=1, keepdims=True); n = rel / np.maximum(dist, 1e-6)
    A = c2 + n * (dist - R + r2)                         # grip map: things on the orb ride its shrinking surface
    B = piv2 + (v - piv) * grow                          # dragon grows about the top contact
    w = smoothstep(0.02, 0.2, dist[:, 0] - R) * smoothstep(c[2] + 0.15 * R, c[2] + 0.95 * R, v[:, 2])
    out = A * (1 - w[:, None]) + B * w[:, None]
    # column + coiled tail below the cradle shrink radially toward the column axis
    sp = 1 - (1 - shrink) * smoothstep(-0.69, -0.60, v[:, 2])
    Pm = v.copy(); Pm[:, 0] = c[0] + (v[:, 0] - c[0]) * sp; Pm[:, 1] = c[1] + (v[:, 1] - c[1]) * sp
    wb = smoothstep(z_contact - 0.02, z_contact + 0.07, v[:, 2])
    out = Pm * (1 - wb[:, None]) + out * wb[:, None]
    set_verts(ob.data, out)
    return np.array([c[0], c[1]])
