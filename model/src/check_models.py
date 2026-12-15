"""Check scene resources, display scale, dock axis and nominal insertion with bpy."""
import bpy
from pathlib import Path
import json
import struct
from mathutils import Vector

root=Path(__file__).resolve().parents[1]

def bounds(name):
    ob=bpy.data.objects[name]
    points=[ob.matrix_world @ Vector(v) for v in ob.bound_box]
    return [(min(p[i] for p in points), max(p[i] for p in points)) for i in range(3)]

for name in ['Mini','Dock']:
    with (root/f'Acrybit-{name}.glb').open('rb') as f:
        magic,version,length,count=struct.unpack('<4I',f.read(16))
        assert magic==0x46546C67 and version==2
        f.read(4)
        doc=json.loads(f.read(count))
        assert doc["asset"]["extras"]["acrybitUnits"]=="metres"
        assert len(doc.get("images",[]))==(0 if name=='Dock' else 2)
        assert all(doc["nodes"][i]['scale']==[.001]*3 for i in doc['scenes'][0]['nodes'])
for name in ['Dock','Exploded','Mini']:
    bpy.ops.wm.open_mainfile(filepath=str(root/f'Acrybit-{name}.blend'),load_ui=False)
    scene=bpy.context.scene
    print(name, len(scene.objects),len(scene.collection.children))
    assert scene.camera
    assert len(scene.collection.children)==(2 if name=='Dock' else 10)
    assert len([i for i in bpy.data.images if i.packed_file])==(0 if name=='Dock' else 2)
    assert 'USB4151 plug' in scene.objects
    if name=='Mini':
        assert abs(scene.unit_settings.scale_length-.001)<1e-7
        a,b=bounds('USB4151 plug'),bounds('USB4500 shield')
        assert all(abs(sum(a[i])-sum(b[i]))<1e-4 for i in (0,1))
        assert abs(a[2][1]-bounds('Soft rail')[2][1]-6.6)<1e-4
        assert bounds('Socket stop')[2][0]>a[2][1]
        assert abs(bounds('Back shell')[1][1]-bounds('Cover 0.70')[1][0]-7.8)<1e-4
        print('Nominal gap to socket stop (mm)',round(bounds('Socket stop')[2][0]-a[2][1],3))
