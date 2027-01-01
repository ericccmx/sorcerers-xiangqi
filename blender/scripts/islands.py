import sys; sys.path.insert(0,"/Users/ericzhang/Claude/Chess/blender/scripts")
from common import *
for n in sys.argv[sys.argv.index("--")+1:]:
    ob=load(n); me=ob.data; v=verts_np(me)
    lab=islands(me); u,cnt=np.unique(lab,return_counts=True)
    order=np.argsort(cnt)[::-1]
    print("ISL",n,"islands",len(u))
    for i in order[:12]:
        s=v[lab==u[i]]; print("   n=%d  min %s max %s"%(cnt[i],np.round(s.min(0),3),np.round(s.max(0),3)))
