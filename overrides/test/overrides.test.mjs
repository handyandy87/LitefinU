// Loads Litefin's built page with the overrides in front of it, against the mock Jellyfin server,
// in a headless WebKit at the TV's 1280x720, and checks what the overrides promise: the wording,
// the hidden rows, the exit handling, the size floors and the card fit, by computed style.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node overrides.test.mjs [dist dir]
//
// The dist is Litefin's built dist/modern (default: ../../web/src/dist/modern, which fetch.sh
// makes). run.sh sets both up.
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { createRequire } from 'node:module';
import { freePort, startPageServer } from './page-server.mjs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, setPublicUsers, setPublicInfoMode, setWakeInfo, setWakeStatus, requests, clearRequests, VARIANTS } from './mock-jellyfin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

const failures = [];
let checks = 0;
function check(name, ok, detail) {
    checks++;
    if (!ok) {
        failures.push(name + (detail === undefined ? '' : ': ' + detail));
        console.log('FAIL ' + name + (detail === undefined ? '' : ': ' + detail));
    }
}

// SHARD=<n> SHARDS=3 runs one third of the sections, so three processes cover the file. A shard is
// its own process with its own mock server, page server and browser. Which section goes to which
// shard is balanced by run time; SHARDS=1 (the default) runs every section. Any other count runs
// them round robin.
const shards = Number(process.env.SHARDS || 1);
const shard = Number(process.env.SHARD || 0);
const plan3 = { flyout: 0, wake: 0, trailer: 0, fit: 1, nearby: 1, connectlog: 1, servers: 1, branding: 2, dpad: 2, signin: 2, about: 2, hideexit: 2, connectscreen: 0, sounds: 1, initialfocus: 1 };
let sections = 0;
const began = Date.now();
// Each section prints how many checks it ran when the next one starts and at the end, so two logs
// with different totals show which section differs.
let openSection = '';
let openChecks = 0;
function endSection() {
    if (openSection)
        console.log('section ' + openSection + ' ran ' + (checks - openChecks) + ' checks');
    openSection = '';
}
function mine(name) {
    const owner = shards === 3 ? plan3[name] : sections++ % shards;
    const ok = owner === shard;
    if (ok) {
        endSection();
        openSection = name;
        openChecks = checks;
        console.log('section ' + name + ' at ' + Math.round((Date.now() - began) / 1000) + ' s');
    }
    return ok;
}

const mock = await startMock(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
const { serve, url: pageUrl } = await startPageServer(dist);

const browser = await webkit.launch();
const sleep = (page, ms) => page.waitForTimeout(ms);
const press = async (page, k, n = 1) => {
    for (let i = 0; i < n; i++) {
        await page.keyboard.press(k);
        await sleep(page, 300);
    }
};
const go = async (page, hash, wait = 1800) => {
    await page.evaluate((h) => {
        location.hash = h;
    }, hash);
    await sleep(page, wait);
};

// Server address, then the sign-in screen. Returns the page, signed out.
async function toSignIn(query, dsf = 1) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + (query || ''));
    await sleep(page, 2500);
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type(mockUrl);
    await press(page, 'Enter');
    await sleep(page, 2000);
    return page;
}

async function signIn(page) {
    await press(page, 'Enter');
    await page.keyboard.type('viewer');
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type('viewer');
    await press(page, 'Enter');
    await sleep(page, 3500);
}

const bodyText = (page) => page.evaluate(() => document.body.innerText);

// A stand-in for what the engine gives the page when the app turns discovery on: has("discovery"),
// and window.wiiu.discovery with start, stop and onevent. A start answers on its own about 100 ms
// later for each server in __disc.alive, the way the engine reports what heard the probe, then
// ends with "done". __disc.refuse makes start return false, and __disc.next is what
// nextStartSeconds reads (0 by default, -1 when starts only come back with a page load).
const FAKE_DISCOVERY = () => {
    const d = (window.__disc = { starts: [], stops: 0, alive: [], refuse: false, next: 0 });
    window.wiiu = {
        has: (name) => name === 'discovery',
        discovery: {
            version: 1,
            running: false,
            onevent: null,
            get nextStartSeconds() {
                return d.next;
            },
            start(options) {
                d.starts.push(options);
                if (d.refuse) {
                    return false;
                }
                setTimeout(() => {
                    for (const s of d.alive) {
                        window.wiiu.discovery.onevent('answer', {
                            address: s.from || '192.168.1.2',
                            port: 7359,
                            data: JSON.stringify({ Address: s.Address, Id: s.Id, Name: s.Name, EndpointAddress: null })
                        });
                    }
                }, 100);
                return true;
            },
            stop() {
                d.stops++;
            }
        }
    };
};

// What the engine gives the page when the app has trailers: has("trailer") and window.wiiu.trailer,
// which records every call in __trailer. Each answer is __trailer.answers' next one, sent 50 ms
// later as the app's "wiiutrailer" event for the latest request.
const FAKE_TRAILER = () => {
    const t = (window.__trailer = { resolves: [], steps: [], cancels: [], answers: [] });
    let last = 0;
    const answer = () => {
        const a = t.answers.shift();
        if (a) {
            const request = last;
            setTimeout(() => window.dispatchEvent(new CustomEvent('wiiutrailer', { detail: Object.assign({ request }, a) })), 50);
        }
    };
    window.wiiu = {
        has: (name) => name === 'trailer',
        trailer: {
            version: 1,
            resolve(id) {
                t.resolves.push(id);
                last += 1;
                answer();
                return last;
            },
            step(n, why) {
                if (n !== last) {
                    return false;
                }
                t.steps.push(why);
                answer();
                return true;
            },
            cancel(n) {
                t.cancels.push(n);
            }
        }
    };
};

// The server screen with that discovery, or without it. Returns the page, before any scan has finished.
async function toServerScreen(query, discovery, alive) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    if (discovery) {
        await ctx.addInitScript(FAKE_DISCOVERY);
        await ctx.addInitScript((a) => {
            window.__disc.alive = a;
        }, alive || []);
    }
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + (query || ''));
    return page;
}

const cardsOf = (page) =>
    page.evaluate(() =>
        Array.from(document.querySelectorAll('#server-list .server-item:not(.empty)')).map((e) => ({
            name: e.querySelector('.server-name').textContent,
            address: e.querySelector('.server-address').textContent
        }))
    );

// A stand-in for what the engine gives the page when the app turns wake on: has("wake") and
// window.wiiu.wake with network() and send(). Every send is kept in __wake.sends, and __wake.refuse
// names a reason that every send answers with. It joins whatever window.wiiu is already there.
const FAKE_WAKE = () => {
    const w = (window.__wake = { sends: [], refuse: '', network: { address: '192.168.1.20', netmask: '255.255.255.0', broadcast: '192.168.1.255' } });
    const base = window.wiiu || {};
    const has = base.has;
    window.wiiu = Object.assign(base, {
        has: (name) => name === 'wake' || (has ? has(name) : false),
        wake: {
            version: 1,
            network: () => w.network,
            send: (o) => {
                w.sends.push(o);
                return w.refuse ? { ok: false, reason: w.refuse } : { ok: true, reason: '' };
            }
        }
    });
};

// A server that sleeps: while awake is false every connection is dropped, and once it's true the
// requests go to the mock Jellyfin.
async function sleepingServer() {
    const s = { awake: false };
    const target = new URL(mockUrl);
    s.server = http.createServer((req, res) => {
        if (!s.awake) {
            req.socket.destroy();
            return;
        }
        const up = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
            res.writeHead(r.statusCode, r.headers);
            r.pipe(res);
        });
        req.pipe(up);
    });
    await new Promise((resolve) => s.server.listen(0, '127.0.0.1', resolve));
    s.url = 'http://127.0.0.1:' + s.server.address().port;
    return s;
}

const WAKE_VECTOR = 'ff'.repeat(6) + 'a0b1c2d3e4f5'.repeat(16);

// The server screen with the wake bridge (or without) and one entry on file for url. A page's own
// sleeping server has to be given in url; macs is what's on file for it.
async function toWakeScreen(url, macs, opts = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    if (opts.bridge !== false) {
        await ctx.addInitScript(FAKE_WAKE);
    }
    await ctx.addInitScript(
        ([u, m]) => {
            if (m) {
                localStorage.setItem('litefinu:wake', JSON.stringify({ [u]: { macs: m, broadcast: '192.168.1.255', seen: Date.now() } }));
            }
        },
        [url, macs]
    );
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + '?wakePoll=300&wakeTimeout=' + (opts.timeout || 3500) + '&wakeGap=100');
    return page;
}

const wakeUi = (page) =>
    page.evaluate(() => {
        const shown = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
        const buttons = Array.from(document.querySelectorAll('.wiiu-wake-btn'));
        const line = document.getElementById('wiiu-wake-status');
        return {
            buttons: buttons.length,
            shown: buttons.filter(shown).length,
            beside: !!document.querySelector('.server-input-container .connect-btn + .wiiu-wake-btn'),
            inHeader: !!document.querySelector('.discovered-header .wiiu-wake-btn'),
            label: buttons[0] ? buttons[0].textContent : '',
            status: line && shown(line) ? line.textContent : '',
            phase: window.__wiiuOverrides.wake ? window.__wiiuOverrides.wake.waker.phase : 'none'
        };
    });

