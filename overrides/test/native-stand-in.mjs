// Stand-ins for the engine that the playback and live tests share. Each function is sent to the page
// as source, so it can't use anything from this file.

// Storage rejection can be enabled after startup, so settings seeding still runs normally.
export function fakeStorage() {
    const faults = window.__storageFaults = { writes: false, removals: false, attempts: [] };
    for (const [method, flag] of [['setItem', 'writes'], ['removeItem', 'removals']]) {
        const original = Storage.prototype[method];
        Storage.prototype[method] = function (...args) {
            if (faults[flag]) {
                faults.attempts.push({ method, key: args[0] });
                throw new DOMException('Storage operation rejected', 'QuotaExceededError');
            }
            return original.apply(this, args);
        };
    }
}

// The engine's native HLS, as the page sees it. cfg.canPlay is what canPlayType says to HLS, and
// cfg.mode is play, fail (an error before canplay), failLater (a decode error after it plays) or
// hang (a load that never answers until window.__fakeNative.hang is set to false).
// cfg.live is a live stream: the duration is Infinity, seekable runs from 0 to a live edge that
// starts at 30 s and moves with the playhead, and a seek past the edge lands on the edge.
// cfg.tick makes the playhead run: it moves at the element's rate while playing, timeupdate fires
// every 250 ms, and playbackRate is the engine's (0.5 up to cfg.maxRate, default 2, lowered above
// that, with a ratechange; cfg.rateIgnored keeps the rate and plays at 1). cfg.rates says what the
// bridge reports as capabilities.playbackRate: on, off or absent; leaving it out has no bridge.
// cfg.matroska, when set, is what window.wiiu.has("matroska") answers.
// cfg.holdMetadata holds a preload="metadata" load without autoplay at HAVE_METADATA, as the engine
// does, until play(), a seek or preload="auto" reads on; fake.held counts the loads it held.
// window.__fakeNative.skew(seconds) moves a running playhead without a seek, as a stall would.
// Everything that isn't an .m3u8 in src goes to the real element.
export function fakeNative(cfg) {
    if (cfg.matroska !== undefined) {
        window.wiiu = Object.assign(window.wiiu || {}, { has: (name) => name === 'matroska' && cfg.matroska });
    }
    const P = HTMLMediaElement.prototype;
    const fake = (window.__fakeNative = { loads: [], seeks: [], plays: 0, held: 0, holdSeek: !!cfg.holdSeek });
    const st = new WeakMap();
    const fire = (el, type) => el.dispatchEvent(new Event(type));
    const can = P.canPlayType;
    P.canPlayType = function (t) {
        return /mpegurl/i.test(t) ? (cfg.canPlay ? 'maybe' : '') : can.call(this, t);
    };
    function prop(name, get, set) {
        const real = Object.getOwnPropertyDescriptor(P, name);
        Object.defineProperty(P, name, {
            configurable: true,
            get() {
                const s = st.get(this);
                return s ? get(s) : real.get.call(this);
            },
            set(v) {
                const s = st.get(this);
                if (s && set) {
                    set(s, v, this);
                } else if (real.set) {
                    real.set.call(this, v);
                }
            }
        });
    }
    const cur = (s) => (cfg.tick && !s.paused ? s.time + ((performance.now() - s.since) / 1000) * (cfg.rateIgnored ? 1 : s.rate) : s.time);
    const rebase = (s) => {
        s.time = cur(s);
        s.since = performance.now();
    };
    const edge = (s) => Math.max(30, cur(s) + 5);
    fake.skew = (sec) => {
        const s = fake.last && st.get(fake.last);
        if (s) {
            rebase(s);
            s.time += sec;
        }
    };
    if (cfg.tick) {
        prop('playbackRate', (s) => s.rate, (s, v, el) => {
            rebase(s);
            s.rate = Math.min(Math.max(v, 0.5), cfg.maxRate || 2);
            setTimeout(() => fire(el, 'ratechange'), 0);
        });
    }
    if (cfg.rates) {
        const caps = { video: true };
        if (cfg.rates !== 'absent') {
            caps.playbackRate = cfg.rates === 'on' ? { min: 0.5, max: cfg.maxRate || 2 } : false;
        }
        if (cfg.matroska !== undefined) {
            caps.matroska = cfg.matroska;
        }
        window.wiiu = {
            capabilities: caps,
            has(n) {
                let v = this.capabilities;
                return String(n).split('.').every((k) => {
                    if (!v || typeof v != 'object' || !Object.prototype.hasOwnProperty.call(v, k)) {
                        return false;
                    }
                    v = v[k];
                    return true;
                }) && !!v;
            }
        };
    }
    const readOn = (s, el) => {
        if (!s.held) {
            return;
        }
        s.held = false;
        ['loadeddata', 'canplay'].forEach((t) => fire(el, t));
    };
    prop('currentTime', cur, (s, v, el) => {
        readOn(s, el);
        s.time = cfg.live ? Math.min(v, edge(s)) : v;
        s.since = performance.now();
        s.seeking = true;
        fake.seeks.push(v);
        fire(el, 'seeking');
        if (fake.holdSeek) return;
        setTimeout(() => {
            s.seeking = false;
            fire(el, 'timeupdate');
            fire(el, 'seeked');
        }, cfg.seekDelayMs || 50);
    });
    prop('duration', (s) => (s.ready ? (cfg.live ? Infinity : 1800) : NaN));
    prop('seekable', (s) => ({ length: s.ready ? 1 : 0, start: () => (cfg.live ? fake.liveStart || 0 : 0), end: () => (cfg.live ? edge(s) : 1800) }));
    prop('paused', (s) => s.paused);
    prop('readyState', (s) => (s.held ? 1 : s.ready ? 4 : 0));
    const realPreload = Object.getOwnPropertyDescriptor(P, 'preload');
    Object.defineProperty(P, 'preload', {
        configurable: true,
        get() {
            return realPreload.get.call(this);
        },
        set(v) {
            realPreload.set.call(this, v);
            const s = st.get(this);
            if (s && v === 'auto') {
                readOn(s, this);
            }
        }
    });
    prop('error', (s) => s.error);
    prop('seeking', (s) => s.seeking);
    const realSrc = Object.getOwnPropertyDescriptor(P, 'src');
    Object.defineProperty(P, 'src', {
        configurable: true,
        get() {
            const s = st.get(this);
            return s ? s.src : realSrc.get.call(this);
        },
        set(v) {
            if (!/\.m3u8/i.test(v)) {
                st.delete(this);
                return realSrc.set.call(this, v);
            }
            const s = { src: v, time: 0, since: 0, rate: 1, paused: true, ready: false, held: false, error: null, seeking: false };
            st.set(this, s);
            fake.last = this;
            fake.loads.push(v);
            const el = this;
            setTimeout(() => {
                if (st.get(el) !== s) {
                    return;
                }
                if (cfg.mode === 'hang' && fake.hang !== false) {
                    return;
                }
                if (cfg.mode === 'fail') {
                    s.error = { code: 4, message: 'MEDIA_ERR_SRC_NOT_SUPPORTED' };
                    fire(el, 'error');
                    return;
                }
                s.ready = true;
                if (cfg.holdMetadata && el.preload === 'metadata' && !el.autoplay) {
                    s.held = true;
                    fake.held++;
                    ['loadedmetadata', 'durationchange'].forEach((t) => fire(el, t));
                    return;
                }
                ['loadedmetadata', 'durationchange', 'loadeddata', 'canplay'].forEach((t) => fire(el, t));
            }, 100);
        }
    });
    const play = P.play;
    const pause = P.pause;
    const removeAttribute = Element.prototype.removeAttribute;
    P.play = function () {
        const s = st.get(this);
        if (!s) {
            return play.call(this);
        }
        fake.plays++;
        readOn(s, this);
        if (cfg.tick && s.paused) {
            s.since = performance.now();
        }
        s.paused = false;
        const el = this;
        if (cfg.tick && !s.timer) {
            s.timer = setInterval(() => {
                if (!s.paused) {
                    fire(el, 'timeupdate');
                }
            }, 250);
        }
        setTimeout(() => {
            fire(el, 'play');
            fire(el, 'playing');
            if (!cfg.tick) {
                s.time += 0.5;
            }
            fire(el, 'timeupdate');
            if (cfg.mode === 'failLater') {
                setTimeout(() => {
                    if (st.get(el) === s) {
                        s.error = { code: 3, message: 'MEDIA_ERR_DECODE' };
                        fire(el, 'error');
                    }
                }, 500);
            }
        }, 20);
        return Promise.resolve();
    };
    P.pause = function () {
        const s = st.get(this);
        if (!s) {
            return pause.call(this);
        }
        if (cfg.tick && !s.paused) {
            rebase(s);
        }
        s.paused = true;
        fire(this, 'pause');
    };
    P.removeAttribute = function (name) {
        if (name === 'src') {
            st.delete(this);
        }
        return removeAttribute.call(this, name);
    };
}

