import bpy,math
from mathutils import Vector
ob=bpy.data.objects['r_pawn']
me=ob.data
print("UV layers",[u.name for u in me.uv_layers], "active render", [u.active_render for u in me.uv_layers])
print("mats",[m.name for m in me.materials])
sc=bpy.context.scene; sc.render.engine='BLENDER_EEVEE'; sc.render.resolution_x=500; sc.render.resolution_y=700
w=bpy.data.worlds.new("w"); sc.world=w; w.use_nodes=True; w.node_tree.nodes["Background"].inputs[0].default_value=(.8,.8,.8,1)
cam=bpy.data.cameras.new("c"); co=bpy.data.objects.new("c",cam); sc.collection.objects.link(co); sc.camera=co
co.location=(0,-4,0.8); co.rotation_euler=(math.radians(90),0,0)
sc.render.filepath="/Users/ericzhang/Claude/Chess/blender/previews/dbg_blendrender.png"; bpy.ops.render.render(write_still=True)
