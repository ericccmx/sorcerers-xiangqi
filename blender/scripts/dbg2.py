import bpy
for im in bpy.data.images:
    print("IM",im.name,im.size[:],im.colorspace_settings.name, im.packed_file is not None, im.source)
    if im.name.endswith("_base"):
        im2=im.copy(); im2.scale(1024,1024); im2.filepath_raw="/Users/ericzhang/Claude/Chess/blender/previews/dbg_graded.png"; im2.file_format='PNG'; im2.save()