async function wakeChecks() {
    const sleeper = await sleepingServer();
    const MACS = ['A0:B1:C2:D3:E4:F5'.toLowerCase()];

    // The vectors the page builds its packet from.
    let page = await toWakeScreen(sleeper.url, MACS);
    await sleep(page, 1500);
    const helpers = await page.evaluate(() => {
        const w = window.__wiiuOverrides.wake;
        return {
            packet: w.packet('A0-B1-C2-D3-E4-F5'),
            plain: w.packet('a0b1c2d3e4f5'),
            bad: [w.packet(''), w.packet('a0:b1:c2:d3:e4'), w.packet('a0:b1:c2:d3:e4:g5'), w.packet('a0:b1:c2:d3:e4:f5:00'), w.packet(null)],
            zero: w.packet('00:00:00:00:00:00'),
            mac: w.mac(' A0-B1-C2-D3-E4-F5 '),
            broadcast: [w.broadcast('192.168.1.20'), w.broadcast('10.0.0.7'), w.broadcast('example.com'), w.broadcast('300.1.1.1'), w.broadcast('')],
            urls: [w.url('192.168.1.20'), w.url('http://nas.local/'), w.url('https://box:443'), w.url('  192.168.1.20:8096/jf/ '), w.url('')]
        };
    });
    check('wake: the packet is 6 x FF then the MAC 16 times', helpers.packet === WAKE_VECTOR && helpers.plain === WAKE_VECTOR, helpers.packet);
    check('wake: a bad MAC makes no packet', helpers.bad.every((p) => p === ''), JSON.stringify(helpers.bad));
    check('wake: the zero MAC packet', helpers.zero === 'ff'.repeat(6) + '00'.repeat(96));
    check('wake: a MAC is normalized to lowercase colons', helpers.mac === 'a0:b1:c2:d3:e4:f5', helpers.mac);
    check('wake: the /24 broadcast of an address, nothing for a name',
        JSON.stringify(helpers.broadcast) === JSON.stringify(['192.168.1.255', '10.0.0.255', '', '', '']), JSON.stringify(helpers.broadcast));
    check('wake: the field is read as the app saves an address',
        JSON.stringify(helpers.urls) === JSON.stringify(['http://192.168.1.20:8096', 'http://nas.local', 'https://box:443', 'http://192.168.1.20:8096/jf', '']),
        JSON.stringify(helpers.urls));

    // A sleeping server with a MAC on file: the buttons show, beside Connect and beside refresh.
    await sleep(page, 2500);
    let ui = await wakeUi(page);
    check('wake: a down server with a MAC shows its address beside Connect and in the list header', ui.shown === 2 && ui.beside && ui.inHeader && ui.label === 'Wake server: ' + sleeper.url, JSON.stringify(ui));
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.server-section .connect-btn, .server-section .server-proxy-headers-btn, .server-section .wiiu-wake-btn, .discovered-header h3')].map((e) => {
        const r = e.getBoundingClientRect();
        return { name: e.className || e.tagName, l: r.left, r: r.right, t: r.top, b: r.bottom, text: e.scrollWidth, room: e.clientWidth };
    }));
    const right = await page.evaluate(() => document.querySelector('.server-section .server-url-input').getBoundingClientRect().right);
    check('wake: the buttons hold their labels, stay in the form and don\'t overlap',
        boxes.length === 5 && boxes.every((a, i) => a.text <= a.room && a.r <= right + 1 && boxes.every((b, j) => i === j || a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t)),
        JSON.stringify(boxes));
    check('wake: nothing is sent before the button is pressed', (await page.evaluate(() => window.__wake.sends.length)) === 0);
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'wake-button.png') });
    }

    // Pressing it: three rounds of port 9 then port 7, a second apart (100 ms here).
    await page.click('.server-input-container .wiiu-wake-btn');
    await sleep(page, 700);
    let sends = await page.evaluate(() => window.__wake.sends);
    check('wake: six datagrams, port 9 then 7, three times', sends.length === 6 && sends.map((s) => s.port).join() === '9,7,9,7,9,7', sends.map((s) => s.port).join());
    check('wake: to the console\'s broadcast address with the magic packet', sends.every((s) => s.address === '192.168.1.255' && s.packet === WAKE_VECTOR));
    ui = await wakeUi(page);
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'wake-waking.png') });
    }
    check('wake: the status line counts up, and the button offers to stop', /^Waking\.\.\. \d+ s$/.test(ui.status) && ui.label === 'Stop waking' && ui.phase === 'waking', JSON.stringify(ui));
    // It wakes: the page connects through the app's own Connect button.
    sleeper.awake = true;
    await sleep(page, 1800);
    ui = await wakeUi(page);
    const moved = await page.evaluate(() => {
        const input = document.getElementById('server-url');
        const section = input && input.closest('.login-section');
        return { value: input ? input.value : '', hidden: !section || section.classList.contains('hidden') };
    });
    check('wake: it answered, so the page went on to connect', ui.phase === 'awake' && moved.value === sleeper.url, JSON.stringify([ui, moved]));
    check('wake: the app left the server screen for the next one', moved.hidden === true, JSON.stringify(moved));
    check('wake: no more packets after it woke', (await page.evaluate(() => window.__wake.sends.length)) === 6);
    await page.context().close();

    // The same server, awake from the start: no buttons showing.
    page = await toWakeScreen(sleeper.url, MACS);
    await sleep(page, 3000);
    ui = await wakeUi(page);
    check('wake: a server that answers has no Wake server button showing', ui.shown === 0, JSON.stringify(ui));
    await page.context().close();

    // It doesn't wake: the status says so and what to check, and it stops sending and polling.
    sleeper.awake = false;
    page = await toWakeScreen(sleeper.url, MACS, { timeout: 2500 });
    await sleep(page, 2500);
    await page.click('.server-input-container .wiiu-wake-btn');
    await sleep(page, 3600);
    ui = await wakeUi(page);
    check('wake: after the timeout it says it did not wake and what to check', ui.phase === 'failed' && /did not wake after 3 s/.test(ui.status) && /BIOS/.test(ui.status) && /same network/.test(ui.status), JSON.stringify(ui));
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'wake-failed.png') });
    }
    check('wake: and the button names the server again', ui.label === 'Wake server: ' + sleeper.url && ui.shown === 2, JSON.stringify(ui));
    check('wake: six packets, no more', (await page.evaluate(() => window.__wake.sends.length)) === 6);
    // Pressing it again starts over.
    await page.click('.server-input-container .wiiu-wake-btn');
    await sleep(page, 400);
    ui = await wakeUi(page);
    check('wake: pressed again it waits again', ui.phase === 'waking' && (await page.evaluate(() => window.__wake.sends.length)) === 12, JSON.stringify(ui));
    // And a press while it waits stops it.
    await page.click('.server-input-container .wiiu-wake-btn');
    await sleep(page, 400);
    ui = await wakeUi(page);
    check('wake: a press while waking stops it, with no status left', ui.phase === 'idle' && ui.status === '' && ui.label === 'Wake server: ' + sleeper.url, JSON.stringify(ui));
    await page.context().close();

    // The engine refuses: a rate refusal with nothing sent says to wait, another says what.
    for (const [reason, pattern] of [['rate', /too many wake packets/], ['network', /isn't on a network/], ['socket', /couldn't send the wake packet \(socket\)/]]) {
        page = await toWakeScreen(sleeper.url, MACS);
        await sleep(page, 2500);
        await page.evaluate((r) => {
            window.__wake.refuse = r;
        }, reason);
        await page.click('.server-input-container .wiiu-wake-btn');
        // The page answers after the engine's reply: wait for the phase to leave idle (up to 8 s) so a slow runner
        // doesn't read the state before the reply has come back.
        // A click that lands before the handler binds does nothing, so press again while it's still idle.
        let presses = 1;
        for (let waited = 0; waited < 8000; waited += 250) {
            ui = await wakeUi(page);
            if (ui.phase !== 'idle' && ui.phase !== 'sending') break;
            if (ui.phase === 'idle' && waited > 0 && waited % 1500 === 0 && presses < 4) {
                presses++;
                await page.click('.server-input-container .wiiu-wake-btn');
            }
            await sleep(page, 250);
        }
        ui = await wakeUi(page);
        check('wake: ' + reason + ' from the engine says so', ui.phase === 'failed' && pattern.test(ui.status), JSON.stringify(ui));
        await page.context().close();
    }

    // No MAC on file for the server: no buttons, and the machine says why if it's asked anyway.
    page = await toWakeScreen(sleeper.url, []);
    await sleep(page, 2500);
    ui = await wakeUi(page);
    check('wake: a server with no MAC on file has no Wake server button showing', ui.shown === 0, JSON.stringify(ui));
    await page.evaluate((u) => window.__wiiuOverrides.wake.waker.start(u), sleeper.url);
    await sleep(page, 200);
    ui = await wakeUi(page);
    check('wake: asked anyway, it says it has no MAC and sends nothing', ui.phase === 'failed' && /MAC address/.test(ui.status) && (await page.evaluate(() => window.__wake.sends.length)) === 0, JSON.stringify(ui));
    await page.context().close();

    // The network unknown to the engine: the /24 of the server's address stands in.
    page = await toWakeScreen(sleeper.url, MACS);
    await sleep(page, 2500);
    await page.evaluate(() => {
        window.__wake.network = null;
        const raw = JSON.parse(localStorage.getItem('litefinu:wake'));
        Object.keys(raw).forEach((k) => delete raw[k].broadcast);
        localStorage.setItem('litefinu:wake', JSON.stringify(raw));
    });
    await page.click('.server-input-container .wiiu-wake-btn');
    await sleep(page, 400);
    sends = await page.evaluate(() => window.__wake.sends);
    check('wake: with no network from the engine the server address\'s /24 is used', sends.length === 6 && sends.every((s) => s.address === '127.0.0.255'), JSON.stringify(sends.map((s) => s.address)));
    await page.context().close();

    // Without the bridge nothing is added.
    page = await toWakeScreen(sleeper.url, MACS, { bridge: false });
    await sleep(page, 2500);
    ui = await wakeUi(page);
    check('wake: without window.wiiu.wake there are no buttons, no status line and no machine', ui.buttons === 0 && ui.status === '' && ui.phase === 'none', JSON.stringify(ui));
    await page.context().close();

    // Signed in, the server's MACs are asked for once and kept, with the broadcast address and no token.
    clearRequests();
    setWakeInfo([{ MacAddress: 'AA:BB:CC:DD:EE:FF', Port: 9 }, { MacAddress: 'aa-bb-cc-dd-ee-00', Port: 9 }, { MacAddress: 'nonsense' }, { MacAddress: 'AA:BB:CC:DD:EE:FF' }]);
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(FAKE_WAKE);
    await ctx.addInitScript(() => {
        window.__warns = [];
        const warn = console.warn.bind(console);
        console.warn = (...a) => {
            window.__warns.push(a.join(' '));
            warn(...a);
        };
    });
    const signed = await ctx.newPage();
    signed.on('pageerror', onPageError(check));
    await signed.goto(pageUrl);
    await sleep(signed, 2500);
    await press(signed, 'ArrowDown');
    await press(signed, 'Enter');
    await signed.keyboard.type(mockUrl);
    await press(signed, 'Enter');
    await sleep(signed, 2000);
    await signIn(signed);
    await sleep(signed, 1500);
    const kept = await signed.evaluate(() => localStorage.getItem('litefinu:wake'));
    const asked = requests().filter((r) => r.kind === 'WakeOnLanInfo');
    check('wake: signed in, the server was asked for its MACs once', asked.length === 1, String(asked.length));
    let entry = {};
    try {
        entry = JSON.parse(kept)[mockUrl] || {};
    } catch (e) {}
    check('wake: its MACs are kept, tidied and without repeats', JSON.stringify(entry.macs) === JSON.stringify(['aa:bb:cc:dd:ee:ff', 'aa:bb:cc:dd:ee:00']), kept);
    check('wake: with the console\'s broadcast address', entry.broadcast === '192.168.1.255', kept);
    const warned = await signed.evaluate(() => window.__warns.filter((w) => /litefinu: wake:/.test(w)));
    check('wake: the kept line says the count and no server address', warned.length === 1 && /2 MACs kept$/.test(warned[0]) && warned.every((w) => w.indexOf('127.0.0.1') < 0), JSON.stringify(warned));
    check('wake: the token isn\'t in what is kept', !!kept && !/mocktoken|Token|MediaBrowser/i.test(kept), kept);
    check('wake: the ask carried the app\'s authorization', asked.length === 1 && /Token="mocktoken"/.test(asked[0].auth), JSON.stringify(asked));
    await ctx.close();

    // The ask answered with an HTTP error: the saved list and its time stay, and the page logs no server address.
    const old = { macs: ['a0:b1:c2:d3:e4:f5'], broadcast: '192.168.1.255', seen: Date.now() - 2 * 86400000 };
    setWakeStatus(500);
    clearRequests();
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx2.addInitScript(FAKE_WAKE);
    await ctx2.addInitScript(
        ([u, saved]) => {
            window.__warns = [];
            const warn = console.warn.bind(console);
            console.warn = (...a) => {
                window.__warns.push(a.join(' '));
                warn(...a);
            };
            localStorage.setItem('litefinu:wake', JSON.stringify({ [u]: saved }));
        },
        [mockUrl, old]
    );
    const failed = await ctx2.newPage();
    failed.on('pageerror', onPageError(check));
    await failed.goto(pageUrl);
    await sleep(failed, 2500);
    await press(failed, 'ArrowDown');
    await press(failed, 'Enter');
    await failed.keyboard.type(mockUrl);
    await press(failed, 'Enter');
    await sleep(failed, 2000);
    await signIn(failed);
    await sleep(failed, 1500);
    const askedAgain = requests().filter((r) => r.kind === 'WakeOnLanInfo').length;
    let after = {};
    try {
        after = JSON.parse(await failed.evaluate(() => localStorage.getItem('litefinu:wake')))[mockUrl] || {};
    } catch (e) {}
    check('wake: a 500 from WakeOnLanInfo was asked', askedAgain === 1, String(askedAgain));
    check('wake: a 500 keeps the saved MACs and their time', JSON.stringify(after.macs) === JSON.stringify(old.macs) && after.seen === old.seen, JSON.stringify(after));
    const hostPort = new URL(mockUrl).host;
    const leakedHost = await failed.evaluate((h) => window.__warns.filter((w) => w.indexOf(h) >= 0).length, hostPort);
    check('wake: no warning line holds the server address', leakedHost === 0, String(leakedHost));
    await ctx2.close();

    // Six saved servers that never answer: every one is probed, and each probe is aborted when its time is up.
    const hung = [];
    for (let i = 0; i < 6; i++) {
        const h = net.createServer(() => {});
        await new Promise((resolve) => h.listen(0, '127.0.0.1', resolve));
        hung.push(h);
    }
    const saved = {};
    hung.forEach((h) => {
        saved['http://127.0.0.1:' + h.address().port] = { macs: ['a0:b1:c2:d3:e4:f5'], broadcast: '192.168.1.255', seen: Date.now() };
    });
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx3.addInitScript(FAKE_WAKE);
    await ctx3.addInitScript((data) => {
        window.__probes = [];
        const real = window.fetch.bind(window);
        window.fetch = (input, init) => {
            const u = typeof input === 'string' ? input : input && input.url;
            if (/\/System\/Info\/Public$/.test(u)) window.__probes.push({ url: u, signal: init && init.signal });
            return real(input, init);
        };
        localStorage.setItem('litefinu:wake', JSON.stringify(data));
    }, saved);
    const hangPage = await ctx3.newPage();
    hangPage.on('pageerror', onPageError(check));
    await hangPage.goto(pageUrl + '?wakePoll=300&wakeTimeout=3500&wakeGap=100');
    await sleep(hangPage, 5500);
    const probed = await hangPage.evaluate(() => {
        const first = {};
        window.__probes.forEach((p) => {
            if (!first[p.url]) first[p.url] = p;
        });
        const all = Object.keys(first);
        return { urls: all.length, aborted: all.filter((u) => first[u].signal && first[u].signal.aborted).length };
    });
    check('wake: six saved servers are all probed', probed.urls === 6, JSON.stringify(probed));
    check('wake: a probe that timed out is aborted', probed.aborted === 6, JSON.stringify(probed));
    await ctx3.close();
    hung.forEach((h) => h.close());

    setWakeStatus(0);
    setWakeInfo([{ MacAddress: 'AA:BB:CC:DD:EE:FF', Port: 9 }]);
    sleeper.server.close();
}

// A page with the discovery and wake stand-ins, a saved server that is asleep, and what's on file
// for it. Everything the pages log as a warning is kept in __warns.
async function toWakeEverywhere(url, opts = {}) {
    const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 720 } });
    await ctx.addInitScript(FAKE_DISCOVERY);
    if (opts.bridge !== false) {
        await ctx.addInitScript(FAKE_WAKE);
    }
    await ctx.addInitScript(
        ([u, macs, prefs]) => {
            window.__warns = [];
            const warn = console.warn.bind(console);
            console.warn = (...a) => {
                window.__warns.push(a.join(' '));
                warn(...a);
            };
            if (u) {
                localStorage.setItem('litefin:serverUrl', u);
                if (macs.length) localStorage.setItem('litefinu:wake', JSON.stringify({ [u]: { macs, broadcast: '192.168.1.255', seen: Date.now() } }));
            }
            Object.keys(prefs).forEach((k) => localStorage.setItem(k, prefs[k]));
        },
        [url, opts.learned || ['a0:b1:c2:d3:e4:f5'], opts.prefs || {}]
    );
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + '?wakePoll=300&wakeTimeout=3500&wakeGap=100');
    return page;
}

