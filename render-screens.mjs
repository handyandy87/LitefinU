// Renders each LitefinU screen the way the console draws it and measures every card against the
// visible rectangle.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node render-screens.mjs <out dir> [dist dir]
//
// The page is laid out in a 1280x720 viewport and the UI scale is the zoom the overrides put on the
// page container, so this is the buffer the TV shows. The GamePad shows that whole buffer fitted to
// 854x480 with no crop, so its visible rectangle is the full 1280x720 and the GamePad image is the
// same picture at 854/1280. Each screen is saved as tv-<scale>-<screen>.png, pad-<scale>-<screen>.png
// (rendered at 854/1280 device pixels) and over-<scale>-<screen>.png, the TV picture with the visible
// rectangle in green and every card past it, or past a clipping box, in red. report.txt lists the
// numbers. Exits 1 when a card runs past the visible rectangle.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, setPublicUsers } from './overrides/test/mock-jellyfin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.argv[2] || path.join(here, 'render-out'));
const dist = path.resolve(process.argv[3] || path.join(here, 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');
fs.mkdirSync(out, { recursive: true });

const PAGE_W = 1280;
const PAD_W = 854;
const PAGE_H = 720;
const CARDS = [
    '.login-section:not([hidden])',
    '.login-section .text-input',
    '.login-section .btn',
    '.server-item',
    '.discovered-servers-section',
    '#refresh-discovery',
    '.user-item',
    '.setting-item',
    '.settings-content',
    '.details-actions .btn',
    '.details-title',
    '.library-grid .media-card',
    '.search-input-wrapper',
    '.settings-modal',
    '.modal-option-btn',
    '.more-menu',
    '.actionsheet-content'
];

const freePort = () =>
    new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
    });
const mock = await startMock(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
const port = await freePort();
const serve = spawn('python3', [path.join(here, 'overrides', 'serve.py'), '--dist', dist, '--port', String(port), '--host', '127.0.0.1'], { stdio: 'ignore' });
const pageUrl = 'http://127.0.0.1:' + port + '/';
for (let i = 0; i < 50; i++) {
    const up = await new Promise((resolve) => {
        const req = http.get(pageUrl, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
        });
        req.on('error', () => resolve(false));
        req.setTimeout(2000, () => req.destroy());
    });
    if (up) {
        break;
    }
    await new Promise((r) => setTimeout(r, 200));
}

const browser = await webkit.launch();
const sleep = (page, ms) => page.waitForTimeout(ms);
const press = async (page, k, n = 1) => {
    for (let i = 0; i < n; i++) {
        await page.keyboard.press(k);
        await sleep(page, 300);
    }
};
const go = async (page, hash, wait = 2500) => {
    await page.evaluate((h) => {
        location.hash = h;
    }, hash);
    await sleep(page, wait);
};

// Every card on the screen against the visible rectangle and the nearest box that clips it.
const measure = (page) =>
    page.evaluate(
        ({ cards, w }) => {
            const clipper = (e) => {
                for (let a = e.parentElement; a && a !== document.documentElement; a = a.parentElement) {
                    const o = getComputedStyle(a).overflowX;
                    if (o === 'hidden' || o === 'auto' || o === 'scroll' || o === 'clip') {
                        return a;
                    }
                }
                return null;
            };
            const seen = [];
            for (const sel of cards) {
                for (const e of document.querySelectorAll(sel)) {
                    const r = e.getBoundingClientRect();
                    const cs = getComputedStyle(e);
                    if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || cs.display === 'none') {
                        continue;
                    }
                    const c = clipper(e);
                    const cr = c ? c.getBoundingClientRect() : null;
                    seen.push({
                        sel,
                        left: Math.round(r.left),
                        right: Math.round(r.right),
                        top: Math.round(r.top),
                        bottom: Math.round(r.bottom),
                        clipped: cr ? Math.round(r.right - cr.right) : 0
                    });
                }
            }
            return { scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, seen, w };
        },
        { cards: CARDS, w: PAGE_W }
    );

// The TV picture with the visible rectangle drawn in green and each card past it in red.
const annotate = (page, seen) =>
    page.evaluate(
        ({ seen, w, h }) => {
            const box = (l, t, r, b, color, dash) => {
                const d = document.createElement('div');
                d.className = 'render-overlay';
                d.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;box-sizing:border-box;border:3px ' + (dash ? 'dashed ' : 'solid ') + color + ';left:' + l + 'px;top:' + t + 'px;width:' + (r - l) + 'px;height:' + (b - t) + 'px';
                document.body.appendChild(d);
            };
            box(0, 0, w, h, '#0c0', true);
            for (const c of seen) {
                if (c.right > w || c.left < 0 || c.clipped > 1) {
                    box(c.left, c.top, c.right, c.bottom, '#f00', false);
                }
            }
        },
        { seen, w: PAGE_W, h: PAGE_H }
    );

// What the engine gives the page when discovery is on: one server answers each scan.
const FAKE_DISCOVERY = () => {
    window.wiiu = {
        has: (name) => name === 'discovery',
        discovery: {
            version: 1,
            running: false,
            onevent: null,
            nextStartSeconds: -1,
            start() {
                setTimeout(() => {
                    window.wiiu.discovery.onevent('answer', {
                        address: '192.168.1.20',
                        port: 7359,
                        data: JSON.stringify({ Address: 'http://192.168.1.20:8096', Id: 'aaaa1111', Name: 'Living Room Jellyfin', EndpointAddress: null })
                    });
                }, 100);
                return true;
            },
            stop() {}
        }
    };
};

