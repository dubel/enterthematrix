# Postać z glb (bez szkieletu) jako FBX do auto-riggera Mixamo (Mixamo nie przyjmuje glb): jedna siatka ze zszytymi
# szwami kawałków skanu, zdecymowana do ~max_verts, stopy na z = 0, tekstury wbudowane w plik.
#
# blender -b -P tools/blender/to_mixamo.py -- assets/morpheus_t-pose_in_a_long_black_coat.glb assets/mixamo/morpheus.fbx 60000
import os
import sys

import bmesh
import bpy

src, dst, max_verts = sys.argv[sys.argv.index("--") + 1:][:3]
max_verts = int(max_verts)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and not o.name.startswith("Icosphere")]
# DROP=regex: leave out small pieces by material name (eyelashes, teeth, eyeballs) that trip the auto-rigger
drop = os.environ.get("DROP")
if drop:
    import re
    meshes = [o for o in meshes if not any(m and re.search(drop, m.name) for m in o.data.materials)]
for o in meshes:
    o.data.transform(o.matrix_world)
    o.parent = None
    o.matrix_world.identity()
for o in [o for o in bpy.context.scene.objects if o not in meshes]:
    bpy.data.objects.remove(o)
bpy.ops.object.select_all(action="DESELECT")
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.join()
body = bpy.context.view_layer.objects.active
body.name = "postac"
bm = bmesh.new()
bm.from_mesh(body.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=max(body.dimensions) * 2e-5)
z0 = min(v.co.z for v in bm.verts)
for v in bm.verts:
    v.co.z -= z0
bm.to_mesh(body.data)
bm.free()
n = len(body.data.vertices)
if n > max_verts:
    mod = body.modifiers.new("decymacja", "DECIMATE")
    mod.ratio = max_verts / n
    bpy.ops.object.modifier_apply(modifier=mod.name)
# obrazy z glb są spakowane bez ścieżki - eksporter FBX wbudowuje tylko obrazy z plikami: zapis obok (_tekstury)
tex_dir = os.path.join(os.path.dirname(os.path.abspath(dst)), "_tekstury_" + os.path.splitext(os.path.basename(dst))[0])
os.makedirs(tex_dir, exist_ok=True)
for i, img in enumerate(bpy.data.images):
    if img.has_data or img.packed_file:
        ext = ".jpg" if img.file_format == "JPEG" else ".png"
        img.filepath_raw = os.path.join(tex_dir, f"{i:02d}_{bpy.path.clean_name(img.name)}{ext}")
        img.save()
# eksporter FBX bierze tylko obraz podpięty wprost do Base Color Principled BSDF (w glb bywa przez Mix z kolorem
# wierzchołków albo materiał nieoświetlany - emisja: wtedy nowy Principled z tym obrazem)
for m in bpy.data.materials:
    if not m.node_tree:
        continue
    bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    tex = next((n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None)
    if bsdf is None and tex:
        out = next(n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL")
        bsdf = m.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
        m.node_tree.links.new(bsdf.outputs[0], out.inputs["Surface"])
        m.node_tree.links.new(tex.outputs[0], bsdf.inputs["Base Color"])
    col = bsdf.inputs["Base Color"] if bsdf else None
    if col and col.links and col.links[0].from_node.type != "TEX_IMAGE":
        tex = next((n for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image and n.outputs[0].links), None)
        if tex:
            m.node_tree.links.new(tex.outputs[0], col)
# NOTEX=1: geometry only (an upload limit; the textures go back on from the glb after rigging)
notex = os.environ.get("NOTEX") == "1"
bpy.ops.export_scene.fbx(filepath=dst, use_selection=False, path_mode="STRIP" if notex else "COPY", embed_textures=not notex,
                         apply_scale_options="FBX_SCALE_ALL", add_leaf_bones=False)
print("MIXAMO_FBX", dst, "wierzchołki", n, "->", len(body.data.vertices), "wysokość", round(body.dimensions.z, 3))
