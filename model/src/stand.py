from pathlib import Path
import bpy, os
from math import sin, cos, radians, pi
from mathutils import Vector
P=Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
sc.unit_settings.system='METRIC';sc.unit_settings.scale_length=.001;sc.unit_settings.length_unit='MILLIMETERS'
sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.render.threads_mode='FIXED';sc.render.threads=3
sc.cycles.samples=int(os.environ.get('SPP','6'));sc.cycles.use_denoising=not os.getenv("SKIP_DENOISE");sc.cycles.max_bounces=5
sc.cycles.diffuse_bounces=2;sc.cycles.glossy_bounces=3;sc.cycles.transmission_bounces=4
sc.cycles.sample_clamp_indirect=3;sc.cycles.transparent_max_bounces=8
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast'
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGB'
sc.world=bpy.data.worlds.new('Soft studio');sc.world.use_nodes=True
sc.world.node_tree.nodes['Background'].inputs[0].default_value=(.82,.87,1,1)
sc.world.node_tree.nodes['Background'].inputs[1].default_value=.43


def col(code):
    c=bytes.fromhex(code[1:])
    return tuple((v/255/12.92 if v<11 else ((v/255+.055)/1.055)**2.4) for v in c)+(1,)
def mat(label,c,metal=0,rough=.4,coat=0,trans=0,shine=0):
    m=bpy.data.materials.new(label);m.use_nodes=True;m.diffuse_color=col(c)
    b=m.node_tree.nodes.get('Principled BSDF')
    for name,value in [('Base Color',col(c)),('Roughness',rough),('Metallic',metal),('Coat Weight',coat),('Transmission Weight',trans),('Emission Color',col(c)),('Emission Strength',shine)]:
        b.inputs[name].default_value=value
    return m
def printmat(name,asset,base,met,rough,light=0):
    m=mat(name,base,met,rough)
    nt=m.node_tree;b=nt.nodes['Principled BSDF']
    t=nt.nodes.new('ShaderNodeTexImage');t.image=bpy.data.images.load(str(P/'assets'/asset));t.location=(-410,160)
    nt.links.new(t.outputs['Color'],b.inputs['Base Color'])
    nt.links.new(t.outputs['Alpha'],b.inputs['Alpha'])
    if light:
        b.inputs['Emission Strength'].default_value=light
        nt.links.new(t.outputs['Color'],b.inputs['Emission Color'])
    return m
pearl=mat('Moonlight | satin polycarbonate','#cbc2e8',.21,.31,.3)
rim=mat('Pearl sidewalls','#a69bcc',.37,.26,.38)
ss=mat('Satin stainless','#b9bac7',.78,.3)
foil=mat('Gold foil','#edc687',.8,.24)
gold=mat('Gold contacts','#efbe68',.85,.26)
brite=mat('Polished silver','#eef2fc',.83,.18)
ink=mat('Dark resin','#141621',.04,.34)
mid=mat('Optical black','#080915',.14,.18)
sil=mat('Black epoxy IC','#25262c',.13,.46)
tin=mat('Solder','#ceced2',.86,.26)
pcb=mat('Deep pine solder mask','#135054',.18,.37,.23)
pcb2=mat('Solder mask over traces','#266264',.14,.41)
chip=mat('Black solder mask','#10131b',.12,.38)
amber=mat('Polyimide flex','#d58119',.28,.32,.09)
amber2=mat('Flex overlay','#e9a435',.28,.32)
brown=mat('Flex tracks','#793c15',.58,.43)
tan=mat('MLCC','#ba9b75',.18,.42)
ivory=mat('Connector plastic','#efe8df',.04,.32)
mark=mat('Screen print','#dee3e8',.08,.49)
graphite=mat('Graphite spreader','#303640',.34,.54)
glass=mat('Cover glass','#f6faff',0,.046,.31,.992)
nt=glass.node_tree
tx=nt.nodes.new("ShaderNodeTexCoord")
dot=nt.nodes.new("ShaderNodeVectorMath");dot.operation='DOT_PRODUCT';dot.inputs[1].default_value=(-.37,0,1)
nt.links.new(tx.outputs['Generated'],dot.inputs[0])
ramp=nt.nodes.new("ShaderNodeValToRGB")
ramp.color_ramp.elements[0].color=(0,0,0,1);ramp.color_ramp.elements[1].color=(0,0,0,1)
for pos,fac in [(.06,.0),(.115,.12),(.126,0),(.157,.0),(.194,.24),(.391,.0),(.702,.0),(.75,.13),(.777,.0)]:
    ramp.color_ramp.elements.new(pos).color=(fac*.147,fac*.147,fac*.147,1)
