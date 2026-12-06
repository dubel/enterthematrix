// which TV Screen node sits frontmost (max z) at each 1/24s of the white-room animation
import { NodeIO } from '@gltf-transform/core';
const doc = await new NodeIO().read(process.argv[2]);
const a = doc.getRoot().listAnimations()[0];
const ch = a.listChannels().map(c => ({ name: c.getTargetNode().getName(), i: c.getSampler().getInput().getArray(), o: c.getSampler().getOutput().getArray(), mat: c.getTargetNode().listChildren()[0]?.getMesh()?.listPrimitives()[0]?.getMaterial()?.getName() }));
function z(c, t) { const { i, o } = c; if (t <= i[0]) return o[2]; for (let k = 1; k < i.length; k++) if (t <= i[k]) { const f = (t - i[k-1]) / (i[k] - i[k-1]); return o[(k-1)*3+2]*(1-f) + o[k*3+2]*f; } return o[(i.length-1)*3+2]; }
let out = [];
for (let f = 1; f <= 200; f++) { const t = f / 24; let best = null, bz = -1e9; for (const c of ch) { const v = z(c, t); if (v > bz) { bz = v; best = c; } } out.push(best.name.replace('TV Screen.', '') + ':' + best.mat); }
console.log(out.join(' '));
