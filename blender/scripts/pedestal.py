"""Team pedestals cut from the decimated 帅 (red) and 黑炮 (black)."""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import texgrade
from mathutils import Matrix
import process as P
import surgery
for src, pid, team, cut in [("帅", "ped_r", "r", -0.620), ("黑炮", "ped_b", "b", -0.553)]:
    cid = P.CFG[src]['id']
    bpy.ops.wm.open_mainfile(filepath=ROOT + "/blender/work/dec_" + cid + ".blend")
    ob = bpy.data.objects[src]
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, cut + 0.004), plane_no=(0, 0, 1), clear_outer=True)
    bm.to_mesh(ob.data); bm.free()
    surgery.delete_small_islands(ob, 30)
    v = verts_np(ob.data)
    low = v[v[:, 2] < v[:, 2].min() + 0.05]
    c = (low[:, :2].min(0) + low[:, :2].max(0)) / 2
    ob.data.transform(Matrix.Translation((-c[0], -c[1], -(cut + 0.004))))
    P.shade_smooth(ob)
    texgrade.rebuild_material(ob, team, [], name=pid)
    ob.name = pid
    P.export(ob, P.OUT + pid + ".glb")
    v = verts_np(ob.data); print("[ped]", pid, len(ob.data.polygons), v.min(0), v.max(0))