// Litefin's own wake call through the Luna shim, the offline page's Wake button and the X/Y action.
async function wakeEverywhereChecks() {
    const sleeper = await sleepingServer();
    const MAC = 'A0:B1:C2:D3:E4:F5';
    const luna = (page, mac) =>
        page.evaluate(
            (m) =>
                new Promise((resolve) => {
                    window.webOS.service.request('luna://org.litefin.app.service', {
                        method: 'wol',
                        parameters: { mac: m },
                        onSuccess: (r) => resolve({ ok: true, r }),
                        onFailure: (e) => resolve({ ok: false, e })
                    });
                }),
            mac
        );
    const leaked = (page) => page.evaluate(() => window.__warns.filter((w) => /a0[:-]?b1[:-]?c2[:-]?d3[:-]?e4[:-]?f5/i.test(w)).length);

    // The Luna call: one round, port 9 then 7, on the console's broadcast address.
    let page = await toWakeEverywhere(sleeper.url);
    await sleep(page, 1500);
    let got = await luna(page, MAC);
    let sends = await page.evaluate(() => window.__wake.sends);
    check('wol: the Luna call answers success with the packet count', got.ok && got.r.returnValue === true && got.r.sent === 2, JSON.stringify(got));
    check('wol: it sent port 9 then 7 to the broadcast address with the magic packet', sends.length === 2 && sends.map((s) => s.port).join() === '9,7' && sends.every((s) => s.address === '192.168.1.255' && s.packet === WAKE_VECTOR), JSON.stringify(sends.map((s) => [s.address, s.port])));
    got = await luna(page, 'nonsense');
    check('wol: a bad MAC fails with a reason and sends nothing', !got.ok && got.e.errorText === 'bad MAC' && (await page.evaluate(() => window.__wake.sends.length)) === 2, JSON.stringify(got));
    await page.evaluate(() => {
        window.__wake.refuse = 'rate';
    });
    got = await luna(page, MAC);
    check('wol: over the rate the call fails with "rate"', !got.ok && got.e.errorText === 'rate' && got.e.returnValue === false, JSON.stringify(got));
    await page.evaluate(() => {
        window.__wake.refuse = '';
        window.__wake.network = null;
    });
    got = await luna(page, MAC);
    sends = await page.evaluate(() => window.__wake.sends);
    check('wol: with no network from the engine it uses the broadcast on file for that MAC', got.ok && sends.slice(-2).every((s) => s.address === '192.168.1.255'), JSON.stringify(sends.slice(-2).map((s) => s.address)));
    const lines = await page.evaluate(() => window.__warns.filter((w) => /litefinu: wake:/.test(w)));
    check('wol: the log says sent with a count, and refused with a reason', lines.some((l) => /wake: sent, 2 packets$/.test(l)) && lines.some((l) => /wake: refused, rate$/.test(l)) && lines.some((l) => /wake: refused, bad MAC$/.test(l)), JSON.stringify(lines));
    check('wol: no log line holds the MAC', (await leaked(page)) === 0);
    await page.evaluate(() => {
        window.__wake.sends.length = 0;
    });
    await page.context().close();

    // The call lands on a page that has no wake send: the app's call fails like any other service.
    page = await toWakeEverywhere(sleeper.url, { bridge: false });
    await sleep(page, 1500);
    got = await luna(page, MAC);
    check('wol: without the engine\'s wake send the call fails', !got.ok && /no wake send/.test(got.e.errorText), JSON.stringify(got));
    await page.context().close();

    // The X/Y action end to end: key 405 (yellow, the app's key for X) goes to Litefin's own
    // sendWol handler, through the Luna call, to the bridge.
    page = await toWakeEverywhere(sleeper.url, { prefs: { 'pref:remoteYellowAction': 'sendWol', 'pref:wolMacAddress': MAC } });
    await sleep(page, 2500);
    await page.evaluate(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 405, which: 405, bubbles: true }));
    });
    await sleep(page, 1500);
    sends = await page.evaluate(() => window.__wake.sends);
    check('wol: the X action reaches the bridge with the typed MAC\'s packet', sends.length === 2 && sends.every((s) => s.packet === WAKE_VECTOR), JSON.stringify(sends.length));
    check('wol: the X action leaves no MAC in a log line', (await leaked(page)) === 0);
    await page.context().close();

    // The offline page: Litefin's own page for a saved server that didn't answer.
    page = await toWakeEverywhere(sleeper.url);
    await sleep(page, 2500);
    await go(page, '#/offline', 2500);
    let ui = await page.evaluate(() => {
        const shown = (e) => !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0;
        const kids = Array.from(document.querySelectorAll('#offline-actions > button'));
        return {
            order: kids.map((b) => b.className.split(' ').filter((c) => /retry-btn|wiiu-wake-btn|change-server-btn/.test(c))[0]),
            wakeShown: shown(document.querySelector('.offline-page .wiiu-wake-btn')),
            label: (document.querySelector('.offline-page .wiiu-wake-btn') || {}).textContent
        };
    });
    check('offline: Wake server sits between Try again and Change server', ui.order.join() === 'retry-btn,wiiu-wake-btn,change-server-btn' && ui.wakeShown && ui.label === 'Wake server: ' + sleeper.url, JSON.stringify(ui));
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'offline-wake.png') });
    }
    // The keyboard: Right from Try again lands on it, Enter presses it.
    await page.evaluate(() => document.querySelector('.offline-page .retry-btn').focus());
    await press(page, 'ArrowRight');
    const focus = await page.evaluate(() => {
        const f = document.querySelector('.focused');
        return f ? f.className : '';
    });
    check('offline: arrow right from Try again focuses Wake server', /wiiu-wake-btn/.test(focus), focus);
    await press(page, 'Enter');
    await sleep(page, 600);
    sends = await page.evaluate(() => window.__wake.sends);
    ui = await page.evaluate(() => ({ phase: window.__wiiuOverrides.wake.waker.phase, status: (document.getElementById('wiiu-wake-status') || {}).textContent }));
    check('offline: Enter sends six datagrams and the status counts up', sends.length === 6 && sends.every((s) => s.packet === WAKE_VECTOR) && ui.phase === 'waking' && /^Waking\.\.\. \d+ s$/.test(ui.status), JSON.stringify([sends.length, ui]));
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'offline-waking.png') });
    }
    // It wakes: the page presses Try again.
    await page.evaluate(() => {
        window.__retries = 0;
        document.querySelector('.offline-page .retry-btn').addEventListener('click', () => window.__retries++);
    });
    sleeper.awake = true;
    await sleep(page, 2500);
    ui = await page.evaluate(() => ({ phase: window.__wiiuOverrides.wake.waker.phase, retries: window.__retries }));
    check('offline: when the server answers the page presses Try again', ui.phase === 'awake' && ui.retries >= 1, JSON.stringify(ui));
    check('offline: no log line holds the MAC', (await leaked(page)) === 0);
    await page.context().close();

    // Touch: the button takes a tap, and the GamePad's size keeps it a full row of buttons.
    sleeper.awake = false;
    page = await toWakeEverywhere(sleeper.url, { viewport: { width: 854, height: 480 } });
    await sleep(page, 2500);
    await go(page, '#/offline', 2500);
    await page.tap('.offline-page .wiiu-wake-btn').catch(() => page.click('.offline-page .wiiu-wake-btn'));
    await sleep(page, 600);
    sends = await page.evaluate(() => window.__wake.sends);
    check('offline: a tap on Wake server sends the packets (GamePad size)', sends.length === 6, String(sends.length));
    if (process.env.WAKE_SHOTS) {
        await page.screenshot({ path: path.join(process.env.WAKE_SHOTS, 'offline-wake-gamepad.png') });
    }
    await page.context().close();

    // No MAC on file and none typed: no button on the offline page. Without the bridge: none either.
    page = await toWakeEverywhere('', {});
    await sleep(page, 2500);
    await go(page, '#/offline', 2000);
    ui = await page.evaluate(() => ({ btn: !!document.querySelector('.offline-page .wiiu-wake-btn'), shown: document.documentElement.classList.contains('wiiu-wake-can') }));
    check('offline: no MAC on file, no Wake server showing', !ui.shown, JSON.stringify(ui));
    await page.context().close();
    page = await toWakeEverywhere(sleeper.url, { bridge: false });
    await sleep(page, 2500);
    await go(page, '#/offline', 2000);
    ui = await page.evaluate(() => ({ btn: !!document.querySelector('.offline-page .wiiu-wake-btn') }));
    check('offline: without the engine\'s wake send there is no Wake server', !ui.btn, JSON.stringify(ui));
    await page.context().close();
    sleeper.server.close();
}

async function wakeMacChecks() {
    const sleeper = await sleepingServer();
    let page;
    let sends;
    // The typed MAC and the learned ones: the offline page's Wake button sends to the union, typed first.
    const TYPED = '11:22:33:44:55:66';
    const packetOf = (mac) => 'ff'.repeat(6) + mac.replace(/:/g, '').repeat(16);
    const cases = [
        ['typed only', [], TYPED, [TYPED]],
        ['learned only', ['a0:b1:c2:d3:e4:f5'], '', ['a0:b1:c2:d3:e4:f5']],
        ['both', ['a0:b1:c2:d3:e4:f5'], TYPED, [TYPED, 'a0:b1:c2:d3:e4:f5']],
        ['the same MAC in both', ['a0:b1:c2:d3:e4:f5'], 'A0-B1-C2-D3-E4-F5', ['a0:b1:c2:d3:e4:f5']]
    ];
    for (const [name, learned, typed, want] of cases) {
        page = await toWakeEverywhere(sleeper.url, { learned, prefs: typed ? { 'pref:wolMacAddress': typed } : {} });
        await sleep(page, 2500);
        await go(page, '#/offline', 2500);
        await page.evaluate(() => document.querySelector('.offline-page .wiiu-wake-btn').click());
        await sleep(page, 600);
        sends = await page.evaluate(() => window.__wake.sends);
        const order = sends.slice(0, want.length).map((x) => x.packet);
        check('wake MACs: ' + name + ' sends to ' + want.length + ' MAC' + (want.length > 1 ? 's, typed first' : ''), sends.length === 6 * want.length && order.length === want.length && sends.slice(0, want.length).every((x) => x.port === 9) && want.every((m, i) => order[i] === packetOf(m)), JSON.stringify([sends.length, sends.slice(0, want.length).map((x) => x.port)]));
        await page.context().close();
    }
}

