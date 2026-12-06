import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { getBounds } from '@gltf-transform/core';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(process.argv[2]);
const r = doc.getRoot();
const f = v => v.map(x=>x.toFixed(2)).join(',');
function walk(n, d) {
  const m = n.getMesh();
  let s = '  '.repeat(d) + n.getName() + (m ? ` [mesh ${m.getName()} prims=${m.listPrimitives().length} mat=${m.listPrimitives().map(p=>p.getMaterial()?.getName()).join('|')}]` : '');
  if (d < 6 && (m || n.listChildren().length)) { try { const b = getBounds(n); s += ` bb(${f(b.min)})..(${f(b.max)})`; } catch {} }
  console.log(s);
  for (const c of n.listChildren()) walk(c, d+1);
}
for (const sc of r.listScenes()) for (const n of sc.listChildren()) walk(n, 0);
console.log('anims', r.listAnimations().map(a=>a.getName()));
console.log('textures', r.listTextures().map(t=>`${t.getName()} ${t.getMimeType()} ${t.getSize()}`));
console.log('materials', r.listMaterials().map(m=>m.getName()));
