import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from common import *
for n in ["兵","红士","相"]:
    ob=load(n); nt=ob.active_material.node_tree
    print("==",n)
    for l in nt.links: print("  ",l.from_node.type,l.from_node.name,l.from_socket.name,"->",l.to_node.type,l.to_socket.name, getattr(l.from_node,'image',None) and l.from_node.image.name)
    for nd in nt.nodes:
        if nd.type=='TEX_IMAGE': print("   tex",nd.name,nd.image.name,nd.interpolation, [ (i.name, [x.from_node.type for x in i.links]) for i in nd.inputs])