// The mock has no web socket, and the player restarts playback when its socket drops, so the page
// gets one that opens and stays open.
export function fakeSocket() {
    window.WebSocket = class extends EventTarget {
        constructor(url) {
            super();
            this.url = url;
            this.readyState = 0;
            setTimeout(() => {
                this.readyState = 1;
                const e = new Event('open');
                this.dispatchEvent(e);
                if (this.onopen) {
                    this.onopen(e);
                }
            }, 10);
        }
        send() {}
        close() {}
    };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
}


// A socket for the SyncPlay test: the mock has no web socket, so the page polls the mock for the
// messages it queued (GET /__test/socket) and hands each one to onmessage as the server would.
export function fakeSyncSocket(mockUrl) {
    window.WebSocket = class extends EventTarget {
        constructor(url) {
            super();
            this.url = url;
            this.readyState = 0;
            setTimeout(() => {
                this.readyState = 1;
                const e = new Event('open');
                this.dispatchEvent(e);
                if (this.onopen) {
                    this.onopen(e);
                }
                this.poll = setInterval(() => {
                    fetch(mockUrl + '/__test/socket')
                        .then((r) => r.json())
                        .then((list) =>
                            list.forEach((m) => {
                                const ev = new MessageEvent('message', { data: JSON.stringify(m) });
                                this.dispatchEvent(ev);
                                if (this.onmessage) {
                                    this.onmessage(ev);
                                }
                            })
                        )
                        .catch(() => {});
                }, 50);
            }, 10);
        }
        send() {}
        close() {
            clearInterval(this.poll);
        }
    };
    Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });
}

