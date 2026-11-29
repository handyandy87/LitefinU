// The pressed state on the console's own page: a finger down on a button, tab, card or sidebar row puts .pressed on it
// and a release, a finger that leaves, a scroll or a cancelled touch takes it off. Synthetic touch and mouse events, with
// elements shaped like Litefin's added to the page. A page error fails.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node pressed.test.mjs [dist dir]
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

setTimeout(() => {
    console.log('FAIL the pressed test took more than 3 minutes');
    process.exit(1);
}, 180000).unref();

const failures = [];
let checks = 0;
function check(name, ok, detail) {
    checks++;
    if (!ok) {
        failures.push(name + (detail === undefined ? '' : ': ' + detail));
        console.log('FAIL ' + name + (detail === undefined ? '' : ': ' + detail));
    }
}

const freePort = () =>
    new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
    });

const pagePort = await freePort();
const serve = spawn('python3', [path.join(here, '..', 'serve.py'), '--dist', dist, '--port', String(pagePort), '--host', '127.0.0.1'], { stdio: 'ignore' });
const pageUrl = 'http://127.0.0.1:' + pagePort + '/';
for (let i = 0; i < 50; i++) {
    try {
        const res = await fetch(pageUrl);
        await res.arrayBuffer();
        if (res.ok) {
            break;
        }
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 200));
}

const browser = await webkit.launch();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Elements shaped like Litefin's: a button, a person tab, a profile card, a sidebar row.
const GROUPS = {
    button: ['<button class="btn btn-secondary focusable" id="p-button">Play</button>', '#p-button'],
    tab: ['<button class="person-tab-btn focusable" id="p-tab">Cast</button>', '#p-tab'],
    card: ['<div class="profiles-card focusable" id="p-card" style="width:120px;height:160px">Card</div>', '#p-card'],
    row: ['<div class="sidebar-item" id="p-row" style="width:200px;height:50px">Movies</div>', '#p-row']
};
const touch = (page, type, sel, at) => page.evaluate(([type, sel, at]) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    const x = at ? at[0] : r.left + r.width / 2, y = at ? at[1] : r.top + r.height / 2;
    const e = new Event(type, { bubbles: true, cancelable: true });
    e.touches = type === 'touchend' || type === 'touchcancel' ? [] : [{ clientX: x, clientY: y, target: el }];
    el.dispatchEvent(e);
}, [type, sel, at]);
const mouse = (page, type, sel, buttons) => page.evaluate(([type, sel, buttons]) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
}, [type, sel, buttons]);
const cls = (page, sel) => page.evaluate((s) => document.querySelector(s).className, sel);
const has = async (page, sel, c) => (await cls(page, sel)).split(/\s+/).includes(c);
try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check, ''));
    await page.goto(pageUrl);
    await page.waitForTimeout(2500);
    check('the overrides loaded Pressed', await page.evaluate(() => !!window.Pressed));
    await page.evaluate((html) => {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:20px;top:20px;z-index:99999;display:flex;gap:16px;background:#111;padding:16px';
        box.innerHTML = html;
        document.body.appendChild(box);
    }, Object.values(GROUPS).map((g) => g[0]).join(''));
    for (const [group, [, sel]] of Object.entries(GROUPS)) {
        if (process.env.RENDER_DIR)
            await page.screenshot({ path: path.join(process.env.RENDER_DIR, `litefinu-${group}-resting.png`), clip: { x: 0, y: 0, width: 640, height: 260 } });
        await touch(page, 'touchstart', sel);
        check(group + ': touchstart presses it', await has(page, sel, 'pressed'));
        await sleep(100);
        const look = await page.evaluate((s) => { const c = getComputedStyle(document.querySelector(s)); return [c.transform, +c.opacity, c.transitionDuration]; }, sel);
        check(group + ': scale 0.97 and darker, 60 ms in', /0\.97/.test(look[0]) && look[1] < 0.8 && /^0\.06s/.test(look[2]), look.join(' '));
        if (process.env.RENDER_DIR)
            await page.screenshot({ path: path.join(process.env.RENDER_DIR, `litefinu-${group}-pressed.png`), clip: { x: 0, y: 0, width: 640, height: 260 } });
        await touch(page, 'touchend', sel);
        check(group + ': touchend releases it', !(await has(page, sel, 'pressed')) && (await has(page, sel, 'press-out')));
        const out = await page.evaluate((s) => getComputedStyle(document.querySelector(s)).transitionDuration, sel);
        check(group + ': 120 ms back', /^0\.12s/.test(out), out);
        await sleep(200);
        check(group + ': nothing left on it after', (await cls(page, sel)).indexOf('press') < 0);
        await touch(page, 'touchstart', sel);
        await touch(page, 'touchcancel', sel);
        check(group + ': touchcancel releases it', !(await has(page, sel, 'pressed')));
        await sleep(200);
        await touch(page, 'touchstart', sel);
        await touch(page, 'touchmove', sel, [600, 600]);
        check(group + ': a finger that leaves releases it', !(await has(page, sel, 'pressed')));
        await sleep(700);
        await mouse(page, 'mousedown', sel, 1);
        check(group + ": the engine's mousedown presses it", await has(page, sel, 'pressed'));
        await mouse(page, 'mousemove', sel, 1);
        check(group + ': a move on it keeps it', await has(page, sel, 'pressed'));
        await page.evaluate(() => document.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 })));
        check(group + ': a scroll releases it', !(await has(page, sel, 'pressed')));
        await sleep(200);
        await mouse(page, 'mousedown', sel, 1);
        await mouse(page, 'mouseup', sel, 0);
        check(group + ': mouseup releases it', !(await has(page, sel, 'pressed')));
        await sleep(200);
    }
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'p-input'; i.className = 'focusable'; document.body.appendChild(i); });
    await touch(page, 'touchstart', '#p-input');
    check('a text field does not press', !(await has(page, '#p-input', 'pressed')));
    await ctx.close();
} catch (e) {
    failures.push('threw: ' + (e && e.stack ? e.stack : e));
    console.log('FAIL threw: ' + (e && e.stack ? e.stack : e));
}
await browser.close();
serve.kill();
reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
