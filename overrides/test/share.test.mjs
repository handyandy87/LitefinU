// The Share to Miiverse button and its dialog on a details page: the button only with a
// window.wiiu.community that has post(), reached with the D-pad and touch, the question with Cancel
// then Yes, B as Cancel, the status box after Yes until the post screen has the foreground, the post
// answers, the page is hidden or the time limit passes, the words for a refusal, the refusals made
// before anything is asked, and the post's text. Litefin's built page with the overrides, the mock
// Jellyfin server, a stand-in for the engine's community and a headless WebKit, at the TV's 1280x720
// and at the GamePad's 854 px wide picture of the same buffer. A page error fails.
//
//   PLAYWRIGHT_DIR=<dir with node_modules/playwright-core> node share.test.mjs [dist dir]
//
// RENDER_DIR=<dir> also saves a picture of the question and the status box on each screen.
import { onPageError, reportAllowedErrors } from './page-errors.mjs';
import { fakeCommunity } from './native-stand-in.mjs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start as startMock, setPublicInfoMode, setImageCors, VARIANTS } from './mock-jellyfin.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] || path.join(here, '..', '..', 'web', 'src', 'dist', 'modern'));
const require = createRequire((process.env.PLAYWRIGHT_DIR || process.cwd()) + '/');
const { webkit } = require('playwright-core');

setTimeout(() => {
    console.log('FAIL the share test took more than 5 minutes');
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
const MOVIE = 'c0000000000000000000000000000001';
const ASK = 'Do you want to share this to Miiverse?';
const READY = 'Getting Miiverse ready...';
// The status box's limit in this test, through serve.py's ?shareReadyMs.
const READY_MS = 3000;

const key = async (page, k) => {
    await page.keyboard.press(k);
    await sleep(300);
};

// A signed-in page on a details screen, with the community stand-in when cfg is given.
async function open(cfg, dsf = 1, item = MOVIE) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: dsf });
    if (cfg) {
        await ctx.addInitScript(fakeCommunity, cfg);
    }
    const page = await ctx.newPage();
    page.on('pageerror', onPageError(check));
    await page.goto(pageUrl + '?shareReadyMs=' + READY_MS);
    await sleep(2500);
    await key(page, 'ArrowDown');
    await key(page, 'Enter');
    await page.keyboard.type(mockUrl);
    await key(page, 'Enter');
    await sleep(2000);
    await key(page, 'Enter');
    await page.keyboard.type('viewer');
    await key(page, 'ArrowDown');
    await key(page, 'Enter');
    await page.keyboard.type('viewer');
    await key(page, 'Enter');
    await sleep(3500);
    await details(page, item);
    return page;
}

async function details(page, id) {
    await page.evaluate((h) => {
        location.hash = h;
    }, '#/details/' + id);
    await sleep(3000);
}

// What the page shows: the button, the box and its parts, the note, the focus and the posts so far.
const seen = (page) =>
    page.evaluate(() => {
        const box = document.getElementById('wiiu-share');
        const note = document.getElementById('wiiu-share-note');
        const f = document.querySelector('.focused');
        const btn = document.querySelector('.details-actions .wiiu-share-btn');
        const posts = window.__community ? window.__community.posts : [];
        const last = posts[posts.length - 1];
        return {
            hash: location.hash,
            button: !!btn,
            buttonShown: !!btn && getComputedStyle(btn).display !== 'none',
            boxes: document.querySelectorAll('#wiiu-share').length,
            ask: box ? (box.querySelector('.wiiu-share-ask') || {}).textContent || '' : '',
            wait: box ? (box.querySelector('.wiiu-share-wait') || {}).textContent || '' : '',
            buttons: box ? [...box.querySelectorAll('button')].map((b) => b.textContent) : [],
            spinner: !!(box && box.querySelector('.wiiu-share-spin')),
            focused: f ? f.className : '',
            note: note && !note.hidden ? note.textContent : '',
            posts: window.__community ? window.__community.posts.length : 0,
            last: last ? { keys: Object.keys(last).join(), text: last.text, unproven: last.unproven } : null,
            image: window.__community && window.__community.images.length ? window.__community.images[window.__community.images.length - 1] : null,
            drawn: window.__community ? window.__community.drawn.slice() : []
        };
    });