// window.wiiu.community at version 4, as the engine gives it to a page. post() raises pending inside
// the call and holds it for cfg.setupMs, as the library's setup would, then the post screen takes the
// foreground (pending off, with the wiiucommunitypending event both times) and the post answers
// window.__community.answer after cfg.screenMs. A refusal answers at once and never raises pending.
// With __community.hang set a post keeps pending up and answers only on __community.release().
// cfg.noPending leaves pending and its event out, cfg.noPost leaves post() out, and cfg.revival is
// the revival, '' for none. __community.posts keeps each post's options, and __community.drawn
// whether the status box was on the page when post() was called.
export function fakeCommunity(cfg) {
    // images: each post's externalImage as a data: URL, '' for a post with none.
    const mock = (window.__community = { posts: [], drawn: [], images: [], answer: { result: 'posted' }, hang: false, release() {} });
    let pending = false;
    const tell = (on) => {
        pending = on;
        if (!cfg.noPending) {
            window.dispatchEvent(new CustomEvent('wiiucommunitypending', { detail: Object.freeze({ pending: on }) }));
        }
    };
    const community = {
        version: 4,
        get revival() {
            return cfg.revival === undefined ? 'juxt' : cfg.revival;
        },
        get name() {
            return cfg.revival === '' ? '' : 'Homebrew';
        },
        open() {
            return Promise.resolve(Object.freeze({ ok: true, result: 'opened', reason: '', retryMs: 0, field: '', passed: [], unsupported: [] }));
        }
    };
    if (!cfg.noPending) {
        Object.defineProperty(community, 'pending', { enumerable: true, get: () => pending });
    }
    if (!cfg.noPost) {
        community.post = (o) => {
            mock.posts.push(o);
            const img = o && o.externalImage;
            let url = '';
            if (img instanceof Uint8Array) {
                let bin = '';
                for (let i = 0; i < img.length; i++) {
                    bin += String.fromCharCode(img[i]);
                }
                url = 'data:image/' + (img[0] === 0xff && img[1] === 0xd8 ? 'jpeg' : 'png') + ';base64,' + btoa(bin);
            }
            mock.images.push(url);
            mock.drawn.push(!!document.querySelector('#wiiu-share.wiiu-share-working'));
            const answer = Object.freeze(Object.assign({ ok: false, result: 'posted', reason: '', retryMs: 0, field: '', passed: [], unsupported: [] }, mock.answer, { ok: mock.answer.result === 'posted' }));
            if (answer.result === 'refused') {
                return Promise.resolve(answer);
            }
            pending = true;
            return new Promise((resolve) => {
                setTimeout(() => tell(true), 0);
                if (mock.hang) {
                    mock.release = () => {
                        mock.release = () => {};
                        tell(false);
                        resolve(answer);
                    };
                    return;
                }
                setTimeout(() => {
                    tell(false);
                    setTimeout(() => resolve(answer), cfg.screenMs || 300);
                }, cfg.setupMs || 300);
            });
        };
    }
    window.wiiu = Object.assign(window.wiiu || {}, { community: Object.freeze(community) });
}
