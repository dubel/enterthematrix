// area-weighted normal histogram per mesh: which way do the big flat faces point
import { NodeIO } from '@gltf-transform/core';
const doc = await new NodeIO().read(process.argv[2]);
for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
  const pos = p.getAttribute('POSITION').getArray(), idx = p.getIndices()?.getArray();
  const n = idx ? idx.length : pos.length / 3, acc = {};
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => (idx ? idx[i + k] : i + k) * 3);
    const u = [pos[b]-pos[a], pos[b+1]-pos[a+1], pos[b+2]-pos[a+2]], v = [pos[c]-pos[a], pos[c+1]-pos[a+1], pos[c+2]-pos[a+2]];
    const x = u[1]*v[2]-u[2]*v[1], y = u[2]*v[0]-u[0]*v[2], z = u[0]*v[1]-u[1]*v[0], l = Math.hypot(x,y,z);
    if (!l) continue;
    const key = [x,y,z].map(q => Math.round(q / l * 2) / 2).join(',');
    acc[key] = (acc[key] || 0) + l / 2;
  }
  console.log(m.getName(), p.getMaterial()?.getName(), Object.entries(acc).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([k,v])=>k+':'+v.toFixed(3)).join('  '));
}