const clearNote = (page) => page.evaluate(() => {
    const n = document.getElementById('wiiu-share-note');
    if (n) n.hidden = true;
});

// The D-pad from the row's first button to the share button.
async function reachShare(page) {
    for (let i = 0; i < 12; i++) {
        if (await page.evaluate(() => !!document.querySelector('.wiiu-share-btn.focused'))) {
            return true;
        }
        await key(page, i < 2 ? 'ArrowUp' : 'ArrowRight');
    }
    return page.evaluate(() => !!document.querySelector('.wiiu-share-btn.focused'));
}

// Computed look of a selector: fill, text, box and font size.
const look = (page, sel) =>
    page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const c = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const probe = document.createElement('i');
        probe.style.cssText = 'position:fixed;width:1px;height:1px;background:var(--jf-accent);color:var(--wiiu-focus-alt-ink);border-color:var(--wiiu-focus-alt-fill);outline-color:var(--wiiu-focus-ink)';
        document.body.appendChild(probe);
        const p = getComputedStyle(probe);
        const tokens = { accent: p.backgroundColor, altInk: p.color, altFill: p.borderTopColor, ink: p.outlineColor };
        probe.remove();
        return { bg: c.backgroundColor, color: c.color, fill: c.fill, font: parseFloat(c.fontSize), height: r.height, box: [r.left, r.top, r.right, r.bottom].map(Math.round), tokens };
    }, sel);

// A card's size and pixels: the label's purple, the band left of the logo, the logo, and the art's
// tint in the middle of the card.
const inspect = (page, url) =>
    page.evaluate(
        (url) =>
            new Promise((resolve) => {
                const img = new Image();
                img.onerror = () => resolve(null);
                img.onload = () => {
                    const cv = document.createElement('canvas');
                    cv.width = img.naturalWidth;
                    cv.height = img.naturalHeight;
                    const ctx = cv.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    const px = (x0, y0, x1, y1, fn) => {
                        const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
                        let n = 0;
                        let most = 0;
                        for (let i = 0; i < d.length; i += 4) {
                            n += fn(d[i], d[i + 1], d[i + 2]) ? 1 : 0;
                            most = Math.max(most, d[i], d[i + 1], d[i + 2]);
                        }
                        return { n, most };
                    };
                    const mid = ctx.getImageData(300, 200, 200, 40).data;
                    let r = 0;
                    let g = 0;
                    for (let i = 0; i < mid.length; i += 4) {
                        r += mid[i];
                        g += mid[i + 1];
                    }
                    resolve({
                        w: cv.width,
                        h: cv.height,
                        label: px(52, 52, 330, 90, (r, g, b) => Math.abs(r - 157) < 40 && Math.abs(g - 134) < 40 && Math.abs(b - 242) < 40).n,
                        bandLeft: px(0, 376, 590, 450, () => false).most,
                        logo: px(600, 387, 772, 435, (r, g, b) => r + g + b > 300).n,
                        green: Math.round((g - r) / (mid.length / 4))
                    });
                };
                img.src = url;
            }),
        url
    );

// The text the next card draws: each fillText on an 800x450 canvas, with its width.
const recordText = (page) =>
    page.evaluate(() => {
        window.__cardText = [];
        if (!window.__cardTextHooked) {
            window.__cardTextHooked = true;
            const fill = CanvasRenderingContext2D.prototype.fillText;
            CanvasRenderingContext2D.prototype.fillText = function (t, x, y) {
                if (this.canvas.width === 800 && this.canvas.height === 450) {
                    window.__cardText.push({ t: String(t), x, y, w: this.measureText(t).width, font: this.font });
                }
                return fill.apply(this, arguments);
            };
        }
    });

// The card for the page's item, or for item, as a data: URL, and the text it drew.
const cardFor = async (page, item) => {
    await recordText(page);
    const url = await page.evaluate(async (item) => {
        const b = document.querySelector('.details-actions .wiiu-share-btn');
        const bytes = await window.__wiiuOverrides.shareCardFor(b, item);
        if (!bytes) return null;
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return 'data:image/' + (bytes[0] === 0xff ? 'jpeg' : 'png') + ';base64,' + btoa(bin);
    }, item || null);
    return { url, text: await page.evaluate(() => window.__cardText.map((c) => c.t)), drawn: await page.evaluate(() => window.__cardText) };
};

