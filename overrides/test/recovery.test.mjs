// Exercises login and search recovery against delayed and failed Jellyfin responses in WebKit.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { startPageServer } from './page-server.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start, setQuickConnect, setFaults, setPublicUsers, requests, clearRequests } from './mock-jellyfin.mjs';
import { fakeStorage } from './native-stand-in.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');
const mock = await start(0);
const mockUrl = 'http://127.0.0.1:' + mock.address().port;
const { serve, url } = await startPageServer(dist);
let browser;
const deadline = setTimeout(() => { console.error('Recovery tests timed out'); process.exit(1); }, 180000).unref();

async function waitRequests(predicate) {
    for (let i = 0; i < 100; i++) {
        if (predicate(requests())) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail('Expected mock request was not sent');
}
async function connected() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript(fakeStorage);
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector('#server-url');
    await page.evaluate(async (address) => {
        const login = window.router.getCurrentPage()._realInstance;
        login._serverInput.value = address;
        await login._connectToServer();
    }, mockUrl);
    await page.waitForFunction(() => window.router.getCurrentPage()._realInstance._state === 'users');
    return page;
}
async function signedIn() {
    const page = await connected();
    await page.evaluate(async () => {
        const login = window.router.getCurrentPage()._realInstance;
        login._goToManualLogin();
        login._manualUsername.value = 'viewer';
        login._manualPassword.value = 'viewer';
        await login._handleManualLogin();
    });
    await page.waitForFunction(() => location.hash.startsWith('#/home'));
    return page;
}

