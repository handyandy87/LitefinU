// The controls the overrides hide, in every combination of the engine's discovery, the engine's trailer
// resolver and hideExit: the selector parses (or is empty, with nothing to hide) and exactly the
// buttons that don't apply are hidden, on a page with those buttons added to it. A page error fails.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node hidden.test.mjs [dist dir]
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
    console.log('FAIL the hidden controls test took more than 3 minutes');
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
try {
    for (const discovery of [true, false]) {
        for (const trailers of [true, false]) {
            for (const hideExit of [true, false]) {
                const name = 'discovery ' + (discovery ? 'on' : 'off') + ', trailers ' + (trailers ? 'on' : 'off') + ', hideExit ' + (hideExit ? 'on' : 'off');
                const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
                await ctx.addInitScript((c) => {
                    const caps = {};
                    window.wiiu = { capabilities: caps, has: (n) => !!caps[n] };
                    if (c.discovery) {
                        caps.discovery = true;
                        window.wiiu.discovery = { start() {}, stop() {} };
                    }
                    if (c.trailers) {
                        caps.trailer = true;
                        window.wiiu.trailer = { resolve() {} };
                    }
                }, { discovery, trailers });
                const page = await ctx.newPage();
                page.on('pageerror', onPageError(check, name + ': '));
                await page.goto(pageUrl + (hideExit ? '' : '?hideExit=0'));
                await page.waitForTimeout(2500);
                const r = await page.evaluate(() => {
                    const ids = { refresh: 'refresh-discovery', trailer: 'trailer-btn', seerr: 'seerr-trailer-btn', exit: 'exit-btn' };
                    const made = {};
                    for (const k of Object.keys(ids)) {
                        const b = document.createElement('button');
                        if (k === 'refresh') {
                            b.id = ids[k];
                        } else {
                            b.className = ids[k];
                        }
                        b.textContent = k;
                        document.body.appendChild(b);
                        made[k] = b;
                    }
                    return new Promise((resolve) =>
                        setTimeout(() => {
                            const out = { selector: window.__wiiuOverrides.hiddenSelector, parses: true, shown: {} };
                            try {
                                if (out.selector) {
                                    document.querySelector(out.selector);
                                }
                            } catch (e) {
                                out.parses = false;
                            }
                            for (const k of Object.keys(made)) {
                                out.shown[k] = getComputedStyle(made[k]).display !== 'none';
                            }
                            resolve(out);
                        }, 400)
                    );
                });
                const want = { refresh: discovery, trailer: trailers, seerr: trailers, exit: false };
                check(name + ': the selector parses', r.parses, r.selector);
                check(name + ': the right buttons are hidden', JSON.stringify(r.shown) === JSON.stringify(want), JSON.stringify(r) + ' wanted ' + JSON.stringify(want));
                await ctx.close();
            }
        }
    }
} catch (e) {
    failures.push('threw: ' + (e && e.stack ? e.stack : e));
    console.log('FAIL threw: ' + (e && e.stack ? e.stack : e));
}
await browser.close();
serve.kill();
reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