async function tv() {
    const page = await open({ setupMs: 300, screenMs: 300 });
    let s = await seen(page);
    check('the movie row has the share button', s.button && s.buttonShown, JSON.stringify(s));
    const order = await page.evaluate(() => {
        const b = document.querySelector('.wiiu-share-btn');
        return { next: b && b.nextElementSibling ? b.nextElementSibling.className : '', label: b && b.getAttribute('aria-label') };
    });
    check('it sits before More', /more-btn/.test(order.next), order.next);
    check('it is labeled Share to Miiverse', order.label === 'Share to Miiverse', order.label);
    check('the D-pad reaches it', await reachShare(page));
    if (renderDir) await page.screenshot({ path: path.join(renderDir, 'share-button-tv.png') });

    // The question.
    await key(page, 'Enter');
    s = await seen(page);
    check('Enter opens the question', s.boxes === 1 && s.ask === ASK, JSON.stringify(s));
    check('Cancel then Yes', s.buttons.join() === 'Cancel,Yes', s.buttons.join());
    check('Yes has the focus', /wiiu-share-yes/.test(s.focused), s.focused);
    const parts = await page.evaluate(() => {
        const box = document.getElementById('wiiu-share');
        const band = box.querySelector('.wiiu-share-band');
        const path = band.querySelector('svg path');
        return { band: band.textContent.trim(), fill: path && getComputedStyle(path).fill, bandBg: getComputedStyle(band).backgroundColor };
    });
    const yes = await look(page, '.wiiu-share-yes');
    check('the band says Miiverse', parts.band === 'Miiverse', parts.band);
    check('the figure is white', parts.fill === 'rgb(255, 255, 255)', parts.fill);
    check('the band is the theme accent', parts.bandBg === yes.tokens.accent, parts.bandBg + ' vs ' + yes.tokens.accent);
    check('focused Yes takes the white fill and the alternate ink', yes.bg === yes.tokens.altFill && yes.color === yes.tokens.altInk, yes.bg + ' ' + yes.color);
    check('Yes is 66 px or more', yes.height >= 66, yes.height);
    if (renderDir) await page.screenshot({ path: path.join(renderDir, 'share-ask-tv.png') });

    // A second press of the share button adds nothing.
    await page.evaluate(() => document.querySelector('.wiiu-share-btn').click());
    s = await seen(page);
    check('a second press while it is open adds nothing', s.boxes === 1 && s.posts === 0, JSON.stringify(s));
    await key(page, 'ArrowUp');
    await key(page, 'ArrowDown');
    s = await seen(page);
    check('up and down stay in the box', s.boxes === 1 && /wiiu-share-yes/.test(s.focused), s.focused);

    // Cancel with the D-pad.
    await key(page, 'ArrowLeft');
    s = await seen(page);
    check('left moves to Cancel', /wiiu-share-cancel/.test(s.focused), s.focused);
    const cancel = await look(page, '.wiiu-share-cancel');
    check('focused Cancel takes the accent fill and the focus ink', cancel.bg === cancel.tokens.accent && cancel.color === cancel.tokens.ink, cancel.bg + ' ' + cancel.color);
    await key(page, 'ArrowRight');
    s = await seen(page);
    check('right moves back to Yes', /wiiu-share-yes/.test(s.focused), s.focused);
    await key(page, 'ArrowLeft');
    await key(page, 'Enter');
    s = await seen(page);
    check('Cancel closes it with nothing posted', s.boxes === 0 && s.posts === 0, JSON.stringify(s));
    check('Cancel gives the focus back to the share button', /wiiu-share-btn/.test(s.focused), s.focused);

    // B, and Backspace, are Cancel and never leave the page.
    for (const k of ['Escape', 'Backspace']) {
        await key(page, 'Enter');
        const before = await seen(page);
        await key(page, k);
        s = await seen(page);
        check(k + ' cancels', before.boxes === 1 && s.boxes === 0 && s.posts === 0, JSON.stringify(s));
        check(k + ' stays on the details page', s.hash === before.hash, s.hash);
        check(k + ' gives the focus back', /wiiu-share-btn/.test(s.focused), s.focused);
    }

    // Yes: the status box, the post a frame later, and the box down once the post screen is up.
    await page.keyboard.press('Enter');
    await sleep(300);
    await page.keyboard.press('Enter');
    await sleep(80);
    s = await seen(page);
    check('Yes turns the box into the status box', s.boxes === 1 && s.wait === READY && s.buttons.length === 0 && s.spinner, JSON.stringify(s));
    check('the words have three dots', s.wait === 'Getting Miiverse ready...', s.wait);
    if (renderDir) await page.screenshot({ path: path.join(renderDir, 'share-wait-tv.png') });
    await page.keyboard.press('Escape');
    await page.keyboard.press('ArrowLeft');
    s = await seen(page);
    check('keys, B included, do nothing while it shows', s.boxes === 1 && s.hash.indexOf(MOVIE) >= 0, JSON.stringify(s));
    await sleep(500);
    s = await seen(page);
    check('it goes once pending turns off', s.boxes === 0, JSON.stringify(s));
    check('one post', s.posts === 1, s.posts);
    check('the status box was drawn before the post', s.drawn[0] === true, JSON.stringify(s.drawn));
    check('the post carries the card', s.last && s.last.keys === 'text,externalImage,unproven' && s.last.unproven && s.last.unproven.externalImage === true, JSON.stringify(s.last));
    const sent = s.image ? await inspect(page, s.image) : null;
    check('the card goes as an 800x450 JPEG', s.image && s.image.startsWith('data:image/jpeg') && sent && sent.w === 800 && sent.h === 450, sent && JSON.stringify(sent));
    check('the movie text', s.last && s.last.text === "I'm watching Clip ASS Embedded MKV (2020) on Litefin right now.", s.last && s.last.text);
    check('the text has no server or id', s.last && !/127\.0\.0\.1|http|c0000|viewer/.test(s.last.text), s.last && s.last.text);
    check('focus is back on the share button', /wiiu-share-btn/.test(s.focused), s.focused);
    await sleep(600);
    s = await seen(page);
    check('a post gets no words', s.note === '', s.note);

    // Refusals and failures, after the box closes.
    for (const [answer, words] of [
        [{ result: 'refused', reason: 'community' }, "This revival's homebrew community id is not known yet."],
        [{ result: 'refused', reason: 'revival' }, 'No Miiverse revival found on this console.'],
        [{ result: 'refused', reason: 'busy' }, 'A Miiverse request is already pending.'],
        [{ result: 'refused', reason: 'text', field: 'text' }, "Miiverse didn't open. Try again."],
        [{ result: 'failed', reason: 'library' }, "Miiverse didn't open. Try again."],
        [{ result: 'failed', reason: 'screen' }, ''],
        [{ result: 'cancelled' }, '']
    ]) {
        await clearNote(page);
        await page.evaluate((a) => {
            window.__community.answer = a;
        }, answer);
        await key(page, 'Enter');
        await key(page, 'Enter');
        await sleep(900);
        s = await seen(page);
        check(answer.result + ' ' + (answer.reason || '') + ': box down', s.boxes === 0, JSON.stringify(s));
        check(answer.result + ' ' + (answer.reason || '') + ': words', s.note === words, s.note);
    }
    await clearNote(page);

    // A post screen that never comes: the box goes at the time limit, and a press while that post
    // is still out says so without asking.
    await page.evaluate(() => {
        window.__community.answer = { result: 'posted' };
        window.__community.hang = true;
    });
    await key(page, 'Enter');
    await key(page, 'Enter');
    await sleep(READY_MS - 1200);
    s = await seen(page);
    check('the box stays while pending is up', s.boxes === 1 && s.wait === READY, JSON.stringify(s));
    await sleep(1500);
    s = await seen(page);
    check('the box goes at the time limit', s.boxes === 0, JSON.stringify(s));
    await key(page, 'Enter');
    s = await seen(page);
    check('a press while a post is out asks nothing', s.boxes === 0 && s.note === 'A Miiverse request is already pending.', JSON.stringify(s));
    await page.evaluate(() => window.__community.release());
    await sleep(300);
    await clearNote(page);

    // The page going hidden takes the box down.
    await key(page, 'Enter');
    await key(page, 'Enter');
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    s = await seen(page);
    check('a hidden page takes the box down', s.boxes === 0, JSON.stringify(s));
    await page.evaluate(() => {
        delete document.hidden;
        window.__community.hang = false;
        window.__community.release();
    });
    await sleep(300);

    // Touch: the button, Cancel and Yes take taps.
    await page.click('.wiiu-share-btn');
    await sleep(200);
    s = await seen(page);
    check('a tap opens the question', s.boxes === 1 && s.ask === ASK, JSON.stringify(s));
    await page.click('.wiiu-share-cancel');
    await sleep(200);
    const posts = s.posts;
    s = await seen(page);
    check('a tap on Cancel closes it', s.boxes === 0 && s.posts === posts, JSON.stringify(s));
    await page.click('.wiiu-share-btn');
    await sleep(200);
    await page.mouse.click(5, 5);
    s = await seen(page);
    check('a tap outside the card does nothing', s.boxes === 1, JSON.stringify(s));
    await page.click('.wiiu-share-yes');
    await sleep(900);
    s = await seen(page);
    check('a tap on Yes posts', s.boxes === 0 && s.posts === posts + 1, JSON.stringify(s));

    // A row that moved the button into More: Cancel gives the focus to More.
    await page.evaluate(() => {
        const b = document.querySelector('.wiiu-share-btn');
        b.setAttribute('data-wiiu-more', '');
        b.style.display = 'none';
        b.click();
    });
    await sleep(200);
    await key(page, 'Escape');
    s = await seen(page);
    check('moved into More: Cancel gives the focus to More', s.boxes === 0 && /more-btn/.test(s.focused), s.focused);
    await page.evaluate(() => {
        const b = document.querySelector('.wiiu-share-btn');
        b.removeAttribute('data-wiiu-more');
        b.style.removeProperty('display');
    });

    // The gap: its words, then a press inside it is refused before anything is asked.
    await page.evaluate(() => {
        window.__community.answer = { result: 'refused', reason: 'gap', retryMs: 45000 };
    });
    await page.click('.wiiu-share-btn');
    await sleep(200);
    await page.click('.wiiu-share-yes');
    await sleep(600);
    s = await seen(page);
    check('a gap answer says how long', s.note === 'Miiverse needs a moment. Try again in 45 seconds.', s.note);
    const gapPosts = s.posts;
    await clearNote(page);
    await page.click('.wiiu-share-btn');
    await sleep(200);
    s = await seen(page);
    check('a press inside the gap asks nothing', s.boxes === 0 && s.posts === gapPosts && /^Miiverse needs a moment\. Try again in (44|45) seconds\.$/.test(s.note), JSON.stringify(s));

    // The other kinds of title.
    await page.evaluate(() => {
        window.__community.answer = { result: 'posted' };
    });
    for (const [name, id, text] of [
        ['series', VARIANTS.series.Id, "I'm into Mock Series (2020), watching it on Litefin."],
        ['episode', VARIANTS.episode.Id, "I'm watching Mock Series S1E2 (2020) on Litefin right now."]
    ]) {
        await details(page, id);
        const t = await page.evaluate(() => {
            const b = document.querySelector('.details-actions .wiiu-share-btn');
            return b ? window.__wiiuOverrides.shareTextFor(b) : null;
        });
        check(name + ' has the button', t !== null);
        check(name + ' text', t === text, t);
    }
    await details(page, VARIANTS.season.Id);
    s = await seen(page);
    check('a season has no button', !s.button, JSON.stringify(s));
    await page.context().close();
}

