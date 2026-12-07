# The office floor's furniture, cut out of "90s Retro Office Pack" (MadeByYeshe, Sketchfab, CC-BY-4.0).
# The pack lays its pieces out on the floor side by side; one corner holds a complete workstation (cubicle walls,
# desk, CRT, keyboard, chair, phone, clock); one desk of it is kept, decimated (the page places dozens). Each box below takes the meshes whose centres fall inside it and becomes
# one module, joined (one object, its materials kept), with its origin on the floor at the module's centre, so the
# page can lay them out in rows. Export: one glb with the modules as root nodes.
#
# blender -b -P tools/blender/office.py -- assets/office/90s_retro_office_pack.glb /tmp/office.glb
import sys

import bpy
from mathutils import Vector

src, dst = sys.argv[sys.argv.index("--") + 1:][:2]

# name: (min x, min y), (max x, max y) on the pack's floor (Blender axes, metres)
MODULES = {
    "station": ((3.2, -5.45), (6.6, -2.4)),  # cut down to "desk" below
    "printer": ((-0.35, 2.1), (0.45, 2.95)),
    "printer_white": ((-0.3, 1.05), (0.5, 1.95)),
    "cooler": ((-0.45, 0.45), (0.45, 1.0)),
    "cabinet": ((-0.5, -0.1), (0.15, 0.4)),
    "plant": ((1.6, -2.2), (2.3, -1.5)),
    "boxes": ((0.35, -1.3), (0.85, -0.55)),
    "fan": ((1.05, 0.25), (1.6, 0.75)),
}

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]


def centre(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return sum(pts, Vector()) / 8


taken = {}
for o in meshes:
    c = centre(o)
    for name, (lo, hi) in MODULES.items():
        if lo[0] <= c.x <= hi[0] and lo[1] <= c.y <= hi[1]:
            taken.setdefault(name, []).append(o)
            break

# one desk out of the workstation: its left half (desk, chair, CRT, keyboard, phone, lamp, drawers, bin), without
# the cubicle walls (tall and thin) and the shelf behind them (printer, cooler); the page builds its own walls
st = taken.pop("station")
pts = [o.matrix_world @ Vector(c) for o in st for c in o.bound_box]
mid = Vector([(min(p[i] for p in pts) + max(p[i] for p in pts)) / 2 for i in range(3)])
desk = []
for o in st:
    b = [o.matrix_world @ Vector(c) for c in o.bound_box]
    lo = Vector([min(p[i] for p in b) for i in range(3)]); hi = Vector([max(p[i] for p in b) for i in range(3)])
    c = (lo + hi) / 2
    size = hi - lo
    if size.z > 1.2 and min(size.x, size.y) < 0.15:
        continue  # a wall panel
    if c.x < mid.x - 0.1 and c.y < mid.y + 0.85:
        desk.append(o)
taken["desk"] = desk

keep = []
for name, objs in taken.items():
    for o in objs:
        o.data = o.data.copy()
        o.data.transform(o.matrix_world)
        o.parent = None
        o.matrix_world.identity()
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    m = bpy.context.view_layer.objects.active
    m.name = name
    pts = [Vector(v.co) for v in m.data.vertices]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    o = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
    m.data.transform(__import__("mathutils").Matrix.Translation(-o))
    print("MODULE", name, len(objs), "pieces", len(m.data.vertices), "verts", "size", tuple(round(v, 2) for v in hi - lo))
    if len(m.data.vertices) > 6000:
        dec = m.modifiers.new("dec", "DECIMATE")
        dec.ratio = 6000 / len(m.data.vertices)
        bpy.context.view_layer.objects.active = m
        bpy.ops.object.modifier_apply(modifier=dec.name)
    keep.append(m)

for o in list(bpy.context.scene.objects):
    if o not in keep:
        bpy.data.objects.remove(o)
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_yup=True)
