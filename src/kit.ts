import * as THREE from 'three';

/** Small builders shared by the procedural floors (office, metro): canvas textures and boxes with UVs in metres. */

/** A small tiling texture drawn on a canvas. */
export function canvasTex(draw: (g: CanvasRenderingContext2D, n: number) => void, n = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = n;
  draw(c.getContext('2d')!, n);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
export const speckle = (base: string, lo: number, span: number, tint: [number, number, number]) => (g: CanvasRenderingContext2D, n: number) => {
  g.fillStyle = base; g.fillRect(0, 0, n, n);
  for (let i = 0; i < n * n * 0.15; i++) { const v = lo + Math.random() * span; g.fillStyle = `rgb(${v + tint[0]},${v + tint[1]},${v + tint[2]})`; g.fillRect(Math.random() * n, Math.random() * n, 1.4, 1.4); }
};

/** A box from x0..x1, y0..y1, z0..z1, its UVs in metres over `tile` (so a tiling texture keeps its scale on any size). */
export function slab(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, tile = 1, tileV = tile): THREE.BufferGeometry {
  const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
  const g = new THREE.BoxGeometry(sx, sy, sz);
  const uv = g.attributes.uv, n = g.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const [w, h] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sx, sz] : [sx, sy];
    uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / (ax > 0.5 || ay < 0.5 ? tileV : tile));
  }
  g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
}
