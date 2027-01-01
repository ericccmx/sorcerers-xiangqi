import bpy, sys, numpy as np
args=sys.argv[sys.argv.index("--")+1:]
out=args[0]; cols=int(args[1]); files=args[2:]
ims=[]
for f in files:
    im=bpy.data.images.load(f); w,h=im.size
    a=np.array(im.pixels[:]).reshape(h,w,4); ims.append(a)
h,w=ims[0].shape[:2]; rows=(len(ims)+cols-1)//cols
big=np.ones((rows*h,cols*w,4))
for i,a in enumerate(ims):
    r=rows-1-i//cols; c=i%cols
    big[r*h:(r+1)*h,c*w:(c+1)*w]=a
img=bpy.data.images.new("o",cols*w,rows*h); img.pixels=big.ravel()
img.filepath_raw=out; img.file_format='PNG'; img.save()
