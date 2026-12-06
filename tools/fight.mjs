// Headless check of the void's sentinels and the dojo fight.
// usage: [BASE=url] [SMART=1] node tools/fight.mjs [dojo|void]
//   dojo: ?world=dojo; shots of the bow, the line, the guard, a punch exchange; then the player is let to lose.
//   void: ?world=void; the player is put on slab 3, the sentinels come; shots of a wind-up and a hit, then the fall.
// The password comes from .secrets/HASLO.txt (stored as a returning browser would have it).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const mode = process.argv[2] ?? 'dojo';
const base = process.env.BASE ?? 'http://localhost:5173/';
const pw = fs.readFileSync('.secrets/HASLO.txt', 'utf8').trim();
const exe = ['/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
fs.mkdirSync('.shots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: exe, headless: true,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack ?? e.message}`));
await page.evaluateOnNewDocument((p) => localStorage.setItem('enterthematrix.haslo', p), pw);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (n) => { await page.screenshot({ path: `.shots/${n}.png` }); console.log(`saved .shots/${n}.png`); };
const G = (f) => page.evaluate(f);

if (mode === 'dojo') {
  await page.goto(`${base}?world=dojo`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.phase === 'dojo', { timeout: 90000 });
  await sleep(1500); await shot('dojo-bow');
  await page.waitForFunction(() => window.__game.dojo.state === 'fight', { timeout: 30000 });
  await shot('dojo-guard');
  console.log('fight began');
  // trade blows: punches at short intervals until one side is down
  for (let i = 0; i < 60; i++) {
    const s = await G((smart) => { const g = window.__game, d = g.dojo;
      // SMART=1: guard up while his strike is on its way, punch otherwise
      const coming = d.act.attack && !d.act.landed;
      if (smart) d.blocking = !!coming;
      if (!smart || !coming) d.throw(Math.random() < 0.5 ? 'JabL' : 'HookR'); return { st: g.dojo.state, you: g.dojo.playerHp, mor: g.dojo.morpheusHp, phase: g.phase }; }, !!process.env.SMART);
    if (i === 3) await shot('dojo-exchange');
    if (s.st !== 'fight') { console.log('ended', JSON.stringify(s)); break; }
    await sleep(450);
  }
  await sleep(2500); await shot('dojo-end');
  console.log('after', JSON.stringify(await G(() => ({ phase: window.__game.phase, st: window.__game.dojo.state }))));
} else {
  await page.goto(`${base}?world=void`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.phase === 'void' && window.__game.sentinels, { timeout: 90000 });
  await sleep(1000);
  // stand the player on slab 2 (index): the sentinels come
  await G(() => { const g = window.__game, w = g.world; const f = w.floors[3]; g.player.pos.set((f.min.x + f.max.x) / 2, f.y + 0.01, (f.min.y + f.max.y) / 2); g.player.vel.set(0, 0, 0); });
  await sleep(500);
  console.log('landed', await G(() => window.__game.world.landed), 'active', await G(() => window.__game.sentinels.active));
  await sleep(4500); await shot('void-sentinels');
  await page.waitForFunction(() => window.__game.sentinels.list.some((s) => s.state === 'strike'), { timeout: 20000, polling: 16 });
  await sleep(200); await shot('void-strike');
  await sleep(120); await shot('void-hit');
  await page.waitForFunction(() => window.__game.phase === 'dojo', { timeout: 40000 });
  console.log('hits', await G(() => window.__game.sentinels.hits), 'phase', await G(() => window.__game.phase));
  await sleep(800); await shot('void-to-dojo');
}
await browser.close();
