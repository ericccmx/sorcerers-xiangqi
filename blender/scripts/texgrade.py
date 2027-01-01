"""Team colour grading of baked PBR textures (numpy, runs inside Blender)."""
import bpy, numpy as np

def img_to_np(img, size=None):
    w, h = img.size
    a = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    a = a.reshape(h, w, 4)
    if size and w > size:
        f = w // size
        a = a.reshape(h // f, f, w // f, f, 4).mean(axis=(1, 3))
    return a

def np_to_img(a, name, colorspace='sRGB'):
    h, w = a.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(np.ascontiguousarray(a, dtype=np.float32).ravel())
    img.pack()
    return img

def rgb_to_hsv(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(-1); mn = rgb.min(-1); d = mx - mn
    h = np.zeros_like(mx)
    m = d > 1e-6
    rc = np.where(m, (mx - r) / np.maximum(d, 1e-6), 0)
    gc = np.where(m, (mx - g) / np.maximum(d, 1e-6), 0)
    bc = np.where(m, (mx - b) / np.maximum(d, 1e-6), 0)
    h = np.where(r == mx, bc - gc, np.where(g == mx, 2.0 + rc - bc, 4.0 + gc - rc))
    h = np.where(m, (h / 6.0) % 1.0, 0)
    s = np.where(mx > 1e-6, d / np.maximum(mx, 1e-6), 0)
    return np.stack([h, s, mx], -1)

def hsv_to_rgb(hsv):
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    i = np.floor(h * 6.0); f = h * 6.0 - i
    p = v * (1 - s); q = v * (1 - s * f); t = v * (1 - s * (1 - f))
    i = i.astype(np.int32) % 6
    r = np.choose(i, [v, q, p, p, t, v]); g = np.choose(i, [t, v, v, q, p, p]); b = np.choose(i, [p, p, t, v, v, q])
    return np.stack([r, g, b], -1)

def smooth(x, a, b):
    t = np.clip((x - a) / (b - a + 1e-9), 0, 1)
    return t * t * (3 - 2 * t)

def hue_mask(h, center, width):
    d = np.abs(((h - center + 0.5) % 1.0) - 0.5)
    return 1 - smooth(d, width * 0.6, width)

# Palette (linear-ish sRGB values, 0..1)
CRIMSON_H = 0.985      # deep imperial red
GOLD_H = 0.105

def region_mask(ob, pred, size):
    """rasterise UV triangles of faces whose centre satisfies pred(x,y,z) into a size x size mask."""
    me = ob.data
    n = len(me.polygons)
    cen = np.empty(n * 3, np.float32); me.polygons.foreach_get('center', cen); cen = cen.reshape(-1, 3)
    sel = np.nonzero(pred(cen[:, 0], cen[:, 1], cen[:, 2]))[0]
    uvl = me.uv_layers.active.data
    uv = np.empty(len(uvl) * 2, np.float32); uvl.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    ls = np.empty(n, np.int32); me.polygons.foreach_get('loop_start', ls)
    m = np.zeros((size, size), np.float32)
    for f in sel:
        t = uv[ls[f]:ls[f] + 3] * size
        x0, y0 = np.floor(t.min(0)).astype(int); x1, y1 = np.ceil(t.max(0)).astype(int)
        x0 = max(x0, 0); y0 = max(y0, 0); x1 = min(x1, size - 1); y1 = min(y1, size - 1)
        if x1 < x0 or y1 < y0: continue
        X, Y = np.meshgrid(np.arange(x0, x1 + 1) + .5, np.arange(y0, y1 + 1) + .5)
        (ax, ay), (bx, by), (cx, cy) = t
        d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
        if abs(d) < 1e-12: continue
        l1 = ((by - cy) * (X - cx) + (cx - bx) * (Y - cy)) / d
        l2 = ((cy - ay) * (X - cx) + (ax - cx) * (Y - cy)) / d
        ins = (l1 >= -0.02) & (l2 >= -0.02) & (1 - l1 - l2 >= -0.02)
        m[y0:y1 + 1, x0:x1 + 1] = np.maximum(m[y0:y1 + 1, x0:x1 + 1], ins)
    # grow a little to cover bleed
    for _ in range(3):
        P = np.pad(m, 1, mode='edge'); m = np.maximum.reduce([P[1:-1, 1:-1], P[:-2, 1:-1], P[2:, 1:-1], P[1:-1, :-2], P[1:-1, 2:]])
    return m


def grade(rgb, team, rules, metal=None):
    """rgb: HxWx3 sRGB float. rules: list of dicts. metal: HxW metallic map or None."""
    hsv = rgb_to_hsv(np.clip(rgb, 0, 1))
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    out = rgb.copy()
    nonmetal = 1.0 if metal is None else (1 - smooth(metal, 0.35, 0.7))
    for r in rules:
        kind = r['kind']
        if kind == 'recolor':
            # pixels matching hue/sat/val windows get pushed to target hue
            m = np.ones_like(h)
            if 'hue' in r: m *= hue_mask(h, r['hue'], r.get('hw', 0.08))
            if 'smin' in r: m *= smooth(s, r['smin'] * 0.7, r['smin'])
            if 'smax' in r: m *= 1 - smooth(s, r['smax'], r['smax'] * 1.3 + 0.02)
            if 'vmin' in r: m *= smooth(v, r['vmin'] * 0.8, r['vmin'])
            if 'vmax' in r: m *= 1 - smooth(v, r['vmax'], r['vmax'] + 0.08)
            if r.get('nonmetal'): m = m * nonmetal
            if r.get('mask') is not None:
                rm = r['mask']; f = h.shape[0] // rm.shape[0]
                m = m * (np.repeat(np.repeat(rm, f, 0), f, 1) if f > 1 else rm)
            m *= r.get('strength', 1.0)
            th = r.get('to_h', CRIMSON_H)
            ts = r.get('to_s', 0.78)
            vm = r.get('v_mul', 0.75)
            vg = r.get('v_gamma', 1.0)
            # keep luminance structure (folds, wear) but new hue
            nv = np.clip((v ** vg) * vm, 0, 1)
            new = hsv_to_rgb(np.stack([np.full_like(h, th), np.clip(ts * (0.55 + 0.45 * smooth(v, 0.05, 0.5)), 0, 1), nv], -1))
            out = out * (1 - m[..., None]) + new * m[..., None]
    # team-wide grade
    hsv2 = rgb_to_hsv(np.clip(out, 0, 1))
    h2, s2, v2 = hsv2[..., 0], hsv2[..., 1], hsv2[..., 2]
    if team == 'n':      # neutral architecture: slightly darker, cooler, aged
        return hsv_to_rgb(np.stack([h2, s2 * 0.6, np.clip(v2 ** 1.15 * 0.78, 0, 1)], -1))
    if team == 'r':
        red = hue_mask(h2, CRIMSON_H, 0.06) * smooth(s2, 0.35, 0.5)
        gold = hue_mask(h2, GOLD_H, 0.06) * smooth(s2, 0.25, 0.45)
        keep = np.clip(red + gold, 0, 1)
        # neutral metals -> slightly warm blackened steel, compress saturation of off-palette hues
        s_new = s2 * (keep + (1 - keep) * 0.35)
        h_new = h2 * keep + (1 - keep) * 0.08   # warm bias
        s_new = s_new * keep + (1 - keep) * np.minimum(s_new, 0.12)
        v_new = np.clip(v2 ** 1.08 * 0.95, 0, 1)
    else:
        accent = smooth(s2, 0.55, 0.7) * smooth(v2, 0.45, 0.6)      # glowing eyes / gems stay
        s_new = s2 * (accent + (1 - accent) * 0.12)
        h_new = h2 * accent + (1 - accent) * 0.62                  # cold steel-blue bias
        s_new = s_new * accent + (1 - accent) * np.minimum(s_new + 0.03, 0.1)
        v_new = np.clip((v2 ** 1.12) * 0.80, 0, 1)
        med = float(np.median(v_new[::4, ::4]))
        v_new = np.clip(v_new * np.clip(0.2 / max(med, 1e-3), 0.42, 1.3), 0, 1)
        v_new = v_new * (1 - accent) + v2 * accent
    return hsv_to_rgb(np.stack([h_new, s_new, v_new], -1))


def find_textures(mat):
    nt = mat.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    def upstream_image(sock):
        stack = [l.from_node for l in sock.links]
        while stack:
            n = stack.pop()
            if n.type == 'TEX_IMAGE':
                return n
            for i in n.inputs:
                stack += [l.from_node for l in i.links]
        return None
    return bsdf, upstream_image(bsdf.inputs['Base Color']), upstream_image(bsdf.inputs['Metallic']) or upstream_image(bsdf.inputs['Roughness']), upstream_image(bsdf.inputs['Normal'])


def bake_uv_mapping(ob, tex_node):
    """glTF KHR_texture_transform arrives as a Mapping node; fold it into the UVs."""
    import math
    l = tex_node.inputs['Vector'].links
    if not l or l[0].from_node.type != 'MAPPING':
        return
    mp = l[0].from_node
    loc = mp.inputs['Location'].default_value; rot = mp.inputs['Rotation'].default_value[2]; sc = mp.inputs['Scale'].default_value
    print('[uvmap] loc', tuple(loc), 'rot', rot, 'scale', tuple(sc))
    uv = ob.data.uv_layers.active.data
    a = np.empty(len(uv) * 2, dtype=np.float32); uv.foreach_get('uv', a); a = a.reshape(-1, 2)
    x = a[:, 0] * sc[0]; y = a[:, 1] * sc[1]
    c, s = math.cos(rot), math.sin(rot)
    a = np.stack([c * x - s * y + loc[0], s * x + c * y + loc[1]], -1)
    uv.foreach_set('uv', a.ravel())
    mp.inputs['Location'].default_value = (0, 0, 0); mp.inputs['Rotation'].default_value = (0, 0, 0); mp.inputs['Scale'].default_value = (1, 1, 1)


def metalize_rgb(rgb):
    """pale stone -> blackened, warm-tinted cast iron statue"""
    hsv = rgb_to_hsv(np.clip(rgb, 0, 1))
    v = hsv[..., 2]
    nv = np.clip(0.07 + (v ** 1.35) * 0.62, 0, 1)
    return hsv_to_rgb(np.stack([np.full_like(v, 0.075), np.full_like(v, 0.22), nv], -1))


def rebuild_material(ob, team, rules, tex_size=2048, name=None, metalize=False, cloth_rule=None):
    mat = ob.active_material
    bake_uv_mapping(ob, find_textures(mat)[1])
    bsdf, n_base, n_mr, n_nrm = find_textures(mat)
    base = img_to_np(n_base.image, tex_size)
    mr = img_to_np(n_mr.image, tex_size // 2) if n_mr else None
    metal = None
    if mr is not None:
        # glTF metallicRoughness: B = metal, G = rough
        metal = mr[..., 2]
        f = base.shape[0] // metal.shape[0]
        if f > 1:
            metal = np.repeat(np.repeat(metal, f, 0), f, 1)
    src = base[..., :3]
    mr0 = mr
    if metalize:
        src = metalize_rgb(src)
        if mr is not None:
            cloth = np.zeros(mr.shape[:2], np.float32)
            for r in rules:
                if r.get('mask') is not None:
                    rm = r['mask']; n = mr.shape[0]
                    idx = (np.arange(n) * rm.shape[0] // n)
                    cloth = np.maximum(cloth, rm[idx][:, idx].astype(np.float32))
            mr = mr.copy()
            mr[..., 2] = 0.88 * (1 - cloth)                      # metal except the cape
            mr[..., 1] = (0.32 + 0.3 * mr[..., 1]) * (1 - cloth) + 0.8 * cloth
            f = base.shape[0] // mr.shape[0]
            metal = np.repeat(np.repeat(mr[..., 2], f, 0), f, 1)
    rgb = grade(src, team, rules, metal)
    out = np.concatenate([rgb, np.ones(rgb.shape[:2] + (1,), np.float32)], -1)
    nm = name or ob.name
    newbase = np_to_img(out, nm + "_base")
    nrm = np_to_img(img_to_np(n_nrm.image, tex_size), nm + "_normal", 'Non-Color') if n_nrm else None
    mrimg = np_to_img(mr, nm + "_mr", 'Non-Color') if mr is not None else None
    # fresh, exporter-friendly material
    m2 = make_material(nm + "_mat", newbase, mrimg, nrm)
    ob.data.materials.clear(); ob.data.materials.append(m2)
    # optional second material for faces tagged 'cloth' (UVs shared with armour -> needs its own texture)
    attr = ob.data.attributes.get('cloth')
    if cloth_rule is not None and attr is not None:
        flags = np.empty(len(ob.data.polygons), np.int32); attr.data.foreach_get('value', flags)
        rgb_c = grade(base[..., :3], team, [dict(cloth_rule, kind='recolor')], None)
        out_c = np.concatenate([rgb_c, np.ones(rgb_c.shape[:2] + (1,), np.float32)], -1)
        mr_c = mr0.copy() if mr0 is not None else None
        if mr_c is not None:
            mr_c[..., 2] = 0.0; mr_c[..., 1] = np.clip(0.7 + 0.2 * mr_c[..., 1], 0, 1)
        m3 = make_material(nm + "_cloth", np_to_img(out_c, nm + "_cloth_base"),
                           np_to_img(mr_c, nm + "_cloth_mr", 'Non-Color') if mr_c is not None else None, nrm)
        ob.data.materials.append(m3)
        ob.data.polygons.foreach_set('material_index', (flags > 0).astype(np.int32))
        print('[cloth] faces', int((flags > 0).sum()))
    return m2


def make_material(name, baseimg, mrimg, nrm):
    m2 = bpy.data.materials.new(name); m2.use_nodes = True
    nt = m2.node_tree; b = nt.nodes['Principled BSDF']
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = baseimg
    nt.links.new(t.outputs['Color'], b.inputs['Base Color'])
    if mrimg:
        t2 = nt.nodes.new('ShaderNodeTexImage'); t2.image = mrimg
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(t2.outputs['Color'], sep.inputs['Color'])
        nt.links.new(sep.outputs['Green'], b.inputs['Roughness'])
        nt.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
    if nrm:
        t3 = nt.nodes.new('ShaderNodeTexImage'); t3.image = nrm
        nmn = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(t3.outputs['Color'], nmn.inputs['Color'])
        nt.links.new(nmn.outputs['Normal'], b.inputs['Normal'])
    return m2
