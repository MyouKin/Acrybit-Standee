"""Normalize Blender's millimetre coordinates to glTF metres at the scene roots."""
import json
import struct
from pathlib import Path

def normalize(path):
    raw = path.read_bytes()
    n, = struct.unpack_from('<I',raw,12)
    spec=json.loads(raw[20:20+n])
    if spec["asset"].get("extras",{}).get("acrybitUnits")=="metres":
        return
    for i in spec["scenes"][spec.get("scene",0)]["nodes"]:
        node=spec["nodes"][i]
        assert "matrix" not in node
        node['scale']=[v*.001 for v in node.get('scale',[1,1,1])]
        node['translation']=[v*.001 for v in node.get('translation',[0,0,0])]
    spec['asset'].setdefault("extras",{})["acrybitUnits"]="metres"
    doc=json.dumps(spec,separators=(',',':')).encode('utf-8')
    doc+=b' '*(-len(doc)%4)
    size=len(raw)+len(doc)-n
    path.write_bytes(raw[:8]+struct.pack('<II',size,len(doc))+b'JSON'+doc+raw[20+n:])

if __name__=='__main__':
    normalize(Path(__file__).resolve().parents[1]/'Acrybit-Mini.glb')