// The share card: movie, show and episode, long titles, art that fails or taints, and a card that
// throws.
async function cards() {
    const page = await open({ setupMs: 300, screenMs: 300 });
    const kinds = [
        ['movie', MOVIE, ['NOW WATCHING', 'Clip ASS Embedded MKV', '2020 \u00b7 1m']],
        ['show', VARIANTS.series.Id, ['NOW WATCHING', 'Mock Series', '2020 \u00b7 2 seasons']],
        ['episode', VARIANTS.episode.Id, ['NOW WATCHING', 'Episode 2', 'Mock Series', 'S1 E2']]
    ];
    for (const [name, id, lines] of kinds) {
        await details(page, id);
        const asked = [];
        const onReq = (r) => /\/Images\//.test(r.url()) && asked.push(new URL(r.url()).pathname);
        page.on('request', onReq);
        const c = await cardFor(page);
        page.off('request', onReq);
        // A show asks for its own poster and an episode for the series poster, nothing else (the
        // episode's can come from the page's image cache, so none is fine too).
        const want = name === 'movie' ? null : '/Items/' + VARIANTS.series.Id + '/Images/Primary';
        if (want) check(name + ': only the series poster is asked for', asked.every((u) => u === want) && asked.length <= 1, asked.join(','));
        const p = c.url ? await inspect(page, c.url) : null;
        if (renderDir && c.url) fs.writeFileSync(path.join(renderDir, 'card-' + name + '.jpg'), Buffer.from(c.url.split(',')[1], 'base64'));
        check(name + ': an 800x450 JPEG', c.url && c.url.startsWith('data:image/jpeg') && p && p.w === 800 && p.h === 450, p && JSON.stringify(p));
        check(name + ': its lines', c.text.join('|') === lines.join('|'), c.text.join('|'));
        check(name + ': the label is purple', p && p.label > 300, p && p.label);
        check(name + ': nothing in the band but the logo', p && p.bandLeft < 40, p && p.bandLeft);
        check(name + ': the logo is in the band', p && p.logo > 300, p && p.logo);
        check(name + ': the art fills the card', p && p.green > 40, p && p.green);
    }

    // A show with no poster and an episode whose series has none give the plain tile, with no
    // other art tried.
    for (const [name, id, edit, initial] of [
        ['show without a poster', VARIANTS.series.Id, (i) => { i.ImageTags = {}; i.BackdropImageTags = ['bd']; }, 'M'],
        ['episode without a series poster', VARIANTS.episode.Id, (i) => { delete i.SeriesPrimaryImageTag; i.ImageTags = { Primary: 'x' }; }, 'E']
    ]) {
        await details(page, id);
        const item = await page.evaluate((id) => {
            const b = document.querySelector('.details-actions .wiiu-share-btn');
            return JSON.parse(JSON.stringify(b.__wiiuPage._item));
        }, id);
        edit(item);
        const asked = [];
        const onReq = (r) => /\/Images\//.test(r.url()) && asked.push(r.url());
        page.on('request', onReq);
        const t = await cardFor(page, item);
        page.off('request', onReq);
        const tp = t.url ? await inspect(page, t.url) : null;
        if (renderDir && t.url) fs.writeFileSync(path.join(renderDir, 'card-' + name.replace(/ /g, '-') + '.jpg'), Buffer.from(t.url.split(',')[1], 'base64'));
        check(name + ': no art asked for', asked.length === 0, asked.join(','));
        check(name + ': the plain tile', tp && Math.abs(tp.green) < 25 && tp.label > 300, tp && JSON.stringify(tp));
        check(name + ': the tile has the initial', t.text.includes(initial), t.text.join('|'));
    }

    // A long title: two lines, the second cut, both inside the text column.
    await details(page, VARIANTS.longest.Id);
    let c = await cardFor(page);
    const title = (await page.evaluate(() => window.__cardText)).filter((t) => /^800 38px/.test(t.font) && t.t !== 'NOW WATCHING');
    check('long title: two lines', title.length === 2, JSON.stringify(title.map((t) => t.t)));
    check('long title: the second is cut', title.length === 2 && title[1].t.endsWith('\u2026'), title.length && title[title.length - 1].t);
    check('long title: inside the column', title.every((t) => t.x === 52 && t.w <= 696), JSON.stringify(title.map((t) => t.w)));
    check('long title: the label and info still draw', c.text[0] === 'NOW WATCHING' && /^2020/.test(c.text[c.text.length - 1]), c.text.join('|'));
    const long = c.url ? await inspect(page, c.url) : null;
    check('long title: the band stays clear', long && long.bandLeft < 40, long && long.bandLeft);

    // Art that fails, art with no CORS header and a tainted canvas all leave the plain tile.
    await details(page, MOVIE);
    const plain = async (name, initial) => {
        c = await cardFor(page);
        const p = c.url ? await inspect(page, c.url) : null;
        if (renderDir && c.url && name === 'failed') fs.writeFileSync(path.join(renderDir, 'card-tile.jpg'), Buffer.from(c.url.split(',')[1], 'base64'));
        check(name + ': still a card', p && p.w === 800 && p.label > 300 && p.logo > 300, p && JSON.stringify(p));
        check(name + ': the plain tile', p && Math.abs(p.green) < 25, p && p.green);
        check(name + ': the tile has the initial', c.text.includes(initial), c.text.join('|'));
    };
    await page.route('**/Items/*/Images/**', (r) => r.abort());
    await plain('failed', 'C');
    await page.unroute('**/Items/*/Images/**');
    // An item whose card art isn't in the image cache from a load with CORS. Playwright's own
    // fulfill adds CORS headers, so the mock leaves them out instead.
    await details(page, VARIANTS.plain.Id);
    setImageCors(false);
    await plain('no CORS', 'P');
    setImageCors(true);
    await page.evaluate(() => {
        const to = HTMLCanvasElement.prototype.toDataURL;
        let once = true;
        HTMLCanvasElement.prototype.toDataURL = function () {
            if (once && this.width === 800) {
                once = false;
                throw new DOMException('tainted', 'SecurityError');
            }
            return to.apply(this, arguments);
        };
    });
    await plain('tainted', 'P');

    // Emoji in the server's answer: the details page, the card and the post's text come without
    // them, with the accent and the copyright sign kept. The same card drawn with window.Emoji
    // taken away still has them, so the strip is what removes them.
    const EMOJI = /[\u{1F000}-\u{1FFFF}‍️⃣]/u;
    const raw = '\u{1F534}\u{1F534}Plain \u{1F1FA}\u{1F1F8} Clip \u{1F44D}\u{1F3FD} Café ©';
    const itemUrl = new RegExp('/Items/' + VARIANTS.plain.Id + '([?]|$)');
    await page.route(itemUrl, async (r) => {
        const res = await r.fetch();
        await r.fulfill({ response: res, body: (await res.text()).split('Plain Clip').join(raw) });
    });
    await details(page, MOVIE);
    await details(page, VARIANTS.plain.Id);
    const shown = await page.evaluate(() => document.body.innerText);
    check('emoji: the details page shows the title without them', shown.includes('Plain Clip Café ©') && !EMOJI.test(shown), shown.match(EMOJI));
    c = await cardFor(page);
    check('emoji: the card draws the title without them', c.text.includes('Plain Clip Café ©') && !c.text.some((t) => EMOJI.test(t)), c.text.join('|'));
    if (renderDir && c.url) fs.writeFileSync(path.join(renderDir, 'card-emoji-after.jpg'), Buffer.from(c.url.split(',')[1], 'base64'));
    await reachShare(page);
    const sent = (await seen(page)).posts;
    await key(page, 'Enter');
    await key(page, 'Enter');
    await sleep(900);
    let e = await seen(page);
    check('emoji: the post\'s text has none', e.posts === sent + 1 && e.last.text.includes('Plain Clip Café ©') && !EMOJI.test(e.last.text), e.last && e.last.text);
    await page.unroute(itemUrl);
    const item = await page.evaluate(() => JSON.parse(JSON.stringify(document.querySelector('.details-actions .wiiu-share-btn').__wiiuPage._item)));
    item.Name = raw;
    await page.evaluate(() => { window.__emoji = window.Emoji; delete window.Emoji; });
    c = await cardFor(page, item);
    await page.evaluate(() => { window.Emoji = window.__emoji; });
    check('emoji: without window.Emoji the card has them', c.text.some((t) => EMOJI.test(t)), c.text.join('|'));
    if (renderDir && c.url) fs.writeFileSync(path.join(renderDir, 'card-emoji-before.jpg'), Buffer.from(c.url.split(',')[1], 'base64'));

    // A card that throws: the post goes with its text.
    await details(page, MOVIE);
    await page.evaluate(() => {
        HTMLCanvasElement.prototype.toDataURL = function () {
            throw new Error('no card');
        };
    });
    await reachShare(page);
    const before = (await seen(page)).posts;
    await key(page, 'Enter');
    await key(page, 'Enter');
    await sleep(900);
    const s = await seen(page);
    check('a card that throws: the post still goes', s.posts === before + 1 && s.last.keys === 'text' && s.image === '', JSON.stringify(s.last));
    check('a card that throws: the text is the same', s.last && s.last.text === "I'm watching Clip ASS Embedded MKV (2020) on Litefin right now.", s.last && s.last.text);
    await page.context().close();
}

