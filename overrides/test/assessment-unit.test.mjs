// Runs override recovery hooks with controlled requests, media events and timers on Node.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';
import { start, setFaults, setQuickConnect, setSubtitleFixtures, route, USERS } from './mock-jellyfin.mjs';
import { fakeStorage } from './native-stand-in.mjs';

const source = readFileSync(process.env.OVERRIDE_SOURCE || new URL('../wiiu-overrides.js', import.meta.url), 'utf8');
const hooks = ['patchPlayer', 'patchNative', 'installHlsChoice', 'patchLogin', 'patchSearch', 'guardedRequest', 'installPageGuards',
    'trimActionLists', 'stripEmojiResponse', 'installWake', 'installNearby', 'wakeUrl', 'patchDirectPlay', 'eatHomeBack', 'installStorageRetry', 'seedSettings', 'shareText', 'shareWords'];
const script = source.slice(0, source.indexOf("    guarded('markLayout'")) +
    'window.hooks = {' + hooks.map((name) => name + ': typeof ' + name + ' === "function" ? ' + name + ' : undefined').join(',') + '};})();';
const flush = () => new Promise(setImmediate);
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

function element() {
    const classes = new Set();
    return {
        mutations: 0, text: '', children: [], style: {}, dataset: {},
        get textContent() { return this.text; },
        set textContent(value) { this.text = value; this.mutations++; },
        get className() { return [...classes].join(' '); },
        set className(value) { classes.clear(); value.split(' ').forEach((v) => classes.add(v)); this.mutations++; },
        classList: { add: (v) => classes.add(v), remove: (v) => classes.delete(v), contains: (v) => classes.has(v),
            toggle(v, on) { if (on) classes.add(v); else classes.delete(v); } },
        appendChild(child) { child.parent = this; this.children.push(child); },
        remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); },
        addEventListener(name, fn) { this[name] = fn; },
        querySelector(selector) { return selector === '.wiiu-search-retry' ? this.children[0] || null : null; }
    };
}

function environment(options = {}) {
    let time = 100000;
    let id = 0;
    const timers = new Map();
    const intervals = [];
    const observers = [];
    const nodes = {};
    const root = element();
    const storage = new Map(Object.entries(options.storage || {}));
    const document = {
        documentElement: root, hidden: false,
        getElementById: (key) => nodes['#' + key] || null,
        querySelector: (key) => nodes[key] || null,
        querySelectorAll: (key) => nodes[key] || [],
        createElement: element
    };
    const window = { WIIU_OVERRIDES: {}, wiiu: options.bridge, addEventListener() {}, fetch: options.fetch || (async () => new Response('', { status: 503 })) };
    const context = vm.createContext({ window, document, location: { hash: '#/home' }, navigator: { userAgent: '' }, console,
        localStorage: { getItem: (key) => storage.get(key) ?? null, removeItem: (key) => storage.delete(key), setItem: (key, value) => storage.set(key, value),
            get length() { return storage.size; }, key: (i) => [...storage.keys()][i] ?? null },
        AbortController, Response, Proxy, URL, DOMException, TextDecoder,
        Date: class extends Date { constructor(...args) { super(...(args.length ? args : [time])); } },
        MutationObserver: class { constructor(fn) { this.fn = fn; observers.push(this); } observe(host) { this.host = host; } disconnect() { this.host = null; } },
        setTimeout(fn, delay) { timers.set(++id, { fn, at: time + delay }); return id; },
        clearTimeout: (key) => timers.delete(key),
        setInterval(fn) { intervals.push(fn); return intervals.length; }, clearInterval() {}
    });
    vm.runInContext(script, context);
    return { hooks: window.hooks, window, context, document, nodes, root, storage, timers, observers, intervals,
        advance(ms) {
            const until = time + ms;
            while (true) {
                const pending = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
                if (!pending || pending[1].at > until) break;
                time = pending[1].at; timers.delete(pending[0]); pending[1].fn();
            }
            time = until;
        }
    };
}

class Video extends EventTarget {
    constructor() { super(); this.loads = []; this.plays = 0; this.currentTime = 0; }
    set src(value) { this.loads.push(value); }
    play() { this.plays++; return Promise.resolve(); }
    pause() {}
    fire(name) { this.dispatchEvent(new Event(name)); }
}
function backend() {
    return { _playNative() {}, _endNativeLoad() {}, _scheduleUnmuteOnInteraction() {}, _applyPlaybackResume() {}, onEvent() {} };
}

test('page hooks: plain redirect routes and constructors retain their registration behavior', () => {
    const env = environment(); const registered = [];
    env.hooks.installPageGuards();
    env.window.router = { register(pattern, handler) { registered.push([pattern, handler]); } };
    const redirect = { init() {} };
    env.window.router.register('/', redirect);
    env.window.router.register('/series/:id/season/:seasonId', redirect);
    class PlayerPage { _initPlayer() {} }
    class ProxyPage {}
    env.window.router.register('/emulator/:id', ProxyPage);
    env.window.router.register('/player/:id/:resume', ProxyPage);
    const proxy = new ProxyPage();
    const page = proxy._realInstance = new PlayerPage();
    page._player = playerFixture();
    assert.equal(page._player._wiiuPatched, true);
    assert.equal(registered.length, 3);
    assert.equal(registered[0][1], redirect);
});

