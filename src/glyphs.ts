import * as THREE from 'three';

/** 8x8 atlas of code glyphs (mirrored half-width katakana, digits, a few symbols), white on black. */
export const GLYPH_GRID = 8;

export function glyphAtlas(size = 1024): THREE.CanvasTexture {
  const chars = 'ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789Z:.=*+-<>¦|';
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, size, size);
  const cell = size / GLYPH_GRID;
  g.fillStyle = '#fff';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `${cell * 0.78}px "MS Gothic", "Noto Sans Mono CJK JP", "Noto Sans CJK JP", monospace`;
  for (let i = 0; i < GLYPH_GRID * GLYPH_GRID; i++) {
    const x = (i % GLYPH_GRID + 0.5) * cell, y = (Math.floor(i / GLYPH_GRID) + 0.5) * cell;
    g.save(); g.translate(x, y); g.scale(-1, 1); // mirrored, as on the green screens
    g.fillText(chars[i % chars.length], 0, 0);
    g.restore();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  return t;
}