// No community, a community with no post(), no revival, and a bridge with no pending.
async function others() {
    let page = await open(null);
    let s = await seen(page);
    check('no community, no button', !s.button);
    await page.context().close();

    page = await open({ noPost: true });
    s = await seen(page);
    check('a community with no post(), no button', !s.button);
    await page.context().close();

    page = await open({ revival: '' });
    check('no revival: the D-pad reaches the button', await reachShare(page));
    await key(page, 'Enter');
    s = await seen(page);
    check('no revival: no question, its words', s.boxes === 0 && s.posts === 0 && s.note === 'No Miiverse revival found on this console.', JSON.stringify(s));
    await page.context().close();

    page = await open({ noPending: true, setupMs: 300, screenMs: 1200 });
    await reachShare(page);
    await key(page, 'Enter');
    await page.keyboard.press('Enter');
    await sleep(1000);
    s = await seen(page);
    check('no pending: the box waits for the answer', s.boxes === 1 && s.wait === READY, JSON.stringify(s));
    await sleep(900);
    s = await seen(page);
    check('no pending: the answer takes it down', s.boxes === 0 && s.posts === 1, JSON.stringify(s));
    await page.context().close();
}

// The GamePad's picture and another theme: the same box, inside the picture, in the theme's colors.
async function gamepad() {
    const page = await open({ setupMs: 1500, screenMs: 300 }, 854 / 1280);
    await reachShare(page);
    await key(page, 'Enter');
    const card = await look(page, '.wiiu-share-card');
    check('gamepad: the card is inside the picture', card && card.box[0] >= 64 && card.box[2] <= 1216 && card.box[1] >= 36 && card.box[3] <= 684, card && card.box.join());
    for (const sel of ['.wiiu-share-ask', '.wiiu-share-yes', '.wiiu-share-cancel', '.wiiu-share-band span']) {
        const l = await look(page, sel);
        check('gamepad: ' + sel + ' text is 11 px or more there', l && l.font * 854 / 1280 >= 11, l && l.font);
    }
    if (renderDir) await page.screenshot({ path: path.join(renderDir, 'share-ask-gamepad.png') });
    await page.evaluate(() => document.documentElement.style.setProperty('--jf-accent', '#ffeb3b'));
    await sleep(600);
    const band = await page.evaluate(() => getComputedStyle(document.querySelector('.wiiu-share-band')).backgroundColor);
    check('another accent: the band follows it', band === 'rgb(255, 235, 59)', band);
    await key(page, 'ArrowLeft');
    const yes = await look(page, '.wiiu-share-yes');
    check('another accent: Yes follows it with readable ink', yes.bg === 'rgb(255, 235, 59)' && yes.color === 'rgb(0, 0, 0)', yes.bg + ' ' + yes.color);
    await key(page, 'ArrowRight');
    await key(page, 'Enter');
    await sleep(60);
    const spin = await look(page, '.wiiu-share-spin');
    if (renderDir) await page.screenshot({ path: path.join(renderDir, 'share-wait-gamepad.png') });
    check('gamepad: the spinner shows', spin && spin.height >= 48, spin && spin.height);
    await sleep(2200);
    await page.context().close();
}

try {
    await tv();
    await cards();
    await others();
    await gamepad();
} catch (e) {
    failures.push('threw: ' + (e && e.stack ? e.stack : e));
    console.log('FAIL threw: ' + (e && e.stack ? e.stack : e));
}
await browser.close();
serve.kill();
reportAllowedErrors();
console.log(checks - failures.length + ' of ' + checks + ' checks passed');
process.exit(failures.length ? 1 : 0);
