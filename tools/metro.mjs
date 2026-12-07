// Headless check of the metro: ?world=metro. Shots of the platform on arrival, the express going by, the takeover of
// the man at the edge (three moments of it), the fight, a lost round (and the retry); then the agent is knocked down
// away from the edge (he gets up again), then at the edge (onto the tracks, the train), the phone, and the way out.
// usage: [BASE=url] node tools/metro.mjs
// The password comes from .secrets/HASLO.txt (stored as a returning browser would have it).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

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
const state = () => G(() => { const g = window.__game, m = g.metro; return { phase: g.phase, st: m?.state, bout: m?.bout.state, clip: m?.bout.act.clip, you: Math.round(m?.bout.playerHp ?? 0), foe: Math.round(m?.bout.foeHp ?? 0), agent: m ? [m.agent.position.x, m.agent.position.y, m.agent.position.z].map((v) => +v.toFixed(2)) : null, train: m ? +m.train.x.toFixed(1) : null, fps: g.fps }; });
const fail = (msg) => { console.log('FAIL', msg); process.exitCode = 1; };

await page.goto(`${base}?world=metro`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.phase === 'metro', { timeout: 120000 });
await G(() => { const g = window.__game; let n = 0, t0 = performance.now(); (function c() { n++; const t = performance.now(); if (t - t0 > 1000) { g.fps = n; n = 0; t0 = t; } requestAnimationFrame(c); })(); });
await sleep(1500); await shot('metro-arrive');
// the express: wait until it is in the station, look at it
await page.waitForFunction(() => { const t = window.__game.metro.train; return t.x < 10; }, { timeout: 20000 });
await G(() => { const P = window.__game.player; P.yaw = 0.9; P.pitch = -0.1; });
await sleep(300); await shot('metro-express');
await G(() => { const P = window.__game.player; P.yaw = -Math.PI / 2; P.pitch = 0; });
console.log('arrive', await state());

// walk up toward the man: the takeover
await G(() => { const P = window.__game.player; P.pos.set(-3, 0, 2.4); P.yaw = Math.atan2(-(3 - -3), -(0.95 - 2.4)); });
await page.waitForFunction(() => window.__game.metro.state === 'take', { timeout: 5000 });
await G(() => { window.__game.player.pos.set(-1, 0, 2.2); });
for (const [ms, n] of [[1300, 'metro-take1'], [700, 'metro-take2'], [800, 'metro-take3']]) {
  await sleep(ms);
  await G(() => { const g = window.__game, P = g.player, a = g.metro.agent.position; P.yaw = Math.atan2(-(a.x - P.pos.x), -(a.z - P.pos.z)); P.pitch = -0.08; });
  await shot(n);
}
await page.waitForFunction(() => window.__game.metro.state === 'fight', { timeout: 6000 });
console.log('fight', await state());
await sleep(2500);
await G(() => { const g = window.__game, P = g.player, a = g.metro.agent.position; P.yaw = Math.atan2(-(a.x - P.pos.x), -(a.z - P.pos.z)); P.pitch = -0.05; });
await shot('metro-fight');

// the player goes down: dark, and the fight again
await G(() => { const b = window.__game.metro.bout; b.playerHp = 0; b.state = 'lost'; b.stateT = 0; b.onLost(); });
await page.waitForFunction(() => window.__game.phase === 'metroDown', { timeout: 2000 }).catch(() => fail('not down'));
await sleep(900); await shot('metro-lost');
await page.waitForFunction(() => window.__game.phase === 'metro' && window.__game.metro.bout.state === 'fight', { timeout: 6000 }).catch(() => fail('no retry'));
console.log('retry', await state());

// knocked down away from the edge: he gets up
await G(() => { const m = window.__game.metro; m.agent.position.z = 3.6; m.bout.pushedTo.set(0, 0, 1); m.bout.foeHp = 1; });
await G(() => { const m = window.__game.metro, P = window.__game.player, a = m.agent.position; P.pos.set(a.x - 1.1, 0, a.z); P.yaw = Math.PI / 2 * -1; });
// a clean hit by hand (as contact() would score it)
await G(() => { const b = window.__game.metro.bout; b.foeHp = 0; b.state = 'won'; b.stateT = 0; b.play('down', 0.1); b.onWon(); });
await sleep(1200); await shot('metro-down');
await page.waitForFunction(() => window.__game.metro.state === 'fight', { timeout: 6000 }).catch(() => fail('he did not get up'));
console.log('rose', await state());

// at the edge, pushed toward the tracks: over, the train
await G(() => { const m = window.__game.metro, a = m.agent.position; a.set(a.x, 0, 0.8); m.bout.pushedTo.set(0, 0, -1); });
await G(() => { const m = window.__game.metro, P = window.__game.player, a = m.agent.position; P.pos.set(a.x, 0, 2.6); P.yaw = 0; P.pitch = -0.25; });
await G(() => { const b = window.__game.metro.bout; b.foeHp = 0; b.state = 'won'; b.stateT = 0; b.play('down', 0.1); b.onWon(); });
await page.waitForFunction(() => window.__game.metro.state === 'fall', { timeout: 2000 }).catch(() => fail('no fall'));
await sleep(2400);
await G(() => { const m = window.__game.metro, P = window.__game.player, a = m.agent.position; P.yaw = Math.atan2(-(a.x + 6 - P.pos.x), -(a.z - P.pos.z)); P.pitch = -0.3; });
await shot('metro-pit');
await page.waitForFunction(() => window.__game.metro.state === 'train', { timeout: 8000 }).catch(() => fail('the train did not take him'));
await sleep(100); await shot('metro-hit');
console.log('hit', await state());
await page.waitForFunction(() => window.__game.metro.state === 'free', { timeout: 10000 }).catch(() => fail('not free'));

// the phone
await G(() => { const P = window.__game.player; P.pos.set(28.2, 0, 3.4); P.yaw = Math.PI; P.pitch = -0.1; });
await sleep(500); await shot('metro-phone');
await page.keyboard.press('KeyE');
await page.waitForFunction(() => window.__game.phase === 'metroOut', { timeout: 3000 }).catch(() => fail('phone not answered'));
await sleep(2500); await shot('metro-out');
console.log('end', await state());
await browser.close();