nt.links.new(dot.outputs['Value'],ramp.inputs[0]);nt.links.new(ramp.outputs[0],nt.nodes['Principled BSDF'].inputs['Emission Strength'])
lens=mat('AR glass','#262751',.3,.085,.6,.3)
blue=mat('Sapphire','#294288',.5,.14,.5)
film=mat('Optical glue edge','#babbc6',.38,.23)
rubber=mat('Silicone foot','#363247',.15,.61)
glass.node_tree.nodes['Principled BSDF'].inputs['IOR'].default_value=1.27
lit=printmat('OLED · Myoukin','panel.png','#afaddd',.01,.5,.42)
decal=printmat('Rear foil · orbit','silk.png','#e9cc96',.6,.3)
ground=mat('Studio sweep','#c5c5dd',0,.85)
nt=ground.node_tree
cameraRay=nt.nodes.new('ShaderNodeLightPath')
gain=nt.nodes.new('ShaderNodeMath');gain.operation='MULTIPLY';gain.inputs[1].default_value=.76
nt.links.new(cameraRay.outputs['Is Camera Ray'],gain.inputs[0])
nt.links.new(gain.outputs[0],nt.nodes['Principled BSDF'].inputs['Emission Strength'])
nt.nodes['Principled BSDF'].inputs['Emission Color'].default_value=(.74,.76,.93,1)
names=['Studio','01 Cover glass + OCA','02 AMOLED + COF','03 Inner frame','04 P4C6 module','05 Split carrier + USB','06 Camera flex','07 Back + optical port','08 Dock','09 Wi-Fi antenna']
groups={};roots={}
def select(n):
    global root,layer
    if n not in roots:
        layer=bpy.data.collections.new(names[n]);sc.collection.children.link(layer)
        root=bpy.data.objects.new(names[n],None);root.empty_display_size=2.;layer.objects.link(root)
        roots[n]=root;groups[n]=layer
    root,layer=roots[n],groups[n]
def attach(n,data,material,xyz=(0,0,0),rot=(0,0,0)):
    ob=bpy.data.objects.new(n,data);layer.objects.link(ob);ob.parent=root
    ob.location=xyz;ob.rotation_euler=rot
    if data and material:ob.data.materials.append(material)
    return ob
def mesh(n,verts,faces,m,bevel=0):
    data=bpy.data.meshes.new(n);data.from_pydata(verts,[],faces);data.update()
    ob=attach(n,data,m)
    if bevel:
        mod=ob.modifiers.new('Edge highlight','BEVEL');mod.segments=3;mod.width=bevel;mod.limit_method='ANGLE'
        mod.harden_normals=True
        norm=ob.modifiers.new('Face normals','WEIGHTED_NORMAL');norm.keep_sharp=True
    return ob
def profile(w,h,r,steps=10):
    if r<=0:return [(-w/2,-h/2),(w/2,-h/2),(w/2,h/2),(-w/2,h/2)]
    r=min(r,w*.4999,h*.4999)
    return [(x*(w*.5-r)+r*cos(a),z*(h*.5-r)+r*sin(a)) for k,(x,z) in enumerate([(1,-1),(1,1),(-1,1),(-1,-1)]) for j in range(steps+1) for a in [(k-1+j/steps)*pi/2]]
def extrusion(n,pts,t,m,x=0,y=0,z=0,bev=0,flat=False):
    L=len(pts);verts=[(x+i,z-j,y+d) if flat else (x+i,y+d,z+j) for d in (-t*.5,t*.5) for i,j in pts]
    faces=[list(range(L)),list(range(2*L-1,L-1,-1))]
    for i in range(L):
        j=(i+1)%L;faces.append([j,i,i+L,j+L])
    return mesh(n,verts,faces,m,bev)
def box(n,x,y,z,w,t,h,m,r=0,b=0):
    return extrusion(n,profile(w,h,r),t,m,x,y,z,b)
def tab(n,x,y,z,w,d,h,m,r=0,b=0):
    return extrusion(n,profile(w,d,r),h,m,x,z,y,b,True)
def circ(n,x,y,z,r,t,m,b=0):
    return extrusion(n,[(r*cos(j*pi/40),r*sin(j*pi/40)) for j in range(80)],t,m,x,y,z,b)
def frame(n,x,y,z,w,h,r,t,inner,m,bev=0,cut=None):
    outer=profile(w,h,r,16)
    inside=cut or profile(w-2*inner,h-2*inner,max(.08,r-inner),16)
    L=len(outer);assert L==len(inside)
    vs=[(x+i,y+k,z+j) for k in (-t/2,t/2) for pts in (outer,inside) for i,j in pts]
    fs=[]
    for i in range(L):
        j=(i+1)%L
        fs.extend([[i,j,j+L,i+L],[j,i,i+2*L,j+2*L],[j+2*L,i+2*L,i+3*L,j+3*L],[i+L,j+L,j+3*L,i+3*L]])
    return mesh(n,vs,fs,m,bev)
def texture(n,x,y,z,w,h,r,m):
    v=profile(w,h,r,24)
    ob=mesh(n,[(x+u,y,z+v0) for u,v0 in v],[list(range(len(v)))],m)
    uv=ob.data.uv_layers.new(name='Outline mapping')
    for i,l in enumerate(ob.data.loops):
        u,v0=v[l.vertex_index];uv.data[i].uv=(u/w+.5,v0/h+.5)
    return ob
def line(n,points,r,m):
    d=bpy.data.curves.new(n,'CURVE');d.dimensions='3D';d.bevel_depth=r;d.bevel_resolution=2;d.resolution_u=6
    sp=d.splines.new('POLY');sp.points.add(len(points)-1)
    for v,pt in zip(sp.points,points):v.co=(*pt,1)
    return attach(n,d,m)
def text(n,x,y,z,s,m=mark,rev=False):
    d=bpy.data.curves.new(n[:32],'FONT');d.body=n;d.align_x='CENTER';d.align_y='CENTER';d.size=s;d.extrude=.002
    return attach(n[:32],d,m,(x,y,z),(pi/2,0,pi if rev else 0))