// The lines a console run reads to see what the app tried. They go out as warnings, which the engine
// writes to log.txt.
async function connectLogChecks() {
    const A = { Id: 'aaa', Name: 'Living Room', Address: mockUrl };
    const lines = [];
    const watch = (page) =>
        page.on('console', (m) => {
            if (m.text().startsWith('litefinu: ')) {
                lines.push(m.text());
            }
        });
    const has = (re) => lines.some((l) => re.test(l));

    // Discovery: the start, a good answer, and answers thrown away with the reason.
    setPublicInfoMode('ok');
    let ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(FAKE_DISCOVERY);
    await ctx.addInitScript((a) => {
        window.__disc.alive = a;
    }, [A]);
    let page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    watch(page);
    await page.goto(pageUrl);
    await sleep(page, 900);
    await page.evaluate(() => {
        const send = (data) => window.wiiu.discovery.onevent('answer', { address: '192.168.1.9', port: 7359, data });
        send('not json');
        send(JSON.stringify({ Name: 'No id', Address: 'http://192.168.1.9:8096' }));
        send(JSON.stringify({ Id: 'zzz', Name: 'No address' }));
    });
    check('connect log: the scan start is logged', has(/^litefinu: discovery: scan 1 start accepted, UDP 7359/), JSON.stringify(lines));
    check('connect log: an accepted answer is logged with its kind of address', has(/^litefinu: discovery: answer accepted, http, loopback, port \d+$/), JSON.stringify(lines));
    check('connect log: a non-JSON answer is discarded and says so', has(/answer discarded, not JSON/));
    check('connect log: an answer with no Id is discarded and says so', has(/answer discarded, no Id/));
    check('connect log: an answer with no Address is discarded and says so', has(/answer discarded, no Address/));
    await ctx.close();

    // Connecting: the probe's path, the answer and the wizard flag, with nothing private in them.
    const connect = async (mode) => {
        setPublicInfoMode(mode);
        clearRequests();
        lines.length = 0;
        const c = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const p = await c.newPage();
        p.on('pageerror', onPageError(check));
        watch(p);
        await p.goto(pageUrl);
        await sleep(p, 2500);
        await press(p, 'ArrowDown');
        await press(p, 'Enter');
        await p.keyboard.type(mockUrl);
        await press(p, 'Enter');
        await sleep(p, 2500);
        return p;
    };
    page = await connect('ok');
    check('connect log: the probe path and kind of address are logged', has(/^litefinu: connect: probe GET \/System\/Info\/Public to http, loopback, port \d+$/), JSON.stringify(lines));
    check('connect log: a good answer logs its status and the wizard flag', has(/connect: probe ok, http 200 after \d+ ms, setup wizard done/), JSON.stringify(lines));
    check('connect log: no line holds the server address', !lines.some((l) => l.indexOf(new URL(mockUrl).host) >= 0), JSON.stringify(lines));
    check('connect log: no token or header value is in any line', !lines.some((l) => /token|authorization|mediabrowser|x-emby/i.test(l)), JSON.stringify(lines));
    await page.context().close();

    page = await connect('wizard');
    check('connect log: an unfinished setup wizard is logged', has(/setup wizard not done/), JSON.stringify(lines));
    await page.context().close();

    page = await connect('down');
    check('connect log: a non-2xx answer is logged with its status', has(/connect: probe failed, http 503/), JSON.stringify(lines));
    await page.context().close();

    page = await connect('html');
    check('connect log: a 200 that is not public info is logged as server not ready', has(/probe got 200 that is not public info \(content-type text\/html.*server not ready/), JSON.stringify(lines));
    const err = await page.evaluate(() => {
        const e = document.getElementById('server-error');
        return e ? { text: e.textContent, shown: e.style.display !== 'none' } : null;
    });
    check('connect log: the server screen says the server is not ready', err && err.shown && /not ready yet/.test(err.text), JSON.stringify(err));
    check('connect log: the app did not go on to the users', !requests().some((r) => r.kind === 'PublicUsers'), JSON.stringify(requests().slice(0, 5)));
    await page.context().close();

    // A server that is not there: the failure is a network error.
    setPublicInfoMode('ok');
    lines.length = 0;
    ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    watch(page);
    await page.goto(pageUrl);
    await sleep(page, 2500);
    await press(page, 'ArrowDown');
    await press(page, 'Enter');
    await page.keyboard.type('http://127.0.0.1:9');
    await press(page, 'Enter');
    await sleep(page, 2500);
    check('connect log: a refused connection is logged as a network error', has(/connect: probe failed, network error after \d+ ms/), JSON.stringify(lines));
    await ctx.close();
}

async function nearbyChecks() {
    const A = { Id: 'aaa', Name: 'Living Room', Address: mockUrl };
    const B = { Id: 'bbb', Name: 'Test Box', Address: 'http://127.0.0.1:9' };

    // Without discovery the screen is as it was: no webOS service, no refresh button, no scan.
    let page = await toServerScreen('', false);
    await sleep(page, 2500);
    check('nearby: no discovery, no window.webOS', (await page.evaluate(() => typeof window.webOS)) === 'undefined');
    check('nearby: no discovery, refresh button hidden',
        (await page.evaluate(() => getComputedStyle(document.getElementById('refresh-discovery')).display)) === 'none');
    check('nearby: no discovery, no scanning line', !(await bodyText(page)).includes('Looking for servers'));
    await page.context().close();

    // Wake without discovery: the Luna service is there for Litefin's wake calls, and a scan through
    // it fails at once, so the screen has no scan, no refresh button and no subnet probe.
    {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        await ctx.addInitScript(FAKE_WAKE);
        page = await ctx.newPage();
        page.on('pageerror', onPageError(check));
        await page.goto(pageUrl);
        await sleep(page, 1500);
        const lunaCall = (method, parameters) =>
            page.evaluate(
                ([m, p]) =>
                    new Promise((resolve) => {
                        window.webOS.service.request('luna://org.litefin.app.service', {
                            method: m,
                            parameters: p,
                            onSuccess: (r) => resolve({ ok: true, r }),
                            onFailure: (e) => resolve({ ok: false, e })
                        });
                    }),
                [method, parameters]
            );
        const got = await lunaCall('wol', { mac: 'A0:B1:C2:D3:E4:F5' });
        const sends = await page.evaluate(() => window.__wake.sends);
        check('nearby: wake without discovery, the Luna wol call sends', got.ok && sends.length === 2 && sends.map((x) => x.port).join() === '9,7', JSON.stringify(got));
        const scan = await lunaCall('discover', { subscribe: true });
        check('nearby: wake without discovery, a Luna scan fails', !scan.ok, JSON.stringify(scan));
        check('nearby: wake without discovery, refresh button hidden',
            (await page.evaluate(() => getComputedStyle(document.getElementById('refresh-discovery')).display)) === 'none');
        await sleep(page, 3500);
        check('nearby: wake without discovery, no scanning line', !(await bodyText(page)).includes('Looking for servers'));
        check('nearby: wake without discovery, no subnet probe',
            (await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /:8096\//.test(e.name)).length)) === 0);
    }
    await page.context().close();

    // Found servers fill the list, the same server twice is one card, the scan asks for port 7359 only.
    page = await toServerScreen('?nearbyTtl=7000&nearbyRescan=3000', true, [A, B, Object.assign({ from: '192.168.1.3' }, A)]);
    await sleep(page, 700);
    check('nearby: window.webOS answers the app', (await page.evaluate(() => typeof window.webOS.service.request)) === 'function');
    check('nearby: refresh button shows',
        (await page.evaluate(() => getComputedStyle(document.getElementById('refresh-discovery')).display)) !== 'none');
    check('nearby: the scan starts when the screen opens', (await page.evaluate(() => window.__disc.starts.length)) === 1);
    const opts = await page.evaluate(() => window.__disc.starts[0]);
    check('nearby: the scan is Jellyfin on UDP 7359', opts && opts.port === 7359 && opts.protocol === 'udp-json' && opts.probe === 'Who is JellyfinServer?', JSON.stringify(opts));
    const cards = await cardsOf(page);
    check('nearby: two servers in the list, the duplicate merged', cards.length === 2, JSON.stringify(cards));
    check('nearby: a card has the name and the address', cards.some((c) => c.name === 'Living Room' && c.address === mockUrl) &&
        cards.some((c) => c.name === 'Test Box' && c.address === B.Address), JSON.stringify(cards));
    check('nearby: the scanning line is out of the way once the list has servers',
        (await page.evaluate(() => getComputedStyle(document.getElementById('discovery-status')).display)) === 'none');
    await sleep(page, 3600);
    check('nearby: the list stays when the scan ends', (await cardsOf(page)).length === 2);

    // The D-pad walks the cards: down from the address field and Connect, then between the cards.
    const focusName = () => page.evaluate(() => {
        const c = document.querySelector('.server-item.focused');
        if (c) {
            return c.querySelector('.server-name').textContent;
        }
        const f = document.querySelector('.focused');
        return f ? f.id || f.className : 'none';
    });
    const seen = [];
    for (let i = 0; i < 4 && !seen.includes('Living Room'); i++) {
        await press(page, 'ArrowDown');
        seen.push(await focusName());
    }
    check('nearby: the D-pad reaches a card', seen.some((n) => n === 'Living Room' || n === 'Test Box'), JSON.stringify(seen));
    const walk = [await focusName()];
    await press(page, 'ArrowDown');
    walk.push(await focusName());
    await press(page, 'ArrowUp');
    walk.push(await focusName());
    check('nearby: the D-pad walks down and back up the cards', JSON.stringify(walk) === '["Living Room","Test Box","Living Room"]', JSON.stringify(walk));
    await press(page, 'ArrowDown');

    // Scans go on while a card has the focus, and the focus stays on the card through each one.
    const before = await page.evaluate(() => window.__disc.starts.length);
    const stayed = [];
    for (let i = 0; i < 8; i++) {
        await sleep(page, 700);
        stayed.push(await focusName());
    }
    check('nearby: rescans run with a card focused', (await page.evaluate(() => window.__disc.starts.length)) > before);
    check('nearby: the focus stays on the card through the rescans', stayed.every((n) => n === 'Test Box'), JSON.stringify(stayed));

    // Selecting a card fills in its address (an unreachable one, so the screen stays).
    check('nearby: the focus is on the second card', (await focusName()) === 'Test Box', await focusName());
    await press(page, 'Enter');
    await sleep(page, 800);
    check('nearby: selecting a card fills in the address', (await page.evaluate(() => document.getElementById('server-url').value)) === B.Address,
        await page.evaluate(() => document.getElementById('server-url').value));

    // A server that stops answering leaves the list after the next scans.
    await page.evaluate(() => {
        window.__disc.alive = window.__disc.alive.filter((s) => s.Id === 'aaa');
    });
    for (let i = 0; i < 6 && (await page.evaluate(() => !!document.querySelector('.server-item.focused'))); i++) {
        await press(page, 'ArrowUp');
    }
    check('nearby: the focus left the cards', !(await page.evaluate(() => !!document.querySelector('.server-item.focused'))));
    // A visit has 6 automatic rescans, and a slow runner spends them before this point, so the
    // check runs on a visit of its own: the screen opens with both servers, one stops answering,
    // and the list loses it within the TTL and a rescan.
    const fresh = await toServerScreen('?nearbyTtl=7000&nearbyRescan=3000', true, [A, B]);
    await sleep(fresh, 700);
    await fresh.evaluate(() => {
        window.__disc.alive = window.__disc.alive.filter((s) => s.Id === 'aaa');
    });
    let left = await cardsOf(fresh);
    for (let i = 0; i < 30 && left.length !== 1; i++) {
        await sleep(fresh, 1000);
        left = await cardsOf(fresh);
    }
    check('nearby: a server that stopped answering is gone', left.length === 1 && left[0].name === 'Living Room', JSON.stringify(left));
    await fresh.context().close();
    check('nearby: rescans ran while the screen was open', (await page.evaluate(() => window.__disc.starts.length)) >= before + 2);
    check('nearby: rescans stay inside a visit\'s allowance', (await page.evaluate(() => window.__disc.starts.length)) <= 12);
    await page.context().close();

    // Nothing answers: the scanning line, then the empty line with the way out.
    page = await toServerScreen('', true, []);
    await sleep(page, 1200);
    check('nearby: the scanning line shows during a scan', (await bodyText(page)).includes('Looking for servers'));
    const lineSize = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#discovery-status span')).fontSize));
    check('nearby: the scanning line is 16.5 px or more', lineSize >= 16.5, lineSize);
    await sleep(page, 3500);
    const empty = await bodyText(page);
    check('nearby: no servers says to type an address', empty.includes('No servers found. Type an address instead.'));
    check('nearby: the scanning line is gone after the scan', !empty.includes('Looking for servers'));
    // The refresh button scans again.
    const starts0 = await page.evaluate(() => window.__disc.starts.length);
    await page.evaluate(() => {
        window.__disc.alive = [{ Id: 'ccc', Name: 'Late One', Address: 'http://127.0.0.1:10' }];
        document.getElementById('refresh-discovery').click();
    });
    await sleep(page, 400);
    check('nearby: Refresh starts a scan', (await page.evaluate(() => window.__disc.starts.length)) === starts0 + 1);
    await sleep(page, 3500);
    check('nearby: Refresh picks up a server that came up', (await cardsOf(page)).some((c) => c.name === 'Late One'));
    await page.context().close();

    // A scan the engine couldn't run says why on the empty line, and an accepted start after it
    // goes back to the plain empty line once nothing answers.
    for (const [error, words] of [['network', "isn't connected to a network"], ['socket', "The search couldn't start"]]) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        await ctx.addInitScript(FAKE_DISCOVERY);
        await ctx.addInitScript((e) => {
            const start = window.wiiu.discovery.start;
            window.__disc.error = e;
            window.wiiu.discovery.start = function (options) {
                const ok = start.call(this, options);
                const why = window.__disc.error;
                setTimeout(() => window.wiiu.discovery.onevent('error', why ? { error: why, elapsedMs: 0, dropped: 0 } : { error: 'timeout', elapsedMs: 3000, dropped: 0 }), 50);
                return ok;
            };
        }, error);
        page = await ctx.newPage();
        page.on('pageerror', onPageError(check));
        await page.goto(pageUrl);
        await sleep(page, 4500);
        const failed = (await bodyText(page)).replace(/\s+/g, ' ');
        check('nearby: a ' + error + ' error says so on the empty line', failed.includes(words), failed.slice(0, 200));
        check('nearby: a ' + error + ' error is not the plain empty line', !failed.includes('No servers found. Type an address instead.'));
        check('nearby: a ' + error + ' error sends no subnet probe',
            (await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /:8096\//.test(e.name)).length)) === 0);
        await page.evaluate(() => {
            window.__disc.error = '';
            document.getElementById('refresh-discovery').click();
        });
        await sleep(page, 4200);
        const after = (await bodyText(page)).replace(/\s+/g, ' ');
        check('nearby: after a ' + error + ' error a scan that hears nothing is the plain empty line', after.includes('No servers found. Type an address instead.') && !after.includes(words), after.slice(0, 200));
        await ctx.close();
    }

    // The engine turning a start down leaves the screen as it is, without the old subnet probe.
    page = await toServerScreen('', true, []);
    await page.evaluate(() => {
        window.__disc.refuse = true;
        window.__disc.next = -1;
    });
    await sleep(page, 4000);
    await page.evaluate(() => document.getElementById('refresh-discovery').click());
    await sleep(page, 4200);
    check('nearby: a refused start gives an empty list', (await cardsOf(page)).length === 0);
    check('nearby: a refused start says to restart', (await bodyText(page)).includes('Restart LitefinU to look again'), (await bodyText(page)).replace(/\s+/g, ' ').slice(0, 200));
    check('nearby: a refused start no longer says to type an address only', !(await bodyText(page)).includes('No servers found. Type an address instead.'));
    check('nearby: a refused start sends no subnet probe',
        (await page.evaluate(() => performance.getEntriesByType('resource').filter((e) => /:8096\//.test(e.name)).length)) === 0);
    await page.context().close();

    // With starts coming back on a clock the line says how long until the next one.
    page = await toServerScreen('', true, []);
    await page.evaluate(() => {
        window.__disc.refuse = true;
        window.__disc.next = 15;
    });
    await sleep(page, 4000);
    await page.evaluate(() => document.getElementById('refresh-discovery').click());
    await sleep(page, 4200);
    const timed = (await bodyText(page)).replace(/\s+/g, ' ');
    check('nearby: a refused start says when it will look again', timed.includes('I can look again in 15 seconds'), timed.slice(0, 200));
    check('nearby: a timed refusal does not say to restart', !timed.includes('Restart LitefinU'));
    await page.context().close();
}

// The branding: the sign-in screens draw the lockup clear of the separator bar, no screen draws
// Litefin's fin or says Litefin for the app, and the pictures load.
const FIN_PATH = 'M19.57,91c-2.24,0-4.73-0.44';
const BAR_MARGIN = 24;
async function brandChecks(page, name) {
    await page.waitForFunction(() => {
        const i = document.querySelector('.litefinu-lockup');
        return i && i.complete;
    }, null, { timeout: 8000 }).catch(() => {});
    const m = await page.evaluate((fin) => {
        const img = document.querySelector('.litefinu-lockup');
        const hdr = document.querySelector('.login-header');
        const r = img ? img.getBoundingClientRect() : null;
        const h = hdr ? hdr.getBoundingClientRect() : null;
        const html = document.documentElement.outerHTML;
        return {
            lockup: !!img,
            nw: img ? img.naturalWidth : 0,
            right: r ? r.right : null,
            left: r ? r.left : null,
            bar: h ? h.right - 1 : null,
            panelLeft: h ? h.left : null,
            wordmark: !!document.querySelector('h1.login-logo'),
            fin: html.includes(fin),
            stock: [...document.querySelectorAll('.login-header, .sidebar-header')]
                .map((e) => e.innerText)
                .join(' ')
                .match(/\bLitefin\b(?!U)/g),
            title: document.title
        };
    }, FIN_PATH);
    check(name + ': lockup is drawn', m.lockup);
    check(name + ': lockup picture loads', m.nw > 0, m.nw);
    check(name + ': lockup is clear of the separator', m.right !== null && m.bar - m.right >= BAR_MARGIN, m.bar - m.right);
    check(name + ': lockup is inside the panel', m.left !== null && m.left >= m.panelLeft, m.left + ' vs ' + m.panelLeft);
    // The tagline is one line, inside the panel's padding with room to spare, and its size is 16.5 px
    // or more in the page (11 px on the GamePad). The 1.2 factor stands for the console's wider font.
    const t = await page.evaluate(() => {
        const e = document.querySelector('.login-tagline');
        const hdr = document.querySelector('.login-header');
        if (!e || !hdr) {
            return null;
        }
        const c = getComputedStyle(e);
        const hc = getComputedStyle(hdr);
        const rg = document.createRange();
        rg.selectNodeContents(e);
        const tr = rg.getBoundingClientRect();
        const hr = hdr.getBoundingClientRect();
        return {
            lines: Math.round(tr.height / parseFloat(c.lineHeight)),
            width: tr.width,
            inner: hr.width - parseFloat(hc.paddingLeft) - parseFloat(hc.paddingRight),
            left: tr.left - hr.left,
            right: hr.right - tr.right,
            size: parseFloat(c.fontSize),
            nowrap: c.whiteSpace
        };
    });
    check(name + ': tagline is drawn', !!t);
    if (t) {
        check(name + ': tagline is one line', t.lines === 1, t.lines);
        check(name + ': tagline does not wrap', t.nowrap === 'nowrap', t.nowrap);
        check(name + ': tagline is inside the panel with a margin', t.left >= 16 && t.right >= 16, t.left + '/' + t.right);
        check(name + ': tagline has 20 percent spare width', t.width * 1.2 <= t.inner, t.width + ' of ' + t.inner);
        check(name + ': tagline is at least 16.5 px', t.size >= 16.5, t.size);
    }
    // A light theme's page color, with the white wordmark on its backing at 4.5:1 or more.
    const backing = await page.evaluate(async () => {
        const root = document.documentElement;
        const prev = root.style.getPropertyValue('--jf-background');
        root.style.setProperty('--jf-background', '#f5f5f5');
        await new Promise((r) => setTimeout(r, 300));
        const color = getComputedStyle(document.querySelector('.litefinu-lockup')).backgroundColor;
        if (prev) root.style.setProperty('--jf-background', prev); else root.style.removeProperty('--jf-background');
        await new Promise((r) => setTimeout(r, 300));
        return { color, after: root.classList.contains('wiiu-light-page') };
    });
    const under = parseColor(backing.color);
    check(name + ': lockup has a dark backing on a light page', !!under && under.a === 1 && contrast({ r: 255, g: 255, b: 255, a: 1 }, under) >= 4.5, backing.color);
    check(name + ': lockup backing goes with a dark page', !backing.after);
    check(name + ': no Litefin wordmark heading', !m.wordmark);
    check(name + ': no Litefin fin path in the page', !m.fin);
    check(name + ': no stock Litefin name in the panels', !m.stock, JSON.stringify(m.stock));
    check(name + ': title names LitefinU', /LitefinU/.test(m.title) && !/Litefin(?!U)/.test(m.title), m.title);
}

// Card fit. The page buffer is 1280x720 on the TV and the GamePad shows that whole buffer at two
// thirds, so a card is visible on both when it is inside that rect. The page is always laid out in
// 1280x720: the UI scale is a CSS zoom on the page area, not a smaller window.
const PAGE_W = 1280;
const PAGE_H = 720;
const EDGE_MARGIN = 24;
const CARDS = [
    '.login-section:not([hidden])',
    '.login-section .text-input',
    '.login-section .btn',
    '.server-item',
    '.user-item',
    '.setting-item',
    '.settings-content-panel',
    '.details-actions .btn',
    '.details-title',
    '.library-grid .media-card',
    '.search-input-wrapper',
    '.settings-modal',
    '.modal-option-btn'
];
// A screen's cards draw as their data and pictures arrive, so a fit check that ran after a fixed
// sleep saw fewer cards on a slow machine. This waits until the count of visible cards holds for
// 600 ms (10 s at most), so the checks cover the same cards everywhere.
async function cardsSettled(page) {
    const count = () => page.evaluate((cards) => {
        let n = 0;
        for (const sel of cards) {
            for (const e of document.querySelectorAll(sel)) {
                const r = e.getBoundingClientRect();
                if (r.width >= 2 && r.height >= 2)
                    n++;
            }
        }
        return n;
    }, CARDS);
    let last = -1;
    let since = Date.now();
    const end = Date.now() + 10000;
    while (Date.now() < end) {
        const n = await count();
        if (n !== last) {
            last = n;
            since = Date.now();
        } else if (Date.now() - since >= 600) {
            break;
        }
        await page.waitForTimeout(100);
    }
}

async function fitChecks(page, name) {
    await cardsSettled(page);
    const m = await page.evaluate(
        ({ cards, vw }) => {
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
                        // a card the page area clips on the right is cut off whatever the window is
                        clipped: cr ? Math.round(r.right - cr.right) : 0
                    });
                }
            }
            return {
                scrollW: document.documentElement.scrollWidth,
                bodyScrollW: document.body.scrollWidth,
                seen,
                vw
            };
        },
        { cards: CARDS, vw: PAGE_W }
    );
    check(name + ': no horizontal overflow', m.scrollW <= PAGE_W && m.bodyScrollW <= PAGE_W, m.scrollW + '/' + m.bodyScrollW);
    for (const c of m.seen) {
        const where = name + ': ' + c.sel + ' ' + c.left + '..' + c.right;
        check(where + ' ends inside the picture with margin', c.right <= PAGE_W - EDGE_MARGIN, c.right);
        check(where + ' starts inside the picture', c.left >= 0, c.left);
        check(where + ' is not clipped on the right', c.clipped <= 1, c.clipped);
    }
    console.log('fit ' + name + ': ' + m.seen.length + ' cards');
    return m.seen.length;
}

// The Library flyout and the detail action row, which both depend on the picture size. The TV shows
// the 1280x720 page as it is and the GamePad shows the same page at 854/1280, so the layout is the
// same and the pad run checks the touch floor at its size: a control is 40 px or more there when
// it is 60 px or more in the page.
const SAFE_X = PAGE_W * 0.95;
const SAFE_Y_TOP = PAGE_H * 0.05;
const SAFE_Y_BOTTOM = PAGE_H * 0.95;
const FLOOR = 60;

function parseColor(c) {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) {
        return null;
    }
    const v = m[1].split(',').map((x) => parseFloat(x));
    return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 };
}
function over(top, under) {
    const a = top.a + under.a * (1 - top.a);
    const mix = (k) => (top[k] * top.a + under[k] * under.a * (1 - top.a)) / (a || 1);
    return { r: mix('r'), g: mix('g'), b: mix('b'), a };
}
function luminance(c) {
    const f = (v) => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(a, b) {
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

async function openAt(scale, dsf) {
    const page = await toSignIn('?scale=' + scale, dsf);
    await signIn(page);
    return page;
}

// What a flyout row looks like now: its label's text color against the row's own background, which
// can be a color with a darkening gradient over it, over the flyout's.
const rowLook = (page, index) =>
    page.evaluate((i) => {
        const box = document.getElementById('sidebar-sub-libraries');
        const row = box.querySelectorAll('.library-item')[i];
        const t = row.querySelector('.item-text');
        const cs = getComputedStyle(t);
        const rs = getComputedStyle(row);
        const r = row.getBoundingClientRect();
        const tr = t.getBoundingClientRect();
        return {
            text: t.textContent.trim(),
            shown: cs.display !== 'none' && cs.visibility === 'visible' && Number(cs.opacity) === 1 && tr.width > 0 && tr.height > 0,
            clipped: t.scrollWidth - t.clientWidth,
            inside: tr.left >= r.left && tr.right <= r.right,
            color: cs.color,
            rowBg: rs.backgroundColor,
            rowImage: rs.backgroundImage,
            boxBg: getComputedStyle(box).backgroundColor,
            height: r.height,
            focused: row.classList.contains('focused') || document.activeElement === row
        };
    }, index);

// A row's colors transition when the flyout opens and when focus moves, so a read in the middle
// sees a blend. This reads until two reads 150 ms apart match (and the row has focus when asked), 5 s at most.
async function settledRowLook(page, index, needFocus) {
    let last = await rowLook(page, index);
    const end = Date.now() + 5000;
    while (Date.now() < end) {
        await page.waitForTimeout(150);
        const now = await rowLook(page, index);
        if (JSON.stringify(now) === JSON.stringify(last) && (!needFocus || now.focused)) {
            return now;
        }
        last = now;
    }
    return last;
}

function rowContrast(m) {
    const gradient = /linear-gradient\((rgba?\([^)]*\))/.exec(m.rowImage || '');
    let bg = over(parseColor(m.rowBg), parseColor(m.boxBg));
    if (gradient) {
        bg = over(parseColor(gradient[1]), bg);
    }
    return contrast(parseColor(m.color), bg);
}

async function flyoutChecks(page, name) {
    await page.evaluate(() => document.getElementById('sidebar-libraries').focus());
    await press(page, 'Enter');
    await page.waitForFunction(() => document.querySelectorAll('#sidebar-sub-libraries .library-item').length === 4, null, { timeout: 10000 }).catch(() => {});
    const n = await page.evaluate(() => document.querySelectorAll('#sidebar-sub-libraries .library-item').length);
    check(name + ': the flyout lists the four libraries', n === 4, n);
    check(name + ': the flyout has no game library', !(await bodyText(page)).includes('Retro Games'));
    const names = ['Movies', 'Shows', 'Music', 'Live TV'];
    for (let i = 0; i < n; i++) {
        const m = await settledRowLook(page, i, false);
        check(name + ': row ' + i + ' says ' + names[i], m.text === names[i], m.text);
        check(name + ': row ' + i + ' label is drawn', m.shown);
        check(name + ': row ' + i + ' label is not clipped', m.clipped <= 1 && m.inside, 'overflow ' + m.clipped);
        check(name + ': row ' + i + ' label contrast is at least 4.5', rowContrast(m) >= 4.5, rowContrast(m).toFixed(2));
        check(name + ': row ' + i + ' is at least ' + FLOOR + ' px tall', m.height >= FLOOR - 0.5, m.height);
    }
    const box = await page.evaluate(() => {
        const r = document.getElementById('sidebar-sub-libraries').getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, right: r.right, left: r.left };
    });
    check(name + ': the flyout is inside the safe area', box.top >= SAFE_Y_TOP - 2 && box.bottom <= SAFE_Y_BOTTOM + 2 && box.right <= SAFE_X, JSON.stringify(box));
    // The D-pad walks the rows, and the row it stands on keeps a legible label.
    for (let i = 0; i < n; i++) {
        if (i > 0) {
            await press(page, 'ArrowDown');
        }
        const m = await settledRowLook(page, i, true);
        check(name + ': the D-pad is on row ' + i, m.focused);
        check(name + ': focused row ' + i + ' label contrast is at least 4.5', rowContrast(m) >= 4.5, rowContrast(m).toFixed(2));
    }
    await press(page, 'Escape');
}

const rectsMeet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

async function rowLayout(page) {
    return page.evaluate(() => {
        const row = document.querySelector('.details-actions');
        const kids = [...row.children].filter((e) => !e.classList.contains('action-btn-tooltip-bar'));
        const shown = kids.filter((e) => getComputedStyle(e).display !== 'none');
        const box = (e) => {
            const r = e.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
        };
        const tip = row.querySelector('.action-btn-tooltip-bar');
        const text = tip && tip.querySelector('.action-btn-tooltip-text');
        const overview = document.querySelector('.details-overview');
        const moved = kids.filter((e) => e.hasAttribute('data-wiiu-more'));
        return {
            tops: shown.map((e) => e.offsetTop),
            names: shown.map((e) => e.className.split(' ').find((c) => /-btn$/.test(c)) || e.className),
            lastIsMore: shown.length > 0 && shown[shown.length - 1].classList.contains('more-btn'),
            boxes: shown.map(box),
            rowBox: box(row),
            tip: text && tip.classList.contains('visible') ? box(text) : null,
            overview: overview ? box(overview) : null,
            moved: moved.map((e) => e.getAttribute('aria-label')),
            movedHiddenInline: moved.every((e) => e.style.display === 'none')
        };
    });
}

async function rowChecks(page, name) {
    const m = await rowLayout(page);
    check(name + ': the row has buttons', m.boxes.length >= 3, m.boxes.length);
    const top = Math.min(...m.tops);
    check(name + ': the buttons are on one row', m.tops.every((t) => t - top <= 1), m.tops.join(','));
    check(name + ': More is the last button', m.lastIsMore, m.names.join(','));
    const last = m.boxes[m.boxes.length - 1];
    check(name + ': the last button ends inside the row', last.right <= m.rowBox.right + 0.5, last.right + ' vs ' + m.rowBox.right);
    const lowest = Math.max(...m.boxes.map((b) => b.bottom));
    check(name + ': the buttons end above the safe area bottom', lowest <= SAFE_Y_BOTTOM, lowest);
    check(name + ': the last button ends inside the safe area', last.right <= SAFE_X + 0.5, last.right);
    check(name + ': every button is at least ' + FLOOR + ' px', m.boxes.every((b) => b.width >= FLOOR - 0.5), m.boxes.map((b) => Math.round(b.width)).join(','));
    check(name + ': the buttons that left the row are hidden inline', m.movedHiddenInline);
    if (m.tip) {
        check(name + ': the focus label is not on a button', m.boxes.every((b) => !rectsMeet(b, m.tip)), JSON.stringify(m.tip));
        check(name + ': the focus label is below the row', m.tip.top >= Math.max(...m.boxes.map((b) => b.bottom)) - 0.5, m.tip.top);
        check(name + ': the focus label stays inside the row', m.tip.left >= m.rowBox.left - 0.5 && m.tip.right <= m.rowBox.right + 0.5, JSON.stringify([m.tip, m.rowBox]));
        check(name + ': the focus label is not on the overview', !m.overview || !rectsMeet(m.overview, m.tip), JSON.stringify([m.overview, m.tip]));
        check(name + ': the focus label is inside the picture', m.tip.left >= 0 && m.tip.right <= SAFE_X + 0.5, m.tip.left + '..' + m.tip.right);
    }
    return m;
}

let page;
try {
    // Branding on the server screen and the sign-in screen, at the TV's size and at UI scale 1.25.
    if (mine('branding')) {
        for (const scale of ['1', '1.25']) {
            const ctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H } });
            const bp = await ctx.newPage();
            await bp.goto(pageUrl + '?scale=' + scale);
            await sleep(bp, 2500);
            await brandChecks(bp, 'server screen at ' + scale);
            await press(bp, 'ArrowDown');
            await press(bp, 'Enter');
            await bp.keyboard.type(mockUrl);
            await press(bp, 'Enter');
            await sleep(bp, 2000);
            await brandChecks(bp, 'sign-in screen at ' + scale);
            await signIn(bp);
            const asked = [];
            const onReq = (r) => /\/Images\/Backdrop/.test(r.url()) && asked.push(new URL(r.url()).pathname);
            bp.on('request', onReq);
            await go(bp, '#/home', 2500);
            bp.off('request', onReq);
            const hero = await bp.evaluate(() => ({
                slides: document.querySelectorAll('.hero-item').length,
                images: document.querySelectorAll('.hero-backdrop-img').length
            }));
            check('home at ' + scale + ': a title with no backdrop asks for none', hero.slides > 0 && hero.images === 0 && asked.length === 0, JSON.stringify([hero, asked]));
            const sb = await bp.evaluate((fin) => {
                const i = document.querySelector('.sidebar-logo-img');
                return {
                    svg: !!document.querySelector('.sidebar-logo-svg') || document.documentElement.outerHTML.includes(fin),
                    nw: i ? i.naturalWidth : 0,
                    text: [...document.querySelectorAll('.sidebar-header .logo-text')].map((e) => e.textContent).join(' ')
                };
            }, FIN_PATH);
            check('sidebar at ' + scale + ': mark picture loads', sb.nw > 0, sb.nw);
            check('sidebar at ' + scale + ': no Litefin fin drawn', !sb.svg);
            check('sidebar at ' + scale + ': name says LitefinU', !/Litefin(?!U)/.test(sb.text), sb.text);
            await ctx.close();
        }
    }

    // Every screen with a card or a right-hand column, at UI scale 1 and 1.25, in the 1280x720 picture
    // the TV shows and the GamePad shows at two thirds.
    if (mine('fit')) {
        for (const scale of ['1', '1.25']) {
            setPublicUsers(5);
            const ctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H } });
            const fp = await ctx.newPage();
            fp.on('pageerror', onPageError(check));
            await fp.goto(pageUrl + '?scale=' + scale);
            await sleep(fp, 2500);
            const tag = 'scale ' + scale;
            let n = await fitChecks(fp, 'server screen, ' + tag);
            await press(fp, 'ArrowDown');
            await press(fp, 'Enter');
            await fp.keyboard.type(mockUrl);
            await press(fp, 'Enter');
            await sleep(fp, 2000);
            n += await fitChecks(fp, 'profile screen, ' + tag);
            await press(fp, 'Enter');
            await sleep(fp, 800);
            n += await fitChecks(fp, 'sign-in form, ' + tag);
            setPublicUsers(1);
            await fp.keyboard.type('viewer');
            await press(fp, 'ArrowDown');
            await press(fp, 'Enter');
            await fp.keyboard.type('viewer');
            await press(fp, 'Enter');
            await sleep(fp, 3500);
            n += await fitChecks(fp, 'home, ' + tag);
            for (const [label, hash] of [
                ['library', '#/library/b0000000000000000000000000000001'],
                ['search', '#/search'],
                ['details', '#/details/c0000000000000000000000000000001'],
                ['settings', '#/settings']
            ]) {
                await go(fp, hash, 2500);
                n += await fitChecks(fp, label + ', ' + tag);
            }
            await go(fp, '#/settings', 2000);
            const tabNames = await fp.evaluate(() => [...document.querySelectorAll('.settings-menu-btn')].map((b) => b.getAttribute('data-tab')));
            check('settings tabs to measure', tabNames.length >= 8, tabNames.length);
            for (const t of tabNames) {
                if (t === 'debug') {
                    continue;
                }
                await fp.evaluate((t) => {
                    const b = [...document.querySelectorAll('.settings-menu-btn')].find((x) => x.getAttribute('data-tab') === t);
                    if (b) {
                        b.click();
                    }
                }, t);
                await sleep(fp, 500);
                n += await fitChecks(fp, 'settings ' + t + ', ' + tag);
            }
            await fp.evaluate(() => {
                const b = [...document.querySelectorAll('.settings-menu-btn')].find((x) => x.getAttribute('data-tab') === 'display');
                if (b) {
                    b.click();
                }
            });
            await sleep(fp, 500);
            await fp.evaluate(() => {
                const b = document.querySelector('[id$="-select-btn"]');
                if (b) {
                    b.click();
                }
            });
            await sleep(fp, 800);
            const dialog = await fp.evaluate(() => !!document.querySelector('.settings-modal'));
            check('a settings dialog opens, ' + tag, dialog);
            n += await fitChecks(fp, 'settings dialog, ' + tag);
            check('card fit looked at cards, ' + tag, n >= 20, n);
            if (scale === '1') {
                // The [wiiu-fit] line names a box an ancestor's overflow cuts off, and a box past the
                // picture's edge goes out as a warning, which is what log.txt keeps.
                const fitLines = [];
                fp.on('console', (m) => {
                    if (m.text().startsWith('[wiiu-fit]')) {
                        fitLines.push({ type: m.type(), text: m.text() });
                    }
                });
                await fp.evaluate(() => {
                    const host = document.getElementById('page-container');
                    const clip = document.createElement('div');
                    clip.className = 'fit-test-clip';
                    clip.style.cssText = 'position:relative;width:200px;height:40px;overflow:hidden';
                    const wide = document.createElement('div');
                    wide.className = 'fit-test-wide';
                    wide.style.cssText = 'width:600px;height:20px';
                    clip.appendChild(wide);
                    host.appendChild(clip);
                    window.dispatchEvent(new Event('hashchange'));
                });
                await sleep(fp, 2300);
                const inside = fitLines[fitLines.length - 1];
                check('fit line: a clipped box is named', inside && inside.text.includes('clips=fit-test-wide>fit-test-clip'), JSON.stringify(inside));
                check('fit line: a margin inside the picture is a log line', inside && inside.type === 'log' && /margin=\d/.test(inside.text), JSON.stringify(inside));
                await fp.evaluate(() => {
                    const out = document.createElement('div');
                    out.className = 'fit-test-out';
                    out.style.cssText = 'position:absolute;left:900px;top:100px;width:400px;height:20px';
                    document.getElementById('page-container').appendChild(out);
                    window.dispatchEvent(new Event('hashchange'));
                });
                await sleep(fp, 2300);
                const past = fitLines[fitLines.length - 1];
                check('fit line: a box past the picture is a warning', past && past.type === 'warning' && /margin=-\d/.test(past.text) && past.text.includes('by=fit-test-out'), JSON.stringify(past));
                // A scroll row of 500 cards is cut off at its 200th child, so the walk doesn't touch
                // them all, and the right-edge clip is still named.
                const total = await fp.evaluate(() => {
                    const row = document.createElement('div');
                    row.className = 'fit-test-row';
                    row.style.cssText = 'display:flex;width:200px;height:30px;overflow-x:auto';
                    for (let i = 0; i < 500; i++) {
                        const item = document.createElement('div');
                        item.className = 'fit-test-item';
                        item.style.cssText = 'flex:none;width:150px;height:20px';
                        row.appendChild(item);
                    }
                    document.getElementById('page-container').appendChild(row);
                    window.dispatchEvent(new Event('hashchange'));
                    return document.getElementById('page-container').querySelectorAll('*').length;
                });
                await sleep(fp, 2300);
                const rowLine = fitLines[fitLines.length - 1];
                const seen = Number(((rowLine && rowLine.text.match(/ seen=(\d+)/)) || [])[1]);
                check('fit line: a long scroll row still names its clip', rowLine && rowLine.text.includes('fit-test-item>fit-test-row'), JSON.stringify(rowLine));
                check('fit line: a long scroll row is not walked whole', seen > 0 && seen < total - 200, seen + ' of ' + total);
            }
            await ctx.close();
        }
    }

    // The Library flyout and the action row of every kind of detail page, TV and GamePad, scale 1 and 1.25.
    if (mine('flyout')) {
        const movedByCase = {};
        for (const [size, dsf] of [['tv', 1], ['pad', 854 / 1280]]) {
            for (const scale of ['1', '1.25']) {
                const tag = size + ' at ' + scale;
                const dp = await openAt(scale, dsf);
                await go(dp, '#/home', 2500);
                await flyoutChecks(dp, 'flyout, ' + tag);
                for (const key of Object.keys(VARIANTS)) {
                    await go(dp, '#/details/' + VARIANTS[key].Id, 2400);
                    const m = await rowChecks(dp, 'details ' + key + ', ' + tag);
                    movedByCase[key + ' ' + tag] = m.moved.length;
                }
                await dp.context().close();
            }
        }
        check('some detail rows fit without moving anything', Object.values(movedByCase).some((n) => n === 0));
        console.log('moved into More: ' + JSON.stringify(Object.fromEntries(Object.entries(movedByCase).filter(([, n]) => n > 0))));
    }

    // The D-pad walks the row without landing on a hidden button, and a moved action is in the More
    // menu and runs from it.
    if (mine('dpad')) {
        {
            const dp = await openAt('1.25', 1);
            await go(dp, '#/details/' + VARIANTS.resumableEpisode.Id, 2600);
            const moved = (await rowLayout(dp)).moved;
            check('the worst case moves some actions into More', moved.length >= 1, moved.length);
            await dp.evaluate(() => {
                window.__runs = [];
                document.querySelectorAll('.details-actions [data-wiiu-more]').forEach((b) => {
                    b.addEventListener('click', () => window.__runs.push(b.getAttribute('aria-label')));
                });
            });
            const seen = [];
            for (let i = 0; i < 12; i++) {
                const f = await dp.evaluate(() => {
                    const e = document.querySelector('.details-actions .focused') || document.activeElement;
                    return { cls: e.className, shown: getComputedStyle(e).display !== 'none', label: e.getAttribute('aria-label') };
                });
                seen.push(f);
                await press(dp, 'ArrowRight');
            }
            check('the D-pad never lands on a hidden button', seen.every((f) => f.shown), JSON.stringify(seen.filter((f) => !f.shown)));
            check('the D-pad reaches More', seen.some((f) => /more-btn/.test(f.cls)));
            await dp.evaluate(() => document.querySelector('.more-btn').click());
            await sleep(dp, 900);
            const labels = await dp.evaluate(() => [...document.querySelectorAll('#details-more-menu .modal-option-btn')].map((b) => b.textContent.trim()));
            check('the More menu lists every moved action', moved.every((l) => labels.includes(l)), JSON.stringify([moved, labels]));
            const target = moved[0];
            for (let i = 0; i < 40; i++) {
                const here = await dp.evaluate(() => {
                    const f = document.querySelector('#details-more-menu .focused');
                    return f ? f.textContent.trim() : '';
                });
                if (here === target) {
                    break;
                }
                await press(dp, 'ArrowDown');
            }
            await press(dp, 'Enter');
            await sleep(dp, 700);
            const after = await dp.evaluate(() => ({ runs: window.__runs, open: !!document.querySelector('#details-more-menu.visible') }));
            check('choosing a moved action runs it', after.runs.length === 1 && after.runs[0] === target, JSON.stringify(after.runs));
            check('choosing a moved action closes the menu', !after.open);
            await dp.context().close();
        }
    }

    // Sign-in wording and the saved settings.
    if (mine('signin')) {
        page = await toSignIn();
        let text = await bodyText(page);
        check('tagline says Wii U', /Jellyfin Client for the Wii U/.test(text), JSON.stringify(text.slice(0, 80)));
        check('no Tizen or WebOS on the sign-in screen', !/Tizen|WebOS/i.test(text));
        const prefs = await page.evaluate(() => {
            const out = {};
            ['pref:checkForUpdates', 'pref:enableWolOnStartup', 'pref:enableWolOnTimeout', 'pref:enableWolOnServerScan', 'pref:enableWolExtendedWait', 'pref:confirmExit', 'player:enableBackgroundService'].forEach((k) => {
                out[k] = localStorage.getItem(k);
            });
            return out;
        });
        Object.keys(prefs).forEach((k) => check(k + ' is false', prefs[k] === 'false', prefs[k]));
        const sizes = await page.evaluate(() =>
            [...document.querySelectorAll('.login-actions .btn')].map((b) => Math.round(b.getBoundingClientRect().height)).filter((x) => x > 0)
        );
        check('sign-in buttons are at least 66 px', sizes.length > 0 && sizes.every((h) => h >= 66), sizes.join(','));

        // The locale files, in another language: Tizen and WebOS wording goes, the color labels change.
        const de = await page.evaluate(async () => {
            const [keys, values] = await Promise.all(['_keys', 'de'].map(name =>
                fetch('/locales/' + name + '.json').then(res => res.json())));
            const dict = Object.fromEntries(keys.map((key, i) => [key, values[i]]));
            window.__wiiuOverrides.patchLocale(dict);
            return { LabelRemoteRed: dict.LabelRemoteRed, LitefinTagline: dict.LitefinTagline };
        });
        check('low memory layout and no cached pages', await page.evaluate(() =>
            document.documentElement.dataset.lowVram === 'true' && window.router.isKeepAliveDisabled() &&
            document.documentElement.dataset.deviceType !== 'tv'));
        check('de locale: red label', de.LabelRemoteRed === 'X Button Action', de.LabelRemoteRed);
        check('de locale: tagline has no Tizen', !/Tizen|WebOS/i.test(de.LitefinTagline || ''), de.LitefinTagline);

        // Home: B stays in the page. Signed in, on the home route, Escape never reaches the app.
        await signIn(page);
        await go(page, '#/home', 2500);
        await page.evaluate(() => {
            window.__escapes = 0;
            document.addEventListener('keydown', (e) => {
                if (e.keyCode === 27) {
                    window.__escapes++;
                }
            });
        });
        await press(page, 'Escape');
        check('B on Home is eaten', (await page.evaluate(() => window.__escapes)) === 0, await page.evaluate(() => location.hash));
        await go(page, '#/search');
        await press(page, 'Escape');
        check('B elsewhere still reaches the app', (await page.evaluate(() => window.__escapes)) === 1);

        // A Seerr trailer button, added the way the page adds one, stays hidden.
        const seerr = await page.evaluate(async () => {
            const b = document.createElement('button');
            b.className = 'btn btn-action seerr-trailer-btn';
            b.textContent = 'Trailer';
            document.getElementById('page-container').appendChild(b);
            await new Promise((r) => setTimeout(r, 100));
            return getComputedStyle(b).display;
        });
        check('Seerr trailer button is hidden', seerr === 'none', seerr);

        // The offline page's exit button.
        await go(page, '#/offline');
        const exitDisplay = await page.evaluate(() => {
            const b = document.querySelector('.exit-btn');
            return b ? getComputedStyle(b).display : 'missing';
        });
        check('Exit Application button is hidden', exitDisplay === 'none', exitDisplay);

        // The library: floors, two-line titles, the header coming back into view.
        await go(page, '#/library/b0000000000000000000000000000001', 3000);
        const lib = await page.evaluate(() => {
            const h = (sel) => [...document.querySelectorAll(sel)].map((e) => Math.round(e.getBoundingClientRect().height)).filter((x) => x > 0);
            const fs = (sel) => [...document.querySelectorAll(sel)].map((e) => parseFloat(getComputedStyle(e).fontSize));
            const t = document.querySelector('.media-card .card-title');
            const ts = t && getComputedStyle(t);
            return {
                tabs: h('.tab-btn'),
                controls: h('.control-btn'),
                letters: h('.alpha-btn'),
                letterWidths: [...document.querySelectorAll('.alpha-btn')].map((e) => Math.round(e.getBoundingClientRect().width)).filter((x) => x > 0),
                subtitle: fs('.media-card .card-subtitle'),
                count: fs('.count-indicator'),
                clamp: ts && ts.webkitLineClamp,
                wrap: ts && ts.whiteSpace,
                cards: document.querySelectorAll('.media-card').length
            };
        });
        check('the mock library shows cards', lib.cards >= 3, lib.cards);
        check('tabs are at least 66 px', lib.tabs.length > 0 && lib.tabs.every((x) => x >= 66), lib.tabs.join(','));
        check('toolbar buttons are at least 66 px', lib.controls.length > 0 && lib.controls.every((x) => x >= 66), lib.controls.join(','));
        check('letters are at least 66 px', lib.letters.length > 0 && lib.letters.every((x) => x >= 66), lib.letters.join(','));
        check('letters are at least 66 px wide', lib.letterWidths.length > 0 && lib.letterWidths.every((x) => x >= 66), lib.letterWidths.join(','));
        check('card year line is at least 16.5 px', lib.subtitle.length > 0 && lib.subtitle.every((x) => x >= 16.5), lib.subtitle.join(','));
        check('count line is at least 16.5 px', lib.count.length > 0 && lib.count.every((x) => x >= 16.5), lib.count.join(','));
        check('card titles take two lines', lib.clamp === '2' && lib.wrap === 'normal', lib.clamp + ' ' + lib.wrap);
        await press(page, 'ArrowDown', 3);
        const scrolled = await page.evaluate(() => document.getElementById('library-scroll-container').scrollTop);
        await press(page, 'ArrowUp', 6);
        await sleep(page, 700);
        const top = await page.evaluate(() => {
            const f = document.querySelector('.focused');
            return { scroll: document.getElementById('library-scroll-container').scrollTop, tab: document.querySelector('.tab-btn').getBoundingClientRect().top, focused: f ? f.className : '' };
        });
        check('the library scrolled while going down', scrolled > 0, scrolled);
        check('the tab row is back in view after going up', top.scroll === 0 && top.tab >= 0, JSON.stringify(top));

        // Every library opens on its first tab with the page at the top, and each tab view does too.
        // FOCUS_SHOTS=<dir> saves the opened library of each.
        const libState = () =>
            page.evaluate(() => {
                const f = document.querySelector('.focused');
                const sc = document.getElementById('library-scroll-container');
                const first = document.querySelector('#library-tabs .tab-btn, #library-controls button');
                return { focus: f ? f.className + '|' + (f.getAttribute('data-type') || f.id) : '', first: first ? first.getAttribute('data-type') || first.id : '', onFirst: !!f && f === first, scroll: sc ? sc.scrollTop : -1, card: !!(f && f.closest('.media-card')), cards: document.querySelectorAll('.media-card').length };
            });
        for (const id of ['1', '2', '3']) {
            const tag = 'library ' + id;
            // Opened from another page, the way the app comes back to a library it has shown.
            await go(page, '#/search', 800);
            await go(page, '#/library/b000000000000000000000000000000' + id, 3000);
            const s0 = await libState();
            if (process.env.FOCUS_SHOTS) {
                await page.screenshot({ path: path.join(process.env.FOCUS_SHOTS, 'library-' + id + '.png') });
            }
            check(tag + ': opens on its first tab or button, not a card', s0.onFirst && !s0.card, JSON.stringify(s0));
            check(tag + ': opens with the page at the top', s0.scroll === 0, JSON.stringify(s0));
            const types = await page.evaluate(() => Array.from(document.querySelectorAll('#library-tabs .tab-btn')).map((b) => b.getAttribute('data-type')));
            for (const t of types) {
                await page.evaluate((t) => document.querySelector('#library-tabs .tab-btn[data-type="' + t + '"]').click(), t);
                await sleep(page, 1200);
                const s1 = await libState();
                // An empty view puts the focus on its own button, which the app scrolls to.
                if (!s1.cards) {
                    continue;
                }
                check(tag + ' ' + t + ': focus is not on a card and the page is at the top', !s1.card && s1.scroll === 0, JSON.stringify(s1));
            }
        }

        // Settings: every tab, the rows that don't apply are hidden, the wording is the GamePad's.
        await go(page, '#/settings', 2500);
        const tabs = await page.evaluate(() => document.querySelectorAll('.settings-menu-btn').length);
        check('settings has its tabs', tabs >= 8, tabs);
        const rows = [
            '#toggle-wol-on-startup', '#toggle-wol-on-timeout', '#toggle-wol-on-scan', '#toggle-wol-extended-wait', '#wol-mac-container',
            '#display-scale-select-btn',
            '#toggle-debug-movi-logs', '#toggle-debug-exoplayer-logs',
            '#osd-hdr-color-select-btn', '#osd-hdr-brightness', '#osd-dovi-brightness',
            '#toggle-low-vram-mode', '#toggle-disable-keep-alive', '#toggle-disable-css-pruning',
            '#toggle-library-load-all-posters', '#toggle-library-poster-prefetch', '#play-queue-episode-limit-select-btn',
            '#toggle-focus-first-item-library', '#sidebar-logo-color-select-btn',
            '#time-format-select-btn', '#player-backend-select-btn', '#hevc-force-select-btn', '#hdr-force-select-btn',
            '#dv-force-select-btn', '#av1-force-select-btn', '#vp9-force-select-btn', '#dts-force-select-btn',
            '#truehd-force-select-btn', '#eac3-force-select-btn', '#mp2-force-select-btn', '#transcode-audio-codec-select-btn',
            '#toggle-background-service', '#trailer-playback-select-btn', '#toggle-trailer-auto-chain',
            '#ass-renderer-select-btn', '#pgs-playback-mode-select-btn', '#toggle-hover-scroll-nav', '#toggle-hover-trickplay',
            '#toggle-check-updates', '#btn-check-updates', '#toggle-confirm-exit'
        ];
        const found = {};
        let allText = '';
        let descSizes = [];
        for (let i = 0; i < tabs; i++) {
            // The debug tab lists the app's module names, Tizen ones among them.
            const tab = await page.evaluate(i => document.querySelectorAll('.settings-menu-btn')[i].dataset.tab, i);
            await page.evaluate((i) => document.querySelectorAll('.settings-menu-btn')[i].click(), i);
            await sleep(page, 500);
            const seen = await page.evaluate((rows) => {
                const out = {};
                rows.forEach((sel) => {
                    const el = document.querySelector(sel);
                    if (el) {
                        const row = el.closest('.setting-item');
                        out[sel] = row ? getComputedStyle(row).display : 'norow';
                    }
                });
                const titles = [...document.querySelectorAll('.setting-section-title')].filter((t) => getComputedStyle(t).display !== 'none').map((t) => t.getAttribute('data-i18n'));
                const opts = [...document.querySelectorAll('[data-options]')].map((b) => b.getAttribute('data-options')).join(' ');
                const sizes = [...document.querySelectorAll('.setting-description')].filter((e) => e.offsetParent).map((e) => parseFloat(getComputedStyle(e).fontSize));
                const btns = [...document.querySelectorAll('.setting-action-btn')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height));
                return { out, titles, opts, text: document.getElementById('page-container').innerText, sizes, btns };
            }, rows);
            Object.assign(found, seen.out);
            if (tab === 'display') {
                check('Time keeps browser and server sync without a TV clock', seen.titles.includes('Time') &&
                    await page.evaluate(() => {
                        const time = document.getElementById('time-source-select-btn');
                        return time.offsetParent && JSON.parse(time.dataset.options).map(o => o.value).join() === 'browser,server' &&
                            !!document.getElementById('time-timezone-select-btn');
                    }));
            }
            if (tab === 'plugins') {
                check('plugins keep server status and hide the browser shortcut', await page.evaluate(() =>
                    !!document.getElementById('seerr-status-card').offsetParent &&
                    getComputedStyle(document.getElementById('btn-open-dashboard')).display === 'none'));
            }
            if (tab === 'player') {
                const choices = await page.evaluate(() => ['max-resolution', 'allowed-audio-channels', 'transcode-max-audio-channels']
                    .map(id => JSON.parse(document.getElementById(id + '-select-btn').dataset.options).map(o => o.value).join(',')));
                check('supported video and audio options', choices.join('|') === 'auto,1920x1080,1280x720|-1,6,2,1|-1,2,1', choices.join('|'));
            }
            if (tab !== 'debug') allText += '\n' + seen.text + '\n' + seen.opts;
            descSizes = descSizes.concat(seen.sizes);
            ['WakeOnLanTitle', 'PlaybackCompatibility', 'AdvancedCodecSettings', 'TrailersSettings', 'Updates'].forEach((t) =>
                check('section title ' + t + ' is hidden on tab ' + i, !seen.titles.includes(t))
            );
            check('settings buttons are at least 66 px on tab ' + i, seen.btns.every((x) => x >= 66), seen.btns.join(','));
        }
        rows.forEach((sel) => {
            check('settings row ' + sel + ' exists in the app', sel in found, 'missing: the app may have changed it');
            check('settings row ' + sel + ' is hidden', found[sel] === 'none', found[sel]);
        });
        check('no Tizen, WebOS or Wake-on-LAN text in settings', !/Tizen|WebOS|Wake-on-LAN|Send Wake/i.test(allText), (allText.match(/[\s\S]{0,30}(Tizen|WebOS|Wake-on-LAN|Send Wake)[\s\S]{0,30}/i) || [''])[0]);
        check('X Button Action label', /X Button Action/.test(allText));
        check('Right Stick Press Action label', /Right Stick Press Action/.test(allText));
        check('no Red Button Action label', !/Red Button|Green Button|Yellow Button|Blue Button/.test(allText));
        check('setting descriptions are at least 16.5 px', descSizes.length > 0 && descSizes.every((x) => x >= 16.5), descSizes.join(','));
        await page.context().close();
    }

    // The About card credits Litefin first, then the Wii U port, one line each, in every language.
    // ABOUT_SHOTS=<dir> also saves it at 1280x720 and at the GamePad's 854x480.
    if (mine('about')) {
        for (const [id, dsf, locale] of [['tv', 1, 'en-US'], ['pad', 854 / 1280, 'tr-TR']]) {
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf, locale });
            page = await ctx.newPage();
            await page.goto(pageUrl);
            await sleep(page, 2500);
            await press(page, 'ArrowDown');
            await press(page, 'Enter');
            await page.keyboard.type(mockUrl);
            await press(page, 'Enter');
            await sleep(page, 2000);
            await signIn(page);
            await go(page, '#/settings', 2500);
            await page.evaluate(() => {
                const b = [...document.querySelectorAll('.settings-menu-btn')].find((x) => x.getAttribute('data-tab') === 'about');
                if (b) {
                    b.click();
                }
            });
            await sleep(page, 800);
            const credits = await page.evaluate(() => {
                const e = document.querySelector('.about-credits');
                if (!e) {
                    return null;
                }
                const r = e.getBoundingClientRect();
                const lines = Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight));
                return { text: e.innerText, lines, bottom: r.bottom };
            });
            const t = credits ? credits.text.replace(/\s+/g, ' ').toLowerCase() : '';
            check('about shows the Litefin credit (' + id + ')', t.includes('litefin, developed by moazsalem'), t);
            check('about shows the Wii U port credit (' + id + ')', t.includes('wii u port by handyandy87 on github'), t);
            check('about lists Litefin before the port (' + id + ')', t.indexOf('moazsalem') >= 0 && t.indexOf('moazsalem') < t.indexOf('handyandy87'), t);
            check('about credits are two lines (' + id + ')', credits && credits.lines === 2, credits && credits.lines);
            check('about credits are on screen (' + id + ')', credits && credits.bottom <= 720, credits && credits.bottom);
            await page.click('#btn-about-plugins');
            await page.waitForSelector('.about-dialog-close-btn');
            check('plugin QR codes stay visible without external window buttons', await page.evaluate(() => {
                const modal = document.querySelector('.about-dialog-modal');
                const buttons = [...modal.querySelectorAll('.about-qr-btn')];
                return buttons.length === 2 && buttons.every(b => getComputedStyle(b).display === 'none') &&
                    [...modal.querySelectorAll('img')].filter(img => img.offsetParent).length === 2;
            }));
            await page.click('.about-dialog-close-btn');
            await sleep(page, 400);
            if (process.env.ABOUT_SHOTS) {
                await page.screenshot({ path: path.join(process.env.ABOUT_SHOTS, 'about-' + id + '.png') });
            }
            await ctx.close();
        }
    }

    if (mine('nearby')) {
        await nearbyChecks();
    }

    if (mine('connectlog')) {
        await connectLogChecks();
    }

    if (mine('wake')) {
        await wakeChecks();
        await wakeEverywhereChecks();
        await wakeMacChecks();
    }
    // Trailers: hidden without window.wiiu.trailer; with it, the button opens TrailerPlayer over the
    // YT.Player stand-in, a source that won't load steps down, and a refusal shows its words.
    if (mine('trailer')) {
        page = await toSignIn();
        await signIn(page);
        await go(page, '#/details/' + VARIANTS.series.Id, 2600);
        const plain = await page.evaluate(() => {
            const b = document.querySelector('.trailer-btn');
            return b ? getComputedStyle(b).display : 'missing';
        });
        check('trailer button hidden without wiiu.trailer', plain === 'none', plain);
        await page.context().close();

        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        await ctx.addInitScript(FAKE_TRAILER);
        await ctx.addInitScript(() => {
            window.__trailer.answers.push(
                { type: 'play', src: '/no-such-trailer.mp4', kind: 'mp4', itag: '22', client: 'VISIONOS', title: 'Made-up trailer', length: 90, steps: 0 },
                { type: 'error', message: "This trailer can't be played here", refused: false }
            );
        });
        page = await ctx.newPage();
        page.on('pageerror', onPageError(check));
        const lines = [];
        page.on('console', (m) => {
            if (m.text().startsWith('[wiiu-trailer]')) {
                lines.push(m.text());
            }
        });
        await page.goto(pageUrl);
        await sleep(page, 2500);
        await press(page, 'ArrowDown');
        await press(page, 'Enter');
        await page.keyboard.type(mockUrl);
        await press(page, 'Enter');
        await sleep(page, 2000);
        await signIn(page);
        await go(page, '#/details/' + VARIANTS.series.Id, 2600);
        const shown = await page.evaluate(() => {
            const b = document.querySelector('.trailer-btn');
            return {
                display: b ? getComputedStyle(b).display : 'missing',
                hidden: b ? b.classList.contains('hidden') : true,
                mode: localStorage.getItem('player:trailerPlaybackMode'),
                yt: !!(window.YT && window.YT.Player)
            };
        });
        check('trailer button shows with wiiu.trailer', shown.display !== 'none' && !shown.hidden, JSON.stringify(shown));
        check('trailer mode is internal_iframe', /internal_iframe/.test(shown.mode || ''), shown.mode);
        check('YT.Player is the stand-in', shown.yt);
        const seerrShown = await page.evaluate(() => {
            const b = document.createElement('button');
            b.className = 'btn btn-action seerr-trailer-btn';
            document.getElementById('page-container').appendChild(b);
            const d = getComputedStyle(b).display;
            b.remove();
            return d;
        });
        check('Seerr trailer button shows with wiiu.trailer', seerrShown !== 'none', seerrShown);
        await page.evaluate(() => document.querySelector('.trailer-btn').click());
        await sleep(page, 3000);
        const played = await page.evaluate(() => {
            const host = document.getElementById('yt-player-host');
            const m = host && host.querySelector('.wiiu-trailer-message');
            return {
                resolves: window.__trailer.resolves,
                steps: window.__trailer.steps,
                video: !!(host && host.querySelector('video')),
                message: m ? m.textContent : null
            };
        });
        check('trailer resolves the remote id', played.resolves.join() === 'aaaaaaaaaaa', JSON.stringify(played.resolves));
        check('trailer plays in a <video>', played.video, JSON.stringify(played));
        check('a source that fails steps once', played.steps.length === 1 && /media error/.test(played.steps[0]), JSON.stringify(played.steps));
        check("the app's words show, no more steps", played.message === "This trailer can't be played here", played.message);
        check('trailer page lines', lines.some((l) => l.startsWith('[wiiu-trailer] resolve aaaaaaaaaaa')) && lines.some((l) => /step 1: media error/.test(l)), lines.join(' | '));
        await press(page, 'Escape');
        await sleep(page, 800);
        const closed = await page.evaluate(() => ({ cancels: window.__trailer.cancels, overlay: !!document.querySelector('.trailer-player-overlay') }));
        check('closing the trailer cancels nothing already answered', closed.cancels.length === 0, JSON.stringify(closed));
        await ctx.close();
    }

    // The Sounds row in Settings: held by default, on and off keep, and a playing video holds the
    // sounds again. A stand-in window.wiiu.sound keeps the mute calls in __mutes.
    if (mine('sounds')) {
        for (const [id, dsf, query] of [['tv', 1, ''], ['pad', 854 / 1280, ''], ['forced', 1, '?sounds=1']]) {
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
            await ctx.addInitScript(() => {
                window.__mutes = [];
                window.wiiu = { has: () => false, sound: { mute: (on) => window.__mutes.push(!!on) } };
            });
            page = await ctx.newPage();
            page.on('pageerror', onPageError(check));
            await page.goto(pageUrl + query);
            await sleep(page, 2500);
            await press(page, 'ArrowDown');
            await press(page, 'Enter');
            await page.keyboard.type(mockUrl);
            await press(page, 'Enter');
            await sleep(page, 2000);
            await signIn(page);
            const last = () => page.evaluate(() => window.__mutes[window.__mutes.length - 1]);
            check('sounds ' + id + ': held at load unless forced', (await page.evaluate(() => window.__mutes[0])) === (id !== 'forced'));
            await go(page, '#/settings', 2500);
            const tabs = await page.evaluate(() => document.querySelectorAll('.settings-menu-btn').length);
            let found = false;
            for (let i = 0; i < tabs && !found; i++) {
                await page.evaluate((i) => document.querySelectorAll('.settings-menu-btn')[i].click(), i);
                await sleep(page, 500);
                found = await page.evaluate(() => !!document.getElementById('toggle-wiiu-sounds'));
            }
            check('sounds ' + id + ': Settings has the Sounds row', found);
            check('sounds ' + id + ': the row text comes from the locale keys', await page.evaluate(() => {
                const r = document.getElementById('wiiu-sounds-row');
                return !!r && r.querySelector('.setting-name').getAttribute('data-i18n') === 'WiiUSounds' && r.querySelector('.setting-name').textContent === 'Sounds' && /^WiiUSounds/.test(r.querySelector('.setting-description').getAttribute('data-i18n'));
            }));
            if (found) {
                const state = () => page.evaluate(() => document.getElementById('toggle-wiiu-sounds').classList.contains('active'));
                const sizes = await page.evaluate(() => [...document.querySelectorAll('.setting-description')].filter((e) => e.offsetParent).map((e) => parseFloat(getComputedStyle(e).fontSize)));
                const mine = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#wiiu-sounds-row .setting-description')).fontSize));
                check('sounds ' + id + ': the row text is the size of the other rows', sizes.every((z) => Math.abs(z - mine) < 0.01), sizes.join(',') + ' vs ' + mine);
                if (id === 'forced') {
                    check('sounds forced: the row reads On', (await state()) === true);
                    await page.evaluate(() => document.getElementById('toggle-wiiu-sounds').click());
                    check('sounds forced: the switch does nothing', (await state()) === true && (await last()) === false);
                } else {
                    check('sounds ' + id + ': the row reads Off to start', (await state()) === false);
                    await page.evaluate(() => document.getElementById('toggle-wiiu-sounds').click());
                    check('sounds ' + id + ': On plays the sounds', (await state()) === true && (await last()) === false);
                    check('sounds ' + id + ': On is kept', (await page.evaluate(() => localStorage.getItem('pref:wiiuSounds'))) === 'true');
                    await page.evaluate(() => {
                        const v = document.createElement('video');
                        document.body.appendChild(v);
                        Object.defineProperty(v, 'paused', { configurable: true, get: () => false });
                        v.dispatchEvent(new Event('play'));
                        window.__v = v;
                    });
                    check('sounds ' + id + ': a playing video holds them', (await last()) === true);
                    await page.evaluate(() => {
                        Object.defineProperty(window.__v, 'paused', { configurable: true, get: () => true });
                        window.__v.dispatchEvent(new Event('pause'));
                    });
                    check('sounds ' + id + ': pausing lets them play again', (await last()) === false);
                    await page.evaluate(() => document.getElementById('toggle-wiiu-sounds').click());
                    check('sounds ' + id + ': Off holds them', (await state()) === false && (await last()) === true);
                }
            }
            await ctx.close();
        }
    }

    // With hideExit off, the Exit buttons show, and B on Home still doesn't leave.
    if (mine('hideexit')) {
        page = await toSignIn('?hideExit=0');
        await signIn(page);
        await go(page, '#/home', 2500);
        await page.evaluate(() => {
            window.__escapes = 0;
            document.addEventListener('keydown', (e) => {
                if (e.keyCode === 27) {
                    window.__escapes++;
                }
            });
        });
        await press(page, 'Escape');
        check('hideExit off: B on Home still doesn\'t reach the app', (await page.evaluate(() => window.__escapes)) === 0);
        await page.evaluate(() => {
            const overlay = document.createElement('div'); overlay.className = 'syncplay-overlay'; document.body.appendChild(overlay);
        });
        await press(page, 'Escape');
        check('APP-013: B reaches a SyncPlay overlay on Home', (await page.evaluate(() => window.__escapes)) === 1);
        await page.evaluate(() => document.querySelector('.syncplay-overlay').remove());
        await go(page, '#/offline');
        const shown = await page.evaluate(() => {
            const b = document.querySelector('.exit-btn');
            return b ? getComputedStyle(b).display : 'missing';
        });
        check('hideExit off: Exit Application button stays hidden', shown === 'none', shown);
        await page.context().close();
    }

    // The server screen with six saved servers is taller than the picture. The GamePad gets there
    // the way the app sends it: the D-pad and left stick as arrows, the right stick as PageUp and
    // PageDown, ZL and ZR as the channel keys (428, 427) the app's table gives them, and the
    // framework's right stick scroll as wheel events.
    if (mine('initialfocus')) {
        // The server screen opens with nothing focused and no keyboard asked for. A text field taking
        // focus is what brings the keyboard up on the console, so a focusin on one stands in for it.
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const page = await ctx.newPage();
        page.on('pageerror', onPageError(check));
        await page.addInitScript(() => {
            window.__keyboard = 0;
            document.addEventListener(
                'focusin',
                (e) => {
                    if (e.target && e.target.tagName === 'INPUT') {
                        window.__keyboard++;
                    }
                },
                true
            );
        });
        const state = () =>
            page.evaluate(() => ({
                active: document.activeElement === document.body ? 'body' : document.activeElement.tagName + '#' + document.activeElement.id,
                focused: [...document.querySelectorAll('.focused')].map((e) => e.id || e.className),
                keyboard: window.__keyboard
            }));
        await page.goto(pageUrl);
        await sleep(page, 2500);
        let st = await state();
        check('initial focus: nothing is the active element after load', st.active === 'body', st.active);
        check('initial focus: nothing is drawn focused after load', st.focused.length === 0, JSON.stringify(st.focused));
        check('initial focus: no keyboard request at load', st.keyboard === 0, st.keyboard);
        await press(page, 'ArrowDown');
        st = await state();
        check('initial focus: D-pad down selects the first control', st.focused.length === 1 && st.focused[0] === 'server-url', JSON.stringify(st.focused));
        check('initial focus: moving the D-pad asks for no keyboard', st.keyboard === 0, st.keyboard);
        await page.evaluate(() => document.getElementById('server-url').blur());
        await page.click('#server-url');
        await sleep(page, 400);
        st = await state();
        check('initial focus: a tap on the field focuses it', st.active === 'INPUT#server-url', st.active);
        check('initial focus: a tap on the field asks for the keyboard', st.keyboard >= 1, st.keyboard);
        // Back on the server screen from the sign-in screen: nothing focused again.
        await page.keyboard.type(mockUrl);
        await press(page, 'Enter');
        await sleep(page, 2000);
        await page.evaluate(() => document.querySelector('.change-server-btn').click());
        await sleep(page, 1200);
        st = await state();
        check('initial focus: nothing is focused after Change server', st.active === 'body' && st.focused.length === 0, JSON.stringify(st));
        await ctx.close();
    }

    // The Server Unreachable dialog has two buttons, and a failed connect on the server screen leaves
    // one whole card and the top of the next on the first screen, at the TV size and the GamePad's
    // scaled copy of it.
    if (mine('connectscreen')) {
        for (const [size, dsf] of [['tv', 1], ['pad', 854 / 1280]]) {
            const tag = 'connect screen ' + size;
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
            await ctx.addInitScript(FAKE_DISCOVERY);
            await ctx.addInitScript(() => {
                window.__disc.alive = [
                    { Id: 'a', Name: 'Living Room', Address: 'http://127.0.0.1:9' },
                    { Id: 'b', Name: 'Den', Address: 'http://127.0.0.1:8' }
                ];
                try {
                    localStorage.setItem('litefin:serverSessions', JSON.stringify({ 'http://127.0.0.1:9': [{ userId: 'u', userName: 'U', accessToken: 't' }] }));
                } catch (e) {}
            });
            const cp = await ctx.newPage();
            cp.on('pageerror', onPageError(check));
            await cp.goto(pageUrl);
            await cp.waitForSelector('#server-url', { timeout: 30000 });
            await sleep(cp, 2000);
            // A port that was just free and is closed again refuses at once on any machine. The field is
            // filled and Connect clicked directly so a slow page can't swallow key presses.
            await cp.evaluate((url) => {
                const i = document.getElementById('server-url');
                i.removeAttribute('readonly');
                i.value = url;
                i.dispatchEvent(new Event('input', { bubbles: true }));
                i.dispatchEvent(new Event('change', { bubbles: true }));
            }, 'http://127.0.0.1:' + await freePort());
            await cp.click('.connect-btn');
            // The failure's time depends on the machine, so wait for the line instead of a fixed delay.
            await cp.waitForFunction(() => {
                const e = document.getElementById('server-error');
                return !!e && getComputedStyle(e).display !== 'none' && /unreachable/i.test(e.textContent || '');
            }, null, { timeout: 30000 }).catch(() => {});
            await sleep(cp, 500);
            const m = await cp.evaluate(() => {
                const area = document.getElementById('page-container').getBoundingClientRect();
                const e = document.getElementById('server-error');
                const rows = [...document.querySelectorAll('#server-list .server-item:not(.empty)')].map((x) => {
                    const r = x.getBoundingClientRect();
                    return { top: r.top, bottom: r.bottom };
                });
                return { bottom: Math.min(area.bottom, innerHeight), err: e && e.textContent, shown: !!e && getComputedStyle(e).display !== 'none', rows };
            });
            check(tag + ': the error line is showing', m.shown && /unreachable/i.test(m.err || ''), JSON.stringify(m));
            check(tag + ': two cards listed', m.rows.length >= 2, JSON.stringify(m));
            if (m.rows.length >= 2) {
                check(tag + ': the first card is whole on the screen', m.rows[0].top >= 0 && m.rows[0].bottom <= m.bottom, JSON.stringify(m));
                check(tag + ': the second card shows at least 30 px and is cut off', m.rows[1].top <= m.bottom - 30 && m.rows[1].bottom > m.bottom, JSON.stringify(m));
            }
            const order = [];
            const at = () => cp.evaluate(() => { const f = document.querySelector('.focused') || document.activeElement; return f.id || f.className; });
            await press(cp, 'ArrowUp', 5);
            order.push(await at());
            for (let i = 0; i < 3; i++) {
                await press(cp, 'ArrowDown');
                order.push(await at());
            }
            check(tag + ': Down goes field, Connect, first card, second card', /server-url/.test(order[0]) && /connect-btn/.test(order[1]) && /server-item/.test(order[2]) && /server-item/.test(order[3]) && order[2] !== order[3], JSON.stringify(order));
            // The list's own buttons sit at the right, under Proxy Headers.
            const side = [];
            await press(cp, 'ArrowUp', 5);
            for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown']) {
                await press(cp, key);
                side.push(await at());
            }
            check(tag + ': Connect, Proxy Headers, clear, refresh, then a card', /connect-btn/.test(side[0]) && /proxy-headers-btn/.test(side[1]) && /clear-saved-servers/.test(side[2]) && /refresh-discovery/.test(side[3]) && /server-item/.test(side[4]), JSON.stringify(side));
            await ctx.close();
        }

        // The offline page, reached with a saved server that doesn't answer.
        for (const [size, dsf] of [['tv', 1], ['pad', 854 / 1280]]) {
            const tag = 'unreachable dialog ' + size;
            const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
            const op = await ctx.newPage();
            op.on('pageerror', onPageError(check));
            await op.goto(pageUrl);
            await sleep(op, 2500);
            await go(op, '#/offline', 2000);
            const d = await op.evaluate(() => {
                const vis = (el) => !!el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0;
                const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
                const retry = document.querySelector('.offline-page .retry-btn');
                const change = document.querySelector('.offline-page .change-server-btn');
                const exit = document.querySelector('.offline-page .exit-btn');
                return { retry: vis(retry), change: vis(change), exit: vis(exit), a: retry && rect(retry), b: change && rect(change) };
            });
            check(tag + ': Try Again and Change Server show', d.retry && d.change, JSON.stringify(d));
            check(tag + ': no Exit Application button', !d.exit, JSON.stringify(d));
            if (d.a && d.b) {
                const apart = d.a.r <= d.b.l || d.b.r <= d.a.l || d.a.b <= d.b.t || d.b.b <= d.a.t;
                check(tag + ': the two buttons don\'t overlap', apart, JSON.stringify(d));
            }
            const names = [];
            const which = () => op.evaluate(() => { const f = document.querySelector('.focused'); return f ? f.className : ''; });
            names.push(await which());
            await press(op, 'ArrowRight');
            names.push(await which());
            await press(op, 'ArrowLeft');
            names.push(await which());
            await press(op, 'ArrowDown');
            await press(op, 'ArrowDown');
            names.push(await which());
            check(tag + ': focus moves between the two buttons and never lands on Exit', names.every((n) => !/exit/.test(n)) && /retry/.test(names[0] + names[2]) && /change/.test(names[1]), JSON.stringify(names));
            await ctx.close();
        }
    }

    if (mine('servers')) {
        for (const scale of ['1', '1.25']) {
            const ctx = await browser.newContext({ viewport: { width: PAGE_W, height: PAGE_H } });
            const sp = await ctx.newPage();
            sp.on('pageerror', onPageError(check));
            await sp.addInitScript(() => {
                const saved = {};
                for (let i = 0; i < 6; i++) {
                    saved['http://192.168.1.' + (10 + i) + ':8096'] = [{ userId: 'u' + i, userName: 'User ' + i, accessToken: 't' + i }];
                }
                try {
                    localStorage.setItem('litefin:serverSessions', JSON.stringify(saved));
                } catch (e) {}
            });
            await sp.goto(pageUrl + '?scale=' + scale);
            await sleep(sp, 2500);
            const tag = 'server screen scroll at ' + scale;
            const where = () =>
                sp.evaluate(() => {
                    const box = document.querySelector('.server-section');
                    const title = box.querySelector('.section-title').getBoundingClientRect();
                    const f = document.querySelector('.focused') || document.activeElement;
                    const r = f.getBoundingClientRect();
                    return {
                        top: box.scrollTop,
                        max: box.scrollHeight - box.clientHeight,
                        titleTop: Math.round(title.top),
                        focus: f.id || f.className,
                        focusShown: r.top >= 0 && r.bottom <= innerHeight + 1,
                        items: box.querySelectorAll('.server-item:not(.empty)').length
                    };
                });
            const channel = (code, key) =>
                sp.evaluate(
                    ([c, k]) => {
                        const t = document.activeElement || document.body;
                        t.dispatchEvent(new KeyboardEvent('keydown', { key: k, keyCode: c, which: c, bubbles: true, cancelable: true }));
                        t.dispatchEvent(new KeyboardEvent('keyup', { key: k, keyCode: c, which: c, bubbles: true, cancelable: true }));
                    },
                    [code, key]
                );
            let w = await where();
            check(tag + ': six saved servers listed', w.items === 6, w.items);
            check(tag + ': the box is taller than the picture', w.max > 100, w.max);
            check(tag + ': starts at the top with the heading shown', w.top === 0 && w.titleTop >= 0, JSON.stringify(w));
            await press(sp, 'ArrowDown', 9);
            w = await where();
            check(tag + ': arrows down reach the bottom', w.top >= w.max - 1 && w.focusShown, JSON.stringify(w));
            await press(sp, 'ArrowUp', 10);
            w = await where();
            check(tag + ': arrows up reach the top, heading shown', w.top === 0 && w.titleTop >= 0 && w.focus === 'server-url', JSON.stringify(w));
            await press(sp, 'PageDown');
            await sleep(sp, 1500);
            w = await where();
            check(tag + ': right stick down (PageDown) moves down with focus shown', w.top > 0 && w.focusShown, JSON.stringify(w));
            await press(sp, 'PageUp');
            await sleep(sp, 1500);
            w = await where();
            check(tag + ': right stick up (PageUp) moves back up', w.focusShown, JSON.stringify(w));
            await channel(427, 'ChannelUp');
            await sleep(sp, 2500);
            w = await where();
            check(tag + ': ZR goes to the bottom', w.top >= w.max - 1 && w.focusShown, JSON.stringify(w));
            await channel(428, 'ChannelDown');
            await sleep(sp, 2500);
            w = await where();
            check(tag + ': ZL goes to the top', w.top === 0 && w.titleTop >= 0 && w.focus === 'server-url', JSON.stringify(w));
            await sp.mouse.move(PAGE_W * 0.75, PAGE_H / 2);
            for (let i = 0; i < 20; i++) {
                await sp.mouse.wheel(0, 60);
                await sleep(sp, 16);
            }
            await sleep(sp, 300);
            w = await where();
            check(tag + ': wheel down scrolls the box', w.top > 0, JSON.stringify(w));
            for (let i = 0; i < 40; i++) {
                await sp.mouse.wheel(0, -60);
                await sleep(sp, 16);
            }
            await sleep(sp, 300);
            w = await where();
            check(tag + ': wheel up reaches the top', w.top === 0 && w.titleTop >= 0, JSON.stringify(w));
            await ctx.close();
        }
    }
} finally {
    await browser.close();
    serve.kill();
    mock.close();
}

reportAllowedErrors();
endSection();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