try {
    browser = await webkit.launch();
    const rootContext = await browser.newContext();
    await rootContext.addInitScript(() => { window.__exits = 0; window.wiiu = { has: name => name === 'exit', exit: () => { window.__exits++; } }; });
    const rootPage = await rootContext.newPage(); await rootPage.goto(url + '?hideExit=0');
    await rootPage.waitForSelector('#server-url'); await rootPage.keyboard.press('Escape');
    assert.equal(await rootPage.evaluate(() => window.__exits), 0);
    assert.equal(await rootPage.evaluate(() => window.router.getCurrentPage()._realInstance._state), 'server');
    console.log('PASS APP-012: B stays on the root server screen with the exit bridge available');
    await rootContext.close();
    // The server screen's trash button asks before it clears every saved server and sign-in.
    const savedContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await savedContext.addInitScript(fakeStorage);
    const savedPage = await savedContext.newPage(); await savedPage.goto(url); await savedPage.waitForSelector('#server-url');
    await savedPage.evaluate((address) => {
        localStorage.setItem('litefin:serverSessions', JSON.stringify({ [address]: [{ userId: 'u1', userName: 'viewer', accessToken: 't' }] }));
    }, mockUrl);
    await savedPage.reload();
    const saved = () => savedPage.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('litefin:serverSessions') || '{}')).length);
    // A opens it, as Enter. Litefin ignores Enter for 500 ms after a mouse press.
    const open = async () => {
        await savedPage.waitForTimeout(600);
        for (const key of ['Down', 'Down', 'Down', 'Right']) {
            if (await focused() === 'clear-saved-servers') break;
            await savedPage.keyboard.press('Arrow' + key); await savedPage.waitForTimeout(200);
        }
        assert.equal(await focused(), 'clear-saved-servers');
        await savedPage.keyboard.press('Enter');
    };
    const asking = () => savedPage.locator('#clear-servers-dialog').count();
    const closed = () => savedPage.waitForSelector('#clear-servers-dialog', { state: 'detached', timeout: 3000 });
    const focused = () => savedPage.evaluate(() => document.querySelector('.focused')?.id);
    const trash = savedPage.locator('#clear-saved-servers');
    await trash.waitFor({ state: 'visible' });
    for (const [how, close] of [
        ['B', () => savedPage.keyboard.press('Escape')],
        ['Cancel', () => savedPage.keyboard.press('Enter')],
        ['a tap outside', () => savedPage.mouse.click(5, 5)]
    ]) {
        await open();
        assert.equal(await asking(), 1); assert.equal(await focused(), 'clear-servers-no');
        assert.equal(await savedPage.locator('#clear-servers-dialog h2').textContent(), 'Clear Saved Servers?');
        await close();
        await closed(); assert.equal(await saved(), 1, how);
        assert.equal(await trash.isVisible(), true, how);
        console.log('PASS clear servers: ' + how + ' keeps the saved servers');
    }
    await open(); await savedPage.keyboard.press('ArrowRight');
    assert.equal(await focused(), 'clear-servers-yes');
    await savedPage.keyboard.press('Enter');
    await closed();
    await savedPage.waitForFunction(() => localStorage.getItem('litefin:serverSessions') === '{}');
    assert.equal(await trash.isVisible(), false);
    assert.equal(await savedPage.evaluate(() => !!document.querySelector('.focused')?.offsetParent), true);
    console.log('PASS clear servers: Clear clears them and leaves the focus on the screen');
    await savedContext.close();
    setPublicUsers(2); setQuickConnect(true);
    for (const origin of ['users', 'manual']) {
        setFaults([{ path: 'Users/AuthenticateWithQuickConnect', status: 503 }]);
        const page = await connected();
        await page.evaluate(async (origin) => {
            const login = window.router.getCurrentPage()._realInstance;
            if (origin === 'manual') login._goToManualLogin(true);
            await login._startQuickConnect();
        }, origin);
        await page.waitForFunction((origin) => {
            const error = document.getElementById(origin + '-error');
            return window.router.getCurrentPage()._realInstance._state === origin && error?.textContent.includes('retry');
        }, origin);
        console.log('PASS APP-006: token failure restores ' + origin + ' with retry feedback');
        setFaults();
        await page.evaluate(async () => { await window.router.getCurrentPage()._realInstance._startQuickConnect(); });
        await page.waitForFunction(() => location.hash.startsWith('#/home'));
        console.log('PASS APP-006: retry signs in');
        await page.context().close();
    }

    setFaults([{ path: '/QuickConnect/Connect', delayMs: 8000 }]); clearRequests();
    let page = await connected();
    await page.evaluate(async () => { await window.router.getCurrentPage()._realInstance._startQuickConnect(); });
    await waitRequests((list) => list.some((request) => request.kind === 'Fault' && request.path === '/QuickConnect/Connect'));
    await page.waitForTimeout(5100);
    assert.equal(requests().filter((request) => request.kind === 'Fault' && request.path === '/QuickConnect/Connect').length, 1);
    await page.click('[data-section="quick-connect"] .back-btn');
    await page.waitForTimeout(8500);
    assert.equal(await page.evaluate(() => window.router.getCurrentPage()._realInstance._state), 'users');
    assert.equal(requests().some((request) => request.kind === 'QuickConnectExchange'), false);
    console.log('PASS APP-007: polls stay serial and Cancel invalidates a late authorized response');
    await page.context().close(); setFaults();

    setFaults([{ path: '/Sessions/Capabilities/Full', delayMs: 3000 }]);
    page = await connected();
    await page.evaluate(() => { void window.router.getCurrentPage()._realInstance._startQuickConnect(); });
    await page.waitForFunction(() => window.router.getCurrentPage()._realInstance._wiiuQuickCommitted === true, null, { timeout: 15000 });
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => window.router.getCurrentPage()._realInstance._state), 'loading');
    await page.waitForFunction(() => location.hash.startsWith('#/home'), null, { timeout: 10000 });
    console.log('PASS APP2-003: B after the exchange leaves the sign-in to finish Home');
    await page.context().close(); setFaults();

    page = await signedIn();
    await page.evaluate(() => window.router.navigate('/search'));
    await page.waitForSelector('#search-input');
    setFaults([{ path: '/Search/Hints', query: 'searchTerm=A', delayMs: 1500 }]);
    await page.evaluate(() => {
        const search = window.router.getCurrentPage()._realInstance; search._query = 'A'; void search._search();
        search._onSearchInput('B'); clearTimeout(search._debounceTimer); void search._search();
    });
    await page.waitForFunction(() => window.router.getCurrentPage()._realInstance._results?.[0]?.Name === 'B');
    await page.waitForTimeout(2000);
    assert.equal(await page.evaluate(() => window.router.getCurrentPage()._realInstance._results[0].Name), 'B');
    console.log('PASS APP-008: delayed A cannot replace B');
    setFaults([{ path: '/Search/Hints', status: 503 }]);
    await page.evaluate(async () => {
        const search = window.router.getCurrentPage()._realInstance; search._query = 'retry'; await search._search();
    });
    await page.waitForSelector('.wiiu-search-retry');
    assert.match(await page.locator('#no-results-text').textContent(), /Search failed/);
    setFaults(); await page.click('.wiiu-search-retry');
    await page.waitForFunction(() => window.router.getCurrentPage()._realInstance._results?.[0]?.Name === 'retry');
    console.log('PASS APP-009: unchanged text can be retried from the error UI');

    await page.evaluate(() => {
        localStorage.setItem('retry:keep', 'old'); localStorage.setItem('retry:drop', 'x');
        window.__storageFaults.writes = true; window.__storageFaults.removals = true;
        try { localStorage.setItem('retry:keep', 'new'); } catch (err) {}
        try { localStorage.removeItem('retry:drop'); } catch (err) {}
        try { localStorage.setItem('retry:other', 'a'); } catch (err) {}
        try { localStorage.setItem('retry:other', 'b'); } catch (err) {}
        window.__storageFaults.writes = false; window.__storageFaults.removals = false;
        localStorage.setItem('retry:other', 'c');
    });
    await page.waitForFunction(() => localStorage.getItem('retry:keep') === 'new' && localStorage.getItem('retry:drop') === null, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('retry:other')), 'c');
    console.log('PASS APP-005: refused writes and removals are tried again, and a later write wins');

    const sizes = await page.evaluate(() => {
        const button = document.createElement('button'); button.className = 'playback-info-close'; document.body.appendChild(button);
        const style = getComputedStyle(button); const sizes = [parseFloat(style.minWidth), parseFloat(style.minHeight)];
        button.remove(); return sizes;
    });
    assert.deepEqual(sizes, [66, 66]);
    console.log('PASS APP-024: Playback Info Close has a 66px hit area');
    await page.context().close();
} finally {
    clearTimeout(deadline);
    if (browser) await browser.close();
    serve.kill(); setFaults(); setQuickConnect(false);
    mock.closeAllConnections(); await new Promise((resolve) => mock.close(resolve));
}