def part(x,y,z,w,h,t,m=sil,spin=False):
    box('SMD',x,y-t/2,z,w,t,h,m,b=.036)
    for sign in [-1,1]:
        box('End cap',x+(w*.45*sign if not spin else 0),y-t*.51,z+(h*.45*sign if spin else 0),w*(.22 if not spin else 1.03),t*1.01,h*(1.04 if not spin else .23),tin,b=.034)

# Front layers, 1 unit = 1 mm
W,H,Z=50.33,104.75,52.375
optical=H-51.897
select(1)
box('Cover 0.70',0,0,Z,W,.70,H,glass,8.4,.13)
frame('Opaque perimeter',0,.362,Z,W-.18,H-.18,8.32,.02,1.04,ink)
frame('Pearlescent perimeter',0,.346,Z,W-.13,H-.13,8.29,.025,.66,rim)
frame('Optical bonding perimeter',0,.441,Z,W-.8,H-.8,8.08,.15,.23,film)
select(2)
box('AMOLED 49.13 x 103.55',0,0,Z,49.13,.75,103.55,ink,7.82,.12)
texture('Active display 47.3712 x 100.914',0,-.378,optical,47.3712,100.914,7.1,lit)
box('Graphite back',0,.378,Z,48.88,.012,103.26,graphite,7.78)
# Screen flex folds underneath and up the back. Connector is schematic.
for cx,w in [(0,29.16),(17.4,4.52)]:
    for i in range(17):
        a=pi*(i/16)
        z=.971-.465*sin(a);y=.46-.465*cos(a)
        box('FPC return',cx,y,z,w,.145,.135,amber)
    box('Flex · folded',cx,1.,9.01,w,.115,16.11,amber2,.26)
    for j in range(1,int(w*1.75)):
        xx=cx-w*.5+j*.57
        line('Source trace',[(xx,1.063,1.01),(xx,1.063,8),(xx*.91,1.063,12.68)],.034,brown)
box('Touch IC',17.55,1.38,9.4,4.34,.58,4.86,sil,.32,.07)
box('FPC component bar',0,.87,21.9,45.25,.13,16.35,amber,.92,.028)
box('Stiffener',-2,1.06,19.65,38,.17,6.48,ss,.41)
for j in range(40):
    x=-18+j*.88
    line('Fanout',[(x,.953,23),(x*.51,.953,25.65),(-5.9+x*.4,.953,28.11)],.058,brown)
box('39 pin connector',-6,1.32,29.25,15.4,.92,2.84,ink,.2,.065)
for j in range(20):box('Contact',-12.6+j*.694,1.799,29.25,.25,.062,1.72,gold)
for j in range(11):box('Passives',6+j*1.15,1.13,26.57,.8,.32,1.55,tan,b=.06)

# Thickness coordinates run from the outside of the front glass toward the back.
# The two separate boards deliberately occupy different depth planes.
T=7.8
seat=7.20
port=4.78
deck=3.60
back=T-.70
mid_depth=(1.60+back)/2
core_z=74.5
core_x=2.6
select(3)
shell=frame('PC band',0,mid_depth,Z,W,H,8.4,back-1.6,1.4,rim,.24)
def bore(shell,tool):
    mod=shell.modifiers.new('Machined opening','BOOLEAN')
    mod.object=tool;mod.operation='DIFFERENCE';mod.solver='EXACT'
    bpy.context.view_layer.objects.active=shell
    bpy.context.view_layer.update()
    for item in list(shell.modifiers):
        bpy.ops.object.modifier_apply(modifier=item.name)
    bpy.data.objects.remove(tool,do_unlink=True)
bore(shell,tab('C opening',0,port,0,9.4,3.6,5,ink,1.8))
bore(shell,box('Flex return relief',2.5,1.84,1.26,35.12,1.26,1.85,pearl,.11))
shelf=frame('Display shelf',0,1.17,Z,W,H,8.40,.945,.461,rim,.115)
bore(shelf,box('Edge channel',2.5,1.723,.72,35.12,1.06,1.01,rim,.045))
box('Lower bezel',2.5,1.705,.164,35.65,1.99,.387,rim,.137,.042)
frame('Warm reveal',0,back-.28,Z,W+.014,H+.014,8.4,.135,.42,foil,.036)
# Split rails leave the centre of the camera bracket hollow and the right wall clear for the flex.
for side in [-1,1]:
    x=side*22.12
    for z in [11.0,32,66,86]:
        circ('Moulded boss',x,4.81,z,1.87,3.42,rim,.14)
        circ('Insert',x,3.04,z,1.05,.18,gold,.05)
        circ('Bore',x,2.92,z,.62,.10,ink)
    box('Bridge half',side*14.65,3.02,optical,19.6,.62,3.72,pearl,.82,.09)
frame('Lens cradle',0,3.12,optical,10.8,10.8,1.32,1.55,.91,graphite,.09)

select(4)
# OSPTEK ESP32-P4C6-Core. Component population from V1.4 product photo.
box('25 x 25 mm module',0,0,0,25,1,25,chip,.32,.05)
frame('GND',0,-.511,0,23.72,23.72,.28,.018,.16,gold)
for i in range(22):
    a=i-10.5
    for j in [-1,1]:
        for x,z in [(a,j*11.93),(j*11.93,a)]:
            v=abs(z)>11
            box('Castellation',x,-.52,z,.65 if v else 1.19,.049,1.19 if v else .65,gold,.1)
            box('Half hole',x*1.041 if not v else x,-.557,z*1.041 if v else z,.39,.049,.39,ink,.17)
