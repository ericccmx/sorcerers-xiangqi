"""Per-piece asset pipeline.
usage: blender -b --python process.py -- NAME [NAME...]
Writes game/public/models/<id>.glb and blender/previews/<id>_*.png
"""
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import texgrade, surgery

OUT = ROOT + "/game/public/models/"
PREV = ROOT + "/blender/previews/"

# name -> config. cut: z of pedestal top (figure kept above). center: XY centre of new pedestal.
SHIELD_BING = lambda x, y, z: (x > 0.04) & (y < -0.1) & (z < 0.3) & (z > -0.55)
R_CLOTH = dict(kind='recolor', smin=0.18, nonmetal=True)
CFG = {
    # ---------------- RED ----------------
    '帅':  dict(id='r_king',     team='r', cut=-0.620, rules=[dict(R_CLOTH, hue=0.61, hw=0.17, smin=0.07, v_mul=1.55, v_gamma=0.8, to_s=0.86)]),
    '红士': dict(id='r_advisor',  team='r', cut=-0.513, rules=[
                dict(kind='recolor', smax=0.22, vmin=0.55, nonmetal=True, v_mul=0.62, v_gamma=1.25, to_s=0.82),   # white cape/skirt -> crimson
                dict(kind='recolor', hue=0.06, hw=0.05, smin=0.25, vmin=0.35, nonmetal=True, to_h=0.07, to_s=0.25, v_mul=0.35),  # bare skin -> dark leather/mail
             ]),
    '相':  dict(id='r_elephant', team='r', cut=-0.678, metalize=True, rules=[],
                # stone cape (back half, below the fur collar) -> crimson cloth, own material
                cloth=lambda x, y, z: (y > 0.02) & (z < 0.52) & (z > -0.66),
                cloth_rule=dict(strength=1.0, v_mul=0.62, v_gamma=1.25, to_s=0.86)),
    '红马': dict(id='r_horse',    team='r', cut=-0.716, rules=[dict(R_CLOTH, hue=0.61, hw=0.17, smin=0.07, v_mul=1.55, v_gamma=0.8, to_s=0.86)]),
    '红车': dict(id='r_chariot',  team='r', cut=None, rules=[
                dict(kind='recolor', hue=0.08, hw=0.06, smin=0.18, smax=0.75, nonmetal=True, v_mul=1.25, to_s=0.82),  # wood -> red lacquer
             ]),
    '红炮': dict(id='r_cannon',   team='r', cut=-0.764, rules=[
                dict(kind='recolor', smax=0.25, vmin=0.45, nonmetal=True, v_mul=0.7, v_gamma=1.2, to_s=0.8),
             ]),
    '兵':  dict(id='r_pawn',     team='r', cut=-0.668, rules=[
                dict(R_CLOTH, hue=0.075, hw=0.035, smin=0.24, vmin=0.36, vmax=0.6, v_mul=0.85),   # brown hood/cape -> crimson
                dict(kind='recolor', hue=0.025, hw=0.035, smin=0.35, vmax=0.55, to_s=0.85, v_mul=1.15, region=SHIELD_BING),  # shield field -> crimson
                dict(kind='recolor', hue=0.095, hw=0.045, smin=0.12, vmin=0.55, to_h=0.11, to_s=0.6, v_mul=0.95, region=SHIELD_BING),  # lion -> gold
             ]),
    # ---------------- BLACK ----------------
    '将':  dict(id='b_king',     team='b', cut=-0.630, rules=[]),
    '黑士': dict(id='b_advisor',  team='b', cut=-0.606, rules=[], tris=300000),
    '象':  dict(id='b_elephant', team='b', cut=-0.803, rules=[]),
    '黑马': dict(id='b_horse',    team='b', cut=-0.534, rules=[]),
    '黑车': dict(id='b_chariot',  team='b', cut=-0.70, rules=[]),
    '黑炮': dict(id='b_cannon',   team='b', cut=-0.553, rules=[]),
    '卒':  dict(id='b_pawn',     team='b', cut=-0.645, rules=[]),
}
TARGET_TRIS = 110000


def tri_count(me):
    return sum(len(p.vertices) - 2 for p in me.polygons)