test('memory and player limits apply to global settings and each saved user', () => {
    const expected = {
        'litefin:lowVramMode': 'true', 'pref:disableKeepAlive': 'true', 'pref:compositorKeepAwake': 'false',
        'pref:libraryLoadAllPosters': 'false', 'pref:libraryPosterPrefetch': 'false', 'pref:cssPruning': 'true',
        'player:playQueueEpisodeLimit': '10', 'pref:displayScale': '1', 'pref:checkForUpdates': 'false',
        'player:playerBackend': 'html5', 'player:assRenderer': 'libjass', 'player:pgsPlaybackMode': 'burn'
    };
    const saved = Object.fromEntries(Object.keys(expected).map(k => [k, 'other']));
    saved['player:timeSource'] = 'os';
    saved['player:maxResolution'] = '3840x2160';
    saved['player:allowedAudioChannels'] = '8';
    saved['player:transcodeMaxAudioChannels'] = '6';
    const env = environment({ storage: { ...saved, 'litefin:user_settings_a': JSON.stringify(saved),
        'litefin:user_settings_b': JSON.stringify({ 'player:maxResolution': '1280x720', 'player:allowedAudioChannels': 2 }) } });
    env.hooks.seedSettings();
    const global = Object.fromEntries(env.storage);
    const a = JSON.parse(global['litefin:user_settings_a']);
    const b = JSON.parse(global['litefin:user_settings_b']);
    for (const settings of [global, a, b]) {
        for (const [name, value] of Object.entries(expected)) assert.equal(settings[name], value, name);
        assert.equal(settings['player:timeSource'], undefined);
        assert.equal(settings['player:transcodeMaxAudioChannels'], undefined);
    }
    for (const settings of [global, a]) {
        assert.equal(settings['player:maxResolution'], undefined);
        assert.equal(settings['player:allowedAudioChannels'], undefined);
    }
    assert.equal(b['player:maxResolution'], '1280x720');
    assert.equal(b['player:allowedAudioChannels'], 2);
});

test('player menus retain supported resolution and channel options', () => {
    const env = environment();
    for (const [id, values, keep] of [
        ['time-source', ['browser', 'os', 'server'], ['browser', 'server']],
        ['max-resolution', ['auto', '7680x4320', '3840x2160', '1920x1080', '1280x720'], ['auto', '1920x1080', '1280x720']],
        ['allowed-audio-channels', [-1, 8, 6, 2, 1], [-1, 6, 2, 1]],
        ['transcode-max-audio-channels', [-1, 8, 6, 2, 1], [-1, 2, 1]]
    ]) {
        let data = JSON.stringify(values.map(value => ({ value })));
        const button = { id: id + '-select-btn', getAttribute: () => data, setAttribute: (_, v) => { data = v; } };
        env.hooks.trimActionLists({ querySelectorAll: sel => sel.includes('#' + button.id) ? [button] : [] });
        assert.deepEqual(JSON.parse(data).map(o => o.value), keep);
    }
});

test('mixed libraries keep books and hide JellyEmu games even without emoji', async () => {
    const env = environment();
    env.window.Emoji = { strip: text => text };
    const book = { Type: 'Book', Name: 'Games' };
    const response = Response.json({ Items: [book, { Type: 'Book', Tags: ['JellyEmu'] }], TotalRecordCount: 20 });
    assert.deepEqual(await (await env.hooks.stripEmojiResponse(response)).json(), { Items: [book], TotalRecordCount: 19 });
});

test('HLS with proxy headers goes to hls.js and a failed remote stream does not block others', () => {
    const env = environment();
    env.hooks.installHlsChoice();
    const hls = env.window.__wiiuOverrides.hls;
    assert.equal(hls.useNative('/master.m3u8', true, true), false);
    hls.failed('/remote.m3u8', { code: 3 });
    assert.equal(hls.useNative('/second.m3u8', true), true);
    hls.failed('/Videos/ab/stream.hls', { code: 3 });
    assert.equal(hls.useNative('/Videos/ab/master.m3u8', true), false);
});

test('direct HLS uses native playback and hands one failure to hls.js at the current position', async () => {
    const env = environment();
    const player = backend();
    const video = new Video();
    const calls = [];
    video.removeAttribute = () => {};
    video.load = () => {};
    player._playWithHlsJs = async (_, options) => { calls.push(options); };
    const options = player._currentPlayOptions = { url: '/Videos/ab/stream.hls', isHls: true };
    env.window.__wiiuOverrides.hls = { settled() {}, starting() {}, played() {}, failed() {} };
    env.hooks.patchNative(player);
    player._nativeHls = true;
    const start = player._playNativeHls(video, options);
    video.fire('canplay');
    await start;
    assert.deepEqual(video.loads, [options.url]);
    assert.equal(player._nativeHlsStarting, false);
    video.currentTime = 19;
    player._retryNativeHls(video, assert.fail);
    assert.equal(player._nativeHls, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].playerStartPositionTicks, 190000000);
    assert.equal(calls[0].isHls, true);
});

test('APP-002: stop, replacement and destroy settle polling without assigning a late source', async () => {
    for (const action of ['stop', 'replacement', 'destroy']) {
        const response = deferred();
        const env = environment({ fetch: () => response.promise });
        const player = backend();
        env.hooks.patchNative(player);
        const video = new Video();
        const pending = player._playNative(video, { url: '/master.m3u8' }).catch((err) => err);
        player._endNativeLoad();
        response.resolve(new Response('#EXTM3U'));
        const error = await pending;
        await flush();
        assert.equal(error.wiiuCanceled, true, action);
        assert.equal(video.loads.length, 0, action);
        assert.equal(video.plays, 0, action);
    }
});

test('APP-002: an overall deadline aborts a fetch that never returns headers', async () => {
    let signal;
    const env = environment({ fetch: (url, init) => { signal = init.signal; return new Promise(() => {}); } });
    const player = backend(); env.hooks.patchNative(player);
    const pending = player._playNative(new Video(), { url: '/master.m3u8' }).catch((err) => err);
    env.advance(30000);
    assert.equal((await pending).wiiuDeadline, true);
    assert.equal(signal.aborted, true);
});

test('APP-003: a canceled resume cannot play from seeked or its ten-second timer', async () => {
    const env = environment(); const player = backend(); env.hooks.patchNative(player);
    const video = new Video();
    const pending = player._playNative(video, { url: '/movie.mp4', playerStartPositionTicks: 6000000000 }).catch((err) => err);
    video.fire('canplay'); assert.equal(video.currentTime, 600);
    player._endNativeLoad();
    video.fire('seeked'); env.advance(11000); await flush();
    assert.equal((await pending).wiiuCanceled, true);
    assert.equal(video.plays, 0);
    assert.equal(env.timers.size, 0);
});

