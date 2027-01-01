import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
import time
ob=load("兵"); me=ob.data
print("verts",len(me.vertices),"loops",len(me.loops),"uvlayers",[u.name for u in me.uv_layers])
t=time.time()
m=ob.modifiers.new("dec",'DECIMATE'); m.ratio=110000/len(me.polygons); m.use_collapse_triangulate=True
bpy.ops.object.modifier_apply(modifier=m.name); print("dec time",time.time()-t, len(ob.data.polygons))
bpy.ops.export_scene.gltf(filepath="/Users/ericzhang/Claude/Chess/game/public/models/test_dec.glb",export_format='GLB',export_image_format='WEBP')
