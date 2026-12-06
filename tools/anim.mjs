import { NodeIO } from '@gltf-transform/core';
const doc = await new NodeIO().read(process.argv[2]);
for (const a of doc.getRoot().listAnimations()) {
  console.log('anim', a.getName(), 'channels', a.listChannels().length);
  const paths = {};
  for (const c of a.listChannels()) { const p=c.getTargetPath(); paths[p]=(paths[p]||0)+1; }
  console.log(paths);
  for (const c of a.listChannels().slice(0, 4)) {
    const s = c.getSampler(); const i = s.getInput().getArray(); const o = s.getOutput().getArray();
    console.log(c.getTargetNode().getName(), c.getTargetPath(), s.getInterpolation(), 'n', i.length, 't', i[0], i[i.length-1], 'out', Array.from(o.slice(0, 12)).map(x=>+x.toFixed(3)));
  }
}