test('native load: the initial audio and subtitle picks run once at loadedmetadata', async () => {
    const env = environment(); const player = backend(); env.hooks.patchNative(player);
    const picks = [];
    player.setAudioStreamIndex = (i) => picks.push('audio ' + i);
    player.setSubtitleStreamIndex = (i) => picks.push('subtitle ' + i);
    const video = new Video();
    const pending = player._playNative(video, { url: '/movie.mp4', audioStreamIndex: 4, audioTrackListIndex: 1, subtitleStreamIndex: 7 });
    video.fire('loadedmetadata'); video.fire('loadedmetadata');
    assert.deepEqual(picks, ['audio 1', 'subtitle 7']);
    video.fire('canplay'); await flush(); await pending;
});

function playerFixture() {
    return { _backend: { async play() {} }, _subtitleManager: null,
        _currentPlayOptions: { audioStreamIndex: 2 }, _currentSubtitleStreamIndex: -1,
        _playbackMode: 'auto', _playSetupInProgress: false,
        getSubtitleTracks: () => [{ Index: 3, Codec: 'pgs' }, { Index: 4, Codec: 'subrip' }],
        getCurrentAudioStreamIndex: () => 2, getCurrentPositionTicks: () => 6000000000,
        async _playAfterRestartPause(options) {
            if (this._restartOwner !== options) return false;
            return this.play(options);
        },
        emit() {}, async stop() {}, async setSubtitleStreamIndex(index) { this._currentSubtitleStreamIndex = index; },
        async _getPlaybackInfo() {}, async play(options) { this.options = options; }
    };
}
test('APP-001: bitmap enable, Off and text switches preserve position and audio', async () => {
    const env = environment(); const player = playerFixture(); env.hooks.patchPlayer(player);
    for (const index of [3, -1, 3, 4]) {
        player.options = null; await player.setSubtitleStreamIndex(index);
        assert.equal(player.options.subtitleStreamIndex, index);
        assert.equal(player.options.audioStreamIndex, 2);
        assert.equal(player.options.startPositionTicks, 6000000000);
    }
    player.options = null; await player.setSubtitleStreamIndex(-1);
    assert.equal(player.options, null);
});
test('APP-004: server and backend failures clear restart flags; only canceled loads stay suppressed', async () => {
    const env = environment(); const player = playerFixture();
    player._getPlaybackInfo = async () => { throw new Error('Server unavailable'); };
    player._backend.play = async () => { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
    env.hooks.patchPlayer(player);
    player._isRestarting = player._audioRestartInProgress = true;
    await assert.rejects(player._getPlaybackInfo(), /Server unavailable/);
    assert.equal(player._isRestarting, false);
    player._isRestarting = player._audioRestartInProgress = true;
    await assert.rejects(player._backend.play(), (err) => err.name !== 'AbortError');
    assert.equal(player._audioRestartInProgress, false);
    player.play = async () => { throw new Error('Replacement failed'); };
    await assert.rejects(player.setSubtitleStreamIndex(3), /Replacement failed/);
    assert.equal(player._isRestarting, false);
    assert.equal(player._burnInRestartInProgress, false);
});
test('APP-004: a stopped PlaybackInfo request cannot clear flags or continue a replacement session', async () => {
    const env = environment(); const player = playerFixture(); const response = deferred();
    player._getPlaybackInfo = () => response.promise; env.hooks.patchPlayer(player);
    const pending = player._getPlaybackInfo().catch((err) => err);
    await player.stop(); player._isRestarting = true;
    response.resolve({ MediaSources: [] });
    assert.equal((await pending).wiiuCanceled, true);
    assert.equal(player._isRestarting, true);
    await player.play({}); assert.equal(player._isRestarting, false);
});
test('APP-004: source assignment failures settle startup and remove its timers', async () => {
    const env = environment(); const player = backend(); env.hooks.patchNative(player);
    const video = new Video(); Object.defineProperty(video, 'src', { set() { throw new Error('Source rejected'); } });
    await assert.rejects(player._playNative(video, { url: '/movie.mp4' }), /Source rejected/);
    assert.equal(env.timers.size, 0);
});

function loginFixture(env) {
    const proto = { _goBack() { this.exits++; }, _startQuickConnect() {},
        _cancelQuickConnect() { this._quickConnectSecret = null; } };
    env.hooks.patchLogin(proto);
    const page = Object.assign(Object.create(proto), { _state: 'quick-connect', _wiiuQuickGeneration: 1, exits: 0,
        _showState(state) { this._state = state; }, setActiveSection(section) { this.section = section; },
        _showError(id, message) { this.error = message; } });
    env.window.router = { getCurrentPage: () => page };
    return page;
}
test('APP-006: failed or malformed token exchange restores both login origins with retry feedback', async () => {
    for (const manual of [false, true]) {
        for (const response of [new Response('{}', { status: 503 }), new Response('{}')]) {
            const env = environment(); const page = loginFixture(env); page._state = 'loading'; page._isManualLoginAutoRedirect = manual;
            await env.hooks.guardedRequest(async () => response, null, USERS + 'AuthenticateWithQuickConnect', {} ).catch(() => {});
            assert.equal(page._state, manual ? 'manual' : 'users');
            assert.match(page.error, /retry/);
        }
    }
});
test('APP-007: cancellation aborts the captured poll and rejects an authenticated late response', async () => {
    const env = environment(); const page = loginFixture(env); const response = deferred(); let signal;
    const pending = env.hooks.guardedRequest((url, init) => { signal = init.signal; return response.promise; }, null, '/QuickConnect/Connect?secret=one', {}).catch((err) => err);
    page._cancelQuickConnect(); response.resolve(new Response('{"Authenticated":true}'));
    assert.equal((await pending).wiiuCanceled, true);
    assert.equal(signal.aborted, true);
    assert.equal(page._state, 'quick-connect');
});
test('APP-007: slow polls do not overlap on the server', async () => {
    const env = environment(); loginFixture(env); const response = deferred(); let requests = 0;
    const fetcher = () => { requests++; return response.promise; };
    const pending = env.hooks.guardedRequest(fetcher, null, '/QuickConnect/Connect?secret=one', {});
    await assert.rejects(env.hooks.guardedRequest(fetcher, null, '/QuickConnect/Connect?secret=one', {}));
    response.resolve(new Response('{}')); await pending;
    assert.equal(requests, 1);
});
test('APP-007: canceled initiation cannot change its section, secret or focus afterward', async () => {
    const env = environment(); const response = deferred();
    const proto = { _goBack() {}, _cancelQuickConnect() {}, async _startQuickConnect() {
        this._showState('loading'); await response.promise;
        this._quickConnectSecret = 'late'; this._showState('quick-connect'); this.setActiveSection('login-quick-connect');
    } };
    env.hooks.patchLogin(proto);
    const page = Object.assign(Object.create(proto), { _showState(state) { this._state = state; }, setActiveSection(section) { this.section = section; } });
    const pending = page._startQuickConnect(); page._cancelQuickConnect(); page._showState('manual');
    response.resolve(); await pending;
    assert.equal(page._state, 'manual'); assert.equal(page._quickConnectSecret, undefined); assert.equal(page.section, undefined);
});
test('APP-012: root Back is consumed while add-user Back remains available', () => {
    const env = environment(); const page = loginFixture(env); page._state = 'server';
    assert.equal(page._goBack(), true); assert.equal(page.exits, 0);
    page._isAddUserMode = true; page._goBack(); assert.equal(page.exits, 1);
});
test('APP-013: Home allows SyncPlay Back to reach its dialog', () => {
    const env = environment(); let stopped = 0;
    const event = { key: 'Escape', stopImmediatePropagation() { stopped++; }, preventDefault() {} };
    env.hooks.eatHomeBack(event); assert.equal(stopped, 1);
    env.nodes['.modal-overlay.visible, .syncplay-overlay, #sidebar-container .open'] = element();
    env.hooks.eatHomeBack(event); assert.equal(stopped, 1);
});

function searchFixture(env) {
    const responses = new Map(); const renders = []; const loading = [];
    const nodes = { '#search-empty': element(), '#no-results': element(), '#no-results-text': element() };
    const proto = { _onSearchInput(query) { this._query = query; }, _setProvider(provider) { this._provider = provider; }, destroy() {},
        async _searchJellyfin() { this._results = await responses.get(this._query).promise; this._renderResults(); },
        _renderResults() { renders.push(this._results); }, _renderSeerrResults() {}, _clearResults() {} };
    env.hooks.patchSearch(proto);
    const page = Object.assign(Object.create(proto), { _query: 'A', _provider: 'jellyfin',
        $: (key) => nodes[key], setLoading: (on) => loading.push(on) });
    return { page, responses, renders, loading, nodes };
}
test('APP-008: reversed search responses and cleared queries cannot publish stale results or spinner changes', async () => {
    const env = environment(); const { page, responses, renders, loading } = searchFixture(env);
    responses.set('A', deferred()); responses.set('B', deferred());
    const a = page._search(); page._onSearchInput('B'); const b = page._search();
    responses.get('B').resolve(['B']); await b;
    responses.get('A').resolve(['A']); await a;
    assert.deepEqual(renders, [['B']]); assert.deepEqual(loading, [true, true, false]);
    responses.set('C', deferred()); page._onSearchInput('C'); const c = page._search();
    page._onSearchInput(''); responses.get('C').resolve(['C']); await c;
    assert.deepEqual(renders, [['B']]);
});
test('APP-009: failed searches expose Retry and resubmit unchanged text', async () => {
    const env = environment(); const { page, responses, renders, nodes } = searchFixture(env);
    responses.set('A', deferred()); const pending = page._search(); responses.get('A').reject(new Error('offline')); await pending;
    assert.match(nodes['#no-results-text'].textContent, /Search failed/);
    assert.equal(nodes['#no-results'].children[0].textContent, 'Retry');
    responses.set('A', deferred()); const retry = page._search(); responses.get('A').resolve(['A']); await retry;
    assert.deepEqual(renders, [['A']]);
});
test('APP-010: successful headers do not settle fetch before the JSON body deadline', async () => {
    const env = environment(); const ctl = new AbortController();
    const response = deferred(); const read = deferred();
    const pending = env.hooks.guardedRequest(() => response.promise, null, '/Items', { signal: ctl.signal });
    response.resolve({ headers: new Headers(), status: 200, arrayBuffer: () => read.promise });
    let finished = false; pending.finally(() => { finished = true; }).catch(() => {});
    await flush(); assert.equal(finished, false);
    ctl.abort(); read.reject(Object.assign(new Error('body aborted'), { name: 'AbortError' }));
    await assert.rejects(pending, /body aborted/);
});
test('APP-011: current subtitle download failures show feedback and allow reselection', async () => {
    const env = environment(); const player = playerFixture(); const notices = [];
    const track = { Index: 4, Codec: 'subrip' };
    player._subtitleManager = { _primaryTrack: track, async _fetchAndParseCues() {
        await env.hooks.guardedRequest(async () => new Response('', { status: 503 }), null, '/Subtitles/4/Stream.vtt', {});
    } };
    env.window.router = { getCurrentPage: () => ({ _osd: { syncPlayNotification: { show(...args) { notices.push(args); } } } }) };
    env.hooks.patchPlayer(player);
    await player._subtitleManager._fetchAndParseCues(track, 'primary');
    assert.equal(notices.length, 1); assert.match(notices[0][2], /again to retry/);
    await player._subtitleManager._fetchAndParseCues(track, 'primary'); assert.equal(notices.length, 2);
});

function wakeEnvironment() {
    const url = 'http://sleeping:8096';
    const env = environment({ storage: { 'litefinu:wake': JSON.stringify({ [url]: { seen: 1, macs: ['aa:bb:cc:dd:ee:ff'] } }) },
        bridge: { has: (name) => name === 'wake', wake: { send() {}, network() { return {}; } } } });
    const section = element(); const input = { value: '', closest: () => section }; const button = element();
    const container = { querySelector: () => button };
    env.nodes['#server-url'] = input; env.nodes['.server-input-container'] = container;
    env.nodes['.wiiu-wake-btn'] = [button]; env.nodes['#wiiu-wake-status'] = element();
    env.hooks.installWake(); env.window.__wiiuOverrides.wake.alive[url] = false;
    return { env, url, input, button };
}
test('APP-014: discovery TTL expires inside Wake target selection without another scan', () => {
    const { env, url } = wakeEnvironment();
    env.window.__wiiuOverrides.nearby = { one: { Address: url, seen: 100000 } };
    assert.equal(env.window.__wiiuOverrides.wake.target(), '');
    env.advance(25001); assert.equal(env.window.__wiiuOverrides.wake.target(), url);
});
test('APP-015: explicit protocols keep their ports, and typed unmatched addresses cannot wake another server', () => {
    const { env, url, input, button } = wakeEnvironment();
    assert.equal(env.hooks.wakeUrl('https://example.invalid/jellyfin/'), 'https://example.invalid/jellyfin');
    assert.equal(env.hooks.wakeUrl('http://example.invalid'), 'http://example.invalid');
    assert.equal(env.hooks.wakeUrl('example.invalid'), 'http://example.invalid:8096');
    assert.equal(env.hooks.wakeUrl('https://example.invalid/jellyfin///'), 'https://example.invalid/jellyfin//');
    env.intervals[0](); assert.equal(button.textContent, 'Wake server: ' + url);
    input.value = 'https://other.invalid'; assert.equal(env.window.__wiiuOverrides.wake.target(), '');
    let wakes = 0; env.window.__wiiuOverrides.wake.waker.start = () => { wakes++; };
    env.window.__wiiuOverrides.wake.press({ preventDefault() {}, currentTarget: button });
    assert.equal(wakes, 0);
});
test('APP-016: the remux preference removes MKV while explicit forced profiles retain it', () => {
    const env = environment({ storage: { 'player:remuxMkvToMp4': 'true' }, bridge: { has: (name) => name === 'matroska' } });
    const profile = (container) => env.hooks.patchDirectPlay([{ Type: 'Video', Container: container }]);
    assert.equal(profile('mp4').some((p) => p.Container === 'mkv'), false);
    assert.equal(profile('mp4,mkv').some((p) => p.Container === 'mkv'), true);
    assert.equal(env.hooks.patchDirectPlay([]).length, 0);
    env.storage.set('player:remuxMkvToMp4', 'false'); assert.equal(profile('mp4,mkv').some((p) => p.Container === 'mkv'), true);
});
test('APP-021: more than twelve scans across visits remain eligible after token refill', () => {
    let starts = 0;
    const discovery = { nextStartSeconds: 0, start() { starts++; return true; }, stop() {} };
    const env = environment({ bridge: { has: (name) => name === 'discovery', discovery } });
    const section = element(); env.nodes['#server-list'] = { closest: () => section };
    env.nodes['#refresh-discovery'] = { click() { env.window.webOS.service.request('luna://org.litefin.app.service', { method: 'discover' }); } };
    env.hooks.installNearby();
    const tick = env.intervals[0];
    for (let visit = 0; visit < 4; visit++) {
        env.advance(10001); tick();
        for (let scan = 0; scan < 5; scan++) { env.advance(10001); tick(); }
        section.classList.add('hidden'); env.advance(4000); tick(); section.classList.remove('hidden');
    }
    assert.ok(starts > 12, String(starts));
    discovery.nextStartSeconds = 10; const before = starts; env.advance(10001); tick(); assert.equal(starts, before);
});
test('APP-022: unchanged Wake labels produce no text mutations, and absent screens detach observers', () => {
    const { env, button } = wakeEnvironment();
    const tick = env.intervals[0]; tick(); const count = button.mutations;
    tick(); tick(); assert.equal(button.mutations, count);
    env.nodes['#server-url'] = null; tick();
    assert.equal(env.observers.some((observer) => observer.host), false);
});
test('APP-024: Playback Info Close shares both 66px hit-area rules', () => {
    const css = readFileSync(process.env.OVERRIDE_CSS || new URL('../wiiu-layout.css', import.meta.url), 'utf8');
    assert.match(css, /html\.wiiu \.playback-info-close,[^{]*\{\s*min-height: 66px;/);
    assert.match(css, /html\.wiiu \.playback-info-close,[^{]*\{\s*min-width: 66px;/);
});
test('APP-019: the HTTP mock supports Quick Connect, delayed search, stalled bodies and subtitle errors', async () => {
    const server = await start(0); const base = 'http://127.0.0.1:' + server.address().port;
    try {
        setQuickConnect(true); assert.equal(await (await fetch(base + '/QuickConnect/Enabled')).json(), true);
        setSubtitleFixtures(true);
        const info = route({ headers: {} }, new URL('/Items/c0000000000000000000000000000003/PlaybackInfo', base), '{}');
        assert.ok(info.MediaSources[0].MediaStreams.some((stream) => stream.Codec === 'pgs'));
        setFaults([{ path: '/Search/Hints', delayMs: 20 }, { path: '/Subtitles/', status: 503 }, { path: '/stall', stallBody: true }]);
        const search = await (await fetch(base + '/Search/Hints?searchTerm=A')).json(); assert.equal(search.SearchHints[0].Name, 'A');
        assert.equal((await fetch(base + '/Subtitles/4/Stream.vtt')).status, 503);
        const ctl = new AbortController(); const res = await fetch(base + '/stall', { signal: ctl.signal });
        const body = res.text(); ctl.abort(); await assert.rejects(body);
        const deadline = new AbortController(); const env = environment();
        const timer = setTimeout(() => deadline.abort(), 30);
        try {
            await assert.rejects(env.hooks.guardedRequest(fetch, null, base + '/stall', { signal: deadline.signal }), { name: 'AbortError' });
        } finally { clearTimeout(timer); }
    } finally {
        setFaults(); setQuickConnect(false); setSubtitleFixtures(false);
        server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
    }
});
test('APP-019: storage faults independently reject writes and removals after startup', () => {
    class Storage {
        setItem(key, value) { this[key] = value; }
        removeItem(key) { delete this[key]; }
    }
    const window = { localStorage: new Storage() };
    vm.runInNewContext('(' + fakeStorage.toString() + ')()', { window, Storage, DOMException });
    window.localStorage.setItem('setting', 'old');
    window.__storageFaults.writes = true;
    assert.throws(() => window.localStorage.setItem('setting', 'new'), { name: 'QuotaExceededError' });
    assert.equal(window.localStorage.setting, 'old');
    window.__storageFaults.removals = true;
    assert.throws(() => window.localStorage.removeItem('setting'), { name: 'QuotaExceededError' });
    assert.equal(window.__storageFaults.attempts.length, 2);
});

test('APP2-002: a bitmap pick while play() still sets up its text subtitles restarts the stream', async () => {
    const env = environment(); const player = playerFixture(); env.hooks.patchPlayer(player);
    player._currentSubtitleStreamIndex = 4; player._playSetupInProgress = true;
    await player.setSubtitleStreamIndex(4);
    assert.equal(player.options, undefined);
    await player.setSubtitleStreamIndex(3);
    assert.equal(player.options.subtitleStreamIndex, 3);
    assert.equal(player.options.startPositionTicks, 6000000000);
});
test('APP2-004: a restart whose PlaybackInfo has no sources reports the error', async () => {
    const env = environment(); const player = playerFixture(); const errors = [];
    player._getPlaybackInfo = async () => ({ MediaSources: [] });
    player.emit = (name, data) => { if (name === 'error') errors.push(data); };
    // JellyfinPlayer.play's checks: no sources throws, and a restart's catch stays quiet.
    player.play = async function () {
        try {
            const info = await this._getPlaybackInfo();
            if (!info.MediaSources.length) throw new Error('No media sources available');
        } catch (error) {
            if (this._isRestarting || this._audioRestartInProgress) return;
            this.emit('error', { error }); throw error;
        }
    };
    env.hooks.patchPlayer(player);
    await assert.rejects(player.setSubtitleStreamIndex(3), /No media sources/);
    assert.equal(errors.length, 1);
});
test('APP2-005: the startup deadline stops the video it started', async () => {
    const env = environment(); const player = backend(); env.hooks.patchNative(player);
    const video = new Video(); const held = deferred(); let reset = 0;
    video.play = () => { video.plays++; return held.promise; };
    video.pause = () => { video.paused = true; };
    video.removeAttribute = (name) => { if (name === 'src') reset++; };
    video.load = () => { video.reloaded = true; };
    const pending = player._playNative(video, { url: '/movie.mp4' }).catch((err) => err);
    video.fire('canplay'); env.advance(30000);
    assert.equal((await pending).wiiuDeadline, true);
    assert.equal(video.paused, true); assert.equal(reset, 1); assert.equal(video.reloaded, true);
    held.resolve(); await flush();
    assert.equal(env.timers.size, 0);
});
test('APP2-003: Back after the token exchange leaves the sign-in to finish', async () => {
    const env = environment(); const page = loginFixture(env);
    page._state = 'loading'; page._wiiuQuickActive = true;
    const body = JSON.stringify({ AccessToken: 'made-up', User: { Id: 'user-1' } });
    await env.hooks.guardedRequest(async () => new Response(body, { headers: { 'content-type': 'application/json' } }), null, USERS + 'AuthenticateWithQuickConnect', {});
    assert.equal(page._goBack(), true);
    assert.equal(page._state, 'loading'); assert.equal(page._wiiuQuickGeneration, 1); assert.equal(page.exits, 0);
});
test('APP2-006: a search cleared or changed and then typed again runs again and settles the spinner', async () => {
    const env = environment(); const { page, responses, renders, loading } = searchFixture(env);
    responses.set('A', deferred()); responses.get('A').resolve(['A']); await page._search();
    page._onSearchInput(''); page._onSearchInput('A'); await page._search();
    assert.deepEqual(renders, [['A'], ['A']]);
    responses.set('B', deferred()); page._onSearchInput('B'); const b = page._search();
    page._onSearchInput('A'); await page._search();
    responses.get('B').resolve(['B']); await b;
    assert.deepEqual(renders, [['A'], ['A'], ['A']]);
    assert.equal(loading[loading.length - 1], false);
});
test('APP2-007: refused writes keep retrying past 62 s, show a notice, and go out on the next good write', () => {
    const env = environment(); const disk = new Map(); let refuse = true;
    class Storage { setItem(key, value) { if (refuse) throw new Error('QuotaExceededError'); disk.set(key, value); }
        removeItem(key) { if (refuse) throw new Error('QuotaExceededError'); disk.delete(key); } }
    env.root.appendChild = (child) => { env.root.children.push(child); env.nodes['#' + child.id] = child; };
    env.window.Storage = Storage; env.hooks.installStorageRetry();
    const store = new Storage();
    assert.throws(() => store.setItem('pref:held', 'new'));
    env.advance(2000);
    assert.equal(env.root.children.length, 1); assert.equal(env.root.children[0].hidden, false);
    env.advance(64000); assert.equal(disk.has('pref:held'), false);
    refuse = false; env.advance(32000);
    assert.equal(disk.get('pref:held'), 'new'); assert.equal(env.root.children[0].hidden, true);
    refuse = true; assert.throws(() => store.setItem('pref:other', 'x'));
    refuse = false; store.setItem('pref:third', 'y');
    assert.equal(disk.get('pref:other'), 'x'); assert.equal(env.timers.size, 0);
});
test('APP2-008: forced hardware settings reach each saved per-user settings object', () => {
    const env = environment({ storage: { 'litefin:settings_per_user': 'true',
        'litefin:user_settings_u1': JSON.stringify({ 'player:pgsPlaybackMode': 'client', 'pref:theme': 'light' }),
        'litefin:user_settings_u2': '{}' } });
    env.hooks.seedSettings();
    const one = JSON.parse(env.storage.get('litefin:user_settings_u1'));
    const two = JSON.parse(env.storage.get('litefin:user_settings_u2'));
    assert.equal(one['player:pgsPlaybackMode'], 'burn'); assert.equal(one['pref:theme'], 'light');
    assert.equal(two['player:pgsPlaybackMode'], 'burn'); assert.equal(two['player:enableHEVC'], 'disable');
});
test('APP2-009: a wake that answers after the viewer typed another server does not connect over it', async () => {
    for (const leave of ['typed', 'left']) {
        const { env, url, input, button } = wakeEnvironment();
        let clicks = 0; env.nodes['.connect-btn'] = { click() { clicks++; } };
        env.window.wiiu.wake.send = () => ({ ok: true }); env.window.wiiu.wake.network = () => ({ broadcast: '192.168.1.255' });
        env.intervals[0]();
        env.window.__wiiuOverrides.wake.press({ preventDefault() {}, currentTarget: button });
        assert.equal(env.window.__wiiuOverrides.wake.waker.phase, 'waking', leave);
        if (leave === 'typed') input.value = 'http://other.invalid:8096';
        else { env.nodes['#server-url'] = null; env.intervals[0](); }
        env.window.fetch = async () => new Response('{}', { status: 200 });
        for (let i = 0; i < 20; i++) { env.advance(1000); await flush(); }
        assert.equal(clicks, 0, leave);
        if (leave === 'typed') assert.equal(input.value, 'http://other.invalid:8096');
        else assert.equal(env.window.__wiiuOverrides.wake.waker.phase, 'idle');
        void url;
    }
});
test('APP2-010: a 200 error page for a subtitle shows the notice, an empty file does not', async () => {
    for (const [body, type, shown] of [['<html><body>Sign in</body></html>', 'text/html', 1], ['Bad gateway, try later', 'text/plain', 1],
        ['WEBVTT\n\n', 'text/vtt', 0], ['', 'text/plain', 0]]) {
        const env = environment(); const player = playerFixture(); const notices = [];
        const track = { Index: 4, Codec: 'subrip' };
        player._subtitleManager = { _primaryTrack: track, async _fetchAndParseCues() {
            await env.hooks.guardedRequest(async () => new Response(body, { headers: { 'content-type': type } }), null, '/Subtitles/4/Stream.srt', {});
            this._primaryCues = [];
        } };
        env.window.router = { getCurrentPage: () => ({ _osd: { syncPlayNotification: { show(...args) { notices.push(args); } } } }) };
        env.hooks.patchPlayer(player);
        await player._subtitleManager._fetchAndParseCues(track, 'primary');
        assert.equal(notices.length, shown, type + ' ' + JSON.stringify(body));
    }
});
test('APP2-012: an API body is read once and the caller still gets it', async () => {
    const env = environment(); let reads = 0;
    const res = new Response('{"Items":[1,2]}', { headers: { 'content-type': 'application/json' } });
    const arrayBuffer = res.arrayBuffer.bind(res); res.arrayBuffer = () => { reads++; return arrayBuffer(); };
    res.clone = () => { throw new Error('cloned'); };
    const got = await env.hooks.guardedRequest(async () => res, null, '/Items', { signal: new AbortController().signal });
    assert.deepEqual(await got.json(), { Items: [1, 2] }); assert.equal(reads, 1); assert.equal(got.status, 200);
    const none = await env.hooks.guardedRequest(async () => new Response(null, { status: 204, headers: { 'content-type': 'text/plain' } }), null, '/Sessions/Playing', {});
    assert.equal(none.status, 204);
});

test('fix4-001: Back recovers a committed Quick Connect that never finished, after the settle time', async () => {
    const env = environment(); const page = loginFixture(env);
    page._state = 'loading'; page._wiiuQuickActive = true;
    const body = JSON.stringify({ AccessToken: 'made-up', User: { Id: 'user-1' } });
    await env.hooks.guardedRequest(async () => new Response(body, { headers: { 'content-type': 'application/json' } }), null, USERS + 'AuthenticateWithQuickConnect', {});
    assert.equal(page._goBack(), true); assert.equal(page._state, 'loading');
    env.advance(16000);
    assert.equal(page._goBack(), true);
    assert.equal(page._state, 'users'); assert.equal(page._wiiuQuickCommitted, false); assert.equal(page.exits, 0);
});
test('fix4-002: a text subtitle pick between a restart stop and play leaves the restart flags alone', async () => {
    const env = environment(); const player = playerFixture(); env.hooks.patchPlayer(player);
    player._isRestarting = true; player._audioRestartInProgress = true;
    await player.setSubtitleStreamIndex(4);
    assert.equal(player._isRestarting, true); assert.equal(player._audioRestartInProgress, true);
});
test('fix4-003: a new search drops the Retry button of an earlier failed one', async () => {
    const env = environment(); const { page, responses, nodes } = searchFixture(env);
    responses.set('A', deferred()); const failed = page._search(); responses.get('A').reject(new Error('offline')); await failed;
    assert.equal(nodes['#no-results'].children.length, 1);
    page._onSearchInput('B'); responses.set('B', deferred()); const next = page._search();
    assert.equal(nodes['#no-results'].children.length, 0);
    responses.get('B').resolve([]); await next;
    assert.equal(nodes['#no-results'].children.length, 0);
});
test('fix4-004: HOME during Waking server does not cancel the wake', () => {
    const { env, button } = wakeEnvironment();
    env.window.wiiu.wake.send = () => ({ ok: true }); env.window.wiiu.wake.network = () => ({ broadcast: '192.168.1.255' });
    env.intervals[0]();
    env.window.__wiiuOverrides.wake.press({ preventDefault() {}, currentTarget: button });
    assert.equal(env.window.__wiiuOverrides.wake.waker.phase, 'waking');
    env.document.hidden = true; env.nodes['#server-url'] = null;
    env.intervals[0]();
    assert.equal(env.window.__wiiuOverrides.wake.waker.phase, 'waking');
    env.document.hidden = false;
    env.intervals[0]();
    assert.equal(env.window.__wiiuOverrides.wake.waker.phase, 'idle');
});
test('fix4-006: clearing the field drops the spinner of a search in flight', () => {
    const env = environment(); const { page, responses, loading } = searchFixture(env);
    responses.set('A', deferred()); page._search();
    assert.equal(loading[loading.length - 1], true);
    page._onSearchInput('');
    assert.equal(loading[loading.length - 1], false);
});
test('fix4-006: a wake that answers while the page is hidden does not click Try again', async () => {
    const { env, button } = wakeEnvironment();
    let clicks = 0; env.nodes['.offline-page .retry-btn'] = { click() { clicks++; } };
    env.window.wiiu.wake.send = () => ({ ok: true }); env.window.wiiu.wake.network = () => ({ broadcast: '192.168.1.255' });
    env.intervals[0]();
    env.window.__wiiuOverrides.wake.press({ preventDefault() {}, currentTarget: button });
    env.document.hidden = true; env.nodes['#server-url'] = null;
    env.window.fetch = async () => new Response('{}', { status: 200 });
    for (let i = 0; i < 20; i++) { env.advance(1000); await flush(); }
    assert.equal(clicks, 0);
});
test('share: the post text for a movie, a show and an episode, with no server, id or user', () => {
    const { shareText } = environment().hooks;
    const extra = { Id: 'c0000000000000000000000000000001', ServerId: 'server-id', Path: '/media/movies/x.mkv', UserData: { Key: 'k' } };
    assert.equal(shareText({ ...extra, Type: 'Movie', Name: 'Arrival', ProductionYear: 2016 }), "I'm watching Arrival (2016) on Litefin right now.");
    assert.equal(shareText({ Type: 'Movie', Name: '  Arrival \n  Again ' }), "I'm watching Arrival Again on Litefin right now.");
    assert.equal(shareText({ Type: 'Series', Name: 'Severance', ProductionYear: 2022 }), "I'm into Severance (2022), watching it on Litefin.");
    assert.equal(shareText({ Type: 'Episode', Name: 'Good News About Hell', SeriesName: 'Severance', ParentIndexNumber: 1, IndexNumber: 1, ProductionYear: 2022 }),
        "I'm watching Severance S1E1 (2022) on Litefin right now.");
    assert.equal(shareText({ Type: 'Episode', Name: 'Pilot', SeriesName: 'Show' }), "I'm watching Show on Litefin right now.");
    assert.equal(shareText({ Type: 'Movie', Name: '' }), '');
    assert.doesNotMatch(shareText({ ...extra, Type: 'Movie', Name: 'Arrival' }), /c000|server-id|media|http/);
});
test('share: a long title is cut with ... inside 200 UTF-16 units, never inside a surrogate pair', () => {
    const { shareText } = environment().hooks;
    const long = shareText({ Type: 'Movie', Name: 'A'.repeat(400), ProductionYear: 2001 });
    assert.equal(long.length, 200);
    assert.match(long, /^I'm watching A+\.\.\. \(2001\) on Litefin right now\.$/);
    for (let lead = 0; lead < 4; lead++) {
        const text = shareText({ Type: 'Series', Name: 'x'.repeat(lead) + '\u{1F3AC}'.repeat(120) });
        assert.ok(text.length <= 200, text.length);
        const at = text.indexOf('...');
        const before = text.charCodeAt(at - 1);
        assert.ok(!(before >= 0xd800 && before <= 0xdbff), 'a high surrogate before the cut');
    }
    assert.equal(shareText({ Type: 'Movie', Name: 'B '.repeat(150) }).indexOf(' ...'), -1);
});
test('share: the words for each answer', () => {
    const { shareWords } = environment().hooks;
    assert.equal(shareWords({ result: 'posted' }), '');
    assert.equal(shareWords({ result: 'cancelled' }), '');
    assert.equal(shareWords({ result: 'failed', reason: 'screen' }), '');
    assert.equal(shareWords({ result: 'refused', reason: 'gap', retryMs: 1 }), 'Miiverse needs a moment. Try again in 1 second.');
    assert.equal(shareWords({ result: 'refused', reason: 'gap', retryMs: 12500 }), 'Miiverse needs a moment. Try again in 13 seconds.');
    assert.equal(shareWords({ result: 'refused', reason: 'gap', retryMs: 60000 }), 'Miiverse needs a moment. Try again in 1 minute.');
    assert.equal(shareWords({ result: 'refused', reason: 'gap', retryMs: 150000 }), 'Miiverse needs a moment. Try again in 3 minutes.');
    assert.equal(shareWords({ result: 'refused', reason: 'community' }), "This revival's homebrew community id is not known yet.");
    assert.equal(shareWords({ result: 'refused', reason: 'revival' }), 'No Miiverse revival found on this console.');
    assert.equal(shareWords({ result: 'refused', reason: 'busy' }), 'A Miiverse request is already pending.');
    assert.equal(shareWords({ result: 'refused', reason: 'text' }), "Miiverse didn't open. Try again.");
    assert.equal(shareWords({ result: 'failed', reason: 'library' }), "Miiverse didn't open. Try again.");
    assert.equal(shareWords(null), "Miiverse didn't open. Try again.");
});
