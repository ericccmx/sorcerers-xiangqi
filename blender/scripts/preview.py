# blender -b --python preview.py -- id [id...]  -> previews/<id>_prev.png (4 views tiled)
import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bpy, math, numpy as np
from mathutils import Vector
ROOT="/Users/ericzhang/Claude/Chess"
for arg in sys.argv[sys.argv.index("--")+1:]:
    pid,_,focus=arg.partition("@")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f"{ROOT}/game/public/models/{pid}.glb")
    obs=[o for o in bpy.data.objects if o.type=='MESH']
    mn=Vector((1e9,)*3); mx=Vector((-1e9,)*3)
    for o in obs:
        for c in o.bound_box:
            w=o.matrix_world@Vector(c); mn=Vector(map(min,mn,w)); mx=Vector(map(max,mx,w))
    c=(mn+mx)/2; size=max(mx-mn)
    if focus:
        f=[float(t) for t in focus.split(",")]; c=Vector(f[:3]); size=f[3]
    sc=bpy.context.scene; sc.render.engine='BLENDER_EEVEE'; sc.render.resolution_x=600; sc.render.resolution_y=700
    w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; w.node_tree.nodes["Background"].inputs[0].default_value=(.3,.3,.32,1)
    for i,(loc,e) in enumerate([((3,-4,5),4),((-4,-2,3),2),((0,4,4),3)]):
        ld=bpy.data.lights.new("l%d"%i,'SUN'); ld.energy=e; lo=bpy.data.objects.new("l%d"%i,ld); sc.collection.objects.link(lo)
        lo.rotation_euler=Vector(loc).to_track_quat('Z','Y').to_euler()
    cam=bpy.data.cameras.new("c"); cam.lens=50; co=bpy.data.objects.new("c",cam); sc.collection.objects.link(co); sc.camera=co
    tiles=[]
    for ang in (-90,-45,0,90):
        a=math.radians(ang); d=size*2.6
        co.location=c+Vector((math.cos(a)*d,math.sin(a)*d,size*0.3))
        co.rotation_euler=(c-co.location).to_track_quat('-Z','Y').to_euler()
        p=f"/tmp/_prev_{ang}.png"; sc.render.filepath=p; bpy.ops.render.render(write_still=True)
        im=bpy.data.images.load(p); tiles.append(np.array(im.pixels[:]).reshape(700,600,4))
    big=np.concatenate(tiles,1); img=bpy.data.images.new("o",2400,700); img.pixels=big.ravel()
    img.filepath_raw=f"{ROOT}/blender/previews/{pid}_{'close' if focus else 'prev'}.png"; img.file_format='PNG'; img.save()
