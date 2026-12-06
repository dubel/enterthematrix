# Sentinel (DuduOliveira, Sketchfab, CC-BY-4.0) for the browser: the ~170 pieces joined into one mesh per part
# (body, claw, each of the ten arms: "Braço*"), decimated to about TARGET vertices in all. Arms keep their own
# object so the page can bend each into a tentacle. Rest pose: arms trail along -Z, the eyes face +Z.
#
# blender -b -P tools/blender/sentinel.py -- assets/sentinel.glb /tmp/sentinel_lo.glb
import sys
import bpy

src, dst = sys.argv[sys.argv.index("--") + 1:][:2]
TARGET = 90000
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
root = next(o for o in bpy.data.objects if o.name.startswith("Matrix Corpo"))
parts = {}
for top in root.children:
    meshes = [o for o in top.children_recursive if o.type == "MESH"]
    if not meshes:
        continue
    key = "arm" if top.name.startswith("Bra") else "body"
    name = f"arm{len([k for k in parts if k.startswith('arm')])}" if key == "arm" else "body"
    if key == "body" and "body" in parts:
        parts["body"] += meshes
    else:
        parts[name] = meshes
total = sum(len(o.data.vertices) for ms in parts.values() for o in ms)
ratio = min(1.0, TARGET / total)
n0 = {k: sum(len(o.data.vertices) for o in ms) for k, ms in parts.items()}
out = []
for name, ms in parts.items():
    for o in ms:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for o in ms:
        o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    j.name = name
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode="OBJECT")
    for _ in range(4):  # seams stop a single pass short of the ratio
        goal = ratio * n0[name]
        if len(j.data.vertices) <= goal * 1.2:
            break
        m = j.modifiers.new("dec", "DECIMATE")
        m.ratio = max(0.05, goal / len(j.data.vertices))
        bpy.ops.object.modifier_apply(modifier=m.name)
    out.append(j)
for o in list(bpy.data.objects):
    if o not in out:
        bpy.data.objects.remove(o)
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_yup=True)
print("SENTINEL", {o.name: len(o.data.vertices) for o in out}, "ratio", round(ratio, 3), "from", total)
