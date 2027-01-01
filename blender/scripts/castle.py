"""Castle arena: decimate, align courtyard floor to z=0, scale to metres, export castle.glb"""
import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *
import texgrade
from mathutils import Matrix
import process as P   # reuse export/decimate (process.py guards its CLI loop)
CELL = 2.6
ob = load("棋盘")
texgrade.bake_uv_mapping(ob, texgrade.find_textures(ob.active_material)[1])
P.decimate(ob, 420000)
nor, cen, ar = faces_np(ob.data)
m = (nor[:, 2] > 0.97) & (np.abs(cen[:, 0]) < 0.35) & (np.abs(cen[:, 1]) < 0.4)
h, e = np.histogram(cen[m, 2], bins=200, weights=ar[m])
floor = (e[np.argmax(h)] + e[np.argmax(h) + 1]) / 2
print("[castle] floor z", floor)
S = 9 * CELL / 0.953
ob.data.transform(Matrix.Scale(S, 4) @ Matrix.Translation((-0.0035, 0.0, -floor)))
P.shade_smooth(ob)
texgrade.rebuild_material(ob, 'n', [], tex_size=4096, name='castle')
ob.name = 'castle'
P.export(ob, P.OUT + "castle.glb")
v = verts_np(ob.data); print("[castle] bounds", v.min(0), v.max(0))