def decimate(ob, target):
    n = tri_count(ob.data)
    if n <= target:
        return
    m = ob.modifiers.new("dec", 'DECIMATE')
    m.decimate_type = 'COLLAPSE'; m.ratio = target / n; m.use_collapse_triangulate = True
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)


def cut_below(ob, z):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1), clear_inner=True)
    bm.to_mesh(ob.data); bm.free()


def pedestal_center(ob, z):
    v = verts_np(ob.data)
    s = v[(v[:, 2] > z - 0.06) & (v[:, 2] < z - 0.005)]
    return (s[:, :2].min(0) + s[:, :2].max(0)) / 2


def shade_smooth(ob):
    me = ob.data
    me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))


def export(ob, path):
    for o in bpy.data.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True,
                              export_image_format='WEBP', export_image_quality=88,
                              export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
                              export_draco_position_quantization=14, export_draco_normal_quantization=10,
                              export_draco_texcoord_quantization=12,
                              export_yup=True, export_apply=True, export_animations=False, export_cameras=False, export_lights=False)


def process(name):
    c = CFG[name]
    cache = ROOT + "/blender/work/dec_" + c['id'] + ".blend"
    if os.path.exists(cache):
        bpy.ops.wm.open_mainfile(filepath=cache); ob = bpy.data.objects[name]
        print("[proc]", name, "from cache", tri_count(ob.data))
    else:
        ob = load(name)
        print("[proc]", name, "tris", tri_count(ob.data))
        texgrade.bake_uv_mapping(ob, texgrade.find_textures(ob.active_material)[1])
        decimate(ob, c.get('tris', TARGET_TRIS))
        bpy.ops.wm.save_as_mainfile(filepath=cache, compress=False)
    # 2. piece-specific surgery
    fn = getattr(surgery, 'fix_' + c['id'], None)
    center = None
    if fn:
        center = fn(ob)
    # 2b. rasterise any spatial rule regions while still in source coordinates
    rules = []
    for r in c['rules']:
        r = dict(r)
        if 'region' in r:
            r['mask'] = texgrade.region_mask(ob, r.pop('region'), 512)
        rules.append(r)
    if 'cloth' in c:
        me = ob.data; n = len(me.polygons)
        cen = np.empty(n * 3, np.float32); me.polygons.foreach_get('center', cen); cen = cen.reshape(-1, 3)
        flags = np.asarray(c['cloth'](cen[:, 0], cen[:, 1], cen[:, 2])).astype(np.int32)
        a = me.attributes.get('cloth') or me.attributes.new('cloth', 'INT', 'FACE')
        a.data.foreach_set('value', flags)
    # 3. cut original pedestal off, recenter so pedestal top centre is origin
    if c['cut'] is not None:
        if center is None:
            center = pedestal_center(ob, c['cut'])
        cut_below(ob, c['cut'] + 0.002)
        ob.data.transform(Matrix.Translation((-center[0], -center[1], -c['cut'])))
    else:
        v = verts_np(ob.data); mn, mx = v.min(0), v.max(0)
        ob.data.transform(Matrix.Translation((-(mn[0] + mx[0]) / 2, -(mn[1] + mx[1]) / 2, -mn[2])))
    shade_smooth(ob)
    # 4. textures
    texgrade.rebuild_material(ob, c['team'], rules, name=c['id'], metalize=c.get('metalize', False), cloth_rule=c.get('cloth_rule'))
    if fn and hasattr(surgery, 'post_' + c['id']):
        getattr(surgery, 'post_' + c['id'])(ob)
    # 5. export
    ob.name = c['id']
    export(ob, OUT + c['id'] + ".glb")
    v = verts_np(ob.data)
    info = dict(id=c['id'], tris=tri_count(ob.data), min=v.min(0).round(4).tolist(), max=v.max(0).round(4).tolist())
    print("[done]", json.dumps(info))
    with open(PREV + c['id'] + ".json", "w") as f:
        json.dump(info, f)
    bpy.ops.wm.save_as_mainfile(filepath=ROOT + "/blender/work/" + c['id'] + ".blend", compress=True)


from mathutils import Matrix
os.makedirs(ROOT + "/blender/work", exist_ok=True)
if __name__ == "__main__" and os.path.basename(sys.argv[sys.argv.index("--python") + 1]) == "process.py":
    for n in sys.argv[sys.argv.index("--") + 1:]:
        process(n)
