import sys; sys.path.insert(0,"/Users/ericzhang/Claude/Chess/blender/scripts")
from common import *
names=sys.argv[sys.argv.index("--")+1:]
for n in names:
    ob=load(n); me=ob.data
    nor,cen,ar=faces_np(me)
    zmin,zmax=cen[:,2].min(),cen[:,2].max()
    up=nor[:,2]>0.96
    bins=np.linspace(zmin,zmin+(zmax-zmin)*0.45,90)
    h,_=np.histogram(cen[up,2],bins=bins,weights=ar[up])
    top=np.argsort(h)[::-1][:5]
    print("PED",n,"zmin %.3f zmax %.3f"%(zmin,zmax)," ".join("z=%.3f a=%.4f"%((bins[i]+bins[i+1])/2,h[i]) for i in sorted(top)))
    # radial extent per z band of lower part
    v=verts_np(me)
    for zz in np.linspace(zmin,zmin+0.5,11):
        s=v[(v[:,2]>zz-0.02)&(v[:,2]<zz+0.02)]
        if len(s): print("   z %.3f  x[%.3f,%.3f] y[%.3f,%.3f]"%(zz,s[:,0].min(),s[:,0].max(),s[:,1].min(),s[:,1].max()))
