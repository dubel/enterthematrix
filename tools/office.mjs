// Headless check of the office floor (?world=office).
// usage: [BASE=url] node tools/office.mjs
// Shots: the start by the ringing phone, the call, a crouch behind a cubicle, an agent in view; then the player is
// stood in front of an agent (caught, the floor starts over) and finally carried to the service window (out), and on
// into the metro.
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
const state = () => G(() => { const g = window.__game, o = g.office; return { phase: g.phase, alert: +o.alert.toFixed(2), agents: o.agentList.map((a) => `${a.state}@${a.root.position.x.toFixed(1)},${a.root.position.z.toFixed(1)}`) }; });

await page.goto(`${base}?world=office`, { waitUntil: 'load' });
await page.waitForFunction(() => window.__game?.phase === 'office', { timeout: 120000 });
await sleep(2500); await shot('office-start');
console.log(JSON.stringify(await state()));
// to the phone and pick it up
await G(() => { const g = window.__game; g.player.pos.set(-9.6, 0, 14.4); g.player.yaw = 0; g.player.pitch = -0.35; window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); });
await sleep(3500); await shot('office-call');
// look down the floor from the south aisle
await G(() => { const g = window.__game; g.player.pos.set(-3.5, 0, 12.5); g.player.yaw = Math.PI * 0 ; g.player.pitch = 0; });
await sleep(800); await shot('office-floor');
// crouched behind a cubicle, an agent walking past
await G(() => { const g = window.__game; g.player.pos.set(-5.5, 0, 1.2); g.player.press('KeyC', true); });
await sleep(1500); await shot('office-crouch');
console.log('crouched', JSON.stringify(await state()));
await G(() => window.__game.player.press('KeyC', false));
// stand right in front of an agent: seen, chased, caught, back to the start
await G(() => { const g = window.__game, a = g.office.agentList[1]; const f = a.forward; g.player.pos.set(a.root.position.x + f.x * 4, 0, a.root.position.z + f.z * 4); g.player.yaw = Math.atan2(f.x, f.z); });
await sleep(900); await shot('office-agent');
for (let i = 0; i < 20; i++) { const s = await state(); if (s.phase !== 'office') { console.log('->', JSON.stringify(s)); break; } await sleep(300); }
await sleep(300); await shot('office-caught');
await page.waitForFunction(() => window.__game.phase === 'office', { timeout: 10000 });
console.log('restarted', JSON.stringify(await state()), JSON.stringify(await G(() => window.__game.player.pos.toArray())));
// the window
await G(() => { const g = window.__game; g.player.pos.set(9.8, 0, -13.8); g.player.yaw = 0; g.player.press('KeyW', true); });
await sleep(1500);
await G(() => window.__game.player.press('KeyW', false));
await shot('office-out');
console.log('end', JSON.stringify(await state()));
// and down into the metro
await page.waitForFunction(() => window.__game.phase === 'metro', { timeout: 15000 }).then(() => console.log('on to the metro'), () => { console.log('FAIL no metro'); process.exitCode = 1; });
await sleep(2500); await shot('office-metro');
await browser.close();
