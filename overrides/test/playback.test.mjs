// Plays the mock Jellyfin's HLS item in Litefin's built page with the overrides and
// patches/native-hls.patch, in a headless WebKit with a stand-in for the engine's native HLS: a
// canPlayType that says "maybe" to HLS and a <video> that takes an .m3u8 in src, plays it, or
// fails it on load or after it plays. Checks which player takes the stream, the resume position,
// an audio track change and the fall back to hls.js.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node playback.test.mjs [dist dir]
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, requests, clearRequests, setFaults, setSubtitleFixtures } from './mock-jellyfin.mjs';
import { fakeNative, fakeSocket } from './native-stand-in.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

const HLS_ID = 'c0000000000000000000000000000003';
const MASTER = '/videos/' + HLS_ID + '/master.m3u8';
const RESUME = 600;

// A player that never settles fails the run instead of holding it.
setTimeout(() => {
    console.log('FAIL the playback test took more than 7 minutes');
    process.exit(1);
}, 420000).unref();

const failures = [];
let checks = 0;
function check(name, ok, detail) {
    checks++;
    if (!ok) {
        failures.push(name + (detail === undefined ? '' : ': ' + detail));
        console.log('FAIL ' + name + (detail === undefined ? '' : ': ' + detail));
    }
}

function freePort() {
    return new Promise((resolve) => {
        const s = net.createServer().listen(0, '127.0.0.1', () => {
            const port = s.address().port;
            s.close(() => resolve(port));
        });
    });
}

const mock = await startMock(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
const pagePort = await freePort();
const serve = spawn('python3', [path.join(here, '..', 'serve.py'), '--dist', dist, '--port', String(pagePort), '--host', '127.0.0.1'], {
    stdio: 'ignore'
});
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

// Signs in to the mock and starts the HLS item from its resume point, or from the start with fromStart.
async function playItem(cfg, query, fromStart) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(fakeNative, cfg);
    await ctx.addInitScript(fakeSocket);
    const page = await ctx.newPage();
    page.consoleLines = consoleOf(page);
    page.on('pageerror', onPageError(check));
    if (process.env.PLAYBACK_LOG) {
        await ctx.addInitScript(() => localStorage.setItem('debug_logs_enabled', 'true'));
        page.on('console', (m) => {
            if (new RegExp(process.env.PLAYBACK_LOG, 'i').test(m.text())) {
                console.log('  page: ' + m.text().slice(0, 220));
            }
        });
    }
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
    await page.evaluate(([id, resume]) => {
        location.hash = '#/player/' + id + '/' + resume;
    }, [HLS_ID, !fromStart]);
    await sleep(page, 6000);
    return page;
}

// The playback lines go out as warnings, which log.txt keeps.
const consoleOf = (page) => {
    const seen = [];
    page.on('console', (m) => seen.push({ type: m.type(), text: m.text() }));
    return seen;
};

const state = (page) =>
    page.evaluate(() => ({
        lines: (window.__wiiuOverrides.hls && window.__wiiuOverrides.hls.lines) || [],
        loads: window.__fakeNative.loads,
        seeks: window.__fakeNative.seeks,
        hlsjsSupported: !!window.MediaSource
    }));
const gets = (part) => requests().filter((r) => r.kind === 'GET' && r.path.includes(part));
const infos = () => requests().filter((r) => r.kind === 'PlaybackInfo');
const near = (list, t) => list.some((x) => Math.abs(x - t) < 3);
// Where the hls.js the player made was told to start, or null without one. Its first fragment
// request waits on an init segment the mock doesn't have.
const hlsjsStart = (page) =>
    page.evaluate(() => {
        const hls = window.router.getCurrentPage()._player._backend._hlsPlayer;
        return hls ? hls.config.startPosition : null;
    });

