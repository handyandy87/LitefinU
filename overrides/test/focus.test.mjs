// The filled focus look on the console's own page: the focused control is a filled shape in the
// theme's accent, with readable text, and nothing is drawn outside its box. Litefin's built page with
// the overrides, the mock Jellyfin server and a headless WebKit, at the TV's 1280x720 and at the GamePad's
// 854 px wide picture of the same buffer. A page error fails.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node focus.test.mjs [dist dir]
//
// RENDER_DIR=<dir> RENDER_TAG=<before|after> also saves a picture of every focus state it reaches, as
// <dir>/<screen>-<tv|gamepad>-<tag>.png.
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, setPublicInfoMode } from './mock-jellyfin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

setTimeout(() => {
    console.log('FAIL the focus test took more than 4 minutes');
    process.exit(1);
}, 240000).unref();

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

setPublicInfoMode('ok');
const mock = await startMock(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
const pagePort = await freePort();
const serve = spawn('python3', [path.join(here, '..', 'serve.py'), '--dist', dist, '--port', String(pagePort), '--host', '127.0.0.1'], { stdio: 'ignore' });
const pageUrl = 'http://127.0.0.1:' + pagePort + '/';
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const renderDir = process.env.RENDER_DIR || '';
const tag = process.env.RENDER_TAG || 'after';

// What a focused control looks like, from computed style: the box, its fill and text, and whatever is
// drawn outside the box.
const look = (page, sel, opts) =>
    page.evaluate(([sel, opts]) => {
        const el = document.querySelector(sel);
        if (!el) {
            return null;
        }
        const c = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const probe = document.createElement('i');
        const roles = {};
        for (const role of ['', 'alt-']) {
            probe.style.cssText = 'position:fixed;left:-9px;top:-9px;width:1px;height:1px;background:var(--wiiu-focus-' + role + 'fill);color:var(--wiiu-focus-' + role + 'ink)';
            document.body.appendChild(probe);
            const p = getComputedStyle(probe);
            roles[role] = [p.backgroundColor, p.color];
        }
        const [fill, ink] = roles[opts.alt ? 'alt-' : ''];
        probe.remove();
        const outer = (c.boxShadow || 'none').split(/,(?![^(]*\))/).filter((s) => s.trim() !== 'none' && !/inset/.test(s));
        return {
            fill,
            ink,
            bg: c.backgroundColor,
            color: c.color,
            outline: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0,
            outer,
            transform: c.transform,
            box: [r.left, r.top, r.right, r.bottom].map(Math.round)
        };
    }, [sel, opts]);

const channel = (s) => s.match(/[\d.]+/g).slice(0, 3).map(Number);
const lum = (rgb) => {
    const f = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
};
const ratio = (a, b) => {
    const [x, y] = [lum(channel(a)), lum(channel(b))].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
};

// One focus state: the look checks and, with RENDER_DIR, the picture.
async function state(page, view, screen, sel, opts = {}) {
    const l = await look(page, sel, opts);
    if (renderDir) {
        await page.screenshot({ path: path.join(renderDir, screen + '-' + view + '-' + tag + '.png') });
    }
    const name = view + ' ' + screen + ': ';
    if (!l) {
        check(name + 'the focused control is there (' + sel + ')', false);
        return;
    }
    // A caption is filled by its card behind it.
    check(name + 'filled with the focus color', opts.onCard ? l.bg === 'rgba(0, 0, 0, 0)' : l.bg === l.fill, l.bg + ' vs ' + l.fill);
    check(name + 'text in the focus ink', l.color === l.ink, l.color + ' vs ' + l.ink);
    check(name + 'text reads at 4.5 or more on the fill', ratio(l.fill, l.ink) >= 4.5, ratio(l.fill, l.ink).toFixed(2));
    check(name + 'no outline', !l.outline);
    check(name + 'no outer shadow', l.outer.length === 0, l.outer.join(' | '));
    check(name + 'does not grow', l.transform === 'none' || /^matrix\(1, 0, 0, 1,/.test(l.transform), l.transform);
    check(name + 'inside the picture', l.box[0] >= 0 && l.box[1] >= 0 && l.box[2] <= 1280 && l.box[3] <= 720, l.box.join(','));
    if (opts.safe) {
        check(name + 'inside the safe area', l.box[0] >= 0 && l.box[2] <= 1280, l.box.join(','));
    }
}

// D-pad keys until the focused thing matches the selector.
async function reach(page, sel, keys) {
    for (let i = 0; i < 14; i++) {
        if (await page.evaluate((s) => !!document.querySelector(s), sel)) {
            return true;
        }
        await page.keyboard.press(keys[i % keys.length]);
        await sleep(300);
    }
    return await page.evaluate((s) => !!document.querySelector(s), sel);
}

async function walk(view, dsf) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl);
    await sleep(2500);

    await page.keyboard.press('ArrowDown');
    await sleep(300);
    await state(page, view, 'server-field', '#server-url.focused');
    await page.keyboard.press('ArrowDown');
    await sleep(300);
    await state(page, view, 'server-button', '.connect-btn.focused', { alt: true });
    await page.keyboard.press('ArrowUp');
    await sleep(300);
    await page.keyboard.press('Enter');
    await page.keyboard.type(mockUrl);
    await page.keyboard.press('Enter');
    await sleep(2000);
    await page.keyboard.press('Enter');
    await page.keyboard.type('viewer');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.keyboard.type('viewer');
    await page.keyboard.press('Enter');
    await sleep(3500);

    await page.evaluate(() => {
        location.hash = '#/library/b0000000000000000000000000000001';
    });
    await sleep(3000);
    if (await reach(page, '.media-card.focused', ['ArrowDown', 'ArrowRight'])) {
        await state(page, view, 'library-card', '.media-card.focused');
        await state(page, view, 'library-caption', '.media-card.focused .card-info', { onCard: true });
    } else {
        check(view + ' library: a card takes the focus', false);
    }

    // Every other kind of control the D-pad lands on across the library page.
    {
        const seen = {};
        for (const k of ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowRight']) {
            await page.keyboard.press(k);
            await sleep(250);
            const c = await page.evaluate(() => {
                const f = document.querySelector('.focused');
                return f ? f.tagName + '.' + f.className.replace(/\s*focused\s*/, '.').trim().replace(/ +/g, '.') : 'none';
            });
            // The sidebar rail keeps the app's own look: its rows grow out of the screen edge when it opens.
            if (!seen[c] && !/sidebar-item/.test(c)) {
                seen[c] = 1;
                await state(page, view, 'library-' + c.toLowerCase().replace(/[^a-z-]+/g, '-'), '.focused', { alt: /\.active\./.test(c) });
            }
        }
    }
    await page.evaluate(() => {
        location.hash = '#/details/c0000000000000000000000000000001';
    });
    await sleep(3000);
    if (await reach(page, '.details-actions .btn.focused', ['ArrowDown', 'ArrowRight'])) {
        await state(page, view, 'movie-button', '.details-actions .btn.focused', { alt: true });
    } else {
        check(view + ' movie: an action button takes the focus', false);
    }
    await ctx.close();
}

