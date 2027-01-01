import bpy, bmesh, numpy as np, math, os
from mathutils import Vector
ROOT="/Users/ericzhang/Claude/Chess"
SRC=ROOT+"/assets/source/"
def load(name):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC+name+".glb")
    obs=[o for o in bpy.data.objects if o.type=='MESH']
    ob=obs[0]
    # apply transforms so mesh data is in world space
    bpy.context.view_layer.objects.active=ob
    for o in bpy.data.objects: o.select_set(o==ob)
    if ob.parent:
        mw=ob.matrix_world.copy(); ob.parent=None; ob.matrix_world=mw
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    for o in list(bpy.data.objects):
        if o!=ob: bpy.data.objects.remove(o)
    ob.name=name
    return ob
def verts_np(me):
    co=np.empty(len(me.vertices)*3,dtype=np.float32); me.vertices.foreach_get("co",co); return co.reshape(-1,3)
def faces_np(me):
    n=len(me.polygons)
    nor=np.empty(n*3,dtype=np.float32); me.polygons.foreach_get("normal",nor)
    cen=np.empty(n*3,dtype=np.float32); me.polygons.foreach_get("center",cen)
    ar=np.empty(n,dtype=np.float32); me.polygons.foreach_get("area",ar)
    return nor.reshape(-1,3),cen.reshape(-1,3),ar
def islands(me):
    """vertex island labels via min-label propagation with pointer jumping"""
    ne=len(me.edges); e=np.empty(ne*2,dtype=np.int64); me.edges.foreach_get("vertices",e); e=e.reshape(-1,2)
    lab=np.arange(len(me.vertices))
    while True:
        a,b=e[:,0],e[:,1]
        m=np.minimum(lab[a],lab[b])
        new=lab.copy(); np.minimum.at(new,a,m); np.minimum.at(new,b,m)
        new=new[new]; new=new[new]
        if np.array_equal(new,lab): break
        lab=new
    return lab
