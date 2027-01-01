import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
import texgrade
ob=load("兵")
bsdf,nb,nmr,nn=texgrade.find_textures(ob.active_material)
print("IMGS",nb.image.name,nb.image.size[:],nmr.image.name if nmr else None,nn.image.name if nn else None)
a=texgrade.img_to_np(nb.image,1024)
img=texgrade.np_to_img(a,"dbg"); img.filepath_raw="/Users/ericzhang/Claude/Chess/blender/previews/dbg_base.png"; img.file_format='PNG'; img.save()
nb.image.scale(1024,1024); nb.image.filepath_raw="/Users/ericzhang/Claude/Chess/blender/previews/dbg_orig.png"; nb.image.file_format='PNG'; nb.image.save()
