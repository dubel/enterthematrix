// End-to-end check of the cold open: wake the tube, a wrong password, the right one (from .secrets/HASLO.txt),
// the script, any key, the white room. Screenshots land in .shots/flow-*.png. Expects `npm run dev` on :5173, or BASE=<url>.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const pw = fs.readFileSync('.secrets/HASLO.txt', 'utf8').trim();
const exe = ['/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find((p) => fs.existsSync(p));
const b = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage();
await p.setViewport({ width: 1280, height: 720 });
p.on('pageerror', (e) => console.log('[pageerror]', e.message));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = (n) => p.screenshot({ path: `.shots/flow-${n}.png` });
const phase = () => p.evaluate(() => window.__game?.phase);
await p.goto(process.env.BASE ?? 'http://localhost:5173/');
await p.waitForFunction(() => window.__game, { timeout: 60000 });
await p.keyboard.press('KeyX'); await wait(1500);
await p.keyboard.type('zle-haslo', { delay: 60 }); await p.keyboard.press('Enter'); await wait(800);
await shot('denied');
await wait(3500);
// puppeteer's keyboard has no keys for Polish letters (ł, ó): send the keydowns the page listens to directly
for (const ch of pw) { await p.evaluate((k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k })), ch); await wait(50); }
await shot('typing'); await p.keyboard.press('Enter');
await p.waitForFunction(() => window.__game.intro.waiting, { timeout: 90000, polling: 500 });
await shot('prompt');
console.log('stored password:', await p.evaluate(() => localStorage.getItem('enterthematrix.haslo') ? 'yes' : 'no'));
await p.keyboard.press('KeyQ'); await wait(3000);
console.log('phase after key:', await phase());
await shot('room');
// a second visit is let in without asking
await p.reload(); await p.waitForFunction(() => window.__game, { timeout: 60000 });
await p.keyboard.press('KeyX'); await wait(6000);
await shot('revisit');
await b.close();