for x,z,w,h,t,txt in [(3.55,-3.55,10,10,1.0,'ESP32-P4'),(-4.27,4.91,5.22,5.22,.81,'ESP32-C6'),(-8.45,-6.21,5.22,4.25,1.27,'FLASH')]:
    box(txt,x,-.53-t*.5,z,w,t,h,sil,.18,.11)
    circ('Index mark',x-w*.39,-.54-t,z+h*.38,.21,.02,graphite)
    text(txt,x,-.544-t,z,.95 if w>8 else .64,ss)
    for k in [-1,1]:
        count=4 if txt=='FLASH' else round(w*2)
        for j in range(count):
            offset=(j-(count-1)*.5)*(1.17 if txt=='FLASH' else .467)
            box('IC leg',x+offset,-.72,z+k*(h/2+.17),.42 if txt=='FLASH' else .20,.22,.76 if txt=='FLASH' else .48,tin,b=.042)
            if txt!='FLASH':box('IC leg',x+k*(h/2+.1),-.72,z+offset,.41,.19,.185,tin,b=.024)
    if w>8:
        text('NRW32',x,-.546-t,z-1.27,.74,ss)
        for k in range(3):line('ID',[(x+.91*cos(i*.15)-k*.36,-.554-t,z+2+.98*sin(i*.15)+k*.2) for i in range(24)],.068,ss)
for k in range(22):
    i=k-10.5
    for sign in [-1,1]:
        for x,z,hor in [(i,sign*12.22,0),(sign*12.22,i,1)]:
            box('Back pad',x,.524,z,.68,.048,.68,gold,.082)
            line('Back trace',[(x,.518,z),(x*.886,.518,z*.886),(x*.703,.518,z*.745)],.054,sil)
for n,x,z,d in [(4,-3.7,-1.93,1.56),(2,4.45,5,.97)]:
    for i in range(n):
        for j in range(n):box('Thermal pads',x+(i-(n-1)/2)*d,.53,z+(j-(n-1)/2)*d,d*.74,.061,d*.74,gold)
box('U.FL',-10,-.86,9.56,2.87,.74,2.84,ivory,.27,.07)
circ('IPEX-1',-10,-1.43,9.56,1.04,.46,gold,.06);circ('Insulator',-10,-1.71,9.56,.75,.16,ivory)
circ('RF',-10,-1.84,9.56,.21,.22,gold)
for x,z in [(-5,9.95),(4,5.13)]:
    box('Crystal',x,-.88,z,2.84,.69,1.81,ss,.36,.11)
    text('40.000',x,-1.24,z,.48,graphite)
for x in [1.9,5.0,8.9]:box('PMIC',x,-.79,9.54,2.22,.6,2.12,sil,.13,.072)
for i in range(10):
    for z in [-10.15,2.65]:part(.12+i*.89,-.53,z,.62,1.1,.46,tan if i%3 else sil,True)
    for x in [-2.43,10.07]:part(x,-.53,-8.36+i*.99,1.17,.61,.45,tan if i%4 else sil)
for i in range(5):
    part(-9.16,-.52,2.16+i*1.06,1.79,.79,.61,tan)
    part(-.12,-.52,3.4+i*1.4,1.49,.88,.46,tan if i%2 else sil)
text('ESP32P4C6 V1.4',-7.23,-.56,-.81,.71,mark)



select(5)
box('Upper board 39 x 30',0,6.4,core_z,39,.80,30,pcb,1.8,.075)
frame('Upper board silk',0,5.988,core_z,37.9,28.9,1.4,.02,.115,pcb2)
box('Lower board 40 x 31',0,deck,17.1,40,.80,31,pcb,1.84,.064)
lower=bpy.data.objects['Lower board 40 x 31']
bore(lower,box('Mid mount notch',0,deck,3.46,9.24,3,7.58,pcb,.22))
for x in (-17.3,17.3):
    for z,y in [(5.4,deck),(30.2,deck),(62,6.4),(87,6.4)]:
        for sign in (-1,1):
            circ('Mount',x,y+.41*sign,z,1.28,.024,gold)
            circ('Bore',x,y+.431*sign,z,.73,.025,ink)
cx,cz=core_x,core_z
for k in range(22):
    i=k-10.5
    for sign in [-1,1]:
        for x,z,hor in [(cx+i,cz+sign*12.46,0),(cx+sign*12.46,cz+i,1)]:
            box('Castellation pad',x,5.978,z,1.73 if hor else .62,.025,.62 if hor else 1.73,gold,.106)
            if hor and sign==-1:
                line('Routing',[(x+.6,5.98,z),(x+1.32,5.98,z),(x+4,5.98,z-2),(x+10,5.98,z-2)],.064,pcb2)
        if k%2:circ('Via',cx+i,5.98,cz+sign*10.59,.19,.027,ink)
for k in range(4):
    for j in range(4):box('Thermal pad',cx-6+k*1.53,5.976,cz-4.63+j*1.53,1.16,.045,1.16,gold,.082)
for x,z in [(-14.42,80),(-14.42,74),(-14.42,67.6)]:
    box('Regulator',x,5.51,z,4.4,.96,4.4,sil,.18,.061)
    circ('Mark',x-1.69,5.01,z+1.67,.16,.01,ss)
    for j in [-1,1]:
        for k in range(6):box('Lead',x+(k-2.5)*.49,5.82,z+j*2.35,.26,.19,.75,tin,b=.06)
for k in range(14):
    part(-17.83,5.98,64.36+k*1.53,1.66,.81,.69,tan if k%4 else sil)
    part(17.37,5.98,64.36+k*1.53,1.52,.80,.66,tan if k%3 else sil)
