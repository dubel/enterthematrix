// Headless check of the void's sentinels and the dojo fight.
// usage: [BASE=url] [SMART=1 | LOSE=1] node tools/fight.mjs [dojo|void]
//   dojo: ?world=dojo; shots of the bow, the line, the guard, a punch exchange; then the player is let to lose
//         (LOSE=1), or wins (SMART=1) and is taken on to the office floor.
//   void: ?world=void; the player is put on slab 2, the sentinels come; shots of a wind-up and a hit; then on the last
//         slab, by the door of light: shots of the joint strike, then the fall into the dojo.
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
const G = (f, ...args) => page.evaluate(f, ...args);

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
      if (smart === 'lose') { if (d.state === 'fight') d.playerHp = Math.min(d.playerHp, 5); return { st: d.state, you: d.playerHp, mor: d.morpheusHp, phase: g.phase }; }
      if (smart) d.blocking = !!coming;
      if (!smart || !coming) d.throw(Math.random() < 0.5 ? 'JabL' : 'HookR'); return { st: g.dojo.state, you: g.dojo.playerHp, mor: g.dojo.morpheusHp, phase: g.phase }; }, process.env.LOSE ? 'lose' : !!process.env.SMART);
    if (i === 3) await shot('dojo-exchange');
    if (s.st !== 'fight') { console.log('ended', JSON.stringify(s)); break; }
    await sleep(450);
  }
  await sleep(800); await shot('dojo-down');
  await sleep(2200); await shot('dojo-hand');
  await sleep(2600); await shot('dojo-up');
  console.log('after', JSON.stringify(await G(() => ({ phase: window.__game.phase, st: window.__game.dojo.state, you: window.__game.dojo.playerHp, mor: window.__game.dojo.morpheusHp }))));
  // a win leads on to the office floor
  if (await G(() => window.__game.dojo?.state === 'won')) {
    await page.waitForFunction(() => window.__game.phase === 'office', { timeout: 20000 });
    await sleep(2000); await shot('dojo-office');
    console.log('on to', await G(() => window.__game.phase));
  }
} else {
  await page.goto(`${base}?world=void`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__game?.phase === 'void' && window.__game.sentinels, { timeout: 90000 });
  await sleep(1000);
  // stand the player on slab 2 (floors[0] is the arrival disc): the sentinels come
  await G(() => { const g = window.__game, w = g.world; const f = w.floors[2]; g.player.pos.set((f.min.x + f.max.x) / 2, f.y + 0.01, (f.min.y + f.max.y) / 2); g.player.vel.set(0, 0, 0); });
  await sleep(500);
  console.log('landed', await G(() => window.__game.world.landed), 'active', await G(() => window.__game.sentinels.active));
  await sleep(4500); await shot('void-sentinels');
  await page.waitForFunction(() => window.__game.sentinels.list.some((s) => s.state === 'strike'), { timeout: 20000, polling: 16 });
  await sleep(200); await shot('void-strike');
  await sleep(120); await shot('void-hit');
  // to the last slab, facing the door from its middle
  await sleep(1500);
  await G(() => { const g = window.__game, w = g.world, f = w.floors[w.floors.length - 1], d = w.door;
    const cx = (f.min.x + f.max.x) / 2, cz = (f.min.y + f.max.y) / 2;
    const ux = cx - d.x, uz = cz - d.z, n = Math.hypot(ux, uz); g.player.pos.set(d.x + ux / n * 4.6, f.y + 0.01, d.z + uz / n * 4.6); g.player.vel.set(0, 0, 0); g.player.yaw = Math.atan2(ux / n, uz / n); g.player.pitch = 0; });
  await sleep(700); await shot('void-door');
  console.log('door dist', await G(() => { const g = window.__game; return Math.hypot(g.player.pos.x - g.world.door.x, g.player.pos.z - g.world.door.z).toFixed(2); }));
  await G(() => { window.__game.player.press('KeyW', true); });
  await page.waitForFunction(() => window.__game.sentinels.killing, { timeout: 10000 });
  await G(() => { window.__game.player.press('KeyW', false); });
  await sleep(450); await shot('void-kill');
  await page.waitForFunction(() => window.__game.phase === 'dojo', { timeout: 40000 });
  console.log('hits', await G(() => window.__game.sentinels.hits), 'phase', await G(() => window.__game.phase));
  await sleep(800); await shot('void-to-dojo');
}
await browser.close();
