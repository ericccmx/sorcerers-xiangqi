# usage: blender -b --python ortho.py -- NAME OUTDIR [scale] [cx cy cz]
import sys; sys.path.insert(0,"/Users/ericzhang/Claude/Chess/blender/scripts")
from common import *
a=sys.argv[sys.argv.index("--")+1:]
name,out=a[0],a[1]; S=float(a[2]) if len(a)>2 else 2.2
C=Vector(map(float,a[3:6])) if len(a)>5 else Vector((0,0,0))
if name.endswith(".blend"): bpy.ops.wm.open_mainfile(filepath=name); name=os.path.basename(name)[:-6]
else: load(name)
sc=bpy.context.scene; sc.render.engine='BLENDER_EEVEE'; N=1000
sc.render.resolution_x=sc.render.resolution_y=N
w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; w.node_tree.nodes["Background"].inputs[0].default_value=(.3,.3,.32,1)
for i,(loc,e) in enumerate([((3,-4,5),4),((-4,-2,3),2),((0,4,4),3),((4,1,-1),1)]):
    ld=bpy.data.lights.new("l%d"%i,'SUN'); ld.energy=e; lo=bpy.data.objects.new("l%d"%i,ld); sc.collection.objects.link(lo)
    lo.rotation_euler=Vector(loc).to_track_quat('Z','Y').to_euler()
cam=bpy.data.cameras.new("c"); cam.type='ORTHO'; cam.ortho_scale=S
co=bpy.data.objects.new("c",cam); sc.collection.objects.link(co); sc.camera=co
R=math.radians
views={"front":((0,-5,0),(R(90),0,0)),"side":((5,0,0),(R(90),0,R(90))),"top":((0,0,5),(0,0,0)),"back":((0,5,0),(R(90),0,R(180)))}
import numpy as np
for k,(d,up) in views.items():
    co.location=C+Vector(d); co.rotation_euler=up
    p=f"{out}/{name}_o_{k}.png"; sc.render.filepath=p; bpy.ops.render.render(write_still=True)
    im=bpy.data.images.load(p); px=np.array(im.pixels[:]).reshape(N,N,4)
    # grid every 0.1 unit (darker every 0.5); pixel row 0 = bottom
    for t in np.arange(-3,3.0001,0.1):
        for axis,cc in ((0,None),(1,None)):
            pass
    def mark(coord_vals, center, horizontal):
        for t in coord_vals:
            pix=int(round(((t-center)/S+0.5)*N))
            if 0<=pix<N:
                strong=abs((t*10)%5)<1e-3 or abs((t*10)%5-5)<1e-3
                col=(1,0.2,0.2,1) if abs(t)<1e-6 else ((1,1,0,1) if strong else (0.6,0.9,1,1))
                al=0.8 if strong or abs(t)<1e-6 else 0.35
                if horizontal: px[pix,:,:]=px[pix,:,:]*(1-al)+np.array(col)*al
                else: px[:,pix,:]=px[:,pix,:]*(1-al)+np.array(col)*al
    ts=np.round(np.arange(-3,3.0001,0.1),3)
    hmap={"front":(0,2),"back":(0,2),"side":(1,2),"top":(0,1)}[k]
    if k=="back": mark(-ts, -C[0], False)  # x flipped
    elif k=="side": mark(ts, C[1], False)
    else: mark(ts, C[hmap[0]], False)
    mark(ts, C[hmap[1]], True)
    im.pixels=px.ravel(); im.save()