for k in range(15):
    x=k-7
    line('CSI fanout',[(x,4.016,20),(x,4.016,14),(x*.65-4,4.016,11.5)],.075,pcb2)
    circ('Via',x*.65-4,4.035,11.5,.16,.036,ink)
for x in [-15,15]:
    for k in range(8):part(13.68 if x>0 and k<2 else x,3.193,8.7+k*1.94,2.37,.96,.56,tan if k%3 else sil)
for k in [-1,1]:
    box('CC and power',k*9,2.87,6.81,4.2,.65,4.66,sil,.22,.061)
    for j in range(6):part(k*11.99,3.19,3.66+j*.95,1.29,.624,.62,tan)
text('ACRYBIT   /   MINI    02',0,3.179,15,1.96)
text('P4   /   C6',0,6.821,core_z,3.1,mark,True)
# Active mating plane at 3.06 mm. Footprint is illustrative until the FPC variant is confirmed.
box('Display socket',-6,3.124,29.25,16.71,.15,3.4,ivory,.26,.038)
for k in range(39):box('DSI contact',-12.65+k*.35,3.046,29.25,.173,.012,1.58,gold,.061)
zi=23.25
box('CSI 15P top contact',0,5.09,zi,22.92,2.18,6.54,ivory,.27,.09)
bore(bpy.data.objects['CSI 15P top contact'],box('Entry',0,5.55,zi+2.04,16.22,.67,4.55,ink,.16))
box('Locking bar',0,6.31,zi+1.5,20.91,.5,3.43,ink,.22,.087)
for x in [-10.65,10.65]:box('ZIF anchors',x,4.33,zi,1.1,.64,7.1,tin,.15,.062)
for k in range(15):box('CSI contact',k-7,4.44,zi-3.53,.53,.77,1.41,tin,.083,.054)
text('CSI   15P',-14.3,4.027,17.7,1.31,mark,True)
for i in range(3):circ('Test point',-15,4.02,10+i*2,.59,.04,gold)
# A folded edge interconnect keeps the image sensor and its flex clear.
ribbon=[(30.8,4.09),(34.2,4.09),(38.8,4.81),(55.1,4.81),(60,5.82),(62.6,5.82)]
def ruled(label,values,mat,thickness):
    vs=[(x,y,z) for x1,x2,y,z in values for x in (x1,x2)]
    f=[(2*i,2*i+1,2*i+3,2*i+2) for i in range(len(values)-1)]
    ob=mesh(label,vs,f,mat)
    m=ob.modifiers.new('Flex thickness','SOLIDIFY');m.thickness=thickness;m.offset=0
    return ob
ruled('Edge FPC',[(9,15.36,y,z) for z,y in ribbon],amber2,.113)
for i in range(17):line('Edge copper',[(9.41+i*.337,y-.062,z) for z,y in ribbon],.046,brown)
for y,z in [(4.21,31.3),(5.73,61.02)]:box('Flex bond',12.18,y,z,6.5,.41,1.82,ink,.21,.048)
# Receptacle, front opening toward -Z. Metal shell and contacts are real hollow profiles.
def tube(n,y,z,w,d,h,r,wall,m,b=.02):
    ob=frame(n,0,0,0,w,d,r,h,wall,m,b)
    ob.location=(0,y,z);ob.rotation_euler.x=pi/2
    return ob
tube('USB4500 shield',port,3.43,8.94,3.16,6.50,1.58,.30,ss,.041)
tab('Socket stop',0,port,6.89,8.28,2.51,.42,ink,1.25,.042)
tab('Receptacle tongue',0,port,4.005,6.69,.68,5.35,mat('Socket insert','#717086',.16,.38,shine=.12),.27,.079)
for side in [-1,1]:
    for k in range(12):tab('Tongue contact',(k-5.5)*.50,port+side*.345,3.06,.242,.03,2.41,gold,.015,.009)
    box('Anchor',side*5.14,deck,4.12,1.39,1.1,3.06,tin,.14,.05)
for k in range(16):
    box('Socket lead',(k-7.5)*.47,4.101,7.08,.261,.26,1.41,tin,.057,.03)


select(6)
# 7.60 mm free neck. Form two reverse arcs of equal radius without stretching the tail.
o=optical
lens_origin=3.27
offset=5.55-(lens_origin-1)
lo,hi=.01,pi/2
for _ in range(48):
    half=(lo+hi)/2
    if 7.6*(1-cos(half))/half<offset:lo=half
    else:hi=half
R=3.8/half
def neck(s):
    if s<0:return 1,o-4.25-s
    if s<=3.8:return 1-R*(1-cos(s/R)),o-4.25-R*sin(s/R)
    if s<7.60:return 1-offset+R*(1-cos((7.6-s)/R)),o-4.25-2*R*sin(half)+R*sin((7.6-s)/R)
    return 1-offset,o-4.25-2*R*sin(half)-(s-7.6)
arc=[-8.5]+[i*7.6/32 for i in range(33)]+[26.5]
def span(s):return 4.25+3.75*max(0,min(1,(s-3.25)/4.35))
ruled('Camera flex 35 x 16',[(-span(s),span(s),*neck(s)) for s in arc],amber2,.14)
fy,zt=neck(26.5)
box('Contact stiffener',0,fy+.13,zt+2.36,15.98,.15,4.72,brown,.16)
box('Gold backing',0,fy-.08,zt+2.35,15.84,.031,4.66,brown,.087)
for k in range(-7,8):
    line('Camera track',[(k*.88*span(s)/7,neck(s)[0]-.076,neck(s)[1]) for s in arc[1:-1]+[21.7]],.071,brown)
    box('Contact',k,fy-.162,zt+2.18,.68,.058,3.96,gold,.095)
