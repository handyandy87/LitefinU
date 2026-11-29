// Live TV, intro segments, Up Next and trickplay in Litefin's built page with the overrides and the
// native HLS patch, against the mock Jellyfin's channels, guide, live playlist, MediaSegments and
// trickplay answers, in a headless WebKit with the playback test's stand-in for the engine's HLS.
// Checks the guide draws and takes focus, a live channel plays through native HLS and through hls.js,
// what the player does with a live stream's controls, Skip Intro, Up Next and the trickplay thumbnail.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node live.test.mjs [dist dir]
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, requests, clearRequests, CHANNEL_IDS, INTRO } from './mock-jellyfin.mjs';
import { fakeNative, fakeSocket } from './native-stand-in.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

setTimeout(() => {
    console.log('FAIL the live test took more than 5 minutes');
    process.exit(1);
}, 300000).unref();

const failures = [];
let checks = 0;
function check(name, ok, detail) {
    checks++;
    if (!ok) {
        failures.push(name + (detail === undefined ? '' : ': ' + detail));
        console.log('FAIL ' + name + (detail === undefined ? '' : ': ' + detail));
    }
}
// LIVE_SHOTS=<dir> saves the screens the test reaches, at 1280x720 (the TV) and at 854x480 (the GamePad).
async function shot(page, name, osd) {
    if (!process.env.LIVE_SHOTS) {
        return;
    }
    for (const [label, w, h] of [['tv', 1280, 720], ['gamepad', 854, 480]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(600);
        if (osd) {
            await page.evaluate(() => window.router.getCurrentPage()._osd.show());
            await page.waitForTimeout(500);
        }
        await page.screenshot({ path: path.join(process.env.LIVE_SHOTS, name + '-' + label + '.png') });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(300);
}
const note = (text) => process.env.LIVE_DEBUG && console.log('  ' + text);

const freePort = () =>
    new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
    });

const mock = await startMock(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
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
const sleep = (page, ms) => page.waitForTimeout(ms);
const press = async (page, k) => {
    await page.keyboard.press(k);
    await sleep(page, 300);
};

// Signs in to the mock, with the engine stand-in set by cfg, and lands on the home page.
async function signedIn(cfg, query) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(fakeNative, cfg);
    await ctx.addInitScript(fakeSocket);
    const page = await ctx.newPage();
    page.consoleLines = [];
    page.on('console', (m) => page.consoleLines.push({ type: m.type(), text: m.text() }));
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + (query || ''));
    await sleep(page, 2500);
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type(mockUrl);
    await press(page, 'Enter');
    await sleep(page, 2000);
    await press(page, 'Enter');
    await page.keyboard.type('viewer');
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type('viewer');
    await press(page, 'Enter');
    await sleep(page, 3500);
    clearRequests();
    return page;
}
const go = async (page, hash, wait) => {
    await page.evaluate((h) => {
        location.hash = h;
    }, hash);
    await sleep(page, wait || 3000);
};
const probe = (page, fn, arg) => page.evaluate(fn, arg);