try {
    // Native HLS: the master goes to video.src, hls.js never loads the variant, the resume seek
    // goes to the element, and the log names the path without the token.
    let page = await playItem({ canPlay: true, mode: 'play' });
    let s = await state(page);
    check('native: the master went to video.src', s.loads.length === 1 && s.loads[0].includes(MASTER), JSON.stringify(s.loads.map((l) => l.split('?')[0])));
    check('native: the master URL carries the token', s.loads.length > 0 && /ApiKey=mocktoken/.test(s.loads[0]));
    check('native: hls.js never fetched the variant', gets('main.m3u8').length === 0, gets('main.m3u8').length);
    check('native: the log says native HLS', s.lines.some((l) => l === 'native HLS for ' + MASTER), JSON.stringify(s.lines));
    check('native: the line reaches log.txt as a warning', page.consoleLines.some((m) => m.type === 'warning' && m.text === 'litefinu: playback: native HLS for ' + MASTER), JSON.stringify(page.consoleLines.filter((m) => /playback/.test(m.text))));
    const rows = infos().map((r) => r.video[0]);
    check('native: the profile asks for TS first', rows.length > 0 && rows.every((c) => c === 'ts'), JSON.stringify(rows));
    const direct = infos().map((r) => r.direct.join(' '));
    check('mkv: no Matroska row when the engine has no window.wiiu', direct.length > 0 && direct.every((d) => d === 'mp4,m4v,mov ts,mpegts hls'), JSON.stringify(direct));
    // The profile only claims what the engine plays: 5.1 for AAC, AC-3 and E-AC-3, stereo MP3,
    // progressive video only, and the app's bitrate setting as the ceiling.
    const cp = infos().length ? infos()[infos().length - 1].codecs : [];
    const chan = (type, codec) => cp.filter((c) => c.Type === type && (c.Codec || '').split(',').includes(codec)).map((c) => c.Conditions[0].Value);
    check('profile: video AAC, AC-3 and E-AC-3 up to 6 channels', ['aac', 'ac3', 'eac3'].every((c) => chan('VideoAudio', c).join() === '6'), JSON.stringify(cp));
    check('profile: video MP3 stays at 2 channels', chan('VideoAudio', 'mp3').join() === '2');
    check('profile: music AAC up to 6, MP3 at 2', chan('Audio', 'aac').join() === '6' && chan('Audio', 'mp3').join() === '2');
    check('profile: no catch-all channel limit', cp.every((c) => c.Codec || !c.Conditions.some((x) => x.Property === 'AudioChannels')));
    check('profile: interlaced H.264 is refused', cp.some((c) => c.Type === 'Video' && c.Codec === 'h264' && c.Conditions.some((x) => x.Property === 'IsInterlaced' && x.Condition === 'NotEquals' && x.Value === 'true' && x.IsRequired)));
    check('profile: the ceiling is the app\'s bitrate setting', infos().length > 0 && infos().every((r) => r.maxStatic > 0 && r.maxStatic <= 8000000), JSON.stringify(infos().map((r) => r.maxStatic)));
    check('native: no log line has the token', !s.lines.some((l) => /ApiKey|mocktoken|\?/.test(l)), JSON.stringify(s.lines));
    check('native: resume seeks to 600 s', near(s.seeks, RESUME), JSON.stringify(s.seeks));

    // An audio track change restarts the stream once, with the new AudioStreamIndex, at the
    // position it got to, and the player's own track switch doesn't ask for another.
    clearRequests();
    await page.evaluate(() => {
        window.router.getCurrentPage()._player.setAudioStreamIndex(2);
    });
    await sleep(page, 6000);
    s = await state(page);
    const asked = infos();
    check('track change: one PlaybackInfo', asked.length === 1, JSON.stringify(asked));
    check('track change: it asks for audio stream 2', asked.length > 0 && asked[0].AudioStreamIndex === 2, JSON.stringify(asked));
    check('track change: it names the media source', asked.length > 0 && asked[0].MediaSourceId === HLS_ID, JSON.stringify(asked));
    check('track change: the new master went to video.src', s.loads.length === 2 && /AudioStreamIndex=2/.test(s.loads[1]), JSON.stringify(s.loads.map((l) => l.replace(/ApiKey=[^&]*/, ''))));
    check('track change: it starts where it was', near(s.seeks.slice(1), RESUME), JSON.stringify(s.seeks));
    check('track change: still native, no hls.js', gets('main.m3u8').length === 0 && s.lines.filter((l) => l.startsWith('native HLS for')).length === 2, JSON.stringify(s.lines));
    await page.context().close();

    // The engine holds the player's preload="metadata" element at HAVE_METADATA until something
    // reads on, so the load can't wait for canplay alone.
    const holdState = (page) => page.evaluate(() => ({ plays: window.__fakeNative.plays, held: window.__fakeNative.held, preload: window.__fakeNative.last && window.__fakeNative.last.preload }));
    page = await playItem({ canPlay: true, mode: 'play', holdMetadata: true }, '', true);
    const fresh = await holdState(page);
    check('metadata hold: play() from the start reaches the element', fresh.plays > 0, JSON.stringify(fresh));
    await page.context().close();
    page = await playItem({ canPlay: true, mode: 'play', holdMetadata: true });
    s = await state(page);
    const resumed = await holdState(page);
    check('metadata hold: play() at the resume point reaches the element', resumed.plays > 0, JSON.stringify(resumed));
    check('metadata hold: the resume seek still goes out', near(s.seeks, RESUME), JSON.stringify(s.seeks));
    await page.context().close();

    // A native load that fails goes to hls.js, from the resume point.
    page = await playItem({ canPlay: true, mode: 'fail' });
    s = await state(page);
    check('fail: hls.js runs here', s.hlsjsSupported, 'no MediaSource in this WebKit');
    check('fail: the native load was tried', s.loads.length === 1, s.loads.length);
    check('fail: the log says it failed', s.lines.some((l) => l === 'native HLS failed (4), hls.js for ' + MASTER), JSON.stringify(s.lines));
    check('fail: hls.js fetched the variant', gets('main.m3u8').length > 0, JSON.stringify(requests().slice(0, 6)));
    const start = await hlsjsStart(page);
    check('fail: hls.js starts at the resume point', start !== null && Math.abs(start - RESUME) < 3, start);
    check('fail: no error screen', !(await page.evaluate(() => !!document.querySelector('.player-error-overlay.visible, .player-error.visible'))));
    await page.context().close();

    // A native stream that fails after it plays goes to hls.js from where it got to.
    page = await playItem({ canPlay: true, mode: 'failLater' });
    s = await state(page);
    check('fail later: the native stream played first', s.lines.some((l) => l === 'native HLS for ' + MASTER), JSON.stringify(s.lines));
    check('fail later: the log says it failed', s.lines.some((l) => l === 'native HLS failed (3), hls.js for ' + MASTER), JSON.stringify(s.lines));
    const later = await hlsjsStart(page);
    check('fail later: hls.js picks up from where it was', later !== null && Math.abs(later - RESUME) < 3, later);
    await page.context().close();

    // A native load that never answers says it is still starting after 8 s and never falls back.
    // Back during it drops the load, and the next play takes the normal path.
    page = await playItem({ canPlay: true, mode: 'hang' });
    const still = () => page.evaluate(() => !!document.querySelector('.wiiu-still-starting'));
    s = await state(page);
    check('hang: the load was tried once', s.loads.length === 1, s.loads.length);
    check('hang: no message before 8 s', !(await still()));
    await sleep(page, 3000);
    check('hang: the message shows after 8 s', await still());
    s = await state(page);
    check('hang: the log says it is still starting', s.lines.some((l) => l.startsWith('native HLS still starting after 8000 ms for ' + MASTER)), JSON.stringify(s.lines));
    check('hang: no fall back', gets('main.m3u8').length === 0 && !s.lines.some((l) => l.includes('failed')), JSON.stringify(s.lines));
    await page.evaluate(() => history.back());
    await sleep(page, 2000);
    check('hang: Back removes the message', !(await still()));
    await page.evaluate(() => window.__fakeNative.last.dispatchEvent(new Event('error')));
    await sleep(page, 1000);
    s = await state(page);
    check('hang: an error after Back reaches nothing', !s.lines.some((l) => l.includes('failed')) && gets('main.m3u8').length === 0, JSON.stringify(s.lines));
    await page.evaluate((id) => {
        window.__fakeNative.hang = false;
        location.hash = '#/player/' + id + '/true';
    }, HLS_ID);
    await sleep(page, 6000);
    s = await state(page);
    check('after Back: the second play loaded natively', s.loads.length === 2, s.loads.length);
    check('after Back: one played line, no failure', s.lines.filter((l) => l === 'native HLS for ' + MASTER).length === 1 && !s.lines.some((l) => l.includes('failed')), JSON.stringify(s.lines));
    check('after Back: no message', !(await still()));
    check('after Back: no hls.js', gets('main.m3u8').length === 0);
    await page.context().close();

    // An engine whose set has Matroska gets the mkv row, one that says no keeps the server's remux.
    for (const [name, matroska, want] of [
        ['mkv on', true, 'mp4,m4v,mov mkv ts,mpegts hls'],
        ['mkv off', false, 'mp4,m4v,mov ts,mpegts hls']
    ]) {
        clearRequests();
        page = await playItem({ canPlay: true, mode: 'play', matroska });
        const rowsNow = infos().map((r) => r.direct.join(' '));
        check(name + ': the direct play rows follow has("matroska")', rowsNow.length > 0 && rowsNow.every((d) => d === want), JSON.stringify(rowsNow));
        await page.context().close();
    }

    // LITEFINU_NATIVE_HLS=off, and an engine that says no to HLS: hls.js, with the reason.
    for (const [name, cfg, query, why] of [
        ['switch off', { canPlay: true, mode: 'play' }, '?nativeHls=0', 'LITEFINU_NATIVE_HLS is off'],
        ['no HLS in canPlayType', { canPlay: false, mode: 'play' }, '', 'canPlayType has no HLS']
    ]) {
        page = await playItem(cfg, query);
        s = await state(page);
        check(name + ': nothing went to video.src', s.loads.length === 0, s.loads.length);
        check(name + ': hls.js fetched the variant', gets('main.m3u8').length > 0);
        check(name + ': the log says why', s.lines.some((l) => l === 'hls.js for ' + MASTER + ' (' + why + ')'), JSON.stringify(s.lines));
        if (query) {
            const first = infos().map((r) => r.video[0]);
            check(name + ': the profile keeps Litefin\'s fMP4 row first', first.length > 0 && first.every((c) => c === 'mp4'), JSON.stringify(first));
        }
        await page.context().close();
    }

    setFaults([{ path: '/master.m3u8', delayMs: 15000 }]);
    page = await playItem({ canPlay: true, mode: 'play' });
    check('APP-002: startup is still polling before Back', (await state(page)).loads.length === 0);
    await page.evaluate(() => window.router.getCurrentPage().onBack());
    await page.evaluate(() => { if (window.router.getCurrentPage()._player) window.router.getCurrentPage().onBack(); });
    await sleep(page, 16000);
    s = await state(page);
    check('APP-002: canceled manifest response never assigns a source', s.loads.length === 0, JSON.stringify(s.loads));
    check('APP-002: canceled startup never falls back', gets('main.m3u8').length === 0);
    await page.context().close();
    setFaults();

    page = await playItem({ canPlay: true, mode: 'play', holdSeek: true });
    check('APP-003: resume seek is pending', await page.evaluate(() => window.__fakeNative.plays === 0 && window.__fakeNative.seeks.length > 0));
    await page.evaluate(() => history.back());
    await sleep(page, 11000);
    await page.evaluate(() => window.__fakeNative.last.dispatchEvent(new Event('seeked')));
    check('APP-003: late seek and timeout cannot resume abandoned playback', await page.evaluate(() => window.__fakeNative.plays === 0));
    await page.context().close();

    setSubtitleFixtures(true);
    page = await playItem({ canPlay: true, mode: 'play' });
    for (const index of [3, -1]) {
        clearRequests();
        await page.evaluate(async (index) => { await window.router.getCurrentPage()._player.setSubtitleStreamIndex(index); }, index);
        const requestsNow = infos();
        check('APP-001: subtitle ' + index + ' restarts the stream', requestsNow.length === 1 && requestsNow[0].SubtitleStreamIndex === index, JSON.stringify(requestsNow));
        check('APP-001: subtitle switch preserves audio and position', requestsNow[0]?.AudioStreamIndex === 1 && Math.abs(requestsNow[0]?.StartTimeTicks / 10000000 - RESUME) < 3);
    }
    setFaults([{ path: '/Subtitles/', status: 503 }]);
    await page.evaluate(async () => { await window.router.getCurrentPage()._player.setSubtitleStreamIndex(4); });
    await sleep(page, 500);
    check('APP-011: subtitle failure is visible', await page.locator('#syncPlayNotifPrimary').textContent() === 'Subtitles could not be loaded');
    setFaults(); clearRequests();
    await page.evaluate(async () => { await window.router.getCurrentPage()._player.setSubtitleStreamIndex(4); });
    check('APP-011: selecting the failed track again downloads captions', requests().some((r) => r.kind === 'Subtitle'));
    setFaults([{ path: '/PlaybackInfo', status: 503 }]);
    const error = await page.evaluate(async () => {
        const player = window.router.getCurrentPage()._player;
        const errors = []; player.on('error', (err) => errors.push(err));
        await player.setSubtitleStreamIndex(3).catch(() => {});
        return { count: errors.length, restarting: player._isRestarting, burning: player._burnInRestartInProgress };
    });
    check('APP-004: replacement stream failure reaches the error UI', error.count > 0 && !error.restarting && !error.burning, JSON.stringify(error));
    await page.context().close();
    setFaults(); setSubtitleFixtures(false);
} finally {
    setFaults(); setSubtitleFixtures(false);
    await browser.close();
    serve.kill();
    mock.close();
}

reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