box('Rear electronics',0,fy+.59,zt+15.25,14.68,1.04,6.35,chip,.26,.09)
box('Stiffener',0,fy-.23,zt+15.25,15.99,.16,7.3,ss,.19,.037)
print('Camera tail Z',zt,'Bend radius',R,'Insertion',zi+3.27-zt,flush=True)

box('Sensor',0,.65,o,8.5,.57,8.5,sil,.21,.066)
box('Lens housing',0,-.285,o,8.49,1.37,8.49,ink,.68,.18)
circ('Barrel',0,-1.733,o,3.6,1.59,ink,.13)
circ('Barrel 2',0,-2.79,o,2.75,.6,mid,.088)
for i in range(8):
    a=i*pi/4
    circ('Focus tool',2.756*cos(a),-3.06,o+2.756*sin(a),.284,.242,sil,.055)
circ('Lens rim',0,-3.21,o,2.39,.48,ink,.14)
circ('AR',0,-3.439,o,1.071,.019,lens)
circ('Pupil',0,-3.452,o,.649,.009,mid)
def dome(n,x,y,z,r,depth,m):
    vert=[(x+r*sin(i*pi/32)*cos(j*pi/28),y-depth*cos(i*pi/32),z+r*sin(i*pi/32)*sin(j*pi/28)) for i in range(17) for j in range(56)]
    f=[]
    for i in range(16):
        for j in range(56):
            k=i*56+j;g=i*56+(j+1)%56
            f.append([k,k+56,g+56,g])
    ob=mesh(n,vert,f,m)
    for f in ob.data.polygons: f.use_smooth=True
dome('Front optical element',0,-3.305,o,.97,.161,mat('Violet AR','#475895',.26,.1,.46,.49))
circ('AR glint',-.29,-3.468,o+.376,.129,.01,ss,.004)


select(7)
cut=[(4*cos((i/68-.25)*2*pi),4*sin((i/68-.25)*2*pi)+o-Z) for i in range(68)]
frame('Back shell',0,0,Z,W,H,8.4,.70,1,pearl,.117,cut)
frame('Inner lip',0,.63,Z,W-3.64,H-3.64,6.95,.55,.77,rim,.095)
frame('Mask',0,0,o,8,8,3.999,.683,.43,mid,.048)
circ('AR window',0,-.304,o,3.647,.085,lens,.034)
circ('Coated interior',0,-.241,o,3.57,.019,lens)
dome('Sapphire window',0,-.309,o,3.46,.04,mat('Smoked optics','#151836',.43,.22,.56,.21))

texture('Foil',0,-.354,Z,W,H,8.4,decal)

select(8)
ice=mat('Pearl white','#eee8fa',.18,.23,.38)
sock=mat('Lining lavender','#797092',0,.68)
cable=mat('Pearl TPE','#ded8ed',0,.61)
# Independent dock. Local y=0 is the plug axis. The back of the stand is toward +Y.
tab('Anti-slip',0,0,.38,51.2,29.2,.76,rubber,12,.15)
tray=tab('Ballasted tray',0,0,3.25,57,34,5.4,pearl,13.8,.91)
inlay=tab('Fine inlay',0,0,5.24,56.98,33.98,.23,foil,13.79,.084)
bore(inlay,tab('Inlay cut',0,0,5.24,53.8,31,2,pearl,12.2))
top=tab('Frosted lip',0,0,5.913,56.46,33.46,1.34,ice,13.51,.5)
# Hidden shell volume for the internal right-angle power path.
bore(tray,tab('Hollow',0,0,4.13,43,27,5.64,ink,9))
bore(tray,circ('Strain relief cutout',0,15.54,3.66,2.21,7.25,rim))
bore(inlay,circ('Relief at trim',0,15.54,3.66,2.21,7.25,rim))
bore(top,circ('Relief at lid',0,15.54,3.66,2.21,7.25,rim))
bore(top,tab('Locating aperture',0,0,6,10.58,4.42,5,ink,2.16))
for sign in [-1,1]:
    tab('Soft rail',sign*11.3,-.88,6.886,9.86,6.56,.628,sock,2.18,.21)
    tab('Rear support',sign*12.7,4.58,8.27,10.1,2.69,3.8,pearl,1.28,.71)
    tab('Soft rear stop',sign*12.7,3.16,8.2,8.62,.42,3.64,sock,.2,.11)
    tab('Front guide',sign*12.7,-5.61,7.32,9.4,1.53,1.77,pearl,.76,.39)
seal=tab('Plug gasket',0,0,6.658,12.11,5.44,.432,graphite,2.5,.14)
bore(seal,tab('Plug cutout',0,0,6.658,8.55,2.70,3,ink,1.35))
tube('Metal plug collar',0,6.96,9.01,3.21,.48,1.61,.423,ss,.04)
tube('USB4151 plug',0,(13.8+2.7)*.5,8.25,2.4,11.10,1.20,.15,brite,.03)
tube('Plug insulator',0,10.34,7.95,2.10,6.48,1.05,.43,ink,.052)
for sign in [-1,1]:
    for k in range(12):tab('Spring leaf',(k-5.5)*.5,sign*.605,12.24,.22,.048,1.98,gold,.016,.009)