try {
    const page = await signedIn({ canPlay: true, mode: 'play', live: true });
    await go(page, '#/livetv');
    const tab = (name) =>
        page.evaluate((n) => {
            const b = document.querySelector('.ltv-tab-btn[data-tab="' + n + '"]');
            if (b) {
                b.click();
            }
            return !!b;
        }, name);
    check('live tv: the page has a guide tab', await tab('guide'));
    // The guide draws as its channels and programs arrive; wait for the rows, programs and the
    // focused first cell (30 s at most) instead of a fixed sleep.
    for (let i = 0; i < 300; i++) {
        const ready = await probe(page, () =>
            document.querySelectorAll('.epg-channel-row').length >= 2 &&
            document.querySelectorAll('.epg-program').length >= 4 &&
            !!document.querySelector('.epg-channel-row.focused'));
        if (ready) {
            break;
        }
        await page.waitForTimeout(100);
    }
    const focused = (sel) => probe(page, (q) => {
        const e = document.querySelector(q + '.focused');
        return e ? { channel: e.dataset.channelId || '', title: ((e.querySelector('.epg-program-title') || {}).textContent || '').replace(/[‹\s]+/g, ' ').trim() } : null;
    }, sel);
    const guide = await probe(page, () => ({
        rows: document.querySelectorAll('.epg-channel-row').length,
        programs: document.querySelectorAll('.epg-program').length,
        names: [...document.querySelectorAll('.epg-channel-name')].map((e) => e.textContent.trim())
    }));
    check('guide: both channels draw', guide.rows === 2 && guide.names.join() === 'Mock One,Mock Two', JSON.stringify(guide));
    check('guide: programs draw', guide.programs >= 4, guide.programs);
    check('guide: it asked for programs', requests().some((r) => r.kind === 'Programs'));
    await shot(page, 'guide');
    const first = await focused('.epg-channel-row');
    check('guide: the first channel cell has focus', first && first.channel === CHANNEL_IDS[0], JSON.stringify(first));
    await press(page, 'ArrowRight');
    const inRow = await focused('.epg-program');
    note('after right: ' + JSON.stringify(inRow));
    check('guide: right moves focus into the first channel\'s programs', inRow && inRow.channel === CHANNEL_IDS[0], JSON.stringify(inRow));
    await press(page, 'ArrowDown');
    const below = await focused('.epg-program');
    check('guide: down moves focus to the second channel', below && below.channel === CHANNEL_IDS[1], JSON.stringify(below));
    await press(page, 'ArrowUp');
    await press(page, 'ArrowRight');
    const along = await focused('.epg-program');
    check('guide: right again moves to the next program', along && inRow && along.title !== inRow.title && along.channel === CHANNEL_IDS[0], JSON.stringify([inRow, along]));

    await tab('channels');
    await sleep(page, 1500);
    const cards = await probe(page, () => [...document.querySelectorAll('#livetv-channels-grid-items .media-card')].map((c) => c.textContent.replace(/\s+/g, ' ').trim()));
    await shot(page, 'channels');
    check('channels: both channels are cards', cards.length === 2 && /Mock One/.test(cards[0]) && /Mock Two/.test(cards[1]), JSON.stringify(cards));
    await tab('suggestions');
    await sleep(page, 1500);
    const onNow = await probe(page, () => document.querySelectorAll('#suggestions-rows .media-card').length);
    check('suggestions: the airing programs are the On Now row', onNow === 2, onNow);

    // Play channel one from its card, the way the details page does.
    clearRequests();
    await go(page, '#/player/' + CHANNEL_IDS[0] + '/false', 6000);
    const lines = () => probe(page, () => (window.__wiiuOverrides.hls && window.__wiiuOverrides.hls.lines) || []);
    const fake = () => probe(page, () => ({ loads: window.__fakeNative.loads, seeks: window.__fakeNative.seeks }));
    const master = '/videos/' + CHANNEL_IDS[0] + '/master.m3u8';
    let f = await fake();
    check('live native: the channel asked for a live stream', requests().some((r) => r.kind === 'LivePlaybackInfo' && r.id === CHANNEL_IDS[0]), JSON.stringify(requests().map((r) => r.kind)));
    check('live native: the master went to video.src', f.loads.length === 1 && f.loads[0].includes(master), JSON.stringify(f.loads.map((l) => l.split('?')[0])));
    check('live native: the log says native HLS', (await lines()).includes('native HLS for ' + master), JSON.stringify(await lines()));
    check('live native: hls.js never fetched the variant', !requests().some((r) => r.kind === 'GET' && r.path.includes('main.m3u8')));
    check('live native: no resume seek', f.seeks.length === 0, JSON.stringify(f.seeks));

    // What the page does with a live stream's controls. The duration is 0 (no run time) and the element's
    // is Infinity, so the overrides hide the seekbar row, show a LIVE badge in the right controls, and
    // clamp every seek to the seekable window (2 s short of its end, never before its start).
    const state = () => probe(page, () => {
        const p = window.router.getCurrentPage()._player;
        const v = document.querySelector('video');
        const b = document.querySelector('.wiiu-live-badge');
        const row = document.querySelector('.osd-slider-row');
        return {
            dur: p.getDurationTicks(),
            vdur: String(v.duration),
            edge: v.seekable.end(0),
            t: v.currentTime,
            badge: !!b && b.offsetParent !== null,
            badgeText: b ? b.textContent : '',
            dim: !!b && Number(getComputedStyle(b).opacity) < 1,
            slider: !!row && row.offsetParent !== null
        };
    });
    const seekTicks = async (sec) => {
        await probe(page, (x) => window.router.getCurrentPage()._player.seek(x * 10000000), sec);
        await sleep(page, 1300);
    };
    await press(page, 'Enter');
    await sleep(page, 1300);
    const live = await state();
    check('live controls: the stream has no run time', live.dur === 0 && live.vdur === 'Infinity', JSON.stringify(live));
    check('live controls: the LIVE badge shows', live.badge && live.badgeText === 'LIVE', JSON.stringify(live));
    check('live controls: no 0 of 0 seekbar row', live.slider === false, JSON.stringify(live));
    await seekTicks(3600);
    f = await fake();
    check('live controls: a seek past the edge reaches the element at the edge, not as asked', f.seeks.includes(live.edge - 2) && !f.seeks.includes(3600), JSON.stringify(f.seeks));
    let pos = await state();
    await shot(page, 'live-osd-edge', true);
    check('live controls: the playhead sits at the edge', pos.t === live.edge - 2 && pos.dim === false, JSON.stringify(pos));
    await probe(page, () => {
        window.__fakeNative.liveStart = 10;
    });
    await probe(page, () => {
        document.querySelector('video').currentTime = -50;
    });
    await sleep(page, 400);
    pos = await state();
    check('live controls: a seek before the window start lands at the start', pos.t === 10, JSON.stringify(pos));
    await probe(page, () => {
        window.__fakeNative.liveStart = 0;
    });
    await seekTicks(5);
    f = await fake();
    pos = await state();
    check('live controls: a seek back inside the window goes through', f.seeks.includes(5) && pos.t === 5, JSON.stringify([f.seeks, pos]));
    check('live controls: behind the edge the badge is dim', pos.badge && pos.dim === true, JSON.stringify(pos));
    await shot(page, 'live-osd-behind', true);
    // Skip forward from behind: 5 + 10 is still behind, so push the position near the edge and skip past it.
    await seekTicks(25);
    await probe(page, () => window.router.getCurrentPage()._player.seekRelative(10000));
    await sleep(page, 1300);
    pos = await state();
    check('live controls: skip forward past the edge lands at the edge', pos.t >= 28 && pos.t <= pos.edge && pos.dim === false, JSON.stringify(pos));
    // Back to live: behind, then Enter on the badge (focus walked to it with the keys).
    await seekTicks(5);
    const walked = await probe(page, () => {
        const o = window.router.getCurrentPage()._osd;
        const b = document.querySelector('.wiiu-live-badge');
        o._currentFocusRow = 1;
        o._cacheFocusableElements();
        const c = o._getControls();
        o._currentFocusIndex = c.indexOf(b);
        o._updateFocus();
        return c.indexOf(b);
    });
    check('live controls: the badge is in the OSD focus order', walked >= 0, walked);
    await press(page, 'Enter');
    await sleep(page, 1300);
    pos = await state();
    check('live controls: pressing the badge goes back to live', pos.t >= 28 && pos.t <= pos.edge && pos.dim === false, JSON.stringify(pos));
    await probe(page, () => window.router.getCurrentPage()._player.seek(5 * 10000000));
    await sleep(page, 500);
    f = await fake();
    check('live controls: the stream was not reloaded by a seek', f.loads.length === 1, f.loads.length);
    await page.context().close();

    // The same channel through hls.js, when the engine's load fails: the live playlist is fetched, it
    // has no end tag, hls.js treats it as live and doesn't start from a resume point.
    const second = await signedIn({ canPlay: true, mode: 'fail', live: true });
    await go(second, '#/player/' + CHANNEL_IDS[1] + '/false', 9000);
    const master2 = '/videos/' + CHANNEL_IDS[1] + '/master.m3u8';
    const l2 = await probe(second, () => window.__wiiuOverrides.hls.lines);
    check('live hls.js: the log says native failed and hls.js took over', l2.includes('native HLS failed (4), hls.js for ' + master2), JSON.stringify(l2));
    const fetched = requests().filter((r) => r.kind === 'GET' && r.path.includes('main.m3u8'));
    check('live hls.js: it fetched the live variant', fetched.length > 0, fetched.length);
    const readHls = () =>
        probe(second, () => {
            const page = window.router.getCurrentPage();
            const hls = page && page._player && page._player._backend && page._player._backend._hlsPlayer;
            const level = hls && hls.levels && hls.levels[0];
            return hls ? { live: !!(level && level.details && level.details.live), start: hls.config.startPosition } : null;
        });
    // The instance can come up late, and on a browser without MediaSource hls.js never runs.
    let h = null;
    for (let i = 0; i < 25 && !h; i++) {
        h = await readHls();
        if (!h) {
            await sleep(second, 200);
        }
    }
    if (h) {
        console.log('  live hls.js: the hls.js instance was read');
        // hls.js reloads after about one target duration, so wait on the request log and the level details.
        let reloads = requests().filter((r) => r.kind === 'GET' && r.path.includes('main.m3u8')).length;
        for (let i = 0; i < 100 && (reloads < 2 || !h.live); i++) {
            await sleep(second, 200);
            reloads = requests().filter((r) => r.kind === 'GET' && r.path.includes('main.m3u8')).length;
            h = (await readHls()) || h;
        }
        check('live hls.js: it reloads the playlist', reloads >= 2, reloads);
        check('live hls.js: the playlist is live', h.live === true, JSON.stringify(h));
        check('live hls.js: no resume start position', !(h.start > 0), JSON.stringify(h));
    } else {
        // No instance to read: hls.js didn't run in this browser. The same facts come from the requests.
        const env = await probe(second, () => ({
            mse: typeof window.MediaSource,
            lines: window.__wiiuOverrides.hls.lines.length
        }));
        console.log('  live hls.js: no hls.js instance after 5 s (MediaSource ' + env.mse + '), checking the request log instead');
        const segs = requests()
            .filter((r) => r.kind === 'GET' && /\/hls1\/main\/\d+\.mp4$/.test(r.path))
            .map((r) => Number(/(\d+)\.mp4$/.exec(r.path)[1]));
        // Without hls.js nothing reloads the playlist, so one fetch of the live variant is all there is to see.
        check('live hls.js: the live variant was fetched (no hls.js, so no reload to see)', fetched.length >= 1, fetched.length);
        check('live hls.js: no resume start position (only live window segments were asked for)', segs.every((n) => n >= 100), JSON.stringify(segs));
    }
    await second.context().close();

    // Intro, Up Next and trickplay: episode 2 of the mock series, played with the HLS stand-in.
    const EP2 = 'd0000000000000000000000000000012';
    const ep = await signedIn({ canPlay: true, mode: 'play' });
    await go(ep, '#/details/' + EP2, 3500);
    await press(ep, 'Enter');
    await sleep(ep, 6000);
    check('segments: the player asked for the episode\'s segments', requests().some((r) => r.kind === 'MediaSegments' && r.id === EP2), JSON.stringify(requests().map((r) => r.kind)));
    const at = async (sec) => {
        await probe(ep, (t) => {
            document.querySelector('video').currentTime = t;
        }, sec);
        await sleep(ep, 1500);
    };
    const skipBtn = () => probe(ep, () => {
        const w = document.querySelector('.skip-intro-widget');
        return w ? { visible: w.classList.contains('visible'), label: (w.querySelector('.skip-intro-label') || {}).textContent } : null;
    });
    await at(20);
    let w = await skipBtn();
    check('skip intro: no button before the intro', !w || w.visible === false, JSON.stringify(w));
    await at(INTRO.start + 5);
    w = await skipBtn();
    check('skip intro: the button shows inside the intro', w && w.visible === true && /Skip Intro/i.test(w.label), JSON.stringify(w));
    await probe(ep, () => window.__fakeNative.seeks.length = 0);
    await shot(ep, 'skip-intro');
    await probe(ep, () => document.querySelector('.skip-intro-btn').click());
    await sleep(ep, 1000);
    const skipped = await probe(ep, () => window.__fakeNative.seeks);
    check('skip intro: the button seeks to the end of the intro', skipped.some((x) => Math.abs(x - INTRO.end) < 2), JSON.stringify(skipped));
    await at(INTRO.end + 20);
    w = await skipBtn();
    check('skip intro: the button is gone after the intro', !w || w.visible === false, JSON.stringify(w));

    // Up Next: 30 s before the end of a 30 minute episode, with another episode in the queue.
    await at(1800 - 25);
    const up = await probe(ep, () => {
        const d = document.querySelector('#upNextDialog');
        return d ? { visible: d.classList.contains('visible') || d.offsetParent !== null, text: d.textContent.replace(/\s+/g, ' ').trim().slice(0, 80) } : null;
    });
    note('up next: ' + JSON.stringify(up));
    await shot(ep, 'up-next');
    check('up next: the dialog shows 25 s before the end', up && up.visible, JSON.stringify(up));
    const movie = await probe(ep, () => {
        const b = document.querySelector('.wiiu-live-badge');
        const row = document.querySelector('.osd-slider-row');
        return { badge: !!b && b.offsetParent !== null, slider: !!row && row.offsetParent !== null, live: document.documentElement.classList.contains('wiiu-live') };
    });
    check('vod: no LIVE badge, and the seekbar row stays', !movie.badge && movie.slider && !movie.live, JSON.stringify(movie));

    // Trickplay: the manager finds the sheets for the episode and the OSD's seek thumbnail uses them.
    const sheet = () => probe(ep, () => {
        const t = window.router.getCurrentPage()._osd._trickplay;
        const f = t.isEnabled() ? t.getThumbnail(125 * 10000000) : null;
        return { enabled: t.isEnabled(), frame: f };
    });
    const tp = await sheet();
    check('trickplay: the manager takes the episode\'s sheets', tp.enabled === true, JSON.stringify(tp));
    check('trickplay: 125 s is thumbnail 12 of sheet 0, tile 2 by 2', tp.frame && /\/Videos\/d0000000000000000000000000000012\/Trickplay\/160\/0\.jpg\?/.test(tp.frame.url) && tp.frame.backgroundX === -320 && tp.frame.backgroundY === -180, JSON.stringify(tp.frame));
    check('trickplay: a sheet is 800 by 450', tp.frame && tp.frame.spriteWidth === 800 && tp.frame.spriteHeight === 450, JSON.stringify(tp.frame));
    await probe(ep, () => window.router.getCurrentPage()._osd._updateTrickplayTooltip(125 * 10000000));
    await sleep(ep, 800);
    const thumb = await probe(ep, () => {
        const e = document.querySelector('#osdTrickplayThumb');
        return e ? { display: e.style.display, image: e.style.backgroundImage, w: e.style.width, h: e.style.height } : null;
    });
    check('trickplay: the seek thumbnail draws from the sheet', thumb && thumb.display === 'block' && /Trickplay\/160\/0\.jpg/.test(thumb.image) && thumb.w === '160px' && thumb.h === '90px', JSON.stringify(thumb));
    check('trickplay: the browser fetched the sheet', requests().some((r) => r.kind === 'Trickplay' && /\/Videos\/d0000000000000000000000000000012\/Trickplay\/160\/0\.jpg$/.test(r.path)), JSON.stringify(requests().filter((r) => r.kind === 'Trickplay')));
    await probe(ep, () => window.router.getCurrentPage()._osd._hideTrickplayThumb());
    check('trickplay: the thumbnail hides again', await probe(ep, () => document.querySelector('#osdTrickplayThumb').style.display === 'none'));
    await ep.context().close();
} finally {
    await browser.close();
    serve.kill();
    mock.close();
}

reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