// A theme with another accent: the ink is picked again and still reads on the new fill.
async function themes() {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl);
    await sleep(2500);
    await page.keyboard.press('ArrowDown');
    await sleep(300);
    for (const [accent, inkWanted] of [['#ffeb3b', 'rgb(0, 0, 0)'], ['#1a237e', 'rgb(255, 255, 255)'], ['#6b6ede', 'rgb(0, 0, 0)']]) {
        await page.evaluate((a) => document.documentElement.style.setProperty('--jf-accent', a), accent);
        await sleep(500);
        const l = await look(page, '#server-url.focused', {});
        check('theme ' + accent + ': the field is filled with the accent', l && l.bg === l.fill && l.fill !== 'rgba(0, 0, 0, 0)', l && l.bg + ' vs ' + l.fill);
        check('theme ' + accent + ': the text is ' + inkWanted, l && l.color === inkWanted, l && l.color);
        check('theme ' + accent + ': the text reads at 4.5 or more', l && ratio(l.bg, l.color) >= 4.5, l && l.bg + ' ' + l.color);
    }
    await ctx.close();
}

try {
    await themes();
    await walk('tv', 1);
    await walk('gamepad', 854 / 1280);
} catch (e) {
    failures.push('threw: ' + (e && e.stack ? e.stack : e));
    console.log('FAIL threw: ' + (e && e.stack ? e.stack : e));
}
await browser.close();
serve.kill();
reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