tab('Adapter 0.8',0,4.16,2.3,18.9,15.5,.80,pcb,1.69,.08)
for x in [-2.2,2.2]:
    tab('Solder',x,9.1,2.79,2,3.2,.17,tin,.39,.052)
    line('Connection',[(x,9,2.98),(x,11,3.05),(x*.23,13,3.43)],.348,ink if x<0 else amber)
# Captive USB-C lead exits horizontally, not a passive female-to-male adapter.
def wire(y,z,r,t,m,name):
    return circ(name,0,y,z,r,t,m,.13)
relief=wire(16.55,3.66,2.14,6.1,rim,'Strain relief')
bore(relief,circ('Cable core',0,16.55,3.66,1.56,8,ink))
for i in [0,1,2]:wire(19.55+i*.77,3.66,1.93-i*.105,.55,pearl,'Cable relief')
lead=line('Rear cable',[(0,13.45,3.66),(0,26,3.66)]+[(21-21*cos(i*pi/58),26+21*sin(i*pi/58),2.63+1.03*(1-i/29)**2) for i in range(1,30)]+[(28,47,2.63)],1.55,cable)
lead.data.use_fill_caps=True
tail=attach('Power lead termination',None,None,(27,47,2.63),(0,pi/2,0))
for ob in [tab('Cable cuff',0,0,1.75,4.25,4.25,3.5,pearl,2.12,.28),
           tab('Cable end',0,0,10.27,5.22,10.64,13.6,cable,2.60,.59),
           tab('Gold detail',0,0,5.14,5.25,10.65,.169,foil,2.62,.04),
           tube('Remote plug',0,20.32,2.4,8.25,6.6,1.2,.15,ss,.03),
           tube('Liner',0,20.22,2.1,7.95,6.4,1.05,.42,ink)]:
    ob.parent=tail
text('A c r y b i t',0,-17.019,3.225,2.29,foil)
select(9)
box('Adhesive',0,6.993,96.55,24.96,.12,8.96,tan,.5)
box('2.4 GHz flex',0,6.78,96.55,25,.26,9,chip,.51,.069)
line('Antenna element',[(-10,6.64,93.66),(-10,6.64,99.28),(10,6.64,99.28),(10,6.64,93.66),(5,6.64,93.66)],.252,graphite)
box('Solder',-5,6.34,94.55,3.36,.78,2.07,tin,.27,.072)
line('Coax',[(-5,6.25,94.55),(-5,6.01,92.73),(-4,5.1,91.51),(-3.35,3.83,90.4),(-3.34,3.03,88.83),(-3.64,2.98,87.32),(-5.72,2.98,85.4),(-7.4,2.98,84.06)],.482,ink)
circ('IPEX-I',-7.4,2.96,84.06,1.47,1.54,gold,.12)
circ('IPEX socket',-7.4,2.18,84.06,.94,.18,ivory)

select(0)
tab('Ground',0,0,-.37,5200,5200,.64,ground)
def point(obj,at):
    obj.rotation_euler=(Vector(at)-obj.location).to_track_quat('-Z','Y').to_euler()
def softbox(label,pos,size,watts,tint,at=(0,0,58)):
    light=bpy.data.lights.new(label,'AREA')
    light.shape='RECTANGLE';light.size=size[0];light.size_y=size[1]
    light.color=tint;light.energy=watts
    s=attach(label,light,None,pos)
    point(s,at)
softbox('Key',(-109,-165,281),(148,170),820000,(1,.935,.88))
softbox('Fill',(180,-50,151),(175,258),317000,(.84,.9,1))
softbox('Rim',(-60,202,223),(83,250),970000,(.93,.86,1))
softbox('Edge',(60,300,100),(48,180),292000,(1,.866,.729))
camera=attach('Exploded',bpy.data.cameras.new('Exploded'),None)
sc.camera=camera;camera.data.type='ORTHO';camera.data.clip_end=4000
sc.render.resolution_x=int(os.getenv('W','1080'));sc.render.resolution_percentage=100
sc.render.film_transparent=False
def position(theta,elev,target,width,ratio):
    t,e=radians(theta),radians(elev)
    camera.location=Vector(target)+Vector((sin(t)*cos(e),-cos(t)*cos(e),sin(e)))*525
    point(camera,target)
    camera.data.ortho_scale=width
    sc.render.resolution_y=round(sc.render.resolution_x/ratio)

