# The office's agents: an anonymous man in a black suit ("Male Character in Suit" by sthaarpit, Sketchfab, CC-BY-4.0),
# with plain dark glasses added here, and Mixamo clips (walk, look around, run, strike) as NLA tracks.
# The model is a Ready Player Me style avatar: its skeleton already has Mixamo's bone names, each with a numeric
# suffix (Hips_01, Spine_02...). Renamed to mixamorig:<name>, it takes the clips (FBX without skin) as they are;
# the Mixamo auto-rigger refused it ("Unknown error while generating motion").
#
# The fight clips of the metro (idle, jab, cross, hook, kick, block, hit reactions, knock-down) are Morpheus's
# (assets/mixamo/anim_*.fbx): every further clip folder after the first is read too, its names kept.
#
# blender -b -P tools/blender/agent.py -- assets/office/agent.glb assets/mixamo/agent /tmp/agent.glb assets/mixamo
import glob
import os
import re
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

src, clipdir, dst, *more = sys.argv[sys.argv.index("--") + 1:]
FIGHT = {"idle", "jab", "cross", "hook", "kick", "block", "hithead", "hitbody", "down"}
MAX_VERTS = 30000

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
arm.name = "agent_rig"
for b in arm.data.bones:
    b.name = "mixamorig:" + re.sub(r"_\d+$", "", b.name)
for o in [o for o in bpy.context.scene.objects if o.type == "MESH" and o.name.startswith("Icosphere")]:
    bpy.data.objects.remove(o)

# lighter: the hair is the heaviest piece
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
for o in meshes:
    n = len(o.data.vertices)
    if n > 12000:
        bpy.context.view_layer.objects.active = o
        m = o.modifiers.new("dec", "DECIMATE")
        m.ratio = 12000 / n
        bpy.ops.object.modifier_apply(modifier=m.name)

# glasses: two dark rounded lenses and a bridge, rigid on the head bone
bpy.context.view_layer.update()
head = arm.pose.bones["mixamorig:Head"]
le = arm.pose.bones.get("mixamorig:LeftEye"); re_ = arm.pose.bones.get("mixamorig:RightEye")
eyes = [arm.matrix_world @ p.head for p in (le, re_) if p]
centre = sum(eyes, Vector()) / len(eyes)
half = (eyes[0] - eyes[1]).length / 2 if len(eyes) == 2 else 0.032
bm = bmesh.new()
for sx in (-1, 1):
    m = Matrix.Translation(centre + Vector((sx * half, -0.035, 0))) @ Matrix.Rotation(1.5708, 4, "X") @ Matrix.Diagonal((1.25, 0.9, 1, 1))
    bmesh.ops.create_cone(bm, cap_ends=True, segments=20, radius1=0.022, radius2=0.022, depth=0.004, matrix=m)
bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(centre + Vector((0, -0.036, 0.004))) @ Matrix.Diagonal((half * 0.9, 0.004, 0.004, 1)))
for sx in (-1, 1):  # the arms back to the ears
    bmesh.ops.create_cube(bm, size=1, matrix=Matrix.Translation(centre + Vector((sx * (half + 0.026), 0.02, 0.004))) @ Matrix.Diagonal((0.003, 0.11, 0.004, 1)))
me = bpy.data.meshes.new("glasses")
bm.to_mesh(me)
glasses = bpy.data.objects.new("glasses", me)
bpy.context.scene.collection.objects.link(glasses)
mat = bpy.data.materials.new("glasses")
mat.use_nodes = True
bsdf = mat.node_tree.nodes["Principled BSDF"]
bsdf.inputs["Base Color"].default_value = (0.01, 0.01, 0.012, 1)
bsdf.inputs["Roughness"].default_value = 0.08
bsdf.inputs["Metallic"].default_value = 0.6
me.materials.append(mat)
# keep its place: parented to the head bone with the inverse of that bone's world matrix (at its tail, as Blender does)
glasses.parent = arm
glasses.parent_type = "BONE"
glasses.parent_bone = "mixamorig:Head"
bpy.context.view_layer.update()
glasses.matrix_parent_inverse = (arm.matrix_world @ head.matrix @ Matrix.Translation((0, head.bone.length, 0))).inverted()
bpy.context.view_layer.update()
print("GLASSES at", tuple(round(v, 3) for v in glasses.matrix_world @ Vector(glasses.bound_box[0])), "eyes", [tuple(round(v, 3) for v in e) for e in eyes])

# clips
arm.animation_data_create()
files = sorted(glob.glob(os.path.join(clipdir, "anim_*.fbx")))
for d in more:
    files += [f for f in sorted(glob.glob(os.path.join(d, "anim_*.fbx"))) if os.path.basename(f)[5:-4] in FIGHT]
for f in files:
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
bpy.ops.export_scene.gltf(filepath=dst, export_format="GLB", export_animations=True, export_animation_mode="NLA_TRACKS",
                          export_yup=True, export_skins=True, export_def_bones=True)
print("AGENT", sum(len(o.data.vertices) for o in bpy.context.scene.objects if o.type == "MESH"), "verts", [t.name for t in arm.animation_data.nla_tracks])
