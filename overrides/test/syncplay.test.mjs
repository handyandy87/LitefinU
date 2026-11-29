// SyncPlay against the mock Jellyfin's group: the real client (Litefin's built page with the overrides
// and patches, in a headless WebKit with a ticking native player) joins a group with a scripted peer.
// Checks the join, the peer's play, pause and seek reaching the player, the time sync, and Litefin's
// two drift corrections: SkipToSync (a seek) for a large drift and SpeedToSync (a rate change through
// the patched setPlaybackRate) for a small one, back to 1.0 after, with the menu's speed untouched.
// With no rate support the client has to fall back to SkipToSync alone.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node syncplay.test.mjs [dist dir]
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, requests, clearRequests, syncPlay } from './mock-jellyfin.mjs';
import { fakeNative, fakeSyncSocket } from './native-stand-in.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

const GROUP = 'd0000000000000000000000000000001';
const TICKS = 10000;

setTimeout(() => {
    console.log('FAIL the SyncPlay test took more than 5 minutes');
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

// Signs in to the mock and joins the group from the home screen, which starts the player on the group's
// item. rates is what the bridge says about playbackRate (on, off, absent).
async function join(rates) {
    syncPlay.reset();
    clearRequests();
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(fakeNative, { canPlay: true, mode: 'play', tick: true, rates });
    await ctx.addInitScript(fakeSyncSocket, mockUrl);
    await ctx.addInitScript(() => {
        localStorage.setItem('debug_logs_enabled', 'true');
        localStorage.setItem('plugin:enabled:syncplay', 'true');
    });
    const page = await ctx.newPage();
    page.lines = [];
    page.on('console', (m) => page.lines.push(m.text()));
    page.on('pageerror', (e) => {
        page.lines.push('pageerror: ' + e.message);
        check('no page error', false, e.message.slice(0, 160));
    });
    await page.goto(pageUrl);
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
    await page.evaluate((id) => window.__syncPlayManager.joinGroup(id), GROUP);
    await sleep(page, 7000);
    return page;
}

// Where the client's player is, in ms, its rate, and whether it plays.
const client = (page) =>
    page.evaluate(() => {
        const v = document.querySelector('video');
        return v ? { ms: Math.round(v.currentTime * 1000), rate: v.playbackRate, paused: v.paused, seeks: window.__fakeNative.seeks.length } : null;
    });
const matching = (page, re) => page.lines.filter((l) => re.test(l));
const ops = (op) => requests().filter((r) => r.kind === 'SyncPlay' && r.op === op);

// The group's position against the client's, in ms: positive when the client is behind.
const behind = async (page) => syncPlay.position() - (await client(page)).ms;
const player = (page, expr) => page.evaluate(`(() => { const p = window.router.getCurrentPage()._player; return ${expr}; })()`);

try {
    // Rate support: join, play, pause, seek, and both corrections.
    let page = await join('on');
    let c = await client(page);
    check('join: the client asked for the list and joined', ops('List').length === 1 && ops('Join').length === 1, JSON.stringify(requests().map((r) => r.op)));
    check('join: it reported buffering, then ready', ops('Buffering').length > 0 && ops('Ready').length > 0);
    check('join: the group plays and so does the client', syncPlay.state === 'Playing' && c && !c.paused, JSON.stringify(c));
    check('join: the client is within a second of the group', c && Math.abs(await behind(page)) < 1000, c && (await behind(page)));
    check('join: the time sync ran', matching(page, /TimeSync updated/).length > 0);
    check('join: the Unpause command was handled', matching(page, /SyncPlay Play: (executing now|scheduled in)/).length > 0, JSON.stringify(matching(page, /SyncPlay Play/)));
    check('join: no SyncPlay line is an error', !matching(page, /error|fail/i).some((l) => /SyncPlay/.test(l)), JSON.stringify(matching(page, /error|fail/i).filter((l) => /SyncPlay/.test(l))));

    // The peer pauses: the client stops where the group stopped.
    syncPlay.peer.pause();
    await sleep(page, 1500);
    c = await client(page);
    check('pause: the client pauses', c && c.paused, JSON.stringify(c));
    check('pause: it stops near the group\'s position', c && Math.abs(syncPlay.position() - c.ms) < 1000, c && syncPlay.position() - c.ms);

    // The peer plays again from a spot a little ahead of where the client sits. Litefin's pause seeks to
    // the spot it paused at, and a seek that close doesn't move the element, so no seeked event comes
    // and the player holds an unpause until its 5 s seek timer runs out. The peer waits that out.
    await sleep(page, 4500);
    syncPlay.peer.play(syncPlay.position() * TICKS + 1000 * TICKS, 300);
    await sleep(page, 2000);
    c = await client(page);
    check('play: the client plays again', c && !c.paused, JSON.stringify(c));
    check('play: it follows the peer\'s position', c && Math.abs(await behind(page)) < 1000, c && (await behind(page)));

    // The peer seeks: the client seeks, reports ready, and the group plays from there.
    const seeksBefore = (await client(page)).seeks;
    syncPlay.peer.seek(300000 * TICKS);
    // Poll until the client has seeked, reported ready and sits near the group, up to a deadline.
    for (let waited = 0; waited < 12000; waited += 250) {
        await sleep(page, 250);
        c = await client(page);
        if (c && c.seeks > seeksBefore && ops('Ready').length > 1 && syncPlay.state === 'Playing' && Math.abs(await behind(page)) < 1500) break;
    }
    c = await client(page);
    check('seek: the client seeked', c && c.seeks > seeksBefore, JSON.stringify(c));
    check('seek: it reported ready and the group plays', ops('Ready').length > 1 && syncPlay.state === 'Playing', ops('Ready').length + ' ' + syncPlay.state);
    check('seek: it lands near the group', c && Math.abs(await behind(page)) < 1500, c && (await behind(page)));

    // A small drift: the playhead stalls 0.8 s. SpeedToSync nudges the rate, not the menu's speed,
    // and the rate goes back to 1 once the client is within 500 ms.
    const before = await player(page, 'p._playbackSpeed');
    const skipsBefore = matching(page, /SkipToSync/).length;
    await page.evaluate(() => window.__fakeNative.skew(-0.8));
    await sleep(page, 1200);
    c = await client(page);
    const shown = await player(page, 'p.getPlaybackSpeed()');
    check('speed: SpeedToSync fires for a small drift', matching(page, /SpeedToSync: rate=1\.0\d\d \(drift=\d+ms\)/).length > 0, JSON.stringify(matching(page, /SpeedToSync|SkipToSync/)));
    check('speed: the element plays faster than 1', c && c.rate > 1 && c.rate <= 1.1, JSON.stringify(c));
    check('speed: no seek for a small drift', matching(page, /SkipToSync/).length === skipsBefore);
    check('speed: the menu\'s chosen speed is untouched', (await player(page, 'p._playbackSpeed')) === before, before);
    check('speed: the menu and progress reports still say the chosen speed', shown === (before || 1), shown);
    await sleep(page, 6000);
    c = await client(page);
    check('speed: it catches up to within 500 ms', c && Math.abs(await behind(page)) <= 600, c && (await behind(page)));
    check('speed: the rate goes back to 1', c && c.rate === 1, JSON.stringify(c));
    check('speed: the pin never turned on', matching(page, /pinned to 1/).length === 0);

    // A large drift: 3 s behind is past SpeedToSync's 2 s, so it seeks.
    const seeksBeforeSkip = (await client(page)).seeks;
    await page.evaluate(() => window.__fakeNative.skew(-3));
    await sleep(page, 2500);
    c = await client(page);
    check('skip: SkipToSync fires for a large drift', matching(page, /SkipToSync: seeking to \d+ms/).length > skipsBefore, JSON.stringify(matching(page, /SkipToSync/)));
    check('skip: the client seeked', c && c.seeks > seeksBeforeSkip, JSON.stringify(c));
    check('skip: it lands near the group and the rate is 1', c && Math.abs(await behind(page)) < 1000 && c.rate === 1, JSON.stringify(c));
    check('skip: the seek was not sent to the group', ops('Seek').length === 0, ops('Seek').length);

    // Leaving: the group's GroupLeft turns SyncPlay off.
    await page.evaluate(() => window.__syncPlayManager.leaveGroup());
    await sleep(page, 1000);
    check('leave: SyncPlay is off', ops('Leave').length === 1 && !(await page.evaluate(() => window.__syncPlayManager.isEnabled)), ops('Leave').length);
    await page.context().close();

    // No rate support: the pin is on, so the client can't nudge the rate and has to seek.
    page = await join('off');
    c = await client(page);
    check('off: joined and playing', c && !c.paused && syncPlay.state === 'Playing', JSON.stringify(c));
    const skips = matching(page, /SkipToSync/).length;
    await page.evaluate(() => window.__fakeNative.skew(-1.5));
    await sleep(page, 2500);
    c = await client(page);
    check('off: a drift past the seek step ends in a seek', matching(page, /SkipToSync: seeking to \d+ms/).length > skips, JSON.stringify(matching(page, /SpeedToSync|SkipToSync/)));
    check('off: the rate stays 1', c && c.rate === 1, JSON.stringify(c));
    check('off: it is back within 500 ms of the group', c && Math.abs(await behind(page)) <= 600, c && (await behind(page)));
    check('off: no page error', !matching(page, /^pageerror/).length, JSON.stringify(matching(page, /^pageerror/)));
    await page.context().close();

    // Litefin's own thresholds are as upstream has them: nothing in the app's files moves them.
    const core = fs.readFileSync(path.join(dist, '..', '..', 'src', 'core', 'syncplay', 'SyncPlayPlaybackCore.js'), 'utf8');
    const time = fs.readFileSync(path.join(dist, '..', '..', 'src', 'core', 'syncplay', 'SyncPlayTimeSync.js'), 'utf8');
    check('thresholds: SpeedToSync takes up to 2000 ms, then SkipToSync', /SPEED_SYNC_THRESHOLD_MS = 2000;/.test(core));
    check('thresholds: the rate moves at most 10%, checked every 500 ms', /MAX_SPEED_ADJUSTMENT = 0\.1;/.test(core) && /SYNC_CHECK_INTERVAL_MS = 500;/.test(core));
    check('thresholds: under 500 ms is in sync', /MAX_ALLOWED_ERROR_MS = 500;/.test(time));
} finally {
    await browser.close();
    serve.kill();
    mock.close();
}

console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