# World in mm, z=0 table. Items on the front of the housing are at smaller Y.
mounted={1:(0,.35,0),2:(0,1.225,0),3:(0,0,0),4:(core_x,5.44,core_z),5:(0,0,0),6:(0,lens_origin,0),7:(0,back+.35,0),8:(0,port,0),9:(0,0,0)}
def save_models():
    bpy.context.preferences.filepaths.save_version=0
    sc.render.filepath='//Acrybit-Render.png'
    for ar in bpy.context.screen.areas:
        if ar.type=='VIEW_3D':
            v=ar.spaces.active;v.region_3d.view_perspective='CAMERA'
            v.overlay.show_overlays=False;v.clip_end=4000;v.shading.color_type='MATERIAL'
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(P/'Acrybit-Mini.blend'))
    # Contact details remain in Blender. The portable viewer only needs the exterior.
    bpy.ops.object.select_all(action='DESELECT')
    for i in [1,2,3,5,7,8]:
        for ob in groups[i].objects:
            if i==5 and ob!=roots[i] and not ob.name.startswith(('USB4500','Receptacle','Tongue','Socket stop')):continue
            if i==2 and ob!=roots[i] and not ob.name.startswith(('AMOLED','Active display')):continue
            if i==3 and ob!=roots[i] and not ob.name.startswith(('PC band','Warm reveal','Display shelf','Lower bezel')):continue
            ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(P/'Acrybit-Mini.glb'),export_format='GLB',use_selection=True,export_apply=True,export_yup=True,export_animations=False,export_cameras=False,export_lights=False)
    from metric import normalize
    normalize(P/"Acrybit-Mini.glb")
    dock=P/'Acrybit-Dock.glb'
    bpy.ops.object.select_all(action='DESELECT')
    roots[8].location.y=0
    for ob in groups[8].objects:ob.select_set(True)
    bpy.ops.export_scene.gltf(filepath=str(dock),export_format='GLB',use_selection=True,export_apply=True,export_yup=True,export_animations=False,export_cameras=False,export_lights=False)
    normalize(dock)
    roots[8].location.y=port
    bpy.ops.object.select_all(action='DESELECT')
    layout('front',True)

def layout(view,save_copy=False):
    extra=[]
    groups[0].objects['Ground'].hide_render=False
    for n,(x,y,z) in mounted.items():
        roots[n].rotation_euler.z=pi if n in [6,7] else 0
        roots[n].location=(x,y,z+(0 if n==8 else seat))
        groups[n].hide_render=False
    position(34,11,(0,3.9,56),157,1.18)
    if view=='save':
        save_models()
        return
    if 'Port fill' in bpy.data.objects: bpy.data.objects['Port fill'].hide_render=True
    if view=='duo':
        for n in mounted:
            if n!=8:
                clone=attach('Back elevation '+str(n),None,None)
                clone.instance_type='COLLECTION';clone.instance_collection=groups[n]
                clone.rotation_euler.z=radians(181)
                clone.location=(32,9,3)
                extra.append(clone)
        # Collection duplicates inherit the translated originals.
        for n in mounted:roots[n].location.x-=27
        for ob in extra:ob.location.x=4
        position(27,9,(2,1,57.5),160,1.19)
    if view=='back':
        position(147,13,(0,4,56),155,1.18)
    if view=='free':
        for n in mounted:
            if n!=8:roots[n].location.z+=16
        position(37,14,(0,4,64),174,1.18)
    if view in ('bottom','side'):
        groups[8].hide_render=True
        if view=='bottom':
            softbox('Port fill',(18,-28,-167),(88,126),152000,(.93,.88,1),(0,4,0))
            groups[0].objects['Ground'].hide_render=True
            position(24,-61,(0,3.9,6.2),69,1.32)
        else:position(89.75,4,(0,3.9,59),149,1.18)
    if view=='dock':
        for n in mounted:groups[n].hide_render=n!=8
        position(155,30,(0,3,7.6),79,1.32)
    if view in ['front','rear']:
        rear=view=='rear'
        positions={1:-161,2:-106,3:-50,4:-5,5:42,6:83,7:124,8:-29,9:2}
        for n,y in positions.items():
            x,dy,z=mounted[n];roots[n].location=(x,y+(dy if n in (3,5,9) else 0),z+(0 if n==8 else 22))
            if n in [6,7]:roots[n].rotation_euler.z=pi if rear else 0
        roots[9].location.z=31
        position(132 if rear else 48,13,(0,-18.5,71.7),266,1.55)
    if view.startswith('part'):
        n=int(view[4:])
        for i in mounted:groups[i].hide_render=i!=n
        roots[n].location=(0,0,16)
        roots[n].rotation_euler.z=0
        t,e,z,w={1:(30,10,52,153),2:(157,11,21,70),3:(32,12,52,153),4:(24,17,0,43),5:(157,11,46,123),6:(32,12,39.6,53),7:(25,9,o,47),8:(149,26,5,85),9:(28,8,90,39)}[n]
        if n==4:roots[n].location.z=25;z=9
        position(t,e,(0,0,z+16),w,1.22)
    bpy.context.view_layer.update()
    if save_copy:
        bpy.ops.wm.save_as_mainfile(filepath=str(P/'Acrybit-Exploded.blend'),copy=True)
        return
    sc.render.filepath=str(P/os.getenv('OUT','renders')/(view+'.png'))
    bpy.ops.render.render(write_still=True)
    for ob in extra:bpy.data.objects.remove(ob,do_unlink=True)
views=os.getenv('VIEWS','save,duo,free,back,side,bottom,dock,front,rear,part1,part2,part3,part4,part5,part6,part7,part8,part9').split(',')
for view in views:
    layout(view)
if 'save' in views:
    for n in mounted:
        if n!=8:
            for ob in list(groups[n].objects):bpy.data.objects.remove(ob,do_unlink=True)
            bpy.data.collections.remove(groups[n])
    roots[8].location=(0,0,0)
    groups[8].hide_render=False
    if 'Port fill' in bpy.data.objects:bpy.data.objects.remove(bpy.data.objects['Port fill'],do_unlink=True)
    groups[0].objects['Ground'].hide_render=False
    position(149,29,(7,12,6),110,1.24)
    bpy.data.orphans_purge(do_recursive=True)
    bpy.context.view_layer.update()
    bpy.ops.wm.save_as_mainfile(filepath=str(P/'Acrybit-Dock.blend'),compress=True)
