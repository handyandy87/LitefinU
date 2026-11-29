// Playback speed: the rate pin and the speed row in Litefin's built page with the overrides, in a
// headless WebKit with stand-ins for the engine: a playbackRate that lowers a rate above its cap and
// says so with a ratechange, and a playhead that follows the rate or doesn't. Also checks that the
// built page has the app's patch for the speed menu's steps and for SyncPlay's setPlaybackRate.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node rate.test.mjs [dist dir]
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

setTimeout(() => {
    console.log('FAIL the rate test took more than 3 minutes');
    process.exit(1);
}, 180000).unref();

const failures = [];
let checks = 0;
function check(name, ok, detail) {
    checks++;
    if (!ok) {
        failures.push(name);
        console.log('FAIL ' + name + (detail === undefined ? '' : ': ' + detail));
    }
}

const port = await new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = s.address().port;
        s.close(() => resolve(p));
    });
});
const serve = spawn('python3', [path.join(here, '..', 'serve.py'), '--dist', dist, '--port', String(port), '--host', '127.0.0.1'], { stdio: 'ignore' });
const url = 'http://127.0.0.1:' + port + '/';
for (let i = 0; i < 50; i++) {
    const up = await new Promise((resolve) => {
        const req = http.get(url, (res) => {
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

// What the engine does with a rate: it plays 0.5 to 2, lowers a rate above cap to cap and reads
// that back with a ratechange. follow=false is a build that plays at 1 and keeps the page's rate.
// rates is what the bridge says as capabilities.playbackRate: 'on', 'off', or 'absent' for a
// bridge older than 1.22 that has no such name.
// The playhead is a fake: it moves at the rate it plays at, or at 1, from when the rate changed.
const bridge = (rates) => {
    const caps = { video: true };
    if (rates !== 'absent') {
        caps.playbackRate = rates === 'on' ? { min: 0.5, max: 2 } : false;
    }
    return `window.wiiu = { capabilities: ${JSON.stringify(caps)}, has: function (n) {
        var v = this.capabilities;
        return String(n).split('.').every(function (p) {
            if (!v || typeof v != 'object' || !Object.prototype.hasOwnProperty.call(v, p)) { return false; }
            v = v[p];
            return true;
        }) && !!v;
    } };`;
};
const standIn = (engine, cap, follow, rates = 'on') => `
(function () {
    var proto = HTMLMediaElement.prototype;
    var rate = 1, head = 0, since = performance.now(), speed = 1;
    function now() { return head + ((performance.now() - since) / 1000) * speed; }
    Object.defineProperty(proto, 'playbackRate', {
        configurable: true,
        get: function () { return rate; },
        set: function (v) {
            head = now();
            since = performance.now();
            rate = ${engine ? 'Math.min(Math.max(v, 0.5), ' + cap + ')' : 'v'};
            speed = ${follow ? 'rate' : '1'};
            var el = this;
            setTimeout(function () { el.dispatchEvent(new Event('ratechange')); }, 0);
        }
    });
    Object.defineProperty(proto, 'currentTime', { configurable: true, get: now, set: function (v) { head = v; since = performance.now(); } });
    Object.defineProperty(proto, 'paused', { configurable: true, get: function () { return false; } });
    Object.defineProperty(proto, 'seeking', { configurable: true, get: function () { return false; } });
    ${engine ? bridge(rates) : ''}
})();`;

const browser = await webkit.launch();
const sleep = (page, ms) => page.waitForTimeout(ms);

async function open(script) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const lines = [];
    page.on('console', (m) => lines.push(m.text()));
    page.on('pageerror', onPageError(check));
    await page.addInitScript(script);
    await page.goto(url);
    await sleep(page, 1500);
    return { ctx, page, lines };
}

// The row as Litefin draws it in the player's settings menu, handed to the overrides' observer.
const drawMenu = () => {
    const menu = document.createElement('div');
    menu.className = 'track-menu';
    menu.innerHTML = ['mediaInfo', 'aspectRatio', 'playbackSpeed', 'quality']
        .map((id, i) => '<button class="track-option" data-id="' + id + '" data-menu-index="' + i + '"></button>')
        .join('');
    document.body.appendChild(menu);
    return new Promise((resolve) =>
        setTimeout(() => {
            const rows = Array.from(menu.querySelectorAll('.track-option'));
            resolve({ ids: rows.map((r) => r.dataset.id), idx: rows.map((r) => r.dataset.menuIndex) });
            menu.remove();
        }, 100)
    );
};

try {
    // Rate support: the row and the rate are there, a step above the cap reads back lower.
    let t = await open(standIn(true, 1.25, true));
    let r = await t.page.evaluate(() => {
        const v = document.body.appendChild(document.createElement('video'));
        const seen = [];
        v.addEventListener('ratechange', () => seen.push(v.playbackRate));
        v.playbackRate = 1.5;
        return new Promise((resolve) => setTimeout(() => resolve({ rate: v.playbackRate, seen }), 200));
    });
    check('rate: a step above the cap reads back the cap', r.rate === 1.25, JSON.stringify(r));
    check('rate: the page hears the ratechange', r.seen.length > 0 && r.seen[0] === 1.25, JSON.stringify(r));
    check('rate: the log says what was asked and what plays', t.lines.some((l) => l === '[wiiu-rate] asked 1.5, plays 1.25'), JSON.stringify(t.lines.filter((l) => /wiiu-rate/.test(l))));
    r = await t.page.evaluate(() => {
        const v = document.body.appendChild(document.createElement('video'));
        v.playbackRate = 0.5;
        const a = v.playbackRate;
        v.playbackRate = 1.1;
        return { a, b: v.playbackRate };
    });
    check('rate: 0.5 and a SyncPlay 1.1 are taken', r.a === 0.5 && r.b === 1.1, JSON.stringify(r));
    let m = await t.page.evaluate(drawMenu);
    check('row: the speed row stays with rate support', m.ids.join() === 'mediaInfo,aspectRatio,playbackSpeed,quality' && m.idx.join() === '0,1,2,3', JSON.stringify(m));
    await sleep(t.page, 3200);
    check('rate: a playhead that follows keeps the rate on', !t.lines.some((l) => /pinned to 1/.test(l)), JSON.stringify(t.lines.filter((l) => /wiiu-rate/.test(l))));
    await t.ctx.close();

    // A bridge older than 1.22 with no playbackRate name: has("video") alone, as before.
    t = await open(standIn(true, 2, true, 'absent'));
    r = await t.page.evaluate(() => {
        const v = document.body.appendChild(document.createElement('video'));
        v.playbackRate = 1.5;
        return v.playbackRate;
    });
    m = await t.page.evaluate(drawMenu);
    check('absent: an older bridge still takes the rate', r === 1.5, r);
    check('absent: the speed row stays', m.ids.join() === 'mediaInfo,aspectRatio,playbackSpeed,quality', JSON.stringify(m));
    await t.ctx.close();

    // has("playbackRate") false: pinned from the start, with no check to wait for.
    t = await open(standIn(true, 2, true, 'off'));
    r = await t.page.evaluate(() => {
        const v = document.body.appendChild(document.createElement('video'));
        v.playbackRate = 2;
        return v.playbackRate;
    });
    m = await t.page.evaluate(drawMenu);
    check('off: playbackRate reads 1 and writes drop', r === 1, r);
    check('off: the speed row goes and the rest renumber', m.ids.join() === 'mediaInfo,aspectRatio,quality' && m.idx.join() === '0,1,2', JSON.stringify(m));
    check('off: no measured check runs', !t.lines.some((l) => /wiiu-rate/.test(l)), JSON.stringify(t.lines.filter((l) => /wiiu-rate/.test(l))));
    await t.ctx.close();

    // A build that says it plays a rate but plays at 1: the rate change shows no effect and the
    // measured check pins it.
    t = await open(standIn(true, 2, false));
    await t.page.evaluate(() => {
        window.v = document.body.appendChild(document.createElement('video'));
        window.v.playbackRate = 1.5;
    });
    await sleep(t.page, 3500);
    r = await t.page.evaluate(() => {
        window.v.playbackRate = 2;
        return window.v.playbackRate;
    });
    m = await t.page.evaluate(drawMenu);
    check('ignored: the line says it pinned', t.lines.some((l) => /^\[wiiu-rate\] rate 1\.5 plays at 1\.0\d, pinned to 1$/.test(l)), JSON.stringify(t.lines.filter((l) => /wiiu-rate/.test(l))));
    check('ignored: playbackRate reads 1 and writes drop', r === 1, r);
    check('ignored: the speed row goes and the rest renumber', m.ids.join() === 'mediaInfo,aspectRatio,quality' && m.idx.join() === '0,1,2', JSON.stringify(m));
    await t.ctx.close();

    // No engine bridge: the pin is as it was.
    t = await open(standIn(false, 2, true));
    r = await t.page.evaluate(() => {
        const v = document.body.appendChild(document.createElement('video'));
        v.playbackRate = 2;
        return v.playbackRate;
    });
    m = await t.page.evaluate(drawMenu);
    check('no engine: playbackRate reads 1', r === 1, r);
    check('no engine: the speed row goes', m.ids.join() === 'mediaInfo,aspectRatio,quality' && m.idx.join() === '0,1,2', JSON.stringify(m));
    await t.ctx.close();

    // The app's patch: steps 0.5 to 2, SyncPlay's setPlaybackRate, the menu reading what plays.
    const js = fs
        .readdirSync(dist, { recursive: true })
        .filter((f) => String(f).endsWith('.js'))
        .map((f) => fs.readFileSync(path.join(dist, String(f)), 'utf8'))
        .join('\n');
    check('patch: the steps stop at 2', /\[\s*\.5\s*,\s*\.75\s*,\s*1\s*,\s*1\.25\s*,\s*1\.5\s*,\s*1\.75\s*,\s*2\s*\]/.test(js) && !/1\.75\s*,\s*2\s*,\s*2\.5/.test(js));
    check('patch: the player has setPlaybackRate for SpeedToSync, and none while pinned', /get setPlaybackRate\(\)\s*\{\s*if\s*\(\s*!?\s*window\.__wiiuOverrides\?\.ratePinned\?\.\(\)\)/.test(js) && /_backend\?\.setSpeed\(\w\)/.test(js));
    check('patch: the menu reads the rate that plays', /_videoElement\?\.playbackRate/.test(js));
} finally {
    await browser.close();
    serve.kill();
}

reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