// Titles with descenders, set on the details title and the hero title after the page draws.
const TITLE = 'Edge of Tomorrow: Gypsy Jumping (2014)';
const descend = (page) =>
    page.evaluate((t) => {
        document.querySelectorAll('.details-title, .hero-item-title').forEach((e) => {
            e.textContent = t;
        });
    }, TITLE);

const report = [];
let overflow = 0;
async function shoot(scale, name, page) {
    const m = await measure(page);
    const bad = m.seen.filter((c) => c.right > PAGE_W || c.left < 0 || c.clipped > 1);
    const widest = m.seen.reduce((a, c) => Math.max(a, c.right), 0);
    const fit = await page.evaluate(() => window.innerWidth + 'x' + window.innerHeight + ' dpr=' + devicePixelRatio);
    report.push(
        'scale ' + scale + ' ' + name + ': ' + m.seen.length + ' cards, widest right=' + widest + ' of ' + PAGE_W + ', scroll=' + m.scrollW + '/' + m.bodyScrollW + ', window ' + fit + (bad.length ? ', PAST: ' + bad.map((c) => c.sel + ' ' + c.left + '..' + c.right + ' clip=' + c.clipped).join('; ') : '')
    );
    overflow += bad.length + (m.scrollW > PAGE_W || m.bodyScrollW > PAGE_W ? 1 : 0);
    await page.screenshot({ path: path.join(out, 'tv-' + scale + '-' + name + '.png') });
    await annotate(page, m.seen);
    await page.screenshot({ path: path.join(out, 'over-' + scale + '-' + name + '.png') });
    await page.evaluate(() => document.querySelectorAll('.render-overlay').forEach((e) => e.remove()));
}

// The GamePad picture: the same page buffer at 854/1280, which is the whole picture and nothing cut.
async function shootPad(scale, name, page) {
    await page.screenshot({ path: path.join(out, 'pad-' + scale + '-' + name + '.png') });
}

for (const scale of ['1', '1.25']) {
    setPublicUsers(5);
    const ctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror: ' + e.message.slice(0, 160)));
    page.on('console', (m) => {
        if (/wiiu-fit/.test(m.text())) {
            report.push('log: ' + m.text());
        }
    });
    await page.goto(pageUrl + '?scale=' + scale);
    await sleep(page, 2500);
    await shoot(scale, 'server', page);
    await press(page, 'Enter');
    await page.keyboard.type(mockUrl);
    await press(page, 'Enter');
    await sleep(page, 2000);
    await shoot(scale, 'profiles', page);
    await press(page, 'Enter');
    await sleep(page, 800);
    await shoot(scale, 'signin', page);
    setPublicUsers(1);
    await page.keyboard.type('viewer');
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type('viewer');
    await press(page, 'Enter');
    await sleep(page, 3500);
    await shoot(scale, 'home', page);
    await go(page, '#/library/b0000000000000000000000000000001');
    await shoot(scale, 'library', page);
    await descend(page);
    await shoot(scale, 'home-title', page);
    await go(page, '#/details/c0000000000000000000000000000001');
    await descend(page);
    await shoot(scale, 'details', page);
    const more = await page.evaluate(() => {
        const b = document.querySelector('.more-btn');
        if (b) {
            b.click();
        }
        return !!b;
    });
    if (more) {
        await sleep(page, 800);
        await shoot(scale, 'more', page);
        await press(page, 'Escape');
    }
    await go(page, '#/settings', 2000);
    await shoot(scale, 'settings', page);
    await ctx.close();

    const nctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H } });
    await nctx.addInitScript(FAKE_DISCOVERY);
    const np = await nctx.newPage();
    await np.goto(pageUrl + '?scale=' + scale);
    await sleep(np, 2500);
    await shoot(scale, 'nearby', np);
    await nctx.close();

    // The pad pictures: the same pages, drawn at 854/1280 device pixels.
    const pctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H }, deviceScaleFactor: PAD_W / PAGE_W });
    const pp = await pctx.newPage();
    setPublicUsers(5);
    await pp.goto(pageUrl + '?scale=' + scale);
    await sleep(pp, 2500);
    await shootPad(scale, 'server', pp);
    await press(pp, 'Enter');
    await pp.keyboard.type(mockUrl);
    await press(pp, 'Enter');
    await sleep(pp, 2000);
    await shootPad(scale, 'profiles', pp);
    await press(pp, 'Enter');
    await sleep(pp, 800);
    await shootPad(scale, 'signin', pp);
    setPublicUsers(1);
    await pp.keyboard.type('viewer');
    await press(pp, 'ArrowDown');
    await press(pp, 'Enter');
    await pp.keyboard.type('viewer');
    await press(pp, 'Enter');
    await sleep(pp, 3500);
    await shootPad(scale, 'home', pp);
    await go(pp, '#/library/b0000000000000000000000000000001');
    await shootPad(scale, 'library', pp);
    await go(pp, '#/details/c0000000000000000000000000000001');
    await shootPad(scale, 'details', pp);
    await go(pp, '#/settings', 2000);
    await shootPad(scale, 'settings', pp);
    await pctx.close();
    const npctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H }, deviceScaleFactor: PAD_W / PAGE_W });
    await npctx.addInitScript(FAKE_DISCOVERY);
    const npp = await npctx.newPage();
    await npp.goto(pageUrl + '?scale=' + scale);
    await sleep(npp, 2500);
    await shootPad(scale, 'nearby', npp);
    await npctx.close();
}

fs.writeFileSync(path.join(out, 'report.txt'), report.join('\n') + '\n');
console.log(report.join('\n'));
await browser.close();
serve.kill();
mock.close();
process.exit(overflow ? 1 : 0);
