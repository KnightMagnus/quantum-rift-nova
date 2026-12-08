// Browser smoke test: boots the built game, runs through every mode, fails on any page error.
// Usage: npm run build && npx vite preview --port 4173 & node scripts/smoke.mjs
import { chromium } from 'playwright-core';

const url = process.env.SMOKE_URL || 'http://localhost:4173/';
const exe = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && (m.text().startsWith('[qrn]') || m.text().includes('Shader Error'))) errors.push(m.text()); });
const fail = (msg) => { console.error('SMOKE FAIL:', msg, '\n' + errors.join('\n')); process.exit(1); };
const mode = () => page.evaluate(() => window.qrn?.mode?.name);
const wait = (ms) => page.waitForTimeout(ms);

await page.goto(url);
await wait(1500);
await page.click('#t-new');
await wait(8000);
if ((await mode()) !== 'surface') fail('did not start on a planet surface');
const chunks = await page.evaluate(() => window.qrn.mode.world?.loadedCount ?? -1);
console.log('surface ok, meshed chunks:', chunks);

const steps = [
  [{ mode: 'space', from: 'body', body: 0 }, 'space'],
  [{ mode: 'surface', kind: 'station', station: 0, arrival: 'dock' }, 'surface'],
  [{ mode: 'shipyard', station: 0 }, 'shipyard'],
  [{ mode: 'galaxy' }, 'galaxy'],
  [{ mode: 'space', from: 'warp', fromSystem: 0 }, 'space'],
  [{ mode: 'surface', kind: 'body', body: 0, arrival: 'entry', u: 0.25, v: 0.5 }, 'surface'],
];
for (const [args, expect] of steps) {
  await page.evaluate((a) => window.qrn.switchMode(a), args);
  await wait(3500);
  const m = await mode();
  if (m !== expect) fail(`expected ${expect} after ${JSON.stringify(args)}, got ${m}`);
  console.log('ok', JSON.stringify(args));
}
// regression: boarding the ship in a station must leave for space and stay there (no instant re-dock)
await page.evaluate(() => window.qrn.switchMode({ mode: 'surface', kind: 'station', station: 0, arrival: 'dock' }));
await wait(4000);
await page.evaluate(() => { const m = window.qrn.mode; m.player.pos.set(m.shipPos.x + 2, m.shipPos.y, m.shipPos.z); });
await wait(300);
await page.keyboard.down('KeyE');
await wait(120);
await page.keyboard.up('KeyE');
await wait(1500);
const after = await page.evaluate(() => ({ name: window.qrn.mode.name, phase: window.qrn.mode.phase }));
if (after.name !== 'space' || after.phase !== 'fly') fail(`undock: expected space/fly, got ${after.name}/${after.phase}`);
console.log('ok undock');
// station life: kiosks and visiting ships exist, third person toggles
await page.evaluate(() => window.qrn.switchMode({ mode: 'surface', kind: 'station', station: 0, arrival: 'dock' }));
await wait(4000);
const life = await page.evaluate(() => { const l = window.qrn.mode.life; return l ? { kiosks: l.layout.kiosks.length, pads: l.visitors.length } : null; });
if (!life || life.kiosks < 3 || life.pads < 2) fail('station hangar has no kiosks or visitor pads: ' + JSON.stringify(life));
await page.keyboard.press('KeyV');
await wait(600);
if (!(await page.evaluate(() => window.qrn.mode.player.body.root.visible))) fail('third person did not show the suit');
await page.keyboard.press('KeyV');
console.log('ok station life', JSON.stringify(life));
await page.evaluate(() => window.qrn.ctx.openTrade(0));
await wait(500);
if (errors.length) fail('page errors');
console.log('SMOKE PASS');
await browser.close();
