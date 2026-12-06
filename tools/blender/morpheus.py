# Morpheus (IlTeroon, Sketchfab, CC-BY-4.0) with a Mixamo skeleton and clips, for the dojo.
# The Mixamo auto-rig was made from a texture-less copy (tools/blender/to_mixamo.py, NOTEX=1); the rigged mesh
# keeps the UVs, so the scan's material goes back on it and it is decimated. Each assets/mixamo/anim_<name>.fbx (without skin) becomes an action <name>.
#
# blender -b -P tools/blender/morpheus.py -- assets/morpheus_t-pose_in_a_long_black_coat.glb assets/mixamo /tmp/morpheus.glb
import glob
import os
import sys

import bpy

src, mixdir, dst = sys.argv[sys.argv.index("--") + 1:][:3]
MAX_VERTS = 45000

bpy.ops.wm.read_factory_settings(use_empty=True)


# --- the rigged copy from Mixamo
bpy.ops.import_scene.fbx(filepath=os.path.join(mixdir, "morpheus_rigged.fbx"), automatic_bone_orientation=False)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
rigged = [o for o in bpy.context.scene.objects if o.type == "MESH"]
arm.name = "morpheus_rig"
bpy.context.view_layer.update()

# --- the rigged copy keeps the scan's UVs: it only needs the scan's material (the textures stayed out of the upload)
before = set(bpy.context.scene.objects)
bpy.ops.import_scene.gltf(filepath=src)
mat = next(m for o in bpy.context.scene.objects if o not in before and o.type == "MESH" for m in o.data.materials if m)
for o in [o for o in bpy.context.scene.objects if o not in before]:
    bpy.data.objects.remove(o)
for o in rigged:
    o.data.materials.clear()
    o.data.materials.append(mat)
    if len(o.data.vertices) > MAX_VERTS:
        bpy.context.view_layer.objects.active = o
        m = o.modifiers.new("dec", "DECIMATE")
        m.ratio = MAX_VERTS / len(o.data.vertices)
        bpy.ops.object.modifier_apply(modifier=m.name)
body = rigged[0]
body.name = "morpheus"
print("RIGGED", [(o.name, len(o.data.vertices), len(o.data.uv_layers)) for o in rigged], "armature", tuple(arm.scale), tuple(arm.rotation_euler))

# --- clips
arm.animation_data_create()
for f in sorted(glob.glob(os.path.join(mixdir, "anim_*.fbx"))):
    name = os.path.basename(f)[5:-4]
    before = set(bpy.context.scene.objects)
    bpy.ops.import_scene.fbx(filepath=f, automatic_bone_orientation=False)
    new = [o for o in bpy.context.scene.objects if o not in before]
    other = next(o for o in new if o.type == "ARMATURE")
    act = other.animation_data.action
    act.name = name
    act.use_fake_user = True
    track = arm.animation_data.nla_tracks.new()
    track.name = name
    track.strips.new(name, int(act.frame_range[0]), act)
    track.mute = True
    for o in new:
        bpy.data.objects.remove(o)
arm.animation_data.action = None


def extent():
    e = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    m = e.to_mesh()
    pts = [body.matrix_world @ v.co for v in m.vertices]
    r = [round(max(p[i] for p in pts) - min(p[i] for p in pts), 2) for i in range(3)]
    e.to_mesh_clear()
    return r


print("EXTENT rest", extent())
for name in ("idle", "cross"):
    arm.animation_data.action = bpy.data.actions[name]
    if hasattr(arm.animation_data, "action_slot") and bpy.data.actions[name].slots:
        arm.animation_data.action_slot = bpy.data.actions[name].slots[0]
    bpy.context.scene.frame_set(10)
    print("EXTENT", name, extent())
arm.animation_data.action = None
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True, export_animation_mode="NLA_TRACKS",
                          export_yup=True, export_skins=True, export_def_bones=True)
print("MORPHEUS", len(body.data.vertices), "verts", [t.name for t in arm.animation_data.nla_tracks])
