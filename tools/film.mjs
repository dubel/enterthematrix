// A take of the whole run from the white room to the end of the bout with Morpheus, played by an autopilot:
// a look at the TV, the sprint that tears the room open, the crossing, hops down the slabs until the sentinels
// take the player down, then the bow, the line and the fight (guard while his strike is coming, punches between).
//
//   node tools/film.mjs                 headless dry run (prints the phases)
//   WORLD=office ...                    the office floor alone: the phone, then a crouch along the walls to the window
//   WORLD=metro ...                     the metro alone: the express, the takeover, the fight (the agent driven to the
//                                       edge), the train, the phone
//   RECORD=out.mp4 node tools/film.mjs  a Chrome window in kiosk mode on the desktop, recorded with sound
//                                       (gpu-screen-recorder: monitor MONITOR, default eDP-1; desktop audio)
// The password comes from .secrets/HASLO.txt.
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const base = process.env.BASE ?? 'http://localhost:5173/';
const rec = process.env.RECORD;
const only = ['office', 'metro'].includes(process.env.WORLD) ? process.env.WORLD : 'room';
const pw = fs.readFileSync('.secrets/HASLO.txt', 'utf8').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// a fresh profile with Chrome's translate offer off (the page is Polish; the bubble would sit in the shot)
const profile = fs.mkdtempSync('/tmp/film-chrome-');
fs.mkdirSync(`${profile}/Default`);
fs.writeFileSync(`${profile}/Default/Preferences`, JSON.stringify({ translate: { enabled: false }, translate_blocked_languages: ['pl'] }));
const browser = await puppeteer.launch({
  userDataDir: profile,
  executablePath: '/usr/bin/google-chrome-stable',
  headless: !rec,
  defaultViewport: rec ? null : { width: 1280, height: 720 },
  ignoreDefaultArgs: rec ? ['--enable-automation'] : [],
  args: ['--autoplay-policy=no-user-gesture-required', ...(rec ? ['--kiosk', '--ozone-platform=wayland', '--disable-infobars', '--disable-features=Translate,TranslateUI', '--lang=pl'] :
    ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=vulkan', '--enable-features=Vulkan', '--enable-unsafe-swiftshader'])],
});
const page = (await browser.pages())[0] ?? await browser.newPage();
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
await page.evaluateOnNewDocument((p) => localStorage.setItem('enterthematrix.haslo', p), pw);
await page.goto(`${base}?world=${only}`, { waitUntil: 'load' });
await page.waitForFunction((w) => window.__game?.phase === w && window.__game.sentinels, { timeout: 120000 }, only);
await page.addStyleTag({ content: '#hint{display:none!important} *{cursor:none!important}' });

let recorder;
if (rec) {
  recorder = spawn('gpu-screen-recorder', ['-w', process.env.MONITOR ?? 'eDP-1', '-s', '1920x1280', '-k', 'h264', '-f', '60', '-fm', 'cfr',
    '-a', 'default_output', '-ac', 'aac', '-o', rec], { stdio: ['ignore', 'ignore', 'inherit'] });
  await sleep(1500);
}

// the autopilot runs in the page, every frame
await page.evaluate(() => {
  const g = window.__game, P = g.player;
  const t0 = performance.now();
  let lastPunch = 0, roomTurn = 0;
  const lerpYaw = (to, k) => { let d = to - P.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); P.yaw += d * k; };
  function step() {
    const now = performance.now(), t = (now - t0) / 1000;
    g.audio.resume();
    if (g.phase === 'room') {
      // look at the TV a while, turn away from it, then run
      if (t > 3.5) { roomTurn = Math.min(1, roomTurn + 1 / 90); lerpYaw(Math.PI * 0.92, 0.04); P.pitch *= 0.95; }
      else { P.yaw = Math.sin(t * 0.6) * 0.15; P.pitch = -0.04; }
      if (t > 5.2) { P.press('ShiftLeft', true); P.press('KeyW', true); }
    } else if (g.phase === 'crossing') {
      P.press('ShiftLeft', false); P.press('KeyW', false);
    } else if (g.phase === 'void' || g.phase === 'fall') {
      const w = g.world, slabs = w.slabs, cur = w.landed;
      if (cur !== step.cur) { step.cur = cur; step.arrived = performance.now(); } // a breath on every slab
      const next = slabs.find((s) => s.index === cur + 1);
      const here = cur < 0 ? null : slabs.find((s) => s.index === cur);
      const door = !next && cur === slabs[slabs.length - 1].index;
      if (door && g.phase === 'void' && !g.sentinels.killing) {
        // the last slab: straight for the door of light
        const d = w.door;
        lerpYaw(Math.atan2(-(d.x - P.pos.x), -(d.z - P.pos.z)), 0.08);
        P.pitch += (0 - P.pitch) * 0.05;
        P.press('KeyW', now - (step.arrived ?? 0) > 1200); P.press('ShiftLeft', false);
      } else if (next && g.phase === 'void' && g.debugSnapshot().phase === 'void') {
        const f = next.floor, cx = (f.min.x + f.max.x) / 2, cz = (f.min.y + f.max.y) / 2;
        const dx = cx - P.pos.x, dz = cz - P.pos.z, dist = Math.hypot(dx, dz);
        lerpYaw(Math.atan2(-dx, -dz), 0.08);
        P.pitch += (-0.25 - P.pitch) * 0.05;
        const settled = now - (step.arrived ?? 0) > (cur < 0 ? 2600 : 1700);
        P.press('KeyW', settled); P.press('ShiftLeft', settled);
        // leave the slab at its edge, on a ballistic arc that ends on the next one's centre
        const h = here ? here.floor : { min: { x: -4.6, y: -4.6 }, max: { x: 4.6, y: 4.6 } };
        const ax = P.pos.x + dx / dist * 0.7, az = P.pos.z + dz / dist * 0.7;
        const leaving = ax < h.min.x || ax > h.max.x || az < h.min.y || az > h.max.y;
        if (settled && P.grounded && leaving) {
          const T = Math.max(0.55, dist / 6.4), dy = f.y - P.pos.y;
          P.vel.set(dx / T, (dy + 11 * T * T) / T, dz / T);
          P.grounded = false;
        }
      } else { P.press('KeyW', false); P.press('ShiftLeft', false); }
    } else if (g.office && g.phase === 'office') {
      // the phone, then crouched along the west wall and the north windows to the open one; at two corners it
      // waits behind a cubicle until the agent of that aisle has his back to it
      const A = g.office.agentList, away = (a, zMax) => a.state === 'walk' && a.forward.x > 0.5 && (zMax === undefined || a.root.position.z < zMax);
      const W = [[-9.6, 14.3], [-10.6, 8], [-8.3, 2.6, () => away(A[1]) && A[1].root.position.x > 3], [-10.6, -3], [-10.6, -11.6],
        [-7, -11.6, () => away(A[0]) && A[0].root.position.x > 0], [-0.3, -11.4, () => away(A[2], -12)], [9.8, -13.4], [9.8, -15.8]];
      if (step.oi === undefined) step.oi = 0;
      const [wx, wz, gate] = W[step.oi], dx = wx - P.pos.x, dz = wz - P.pos.z;
      const close = Math.hypot(dx, dz) < (step.oi === 0 ? 0.45 : 0.35);
      if (!close) lerpYaw(Math.atan2(-dx, -dz), 0.07);
      P.pitch += ((step.oi === 0 ? -0.4 : -0.03) - P.pitch) * 0.05;
      P.press('KeyC', step.oi > 0);
      if (step.oi === 0 && close) { P.press('KeyW', false); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); step.oi = 1; step.wait = now; }
      else P.press('KeyW', !close && (step.oi === 0 || now - (step.wait ?? 0) > 2500));
      if (close && step.oi > 0 && step.oi < W.length - 1 && (!gate || gate())) step.oi++;
    } else if (g.metro && g.phase === 'metro') {
      const m = g.metro, b = m.bout, a = m.agent.position, look = (x, y, z, k = 0.08) => {
        lerpYaw(Math.atan2(-(x - P.pos.x), -(z - P.pos.z)), k);
        P.pitch += (Math.atan2(y - (P.pos.y + 1.6), Math.hypot(x - P.pos.x, z - P.pos.z)) - P.pitch) * 0.06;
      };
      P.press('ShiftLeft', false);
      if (m.state === 'arrive') {
        // the express first, then along the platform toward the man at the edge
        const t = m.train;
        if (t.running && t.x + 72 > -40) { P.press('KeyW', false); look(Math.max(t.nearest(P.pos.x), P.pos.x - 6), 1.2, -2.3, 0.05); }
        else { P.press('KeyW', true); look(P.pos.x + 10, 1.4, 2.0 + (P.pos.x > -18 ? 0 : 0.4), 0.04); }
      } else if (m.state === 'take') { P.press('KeyW', Math.hypot(a.x - P.pos.x, a.z - P.pos.z) > 2.6); look(a.x, 1.25, a.z, 0.08); } // close in: the takeover is the shot
      else if (m.state === 'fight' || m.state === 'rise') {
        // on the wall side of him, a little too close, so that he gives ground toward the edge
        P.press('KeyW', false);
        const tx = a.x, tz = a.z + 0.95, k = Math.min(1, 1.6 / 60);
        if (m.state === 'fight') { P.pos.x += (tx - P.pos.x) * k; P.pos.z += (Math.min(tz, 4.3) - P.pos.z) * k; }
        look(a.x, 1.35, a.z, 0.12);
        const coming = b.act.attack && !b.act.landed;
        b.blocking = !!coming && Math.random() < 0.93;
        if (m.state === 'fight' && !coming && now - lastPunch > 420 + Math.random() * 300) { lastPunch = now; b.throw(Math.random() < 0.55 ? (Math.random() < 0.5 ? 'JabL' : 'JabR') : (Math.random() < 0.5 ? 'HookL' : 'HookR')); }
      } else if (m.state === 'fall' || m.state === 'train') {
        b.blocking = false; P.press('KeyW', false);
        if (m.state === 'fall' && m.stateT > 2.6) look(m.train.x, 0.8, -2.3, 0.04); else look(a.x, a.y + 0.9, a.z, 0.06);
      } else if (m.state === 'free') {
        // to the phone
        const tx = 28.3, tz = 3.6, d = Math.hypot(tx - P.pos.x, tz - P.pos.z);
        if (d > 0.4) { P.press('KeyW', m.stateT > 1.5); look(tx, 1.5, tz, 0.05); }
        else { P.press('KeyW', false); look(28.4, 1.35, 5, 0.06); if (!step.answered) { step.answered = now; } else if (now - step.answered > 1500) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE' })); }
      }
    } else if (g.phase === 'metroDown' || g.phase === 'metroOut') { P.press('KeyW', false); if (g.metro) g.metro.bout.blocking = false;
    } else if (g.phase === 'caught') { P.press('KeyW', false); step.oi = 0;
    } else if (g.dojo && (g.phase === 'dojo' || g.phase === 'end')) {
      P.press('KeyW', false); P.press('ShiftLeft', false);
      const d = g.dojo, m = d.morpheus.position;
      if (d.state !== 'lost') { lerpYaw(Math.atan2(-(m.x - P.pos.x), -(m.z - P.pos.z)), 0.1); P.pitch += (-0.05 - P.pitch) * 0.08; }
      if (d.state === 'fight') {
        const coming = d.act.attack && !d.act.landed;
        d.blocking = !!coming && Math.random() < 0.97;
        if (!coming && now - lastPunch > 420 + Math.random() * 300) { lastPunch = now; d.throw(Math.random() < 0.6 ? (Math.random() < 0.5 ? 'JabL' : 'JabR') : (Math.random() < 0.5 ? 'HookL' : 'HookR')); }
      } else d.blocking = false;
    }
    requestAnimationFrame(step);
  }
  // a new arrival in the void waits a moment before running
  let lastPhase = '';
  setInterval(() => { if (g.phase !== lastPhase) { lastPhase = g.phase; if (g.phase === 'void') step.arrived = performance.now(); } }, 50);
  requestAnimationFrame(step);
});

const t0 = Date.now();
let last = '';
for (;;) {
  const s = await page.evaluate(() => { const g = window.__game; return { phase: g.phase, metro: g.metro ? [g.metro.state, Math.round(g.metro.bout.playerHp), Math.round(g.metro.bout.foeHp), g.metro.agent.position.z.toFixed(1)].join(' ') : undefined, alert: g.office ? +g.office.alert.toFixed(1) : undefined, dbg: g.office ? [g.player.pos.x.toFixed(1), g.player.pos.z.toFixed(1), ...g.office.agentList.map((a) => a.state[0] + a.root.position.x.toFixed(0) + ',' + a.root.position.z.toFixed(0))].join(' ') : undefined, landed: g.world?.landed, hits: g.sentinels?.hits, st: g.dojo?.state, you: g.dojo?.playerHp, mor: g.dojo?.morpheusHp }; });
  const line = JSON.stringify(s);
  if (line !== last) { console.log(((Date.now() - t0) / 1000).toFixed(1), line); last = line; }
  if (only === 'room' && (s.st === 'won' || s.st === 'lost')) { await sleep(4500); break; }
  if (only === 'office' && s.phase === 'out') { await sleep(4000); break; }
  if (s.phase === 'metroOut') { await sleep(6500); break; }
  if (Date.now() - t0 > 240000) { console.log('timeout'); break; }
  await sleep(250);
}
if (recorder) { recorder.kill('SIGINT'); await new Promise((r) => recorder.on('exit', r)); console.log('recorded', rec); }
await browser.close();
fs.rmSync(profile, { recursive: true, force: true });
