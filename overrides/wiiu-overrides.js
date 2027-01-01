/*
 * Wii U overrides for the Litefin web app.
 *
 * A classic script. The host loads it first in the page's head, before any of the app's own
 * scripts, and the app's files stay as they are. Among other things it seeds the app's saved
 * settings, keeps the platform detection on "web", maps the Wii U's keys to the key codes the
 * app listens for, rewrites the device profile the app sends to Jellyfin, hides the parts
 * that don't work here, rewrites the TV-platform wording in the app's text, keeps
 * the library's tab row in view, feeds the server screen's list from window.wiiu.discovery when
 * the engine gives the page one, wakes a sleeping server with window.wiiu.wake, picks the
 * player for HLS streams, and shares a title to Miiverse with window.wiiu.community.
 *
 * The app's modules are bundled and can't be reached from a global, so every override works
 * through something the app reads or sends: localStorage, navigator, key events, fetch and
 * XMLHttpRequest bodies, and the DOM. Line numbers in the comments are in the app's source tree
 * and have to be checked again when the pinned commit changes.
 *
 * Optional page config, set before this script runs:
 *   window.WIIU_OVERRIDES = {
 *     maxBitrate: 8000000,  // first-run default for the app's own bitrate setting
 *     directPlayTs: true,   // offer H.264 in MPEG-TS for direct play
 *     directPlayMkv: true,  // offer H.264 in Matroska for direct play; unset asks the engine
 *     uiScale: 1,           // picture size factor for wiiu-layout.css, 1 to 1.25
 *     hideExit: true,       // no exit: the exit prompt is off (see EXIT); the offline page's Exit button and B on Home are out either way
 *     nativeHls: true,      // HLS through the engine's own player, hls.js when that fails
 *     emulate: false,       // desktop test only: answer media probes the way the engine does
 *     nearbyTtl: 25000,     // ms a server stays in the server screen's list without answering
 *     nearbyRescan: 10000,  // ms from one scan's start to the next while the screen is open
 *     wakePoll: 3000,       // ms between probes of a waking server
 *     wakeTimeout: 90000,   // ms a wake waits for the server to answer
 *     wakeGap: 1000,        // ms between the magic packet's rounds
 *     debug: false          // keep a log in window.__wiiuOverrides.log
 *   };
 */
// Takes emoji out of text before a page shows it or sends it, since the app fonts have no emoji
// glyphs. Removes every Emoji_Presentation character, every other Extended_Pictographic one that
// neither Figtree nor the console's CafeStd draws, the pieces sequences are built from (skin tones,
// U+200D joins, tags, keycaps, regional indicators), a TEXT character followed by U+FE0F or a keycap,
// and stray U+FE0E, U+FE0F and U+200D. Text symbols the fonts draw stay: the copyright, registered
// and trademark signs, arrows, card suits, sun, cloud, umbrella, snowman, phone, pointing finger,
// gender signs and the circled secret, plus every character that isn't pictographic.
// Emoji.strip(s) returns s unchanged when it has nothing to remove; otherwise it collapses the runs
// of spaces the removal leaves and trims each line. ES5 with explicit ranges, no Unicode property
// escapes. PICT and TEXT come from the Unicode data and the fonts' character maps; emoji-test.mjs
// checks them against the engine's Unicode data.
(function (root) {
    "use strict";
    // Inclusive [first, last] code point pairs, sorted.
    var PICT = [
        0x203C,0x203C, 0x2049,0x2049, 0x2139,0x2139, 0x2194,0x2195, 0x21A9,0x21AA, 0x231A,0x231B,
        0x2328,0x2328, 0x23CF,0x23CF, 0x23E9,0x23F3, 0x23F8,0x23FA, 0x24C2,0x24C2, 0x25AA,0x25AB,
        0x25B6,0x25B6, 0x25C0,0x25C0, 0x25FB,0x25FE, 0x2604,0x2604, 0x2611,0x2611, 0x2614,0x2615,
        0x2618,0x2618, 0x2620,0x2620, 0x2622,0x2623, 0x2626,0x2626, 0x262A,0x262A, 0x262E,0x262F,
        0x2638,0x263A, 0x2648,0x2653, 0x265F,0x265F, 0x2668,0x2668, 0x267B,0x267B, 0x267E,0x267F,
        0x2692,0x2697, 0x2699,0x2699, 0x269B,0x269C, 0x26A0,0x26A1, 0x26A7,0x26A7, 0x26AA,0x26AB,
        0x26B0,0x26B1, 0x26BD,0x26BE, 0x26C4,0x26C5, 0x26C8,0x26C8, 0x26CE,0x26CF, 0x26D1,0x26D1,
        0x26D3,0x26D4, 0x26E9,0x26EA, 0x26F0,0x26F5, 0x26F7,0x26FA, 0x26FD,0x26FD, 0x2702,0x2702,
        0x2705,0x2705, 0x2708,0x270D, 0x270F,0x270F, 0x2712,0x2712, 0x2714,0x2714, 0x2716,0x2716,
        0x271D,0x271D, 0x2721,0x2721, 0x2728,0x2728, 0x2733,0x2734, 0x2744,0x2744, 0x2747,0x2747,
        0x274C,0x274C, 0x274E,0x274E, 0x2753,0x2755, 0x2757,0x2757, 0x2763,0x2764, 0x2795,0x2797,
        0x27B0,0x27B0, 0x27BF,0x27BF, 0x2934,0x2935, 0x2B05,0x2B07, 0x2B1B,0x2B1C, 0x2B50,0x2B50,
        0x2B55,0x2B55, 0x3030,0x3030, 0x303D,0x303D, 0x3297,0x3297, 0x1F004,0x1F004, 0x1F02C,0x1F02F,
        0x1F094,0x1F09F, 0x1F0AF,0x1F0B0, 0x1F0C0,0x1F0C0, 0x1F0CF,0x1F0D0, 0x1F0F6,0x1F0FF, 0x1F170,0x1F171,
        0x1F17E,0x1F17F, 0x1F18E,0x1F18E, 0x1F191,0x1F19A, 0x1F1AE,0x1F1FF, 0x1F201,0x1F20F, 0x1F21A,0x1F21A,
        0x1F22F,0x1F22F, 0x1F232,0x1F23A, 0x1F23C,0x1F23F, 0x1F249,0x1F25F, 0x1F266,0x1F321, 0x1F324,0x1F393,
        0x1F396,0x1F397, 0x1F399,0x1F39B, 0x1F39E,0x1F3F0, 0x1F3F3,0x1F3F5, 0x1F3F7,0x1F4FD, 0x1F4FF,0x1F53D,
        0x1F549,0x1F54E, 0x1F550,0x1F567, 0x1F56F,0x1F570, 0x1F573,0x1F57A, 0x1F587,0x1F587, 0x1F58A,0x1F58D,
        0x1F590,0x1F590, 0x1F595,0x1F596, 0x1F5A4,0x1F5A5, 0x1F5A8,0x1F5A8, 0x1F5B1,0x1F5B2, 0x1F5BC,0x1F5BC,
        0x1F5C2,0x1F5C4, 0x1F5D1,0x1F5D3, 0x1F5DC,0x1F5DE, 0x1F5E1,0x1F5E1, 0x1F5E3,0x1F5E3, 0x1F5E8,0x1F5E8,
        0x1F5EF,0x1F5EF, 0x1F5F3,0x1F5F3, 0x1F5FA,0x1F64F, 0x1F680,0x1F6C5, 0x1F6CB,0x1F6D2, 0x1F6D5,0x1F6E5,
        0x1F6E9,0x1F6E9, 0x1F6EB,0x1F6F0, 0x1F6F3,0x1F6FF, 0x1F7DA,0x1F7FF, 0x1F80C,0x1F80F, 0x1F848,0x1F84F,
        0x1F85A,0x1F85F, 0x1F888,0x1F88F, 0x1F8AE,0x1F8AF, 0x1F8BC,0x1F8BF, 0x1F8C2,0x1F8CF, 0x1F8D9,0x1F8FF,
        0x1F90C,0x1F93A, 0x1F93C,0x1F945, 0x1F947,0x1F9FF, 0x1FA58,0x1FA5F, 0x1FA6E,0x1FAFF, 0x1FC00,0x1FFFD
    ];
    // Characters the fonts draw as text that turn into emoji when U+FE0F or a keycap follows them.
    var TEXT = [0x23, 0x2A, 0x30, 0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0xA9, 0xAE, 0x2122,
        0x2196, 0x2197, 0x2198, 0x2199, 0x2600, 0x2601, 0x2602, 0x2603, 0x260E, 0x261D, 0x2640, 0x2642,
        0x2660, 0x2663, 0x2665, 0x2666, 0x27A1, 0x3299];
    var ZWJ = 0x200D, VS15 = 0xFE0E, VS16 = 0xFE0F, KEYCAP = 0x20E3;
    function pict(c) {
        var lo = 0, hi = PICT.length / 2 - 1, m;
        while (lo <= hi) {
            m = (lo + hi) >> 1;
            if (c < PICT[2 * m]) hi = m - 1;
            else if (c > PICT[2 * m + 1]) lo = m + 1;
            else return true;
        }
        return false;
    }
    // Parts that only modify the code point before them.
    function part(c) {
        return c === VS15 || c === VS16 || c === KEYCAP || (c >= 0x1F3FB && c <= 0x1F3FF) ||
            (c >= 0xE0020 && c <= 0xE007F);
    }
    function at(s, i) {
        var c = s.charCodeAt(i), d;
        if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
            d = s.charCodeAt(i + 1);
            if (d >= 0xDC00 && d <= 0xDFFF) return (c - 0xD800) * 0x400 + d - 0xDC00 + 0x10000;
        }
        return c;
    }
    function size(c) { return c > 0xFFFF ? 2 : 1; }
    // Length of the modifiers and joined code points after an emoji that starts at i.
    function tail(s, i) {
        var j = i, c;
        while (j < s.length) {
            c = at(s, j);
            if (part(c)) j += size(c);
            else if (c === ZWJ) {
                j++;
                if (j < s.length) j += size(at(s, j));
            } else break;
        }
        return j - i;
    }
    function strip(s) {
        if (typeof s !== "string" || !s) return s;
        var out = [], i = 0, cut = false, c, n, keep, next;
        while (i < s.length) {
            c = at(s, i);
            n = size(c);
            keep = !pict(c) && !part(c) && c !== ZWJ;
            if (keep && i + n < s.length && TEXT.indexOf(c) >= 0) {
                next = at(s, i + n);
                if (next === VS16 || next === KEYCAP) keep = false;
            }
            if (keep) {
                out.push(s.substr(i, n));
                i += n;
            } else {
                cut = true;
                i += n;
                i += tail(s, i);
            }
        }
        if (!cut) return s;
        return out.join("").replace(/[ \t\u00A0]{2,}/g, " ").replace(/^[ \t\u00A0]+|[ \t\u00A0]+$/gm, "");
    }
    root.Emoji = { strip: strip };
})(typeof window !== "undefined" ? window : this);
(function () {
    'use strict';

    var cfg = window.WIIU_OVERRIDES || {};

    // window.wiiu when the engine says it has name, else null.
    function bridgeWith(name) {
        var w = window.wiiu;
        try {
            return w && w.has && w.has(name) ? w : null;
        } catch (e) {
            return null;
        }
    }

    // window.wiiu's object of that name when the engine has it and it has every method listed, else null.
    function bridgePart(name, methods) {
        var w = bridgeWith(name);
        try {
            var part = w && w[name];
            return part && methods.every(function (m) { return typeof part[m] === 'function'; }) ? part : null;
        } catch (e) {
            return null;
        }
    }

    var maxBitrate = cfg.maxBitrate || 8000000;
    var directPlayTs = cfg.directPlayTs !== false;
    // Matroska plays directly when the engine's FFmpeg set has its demuxer
    // (window.wiiu.capabilities.matroska). Without it the server remuxes .mkv files as before.
    var directPlayMkv = cfg.directPlayMkv !== undefined ? cfg.directPlayMkv === true : !!bridgeWith('matroska');
    // EXIT: a page with no way to leave the app has every way to ask for it taken out. The host
    // sets hideExit to false when the page has window.wiiu.exit, and then the buttons work as the
    // app wrote them. B on Home never reaches the app's exit prompt.
    var hideExit = cfg.hideExit !== false;
    var nativeHls = cfg.nativeHls !== false;
    // Litefin's logger takes over console later; these two keep the engine's. A warning reaches
    // log.txt on its own and a log line only reaches the system log, so the lines a console run reads
    // go out as warnings.
    var say = console.log.bind(console);
    var warn = console.warn.bind(console);
    // The engine's UDP discovery, when the app gave this page one (the host's call, with
    // window.wiiu.has("discovery")). Without it the server screen is as it was.
    var discovery = bridgePart('discovery', ['start']);
    // The app's trailer resolver (window.wiiu.has("trailer")). Without it the trailer button stays hidden.
    var trailers = bridgePart('trailer', ['resolve']);
    // The engine's Wake-on-LAN send (window.wiiu.has("wake")). Without it Litefin's own wake
    // settings and the X/Y action stay hidden, since nothing would answer their call.
    var wakeBridge = bridgePart('wake', ['send', 'network']);
    var wakeOn = !!wakeBridge;
    var state = (window.__wiiuOverrides = { log: [], profiles: 0, keys: 0, locales: 0, applied: [] });

    // The two diagnostic histories keep their newest 200 lines.
    var HISTORY_MAX = 200;
    function keep(list, msg) {
        list.push(msg);
        if (list.length > HISTORY_MAX) {
            list.splice(0, list.length - HISTORY_MAX);
        }
    }

    function note(msg) {
        keep(state.log, msg);
        if (cfg.debug) {
            try {
                console.log('[wiiu-overrides] ' + msg);
            } catch (e) {}
        }
    }

    // A line for log.txt: kept in the history and sent out as a warning, which the engine writes.
    // Only lines with no credential, user name or id in them go through here.
    function trace(msg) {
        note(msg);
        try {
            warn('litefinu: ' + msg);
        } catch (e) {}
    }

    function guarded(name, fn) {
        try {
            fn();
            state.applied.push(name);
        } catch (e) {
            note(name + ' failed: ' + (e && e.message));
        }
    }

    /*
     * Saved settings the app reads from localStorage when its StorageService loads
     * (utils/StorageService.js, copied into memory at startup) and PlayerSettings
     * reads as 'player:' + key (utils/PlayerSettings.js). Per-user settings are off by
     * default (the 'litefin:settings_per_user' key), so these are the live values.
     * forced always wins. defaults only fill a key the viewer hasn't set.
     */
    var FORCED = {
        // Keep the host's 1280 by 720 canvas at full size.
        'pref:displayScale': '1',
        // Rebuild pages on Back and keep full-size slide canvases out of memory.
        'litefin:lowVramMode': 'true',
        'pref:disableKeepAlive': 'true',
        'pref:compositorKeepAwake': 'false',
        'pref:libraryLoadAllPosters': 'false',
        'pref:libraryPosterPrefetch': 'false',
        'pref:cssPruning': 'true',
        'player:playQueueEpisodeLimit': '10',
        // JellyfinPlayer.js: html5 always picks HtmlVideoPlayer.
        'player:playerBackend': 'html5',
        // ApiClient.js: no localhost service for discovery or trailers.
        'player:enableBackgroundService': 'false',
        // VersionChecker.js: a GitHub release of a TV app is of no use here.
        'pref:checkForUpdates': 'false',
        // Open a library at the top with focus on its first tab or button.
        'pref:focusFirstItemLibrary': 'false',
        // PlayerSettings.js: libjass draws ASS and SSA, the engine has no WebAssembly.
        'player:assRenderer': 'libjass',
        // The decoder takes 8-bit 4:2:0 H.264 only, so every other codec and HDR range transcodes.
        'player:enableHEVC': 'disable',
        'player:enableAV1': 'disable',
        'player:enableVP9': 'disable',
        'player:enableHDR': 'disable',
        'player:enableDolbyVision': 'disable',
        'player:enableDts': 'disable',
        'player:enableTrueHd': 'disable',
        'player:enableMp2': 'disable',
        // BaseProfile.js: bitmap subtitles are burned in by the server.
        'player:pgsPlaybackMode': 'burn'
    };
    if (!wakeOn) {
        // ApiClient.js: the app's wake call goes to a service that isn't there.
        ['enableWolOnServerScan', 'enableWolOnStartup', 'enableWolOnTimeout', 'enableWolExtendedWait'].forEach(function (k) {
            FORCED['pref:' + k] = 'false';
        });
    }
    // DetailsPage.js: internal_iframe opens TrailerPlayer.showLegacy, which drives window.YT.Player,
    // the stand-in TRAILER puts there.
    if (trailers) {
        FORCED['player:trailerPlaybackMode'] = 'internal_iframe';
    }

    function defaults() {
        return {
            // PlayerSettings.js, read by WebProfile.js as MaxStreamingBitrate.
            'player:maxBitrateInternet': String(maxBitrate),
            // HtmlVideoPlayer.js: hls.js buffers 30 s ahead, so 8 Mbps stays near 30 MB.
            'player:html5MaxBufferLength': '30',
            'player:html5MaxMaxBufferLength': '60',
            // RemoteButtonManager.js: the actions the key shim's red and green keys run.
            'pref:remoteRedAction': 'home',
            'pref:remoteGreenAction': 'playerSettings'
        };
    }

    // Keep saved values in the same range as the player menus.
    var LIMITS = {
        'player:timeSource': ['os'],
        'player:maxResolution': ['3840x2160', '7680x4320'],
        'player:allowedAudioChannels': ['8'],
        'player:transcodeMaxAudioChannels': ['6', '8']
    };

    function seedSettings() {
        var forced = {};
        var k;
        for (k in FORCED) {
            forced[k] = FORCED[k];
        }
        if (hideExit) {
            // App.js shows a dialog whose Yes calls the dead exit.
            forced['pref:confirmExit'] = 'false';
        }
        Object.keys(LIMITS).forEach(function (key) {
            if (LIMITS[key].indexOf(localStorage.getItem(key)) >= 0) localStorage.removeItem(key);
        });
        var soft = defaults();
        for (k in forced) {
            localStorage.setItem(k, forced[k]);
        }
        // StorageService.js reads a user's own settings object when settings are per user, so
        // each saved one gets the forced values too. Its other preferences stay.
        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (!/^litefin:user_settings_/.test(key || '')) continue;
            try {
                var user = JSON.parse(localStorage.getItem(key) || '{}');
                var changed = false;
                Object.keys(LIMITS).forEach(function (name) {
                    if (LIMITS[name].indexOf(String(user[name])) >= 0) {
                        delete user[name];
                        changed = true;
                    }
                });
                for (k in forced) {
                    if (user[k] !== forced[k]) {
                        user[k] = forced[k];
                        changed = true;
                    }
                }
                if (changed) localStorage.setItem(key, JSON.stringify(user));
            } catch (err) {
                note('user settings ' + key + ' left as saved: ' + err.message);
            }
        }
        for (k in soft) {
            if (localStorage.getItem(k) === null) {
                localStorage.setItem(k, soft[k]);
            }
        }
        // Litefin's MAC field starts with the saved server's first learned MAC, so its wake
        // settings work without typing one. A MAC the viewer typed stays.
        if (wakeOn && localStorage.getItem('pref:wolMacAddress') === null) {
            var learned = wakeLoad()[localStorage.getItem('litefin:serverUrl')];
            if (learned && learned.macs && learned.macs.length && wakePacket(learned.macs[0])) {
                localStorage.setItem('pref:wolMacAddress', learned.macs[0]);
            }
        }
    }

    // Keep PlatformInfo on the web platform and the modern layout.
    function forceWebPlatform() {
        var ua = navigator.userAgent || '';
        var chrome = /Chrome\/(\d+)/.exec(ua) || /like Gecko\)\s+(\d+)\.\d+\.\d+\.\d+/.exec(ua);
        var trips = /Android|Electron|Tizen|Web[O0]?S|NetCast|LG[ -]?Browser/i.test(ua) || (chrome && parseInt(chrome[1], 10) < 57);
        if (trips) {
            var plain = 'Mozilla/5.0 (Nintendo WiiU) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
            Object.defineProperty(navigator, 'userAgent', { configurable: true, get: function () { return plain; } });
            note('user agent replaced');
        }
        if (typeof window.tizen !== 'undefined' || (window.webapis && window.webapis.avplay)) {
            note('tizen globals present, platform will not be web');
        }
    }

    // WebAdapter reads keyCode on document. Map the engine's keys first on window.
    // gamepad.patch also handles the host's numeric media, color, channel and Info keys.
    var KEY_TO_CODE = {
        MediaPlayPause: 179,
        MediaRewind: 227,
        MediaFastForward: 228,
        BrowserHome: 403,
        BrowserSearch: 404
    };

    function mapKey(e) {
        var code = KEY_TO_CODE[e.key];
        if (code === undefined || e.keyCode === code) {
            return;
        }
        try {
            Object.defineProperty(e, 'keyCode', { configurable: true, get: function () { return code; } });
            Object.defineProperty(e, 'which', { configurable: true, get: function () { return code; } });
            state.keys++;
        } catch (err) {
            note('key ' + e.key + ' left as sent: ' + err.message);
        }
    }

    function installKeyShim() {
        window.addEventListener('keydown', mapKey, true);
        window.addEventListener('keyup', mapKey, true);
    }

    /*
     * WebProfile builds the device profile from browser probes. The app sends it in
     * PlaybackInfo and capabilities requests.
     * patchProfile reshapes the profile the app built, so its playback modes (direct play only,
     * transcode only, remux) keep their meaning: an empty direct play list stays empty.
     *
     * The decoder takes H.264 Baseline, Main and High, 8-bit 4:2:0, level 4.2 at most. 1080p60
     * with B-frames stutters, so frame rates above 30 are for 720p and below only. Audio is
     * AAC, AC-3 and E-AC-3 up to 5.1 (the engine folds it to stereo) and stereo MP3 in files played
     * directly. Interlaced H.264 decodes with the fields woven, so the server deinterlaces it. MSE
     * takes AAC only, so transcodes are stereo AAC.
     */
    var H264_CONDITIONS = [
        { Condition: 'EqualsAny', Property: 'VideoProfile', Value: 'baseline|constrained baseline|main|high', IsRequired: true },
        { Condition: 'LessThanEqual', Property: 'VideoLevel', Value: '42', IsRequired: true },
        { Condition: 'LessThanEqual', Property: 'Width', Value: '1920', IsRequired: true },
        { Condition: 'LessThanEqual', Property: 'Height', Value: '1080', IsRequired: true },
        { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: true },
        { Condition: 'NotEquals', Property: 'IsInterlaced', Value: 'true', IsRequired: true },
        { Condition: 'EqualsAny', Property: 'VideoRangeType', Value: 'SDR|DOVIWithSDR', IsRequired: false }
    ];

    function patchDirectPlay(orig) {
        if (!orig || !orig.length) {
            return [];
        }
        var video = 'aac,mp3,ac3,eac3';
        var out = [
            { Type: 'Video', Container: 'mp4,m4v,mov', VideoCodec: 'h264', AudioCodec: video },
            { Type: 'Video', Container: 'hls', VideoCodec: 'h264', AudioCodec: 'aac,mp3' }
        ];
        if (directPlayTs) {
            out.splice(1, 0, { Type: 'Video', Container: 'ts,mpegts', VideoCodec: 'h264', AudioCodec: video + ',mp2' });
        }
        if (directPlayMkv && orig.some(function (p) { return p.Type === 'Video' && /(^|,)\s*(mkv|matroska)\s*(,|$)/i.test(p.Container || ''); })) {
            out.splice(1, 0, { Type: 'Video', Container: 'mkv', VideoCodec: 'h264', AudioCodec: video });
        }
        out.push({ Type: 'Audio', Container: 'mp3', AudioCodec: 'mp3' });
        out.push({ Type: 'Audio', Container: 'm4a,m4b,mp4,aac', AudioCodec: 'aac' });
        return out;
    }

    function patchTranscoding(orig) {
        var seen = {};
        var out = [];
        (orig || []).forEach(function (t) {
            var key = t.Type + '/' + t.Container + '/' + t.Protocol;
            if (seen[key]) {
                return;
            }
            seen[key] = true;
            var copy = JSON.parse(JSON.stringify(t));
            if (copy.Type === 'Video') {
                copy.VideoCodec = 'h264';
                copy.AudioCodec = 'aac';
                copy.MaxAudioChannels = '2';
            } else if (copy.Type === 'Audio' && copy.AudioCodec === 'opus') {
                return;
            }
            out.push(copy);
        });
        // The engine's player seeks TS by the playlist; Jellyfin's fMP4 from copied video keeps the
        // source's keyframes, so its fragments don't start where the playlist says.
        if (nativeHls) {
            var ts = out.filter(function (t) { return t.Type === 'Video' && t.Container === 'ts'; });
            out = ts.concat(out.filter(function (t) { return ts.indexOf(t) < 0; }));
        }
        return out;
    }

    // A channel limit for the listed codecs. Every profile that matches a stream has to pass, so
    // each codec is named in exactly one.
    function audioChannels(type, codecs, max) {
        return { Type: type, Codec: codecs, Conditions: [{ Condition: 'LessThanEqual', Property: 'AudioChannels', Value: max, IsRequired: true }] };
    }

    function patchCodecProfiles(bitrate) {
        return [
            {
                Type: 'Video',
                Codec: 'h264',
                Conditions: H264_CONDITIONS.concat([
                    { Condition: 'LessThanEqual', Property: 'VideoBitrate', Value: String(bitrate), IsRequired: true }
                ])
            },
            {
                Type: 'Video',
                Codec: 'h264',
                ApplyConditions: [{ Condition: 'GreaterThanEqual', Property: 'Height', Value: '721', IsRequired: true }],
                Conditions: [{ Condition: 'LessThanEqual', Property: 'VideoFramerate', Value: '30', IsRequired: true }]
            },
            audioChannels('VideoAudio', 'aac,ac3,eac3', '6'),
            audioChannels('VideoAudio', 'mp3', '2'),
            audioChannels('Audio', 'aac,ac3,eac3', '6'),
            audioChannels('Audio', 'mp3', '2')
        ];
    }

    // The app's own subtitle list (BaseProfile.js) with embedded delivery taken out, so the
    // engine's native text tracks never carry subtitles, and bitmap formats always burned in.
    function patchSubtitles(orig) {
        var bitmap = { pgs: 1, pgssub: 1, dvdsub: 1, dvbsub: 1 };
        return (orig || [])
            .filter(function (s) {
                return s.Method !== 'Embed';
            })
            .map(function (s) {
                return bitmap[s.Format] ? { Format: s.Format, Method: 'Encode' } : s;
            });
    }

    function patchProfile(p) {
        // The forced play modes send 120 Mbps (WebProfile.js); the app's own bitrate
        // setting is the ceiling.
        var bitrate = p.MaxStreamingBitrate || maxBitrate;
        var chosen = 0;
        try {
            chosen = parseInt(localStorage.getItem('player:maxBitrateInternet'), 10) || 0;
        } catch (e) {}
        if (chosen > 0 && chosen < bitrate) {
            bitrate = chosen;
            note('profile: bitrate clamped to ' + bitrate);
        }
        p.Name = 'Wii U (LitefinU)';
        p.MaxStaticBitrate = bitrate;
        p.DirectPlayProfiles = patchDirectPlay(p.DirectPlayProfiles);
        p.TranscodingProfiles = patchTranscoding(p.TranscodingProfiles);
        p.CodecProfiles = patchCodecProfiles(bitrate);
        p.SubtitleProfiles = patchSubtitles(p.SubtitleProfiles);
        return p;
    }

    function rewriteBody(text) {
        if (typeof text !== 'string' || text.indexOf('"DeviceProfile"') < 0) {
            return text;
        }
        try {
            var body = JSON.parse(text);
            if (body && body.DeviceProfile && typeof body.DeviceProfile === 'object') {
                body.DeviceProfile = patchProfile(body.DeviceProfile);
                state.profiles++;
                state.lastProfile = body.DeviceProfile;
                return JSON.stringify(body);
            }
        } catch (e) {
            note('profile rewrite failed: ' + e.message);
        }
        return text;
    }

    /*
     * The authorization header (ApiClient.js) names the device; this puts "Wii U" in
     * Jellyfin's device list in place of the browser name from web/WebAdapter.js.
     */
    function renameDevice(value) {
        return typeof value === 'string' ? value.replace(/Device="[^"]*"/, 'Device="Wii U"') : value;
    }

    function rewriteHeaders(headers) {
        if (!headers) {
            return headers;
        }
        if (typeof headers.get === 'function' && typeof headers.set === 'function') {
            ['Authorization', 'X-Emby-Authorization'].forEach(function (h) {
                var v = headers.get(h);
                if (v) {
                    headers.set(h, renameDevice(v));
                }
            });
            return headers;
        }
        var copy = {};
        Object.keys(headers).forEach(function (h) {
            copy[h] = /^(x-emby-)?authorization$/i.test(h) ? renameDevice(headers[h]) : headers[h];
        });
        return copy;
    }

    // Game and ROM libraries open JellyEmu's emulators (EmulatorPage.js), which need WebAssembly,
    // and the engine has none. The same test as Sidebar.js picks them out of the user's views,
    // and they never reach the sidebar, the home page or the settings lists.
    var GAME_NAME = /\b(games?|roms?|emulators?|emulation|jellyemu|retroarch|retrogames?)\b/i;
    var MEDIA_TYPES = ['homevideos', 'photos', 'movies', 'tvshows', 'music', 'musicvideos'];

    function isGameLibrary(lib) {
        return !!lib && MEDIA_TYPES.indexOf(lib.CollectionType) < 0 && (lib.CollectionType === 'games' || GAME_NAME.test(String(lib.Name || '')));
    }

    function isViewsUrl(input) {
        var u = typeof input === 'string' ? input : input && input.url;
        return /\/(?:Users\/[^\/?#]+\/Views|UserViews)([?#]|$)/i.test(String(u || ''));
    }

    /*
     * Emoji. The fonts have no emoji glyphs, so every string in a JSON answer goes through
     * window.Emoji.strip (emoji.js, above) before the app sees it: names, overviews, people, studios,
     * chapters. Keys ending in Path or Url keep their value, since the app can hand those back to the
     * server. An answer with no character that could start an emoji comes back as it was.
     */
    var EMOJI_HINT = /[\u200d\u203c-\u2b55\u3030\u303d\u3297\u3299\ud83c-\ud83f\udb40\ufe0e\ufe0f]|\\u(?:d83[c-f]|db40|20[3-9a-f]|2[1-9a]|2b[0-5]|303[0d]|329[79]|fe0[ef]|200d)/i;
    var EMOJI_KEEP = /(Path|Url)$/;

    function noEmoji(text) {
        return window.Emoji ? window.Emoji.strip(text) : text;
    }

    // v with its strings stripped in place; seen.n counts the strings that changed.
    function stripEmojiIn(v, seen) {
        var k, t;
        if (typeof v === 'string') {
            t = noEmoji(v);
            if (t !== v) {
                seen.n++;
            }
            return t;
        }
        if (v && typeof v === 'object') {
            for (k in v) {
                if (Object.prototype.hasOwnProperty.call(v, k) && !EMOJI_KEEP.test(k)) {
                    v[k] = stripEmojiIn(v[k], seen);
                }
            }
        }
        return v;
    }

    function stripEmojiResponse(res) {
        if (!window.Emoji || !res || !res.ok || typeof res.clone !== 'function' || !res.headers ||
            !/json/i.test(res.headers.get('content-type') || '')) {
            return res;
        }
        return res.clone().text().then(function (text) {
            if (!EMOJI_HINT.test(text) && text.indexOf('JellyEmu') < 0) {
                return res;
            }
            var seen = { n: 0 };
            var data = stripEmojiIn(JSON.parse(text), seen);
            // A mixed library can also contain ROMs tagged by the JellyEmu plugin.
            var items = Array.isArray(data) ? data : data && (data.Items || data.SearchHints);
            var removed = 0;
            if (Array.isArray(items) && text.indexOf('JellyEmu') >= 0) {
                for (var i = items.length - 1; i >= 0; i--) {
                    var tags = items[i] && items[i].Tags;
                    if (Array.isArray(tags) && tags.indexOf('JellyEmu') >= 0) {
                        items.splice(i, 1);
                        removed++;
                    }
                }
                if (typeof data.TotalRecordCount === 'number') data.TotalRecordCount -= removed;
            }
            if (!seen.n && !removed) return res;
            if (seen.n) note('emoji: stripped from ' + seen.n + (seen.n > 1 ? ' strings' : ' string'));
            return new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers });
        }).then(null, function () {
            return res;
        });
    }

    function hideGameLibraries(res) {
        if (!res || !res.ok || typeof res.clone !== 'function') {
            return res;
        }
        return res.clone().json().then(function (data) {
            if (!data || !Array.isArray(data.Items)) {
                return res;
            }
            var keep = data.Items.filter(function (lib) {
                return !isGameLibrary(lib);
            });
            if (keep.length === data.Items.length) {
                return res;
            }
            var n = data.Items.length - keep.length;
            note('libraries: hid ' + n + (n > 1 ? ' game libraries' : ' game library'));
            data.Items = keep;
            if (typeof data.TotalRecordCount === 'number') {
                data.TotalRecordCount = keep.length;
            }
            return new Response(JSON.stringify(data), { status: res.status, statusText: res.statusText, headers: res.headers });
        }, function () {
            return res;
        });
    }

    /*
     * The server probe, GET <server>/System/Info/Public (api/ApiClient.js, AuthManager.js).
     * Each one is logged with the kind of address it went to (scheme, host kind and port, never the
     * address itself, as with the wake lines), its status or failure kind and how long it took.
     * Only a base path is written beside that, never a header, query or body. A 200 whose body isn't the
     * public info (a loading page, a proxy's page) is passed on as a 503, so the app treats the
     * server as down instead of going on to the user list, and the server screen says so.
     */
    var NOT_READY_TEXT = 'The server is not ready yet. Wait a moment and try again.';
    var notReadyAt = 0;

    function probeTarget(input) {
        var s = typeof input === 'string' ? input : (input && input.url) || '';
        var m = /^(https?:\/\/)(?:[^\/?#@]*@)?([^\/?#]+)([^?#]*?)\/System\/Info\/Public\/?(?:[?#]|$)/.exec(String(s));
        return m ? { origin: m[1] + m[2], base: m[3] } : null;
    }

    // "http, LAN IPv4, port 8096" for an address or URL: enough to tell a wrong port or scheme from
    // a wrong host, without writing the address.
    function describeAddress(url) {
        var m = /^(https?):\/\/(?:[^\/?#@]*@)?(\[[^\]]*\]|[^\/?#:]+)(?::(\d+))?/i.exec(String(url));
        if (!m) {
            return 'not an http address';
        }
        var host = m[2].toLowerCase();
        var kind;
        var v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
        if (v4) {
            var a = +v4[1];
            var b = +v4[2];
            kind = a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) ? 'LAN IPv4' : a === 127 ? 'loopback' : 'other IPv4';
        } else if (host.charAt(0) === '[') {
            kind = 'IPv6';
        } else if (host === 'localhost') {
            kind = 'loopback';
        } else {
            kind = /\.local$/.test(host) ? 'mDNS name' : 'name';
        }
        return m[1].toLowerCase() + ', ' + kind + ', ' + (m[3] ? 'port ' + m[3] : 'default port');
    }

    function publicInfoShape(text) {
        try {
            var d = JSON.parse(text);
            return !!d && typeof d === 'object' && typeof d.Id === 'string' && typeof d.Version === 'string' ? d : null;
        } catch (e) {
            return null;
        }
    }

    function watchProbe(input, got) {
        var t = probeTarget(input);
        if (!t) {
            return got;
        }
        var began = new Date().getTime();
        trace('connect: probe GET ' + t.base + '/System/Info/Public to ' + describeAddress(t.origin));
        function took() {
            return new Date().getTime() - began + ' ms';
        }
        return got.then(
            function (res) {
                if (!res.ok) {
                    trace('connect: probe failed, http ' + res.status + ' after ' + took());
                    return res;
                }
                return res.clone().text().then(
                    function (text) {
                        var info = publicInfoShape(text);
                        if (!info) {
                            var type = (res.headers && res.headers.get && res.headers.get('content-type')) || 'none';
                            trace('connect: probe got ' + res.status + ' that is not public info (content-type ' + type.split(';')[0] + ', ' + text.length + ' bytes) after ' + took() + ', server not ready');
                            notReadyAt = new Date().getTime();
                            return new Response('', { status: 503, statusText: 'Server not ready' });
                        }
                        notReadyAt = 0;
                        var wizard = typeof info.StartupWizardCompleted === 'boolean' ? (info.StartupWizardCompleted ? 'done' : 'not done') : 'not reported';
                        trace('connect: probe ok, http ' + res.status + ' after ' + took() + ', setup wizard ' + wizard);
                        return res;
                    },
                    function () {
                        trace('connect: probe got ' + res.status + ' with a body that could not be read after ' + took());
                        return res;
                    }
                );
            },
            function (err) {
                var kind = err && err.name === 'AbortError' ? 'timeout' : 'network error';
                trace('connect: probe failed, ' + kind + ' after ' + took());
                throw err;
            }
        );
    }

    // The server screen's error line for a probe that got a page that isn't public info.
    function watchNotReady() {
        if (!window.MutationObserver) {
            return;
        }
        new MutationObserver(function () {
            if (!notReadyAt || new Date().getTime() - notReadyAt > 15000) {
                return;
            }
            var el = document.getElementById('server-error');
            if (el && el.style.display !== 'none' && el.textContent !== NOT_READY_TEXT && el.textContent) {
                el.textContent = NOT_READY_TEXT;
            }
        }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }

    // ApiClient uses fetch for the web platform and XHR for legacy callers.
    function installRequestRewrite() {
        var nativeFetch = window.fetch;
        window.fetch = function (input, init) {
            if (init && typeof init === 'object') {
                var next = {};
                Object.keys(init).forEach(function (k) {
                    next[k] = init[k];
                });
                next.body = rewriteBody(init.body);
                next.headers = rewriteHeaders(init.headers);
                init = next;
                if (state.learnWake) {
                    state.learnWake(input, next.headers);
                }
            }
            var got = guardedRequest(nativeFetch, this, input, init);
            got = watchProbe(input, got).then(stripEmojiResponse);
            return isViewsUrl(input) ? got.then(hideGameLibraries) : got;
        };
        watchNotReady();

        var send = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.send = function (body) {
            return send.call(this, rewriteBody(body));
        };
        var setHeader = XMLHttpRequest.prototype.setRequestHeader;
        XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
            return setHeader.call(this, name, /^(x-emby-)?authorization$/i.test(name) ? renameDevice(value) : value);
        };
    }

    function canceledLoad() {
        var err = new Error('Playback load canceled');
        err.name = 'AbortError';
        err.wiiuCanceled = true;
        return err;
    }

    function canceledQuickConnect() {
        var err = canceledLoad();
        err.name = 'WiiuCanceledError';
        return err;
    }

    function currentPage() {
        var page = window.router && window.router.getCurrentPage();
        return page && (page._realInstance || page);
    }

    // API bodies finish before fetch resolves, so ApiClient's abort timer covers body reads.
    function guardedRequest(fetcher, owner, input, init) {
        var url = String(typeof input === 'string' ? input : input.url || '');
        var page = currentPage();
        var qc = page && typeof page._cancelQuickConnect === 'function' && /\/(QuickConnect\/(Enabled|Initiate|Connect)|Users\/AuthenticateWithQuickConnect)(\?|$)/.test(url);
        var poll = qc && /\/QuickConnect\/Connect\?/.test(url);
        var exchange = qc && /\/Users\/AuthenticateWithQuickConnect/.test(url);
        var generation = page && page._wiiuQuickGeneration;
        var subtitle = state.subtitleRequest;
        var controller;
        var signal = init && init.signal;
        var abort;
        if (qc && page) {
            if (poll && page._wiiuQuickPolling) return Promise.reject(canceledQuickConnect());
            if (poll) page._wiiuQuickPolling = true;
            controller = new AbortController();
            abort = function () { controller.abort(); };
            if (signal) {
                signal.addEventListener('abort', abort);
                if (signal.aborted) abort();
            }
            init = Object.assign({}, init, { signal: controller.signal });
            (page._wiiuQuickRequests || (page._wiiuQuickRequests = [])).push(controller);
        }
        return fetcher.call(owner, input, init).then(function (res) {
            var type = res.headers.get('content-type') || '';
            var read = ((init && init.signal) || /json|text\//i.test(type)) && !(init && init.keepalive) && res.status >= 200;
            // Read once; the caller gets a response over the same bytes.
            return (read ? res.arrayBuffer() : Promise.resolve(null)).then(function (buffer) {
                var text = buffer && (exchange || subtitle) ? new TextDecoder().decode(buffer) : '';
                if (qc && generation !== page._wiiuQuickGeneration) throw canceledQuickConnect();
                if (qc && controller.signal.aborted) throw new DOMException('Request aborted', 'AbortError');
                if (exchange && res.ok) {
                    var data = JSON.parse(text);
                    var user = data.User || data.user;
                    if (!(data.AccessToken || data.accessToken) || !user || !(user.Id || user.id)) throw new Error('Invalid Quick Connect response');
                    // The server issued the session, and AuthManager saves it and goes Home from here.
                    page._wiiuQuickCommitted = true;
                    page._wiiuQuickCommittedAt = new Date().getTime();
                }
                if (subtitle && !res.ok) subtitle.failed = true;
                if (subtitle && res.ok) {
                    subtitle.type = type;
                    subtitle.body = text;
                }
                if (exchange && !res.ok) recoverQuickConnect(page);
                if (!buffer) return res;
                var empty = [204, 205, 304].indexOf(res.status) >= 0;
                return new Response(empty ? null : buffer, { status: res.status, statusText: res.statusText, headers: res.headers });
            });
        }).catch(function (err) {
            if (qc && generation !== page._wiiuQuickGeneration) err = canceledQuickConnect();
            if (subtitle) subtitle.failed = true;
            if (exchange && generation === page._wiiuQuickGeneration) recoverQuickConnect(page);
            throw err;
        }).finally(function () {
            if (qc && page) {
                if (signal) signal.removeEventListener('abort', abort);
                var requests = page._wiiuQuickRequests || [];
                var index = requests.indexOf(controller);
                if (index >= 0) requests.splice(index, 1);
                if (poll && generation === page._wiiuQuickGeneration) page._wiiuQuickPolling = false;
            }
        });
    }

    var QUICK_COMMIT_SETTLE_MS = 15000;

    function recoverQuickConnect(page) {
        page._wiiuQuickActive = false;
        page._wiiuQuickCommitted = false;
        var section = page._isManualLoginAutoRedirect ? 'manual' : 'users';
        page._showState(section);
        page.setActiveSection('login-' + section);
        page._showError(section + '-error', 'Quick Connect sign-in failed. Select Quick Connect to retry.');
    }

    function patchLogin(proto) {
        var back = proto._goBack;
        proto._goBack = function () {
            if (this._state === 'server' && !this._isAddUserMode) return true;
            // AuthManager finishes a committed sign-in within the settle time; past it the page is stuck and Back recovers it.
            if (this._state === 'loading' && this._wiiuQuickCommitted && new Date().getTime() - (this._wiiuQuickCommittedAt || 0) < QUICK_COMMIT_SETTLE_MS) return true;
            if (this._state === 'loading' && this._wiiuQuickActive) {
                this._cancelQuickConnect();
                recoverQuickConnect(this);
                return true;
            }
            return back.apply(this, arguments);
        };
        var start = proto._startQuickConnect;
        proto._startQuickConnect = function () {
            this._cancelQuickConnect();
            this._wiiuQuickCommitted = false;
            this._wiiuQuickActive = true;
            var page = this;
            var generation = page._wiiuQuickGeneration;
            function active() { return generation === page._wiiuQuickGeneration; }
            var receiver = new Proxy(page, {
                get: function (target, name) {
                    if (name === '_cancelQuickConnect') return function () {
                        if (!active()) return;
                        target._cancelQuickConnect();
                        generation = target._wiiuQuickGeneration;
                    };
                    if (name === '$') return function (selector) { return active() ? target.$(selector) : null; };
                    if (name === '_showState' || name === '_showError' || name === '_hideError' || name === 'setActiveSection') {
                        return function () {
                            if (!active()) return;
                            if (name === '_showState') target._wiiuQuickActive = arguments[0] === 'loading' || arguments[0] === 'quick-connect';
                            return target[name].apply(target, arguments);
                        };
                    }
                    return target[name];
                },
                set: function (target, name, value) {
                    if (active()) target[name] = value;
                    return true;
                }
            });
            return start.apply(receiver, arguments);
        };
        var cancel = proto._cancelQuickConnect;
        proto._cancelQuickConnect = function () {
            this._wiiuQuickGeneration = (this._wiiuQuickGeneration || 0) + 1;
            (this._wiiuQuickRequests || []).forEach(function (ctl) { ctl.abort(); });
            this._wiiuQuickRequests = [];
            this._wiiuQuickPolling = false;
            this._wiiuQuickActive = false;
            return cancel.apply(this, arguments);
        };
    }

    // Each search uses a snapshot receiver; only the current receiver may publish results or UI.
    function patchSearch(proto) {
        ['_onSearchInput', '_setProvider', 'destroy'].forEach(function (name) {
            var original = proto[name];
            proto[name] = function () {
                this._wiiuSearchGeneration = (this._wiiuSearchGeneration || 0) + 1;
                var query = this._query;
                var result = original.apply(this, arguments);
                // The shown results are the last search's only while the text stays the same.
                if (name === '_onSearchInput' && this._query !== query) this._lastSearchedQuery = '';
                if (name !== 'destroy' && !this._query) this.setLoading(false);
                return result;
            };
        });
        proto._search = async function () {
            var page = this;
            var query = page._query;
            var provider = page._provider;
            if (!query || page._lastSearchedQuery === provider + ':' + query) return;
            var generation = page._wiiuSearchGeneration = (page._wiiuSearchGeneration || 0) + 1;
            function active() {
                return generation === page._wiiuSearchGeneration && query === page._query && provider === page._provider;
            }
            var receiver = Object.create(page);
            receiver._query = query;
            receiver._provider = provider;
            receiver.$ = function (selector) { return active() ? page.$(selector) : null; };
            ['_renderResults', '_renderSeerrResults', '_clearResults'].forEach(function (name) {
                receiver[name] = function () {
                    if (!active()) return;
                    if (name !== '_clearResults') page._results = receiver._results;
                    return page[name].apply(page, arguments);
                };
            });
            page._clearResults();
            if (page.unregisterFocusSection) page.unregisterFocusSection('wiiu-search-retry');
            var staleRetry = page.$('#no-results') && page.$('#no-results').querySelector('.wiiu-search-retry');
            if (staleRetry) staleRetry.remove();
            if (page._registerSearchFocus) page._registerSearchFocus();
            page.$('#search-empty').classList.add('hidden');
            page.$('#no-results').classList.add('hidden');
            page.setLoading(true);
            try {
                await (provider === 'seerr' ? receiver._searchSeerr() : receiver._searchJellyfin());
                if (active() && provider !== 'seerr') page._lastSearchedQuery = provider + ':' + query;
            } catch (err) {
                if (active()) {
                    page._lastSearchedQuery = '';
                    var status = page.$('#no-results');
                    page.$('#no-results-text').textContent = 'Search failed. Retry the same search.';
                    var retry = status.querySelector('.wiiu-search-retry');
                    if (!retry) {
                        retry = document.createElement('button');
                        retry.className = 'btn btn-secondary focusable wiiu-search-retry';
                        retry.textContent = 'Retry';
                        retry.addEventListener('click', function () { page._search(); });
                        status.appendChild(retry);
                    }
                    status.classList.remove('hidden');
                    if (page.registerFocusSection) {
                        page.registerFocusSection('wiiu-search-retry', status, { orientation: 'horizontal', leaveUp: 'search-header', leaveLeft: 'sidebar' });
                        page.registerFocusSection('search-header', page.$('#search-header'), { orientation: 'horizontal', leaveDown: 'wiiu-search-retry', leaveLeft: 'sidebar' });
                    }
                }
            } finally {
                if (active()) page.setLoading(false);
            }
        };
    }

    function observeMember(object, name, patch) {
        var value = object[name];
        Object.defineProperty(object, name, {
            configurable: true,
            get: function () { return value; },
            set: function (next) { value = next; if (next) patch(next); }
        });
        if (value) patch(value);
    }

    function clearRestart(player, err) {
        if (!err || !err.wiiuCanceled) {
            player._isRestarting = false;
            player._audioRestartInProgress = false;
        }
    }

    function playbackFailure(err) {
        if (err && !err.wiiuCanceled && (err.name === 'AbortError' || /interrupted by a new load request/.test(err.message || ''))) {
            var failure = new Error('Playback could not start: the current request was interrupted');
            failure.cause = err;
            return failure;
        }
        return err;
    }

    function patchPlayer(player) {
        if (player._wiiuPatched) return;
        player._wiiuPatched = true;
        var playSession = player.play;
        player.play = async function () {
            var generation = this._wiiuPlayGeneration = (this._wiiuPlayGeneration || 0) + 1;
            try { return await playSession.apply(this, arguments); }
            finally { if (generation === this._wiiuPlayGeneration) clearRestart(this); }
        };
        var stopSession = player.stop;
        player.stop = function () {
            this._wiiuPlayGeneration = (this._wiiuPlayGeneration || 0) + 1;
            return stopSession.apply(this, arguments);
        };
        var getInfo = player._getPlaybackInfo;
        player._getPlaybackInfo = async function () {
            var generation = this._wiiuPlayGeneration;
            try {
                var info = await getInfo.apply(this, arguments);
                if (generation !== this._wiiuPlayGeneration) throw canceledLoad();
                // The restart's request is done, so play()'s checks of the answer report their errors.
                clearRestart(this);
                return info;
            } catch (err) {
                if (generation !== this._wiiuPlayGeneration) err = canceledLoad();
                clearRestart(this, err);
                throw playbackFailure(err);
            }
        };
        observeMember(player, '_backend', function (backend) {
            patchNative(backend);
            if (backend._wiiuErrorsPatched) return;
            backend._wiiuErrorsPatched = true;
            var play = backend.play;
            backend.play = async function () {
                var generation = player._wiiuPlayGeneration;
                try { return await play.apply(this, arguments); }
                catch (err) {
                    if (generation !== player._wiiuPlayGeneration) err = canceledLoad();
                    clearRestart(player, err);
                    throw playbackFailure(err);
                }
            };
        });
        observeMember(player, '_subtitleManager', function (manager) {
            if (manager._wiiuPatched) return;
            manager._wiiuPatched = true;
            var fetchCues = manager._fetchAndParseCues;
            manager._fetchAndParseCues = async function (track, slot) {
                var request = { track: track, slot: slot, failed: false };
                state.subtitleRequest = request;
                var pending = fetchCues.apply(this, arguments);
                state.subtitleRequest = null;
                await pending;
                var current = slot === 'primary' ? this._primaryTrack : this._secondaryTrack;
                var cues = (slot === 'primary' ? this._primaryCues : this._secondaryCues) || [];
                // A 200 page from a proxy parses as no cues. An empty file, or a WEBVTT header alone, is no failure.
                var rest = (request.body || '').replace(/^\uFEFF?WEBVTT[^\n]*/, '').trim();
                if (/html/i.test(request.type || '') || (!cues.length && rest)) request.failed = true;
                if (request.failed && !this._isDestroyed && current === track) {
                    var page = currentPage();
                    if (page && page._osd && page._osd.syncPlayNotification) {
                        page._osd.syncPlayNotification.show('error', 'Subtitles could not be loaded', 'Select the subtitle track again to retry.', 8000);
                    }
                }
            };
        });
        var subtitle = player.setSubtitleStreamIndex;
        player.setSubtitleStreamIndex = async function (index, setup) {
            var tracks = this.getSubtitleTracks();
            function bitmap(i) {
                return tracks.some(function (t) { return t.Index === i && /^(pgs|pgssub|vobsub|dvdsub|dvd_subtitle|dvbsub)$/.test((t.Codec || '').toLowerCase()); });
            }
            var needsRestart = index !== this._currentSubtitleStreamIndex && (bitmap(index) || bitmap(this._currentSubtitleStreamIndex));
            // play()'s own setup passes the current index, so a change while it runs is the viewer's.
            if ((setup && setup.initialSetup) || !needsRestart || !this._currentPlayOptions || this._burnInRestartInProgress) {
                return subtitle.apply(this, arguments);
            }
            var options = Object.assign({}, this._currentPlayOptions, {
                subtitleStreamIndex: index,
                audioStreamIndex: this.getCurrentAudioStreamIndex(),
                startPositionTicks: this.getCurrentPositionTicks(),
                playbackMode: this._playbackMode
            });
            this._currentSubtitleStreamIndex = index;
            this._currentPlayOptions = this._lastPlayOptions = options;
            this._burnInRestartInProgress = this._isRestarting = true;
            this._restartOwner = options;
            try {
                this.emit('restarting');
                await this.stop({ restart: true });
                if (await this._playAfterRestartPause(options, 0) !== false) {
                    this.emit('mediastreamschange', { subtitleStreamIndex: index });
                }
            } finally {
                if (this._restartOwner === options) {
                    this._burnInRestartInProgress = false;
                    clearRestart(this);
                }
            }
        };
    }

    // Native loads own their requests, listeners and timers until playback starts or is canceled.
    function patchNative(backend) {
        if (!backend._playNative || backend._wiiuNativePatched) return;
        backend._wiiuNativePatched = true;
        backend._endNativeLoad = function () {
            this._wiiuLoadGeneration = (this._wiiuLoadGeneration || 0) + 1;
            if (this._wiiuCancelNative) this._wiiuCancelNative(canceledLoad());
            this._nativeHlsStarting = this._nativeHls = false;
            if (state.hls) state.hls.settled();
        };
        // Let Litefin own the hls.js startup watchdog, retries and decode recovery.
        backend._fallBackToHlsJs = function (video, options) {
            clearTimeout(this._resumeFollowUpTimeout);
            this._nativeHlsStarting = this._nativeHls = false;
            state.hls.settled();
            video.removeAttribute('src');
            video.load();
            video.autoplay = false;
            return this._playWithHlsJs(video, options);
        };
        backend._retryNativeHls = function (video, reportError) {
            var self = this;
            var generation = self._wiiuLoadGeneration;
            var options = Object.assign({}, self._currentPlayOptions, {
                playerStartPositionTicks: Math.floor((video.currentTime || 0) * 10000000)
            });
            state.hls.failed(options.url, video.error);
            self._fallBackToHlsJs(video, options).catch(function () {
                if (generation === self._wiiuLoadGeneration) reportError();
            });
        };
        backend._playNativeHls = async function (video, options) {
            var hls = state.hls;
            this._nativeHlsStarting = true;
            hls.starting(options.url);
            var pending = this._playNative(video, options);
            var generation = this._wiiuLoadGeneration;
            try {
                await pending;
                if (generation !== this._wiiuLoadGeneration) throw canceledLoad();
                hls.played(options.url);
            } catch (err) {
                if (err.wiiuCanceled || err.wiiuDeadline) throw err;
                hls.failed(options.url, video.error || err);
                await this._fallBackToHlsJs(video, options);
            } finally {
                if (generation === this._wiiuLoadGeneration) {
                    hls.settled();
                    this._nativeHlsStarting = false;
                }
            }
        };
        backend._playNative = function (video, options) {
            var self = this;
            if (self._wiiuCancelNative) self._wiiuCancelNative(canceledLoad());
            var generation = self._wiiuLoadGeneration = (self._wiiuLoadGeneration || 0) + 1;
            var ctl = new AbortController();
            return new Promise(function (resolve, reject) {
                var done = false;
                var listeners = [];
                var timers = [];
                function active() { return !done && generation === self._wiiuLoadGeneration; }
                function finish(err) {
                    if (done) return;
                    done = true;
                    ctl.abort();
                    if (err && err.wiiuDeadline) {
                        // The source and a pending play() stop with the load that timed out.
                        try {
                            video.pause();
                            video.removeAttribute('src');
                            video.load();
                        } catch (e) {}
                    }
                    listeners.forEach(function (entry) { video.removeEventListener(entry[0], entry[1]); });
                    timers.forEach(clearTimeout);
                    if (self._wiiuCancelNative === finish) self._wiiuCancelNative = null;
                    if (err) reject(err); else resolve();
                }
                self._wiiuCancelNative = finish;
                function later(fn, ms) {
                    timers.push(setTimeout(function () { if (active()) fn(); }, ms));
                }
                function listen(name, fn) {
                    var guarded = function () { if (active()) fn(); };
                    listeners.push([name, guarded]);
                    video.addEventListener(name, guarded);
                }
                later(function () {
                    var err = new Error('Playback startup timed out');
                    err.wiiuDeadline = true;
                    finish(err);
                }, 30000);
                var playing = false;
                async function start() {
                    if (!active() || playing) return;
                    playing = true;
                    try {
                        if (options.autoPlay === false) {
                            video.pause();
                            self._endResumeSuppression(video);
                        } else {
                            try { await video.play(); }
                            catch (err) {
                                if (!active()) return;
                                if (err.name !== 'NotAllowedError') throw err;
                                video.muted = true;
                                await video.play();
                                if (!active()) return;
                                self._scheduleUnmuteOnInteraction(video);
                            }
                        }
                        if (!active()) return;
                        self._applyPlaybackResume(video, options);
                        finish();
                    } catch (err) { if (active()) finish(err); }
                }
                // The initial audio and subtitle picks the app makes once the stream's tracks are known.
                var tracksSet = false;
                listen('loadedmetadata', function () {
                    if (tracksSet) return;
                    tracksSet = true;
                    if (options.audioStreamIndex !== undefined && options.audioStreamIndex !== null) {
                        var listIndex = options.audioTrackListIndex !== undefined && options.audioTrackListIndex !== null && options.audioTrackListIndex >= 0 ? options.audioTrackListIndex : 0;
                        self.setAudioStreamIndex(listIndex);
                    }
                    if (options.subtitleStreamIndex !== undefined && options.subtitleStreamIndex !== null) {
                        self.setSubtitleStreamIndex(options.subtitleStreamIndex);
                    }
                });
                var ready = false;
                listen('error', function () { finish(video.error || new Error('Native playback failed')); });
                listen('canplay', function () {
                    if (ready) return;
                    ready = true;
                    var seconds = (options.playerStartPositionTicks || 0) / 10000000;
                    if (seconds > 0 && Math.abs(video.currentTime - seconds) > 1) {
                        listen('seeked', start);
                        later(start, 10000);
                        try { video.currentTime = seconds; }
                        catch (err) { finish(err); }
                    } else start();
                });
                function load() {
                    if (!active()) return;
                    try {
                        // The player's element has preload="metadata", and the engine holds that at
                        // HAVE_METADATA until play(), so without autoplay canplay never comes.
                        video.autoplay = false;
                        video.preload = 'auto';
                        video.src = options.url;
                    } catch (err) { finish(err); }
                }
                function poll() {
                    if (!active()) return;
                    window.fetch(options.url, { signal: ctl.signal }).then(function (res) {
                        if (!active()) return null;
                        return res.ok ? res.text() : '';
                    }).then(function (text) {
                        if (!active()) return;
                        if (text && text.indexOf('#EXTM3U') >= 0) load();
                        else later(poll, 500);
                    }).catch(function () { if (active()) later(poll, 500); });
                }
                // A remote direct stream may allow media playback but block a script fetch.
                if (options.playMethod !== 'DirectPlay' && /\.m3u8/i.test(options.url || '')) poll();
                else load();
            });
        };
    }

    // Writes and removals the page's storage layer clears from its own pending sets even when
    // localStorage refused them. This keeps the refused ones, newest per key, and tries them again
    // at 2, 4, 8, 16 and 32 s, then every 32 s, and at once after any write that goes through; a later
    // write or removal of the same key replaces the entry. A notice stays up while any wait after
    // their first retry.
    function installStorageRetry() {
        var proto = window.Storage && window.Storage.prototype;
        if (!proto) return;
        var set = proto.setItem;
        var remove = proto.removeItem;
        var held = {};
        var timer = 0;
        var tries = 0;
        var retry = (state.storageRetry = { held: held, tries: 0 });
        var behind = false;
        function notice() {
            if (!Object.keys(held).length) behind = false;
            var el = document.getElementById('wiiu-unsaved');
            if (!el && behind) {
                el = document.createElement('div');
                el.id = 'wiiu-unsaved';
                el.textContent = 'Some settings aren\'t saved yet. Trying again.';
                (document.body || document.documentElement).appendChild(el);
            }
            if (el) el.hidden = !behind;
        }
        function flush() {
            Object.keys(held).forEach(function (key) {
                var entry = held[key];
                try {
                    if (entry.remove) remove.call(entry.store, key); else set.call(entry.store, key, entry.value);
                    delete held[key];
                } catch (err) {}
            });
        }
        function arm() {
            if (timer || !Object.keys(held).length) return;
            timer = setTimeout(function () {
                timer = 0;
                tries++;
                retry.tries = tries;
                flush();
                behind = Object.keys(held).length > 0;
                notice();
                arm();
            }, 2000 * Math.pow(2, Math.min(tries, 4)));
        }
        function hold(store, key, entry) {
            key = String(key);
            entry.store = store;
            held[key] = entry;
            tries = 0;
            arm();
        }
        function wrote(key) {
            if (!Object.keys(held).length) return;
            delete held[String(key)];
            flush();
            if (!Object.keys(held).length) {
                clearTimeout(timer);
                timer = 0;
            }
            notice();
        }
        proto.setItem = function (key, value) {
            try {
                var result = set.apply(this, arguments);
                wrote(key);
                return result;
            } catch (err) {
                hold(this, key, { value: String(value) });
                throw err;
            }
        };
        proto.removeItem = function (key) {
            try {
                var result = remove.apply(this, arguments);
                wrote(key);
                return result;
            } catch (err) {
                hold(this, key, { remove: true });
                throw err;
            }
        };
    }

    // Each lazy route assigns its page before calling init, even with a warm chunk.
    function installPageGuards() {
        function patchPage(page) {
            var proto = Object.getPrototypeOf(page);
            if (proto._startQuickConnect && !proto._wiiuLoginPatched) {
                proto._wiiuLoginPatched = true;
                patchLogin(proto);
            }
            if (proto._searchJellyfin && !proto._wiiuSearchPatched) {
                proto._wiiuSearchPatched = true;
                patchSearch(proto);
            }
            if (proto._setupFavoriteButton && !proto._wiiuSharePatched) {
                proto._wiiuSharePatched = true;
                patchShare(proto);
            }
            if (proto._initPlayer) observeMember(page, '_player', patchPlayer);
        }

        function attach(router) {
            var register = router.register;
            router.register = function (pattern, PageClass) {
                if (pattern === '/emulator/:id') return;
                if (/^\/(login|search|details|player)(\/|$)/.test(pattern)) {
                    Object.defineProperty(PageClass.prototype, '_realInstance', {
                        configurable: true,
                        get: function () { return this._wiiuPage; },
                        set: function (page) {
                            this._wiiuPage = page;
                            if (page) patchPage(page);
                        }
                    });
                }
                return register.apply(this, arguments);
            };
        }
        observeMember(window, 'router', attach);
    }

    /*
     * What's hidden on a Wii U, and when.
     *  - Server discovery: on the web platform the app only scans when the viewer presses the
     *    refresh button on the server screen (LoginPage.js starts discoverServers with
     *    isManual, ApiClient.js, which then tries 254 addresses on each of up to four
     *    /24 networks). Without window.wiiu.discovery the button is hidden and its click
     *    swallowed, so the server screen takes a typed address, a saved server or Quick
     *    Connect. With it the button stays and the scan is the engine's (see NEARBY).
     *  - Without window.wiiu.trailer the trailer buttons are hidden (DetailsPage.js,
     *    SeerrDetailsPage.js) and their click swallowed. With it they stay and the trailer plays
     *    in a <video> (see TRAILER). The Seerr button opens the same TrailerPlayer.showLegacy.
     *  - Playback speed: the engine plays 0.5 to 2 and lowers a rate its media can't play at
     *    (PLAYBACK_RATE). With no rate support (has("playbackRate") false) the menu row (SettingsMenu.js) is removed from
     *    the DOM when the menu draws, since its arrow navigation walks the .track-option nodes
     *    (SettingsMenu.js) and a hidden row costs a dead key press, and
     *    HtmlVideoPlayer.js can't change the rate.
     *  - The background service is off through the saved settings above, and so is Wake-on-LAN
     *    when the engine has no wake send.
     */
    // The offline page's Exit Application button and its footer. Out in every configuration: the
    // HOME menu is how the app is left, and the button overlapped the dialog's two buttons.
    var EXIT_BUTTONS = '.exit-btn, .offline-footer';

    // The selector for every control hidden in this configuration.
    function hiddenSelector() {
        var parts = [];
        if (!discovery) {
            parts.push('#refresh-discovery');
        }
        if (!trailers) {
            parts.push('.trailer-btn', '.seerr-trailer-btn');
        }
        // The engine has one full-screen view. The About dialogs still show their QR codes.
        parts.push(EXIT_BUTTONS, '#osdFullscreenBtn', '#btn-open-dashboard', '.about-qr-btn');
        return parts.join(', ');
    }
    var HIDDEN = hiddenSelector();
    state.hiddenSelector = HIDDEN;

    /*
     * Settings rows that don't apply on a Wii U, found by the control inside each row
     * (SettingsPage.js: the dropdowns are buttons named <id>-btn). The row is the control's
     * closest .setting-item. Wake-on-LAN (only without the engine's wake send), the background service, trailers, the mouse wheel,
     * hover and update checks have no handler. The codec, passthrough, backend
     * and subtitle renderer are fixed. The global clock is hidden. "Confirm on Exit" leads to the dead exit.
     */
    var WOL_CONTROLS = ['#toggle-wol-on-startup', '#toggle-wol-on-timeout', '#toggle-wol-on-scan', '#toggle-wol-extended-wait', '#wol-mac-container'];
    var ROW_CONTROLS = (wakeOn ? [] : WOL_CONTROLS).concat([
        '#display-scale-select-btn',
        '#toggle-debug-movi-logs', '#toggle-debug-exoplayer-logs',
        '#osd-hdr-color-select-btn', '#osd-hdr-brightness', '#osd-dovi-brightness',
        '#toggle-low-vram-mode', '#toggle-disable-keep-alive', '#toggle-disable-css-pruning',
        '#toggle-library-load-all-posters', '#toggle-library-poster-prefetch', '#play-queue-episode-limit-select-btn',
        '#time-format-select-btn',
        '#player-backend-select-btn',
        '#hevc-force-select-btn', '#hdr-force-select-btn', '#dv-force-select-btn', '#av1-force-select-btn',
        '#vp9-force-select-btn', '#dts-force-select-btn', '#truehd-force-select-btn', '#eac3-force-select-btn',
        '#mp2-force-select-btn', '#transcode-audio-codec-select-btn',
        '#toggle-background-service', '#trailer-playback-select-btn', '#toggle-trailer-auto-chain',
        '#ass-renderer-select-btn', '#pgs-playback-mode-select-btn',
        '#toggle-hover-scroll-nav', '#toggle-hover-trickplay',
        '#toggle-check-updates', '#btn-check-updates',
        '#toggle-focus-first-item-library',
        '#sidebar-logo-color-select-btn'
    ]);
    // Section titles (data-i18n) whose rows are all in the list above.
    var ROW_TITLES = (wakeOn ? [] : ['WakeOnLanTitle']).concat(['PlaybackCompatibility', 'AdvancedCodecSettings', 'TrailersSettings', 'Updates']);

    function hideElement(el) {
        // Inline, so the app's focus walk skips it too (FocusManager.js reads the style
        // attribute); the style rule below keeps it hidden if the app sets display again.
        el.style.setProperty('display', 'none', 'important');
        if (el.classList.contains('about-qr-btn') && el.classList.contains('focused')) {
            var close = document.querySelector('.about-dialog-close-btn');
            if (close) shareFocus(close);
        }
        if (el.id === 'osdFullscreenBtn') el.tabIndex = -1;
    }

    function hideRows(root) {
        var sel = ROW_CONTROLS.join(',') + (hideExit ? ',#toggle-confirm-exit' : '');
        var nodes = Array.prototype.slice.call(root.querySelectorAll(sel));
        if (root.matches && root.matches(sel)) {
            nodes.push(root);
        }
        nodes.forEach(function (n) {
            var row = n.closest('.setting-item');
            if (row) {
                hideElement(row);
            }
        });
        Array.prototype.forEach.call(root.querySelectorAll('.setting-section-title[data-i18n]'), function (t) {
            if (ROW_TITLES.indexOf(t.getAttribute('data-i18n')) >= 0) {
                hideElement(t);
            }
        });
    }

    // Dropdowns carry their options as JSON on the button.
    function trimActionLists(root) {
        var selector = '#time-source-select-btn, #max-resolution-select-btn, #allowed-audio-channels-select-btn, #transcode-max-audio-channels-select-btn';
        if (!wakeOn) selector += ', [data-options*="sendWol"]';
        Array.prototype.forEach.call(root.querySelectorAll(selector), function (b) {
            try {
                var list = JSON.parse(b.getAttribute('data-options')).filter(function (o) {
                    if (b.id === 'time-source-select-btn') return o.value !== 'os';
                    if (b.id === 'max-resolution-select-btn') return LIMITS['player:maxResolution'].indexOf(o.value) < 0;
                    if (b.id === 'allowed-audio-channels-select-btn') return Number(o.value) <= 6;
                    if (b.id === 'transcode-max-audio-channels-select-btn') return Number(o.value) <= 2;
                    return o.value !== 'sendWol';
                });
                b.setAttribute('data-options', JSON.stringify(list).replace(/'/g, '&#39;'));
            } catch (e) {
                note('action list left as is: ' + e.message);
            }
        });
    }

    function hideIn(root) {
        if (!root || root.nodeType !== 1) {
            return;
        }
        Array.prototype.forEach.call(root.querySelectorAll(HIDDEN), hideElement);
        if (root.matches && root.matches(HIDDEN)) {
            hideElement(root);
        }
        Array.prototype.forEach.call(root.querySelectorAll('[data-i18n="PlayGame"]'), function (label) {
            var button = label.closest('.play-btn');
            if (button) hideElement(button);
        });
        hideRows(root);
        trimActionLists(root);
        brandIn(root);
    }

    // The app's back handler: HomePage.js asks to exit on B, and B never leaves the app, so
    // Home swallows it. Anything else on top of Home (the sidebar's library menu, a dialog) keeps B.
    function isBack(e) {
        return e.keyCode === 27 || e.keyCode === 10009 || e.keyCode === 461 || e.key === 'Escape';
    }

    function homeIsOnTop() {
        return /^#\/home(\?.*)?$/.test(location.hash) &&
            !document.querySelector('.modal-overlay.visible, .syncplay-overlay, #sidebar-container .open');
    }

    function eatHomeBack(e) {
        if (isBack(e) && homeIsOnTop()) {
            e.stopImmediatePropagation();
            e.preventDefault();
        }
    }

    function hideUnsupported() {
        var style = document.createElement('style');
        style.textContent = HIDDEN + ' { display: none !important; }';
        (document.head || document.documentElement).appendChild(style);
        ['click', 'mousedown'].forEach(function (type) {
            document.addEventListener(
                type,
                function (e) {
                    var t = e.target && e.target.closest ? e.target.closest(HIDDEN) : null;
                    if (t) {
                        e.stopImmediatePropagation();
                        e.preventDefault();
                    }
                },
                true
            );
        });
        window.addEventListener('keydown', eatHomeBack, true);
        window.addEventListener('keyup', eatHomeBack, true);
        hideIn(document.body);
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                Array.prototype.forEach.call(r.addedNodes, hideIn);
            });
        }).observe(document.documentElement, { childList: true, subtree: true });
    }

    // locale.patch passes the dictionary after Litefin pairs its keys with the translated values.
    var LOCALE_TV = {
        ScrollPhysicsDescription: 'Choose how lists move when you scroll.',
        AppDescription: 'A lightweight Jellyfin client for the Wii U, built on the community-driven Litefin. Made for speed and simplicity.',
        DefaultTizenSans: 'Default'
    };
    // The app's name in the text: these keys say Litefin where they mean the app, in every
    // language (the other languages carry the English text). The keys that name Litefin's server
    // plugin keep the name, and so does the credit below.
    var LOCALE_NAME = [
        'AboutLitefin', 'AppIsUpToDate', 'ConfirmAppExitMessage', 'ExitGame', 'LabelLogoSettings',
        'SidebarLogoColor', 'SidebarLogoColorDescription', 'SidebarLogoSettingsDescription',
        'WakeOnLanStartupDescription'
    ];
    var LOCALE_PAD = {
        LitefinTagline: 'Jellyfin Client for the Wii U',
        TimeSourceDescription: 'Use the Wii U clock or get the time from the server.',
        OptionSidebarBackButtonAuto: 'Automatic (shown on Wii U)',
        DevelopedBy: 'Litefin, developed by MoazSalem\nWii U port by HandyAndy87 on GitHub',
        HeaderRemoteButtons: 'GamePad Button Mapping',
        LabelRemoteRed: 'X Button Action',
        LabelRemoteGreen: 'Y Button Action',
        LabelRemoteYellow: 'Left Stick Press Action',
        LabelRemoteBlue: 'Right Stick Press Action',
        RemoteRedActionDescription: 'Action to perform when X is pressed.',
        RemoteGreenActionDescription: 'Action to perform when Y is pressed.',
        RemoteYellowActionDescription: 'Action to perform when the left stick is pressed in.',
        RemoteBlueActionDescription: 'Action to perform when the right stick is pressed in.',
        OsdColorButtonsReveal: 'X, Y and Stick Presses Reveal OSD',
        OsdColorButtonsRevealDescription: 'Allow pressing X, Y or a stick in to reveal the controls in stealth mode instead of holding Down.',
        ControlsTabDescription: 'Map the GamePad buttons, and set touch and navigation behavior.',
        EnablePlayerCursor: 'Enable Touch Controls inside the player',
        EnablePlayerCursorDescription: 'Allow touch interaction within the player (tapping to pause, waking the OSD on touch).'
    };

    // The server screen's two lines while the engine looks, and when it finds nothing.
    var LOCALE_NEARBY = {
        ScanningNetwork: 'Looking for servers',
        NoServersFound: 'No servers found. Type an address instead.'
    };

    // The Sounds row in Controls (see addSoundsRow). Its text is the row's own fallback too.
    var SOUNDS_TEXT = {
        WiiUSounds: 'Sounds',
        WiiUSoundsDescription: "The Wii U browser's taps and key sounds. They stay quiet while something plays.",
        WiiUSoundsForced: 'On, set by UI_SOUNDS=1 in env.txt.'
    };

    function nameIt(text) {
        return text.replace(/\bLitefin\b(?!U)/g, 'LitefinU');
    }

    function patchLocale(dict) {
        state.locales++;
        Object.keys(LOCALE_TV).forEach(function (k) {
            if (typeof dict[k] !== 'string' || /Tizen|Web[O0]S/i.test(dict[k])) {
                dict[k] = LOCALE_TV[k];
            }
        });
        Object.keys(LOCALE_PAD).forEach(function (k) {
            dict[k] = LOCALE_PAD[k];
        });
        if (discovery) {
            Object.keys(LOCALE_NEARBY).forEach(function (k) {
                dict[k] = LOCALE_NEARBY[k];
            });
        }
        Object.keys(SOUNDS_TEXT).forEach(function (k) {
            dict[k] = SOUNDS_TEXT[k];
        });
        LOCALE_NAME.forEach(function (k) {
            if (typeof dict[k] === 'string') {
                dict[k] = nameIt(dict[k]);
            }
        });
    }

    /*
     * NEARBY. The server screen lists the servers a scan finds, and on a webOS TV the scan is a
     * service that answers over the Luna bus (ApiClient.js): the app asks
     * luna://org.litefin.app.service for 'discover', the service pushes {results: {id: {Id, Name,
     * Address}}} to onSuccess, and the app takes each one into its list,
     * de-duplicated by address, drawn as the cards the D-pad walks, with a tap or A
     * filling in the address and connecting. window.webOS.service.request below is that service,
     * answered from window.wiiu.discovery: it sends Jellyfin's probe to UDP 7359 and hands each
     * answer on. PlatformInfo reads the user agent.
     *
     * The app starts a scan when the screen opens (hasBackgroundDiscoveryService is true now),
     * waits 3 s from the first reply and cancels the request. Each scan empties the app's list
     * and refills it from what answers, so this keeps what it has heard for TTL and hands it
     * back as the scan starts, which stops the list blinking and lets a server that stops
     * answering fall off after a few scans. While the screen is open a click on its refresh
     * button every RESCAN ms starts the next scan, unless a scan is going, the page is hidden,
     * or this visit's 6 rescans are used, or the engine is waiting for a scan token to refill.
     */
    var NEARBY_PROBE = { protocol: 'udp-json', port: 7359, probe: 'Who is JellyfinServer?', timeoutMs: 3000, intervalMs: 1000 };
    var NEARBY_TTL = cfg.nearbyTtl || 25000;
    var NEARBY_RESCAN = cfg.nearbyRescan || 10000;
    // Each server-screen visit gets six rescans, subject to the engine's refill timer.
    var NEARBY_VISIT_STARTS = 6;

    /*
     * The ink of the focus look (see the focus rules in wiiu-layout.css): black or white, whichever
     * reads better on the theme's accent. Litefin's own contrast color for the accent is
     * a light tint on mid accents, which falls short on the default one. The accent can change at
     * any time (the theme settings write a new stylesheet), so the pick is made again when the
     * head or the root's attributes change.
     */
    function installFocusInk() {
        var root = document.documentElement;
        var timer = 0;

        function channel(v) {
            v = v / 255;
            return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        }

        function luminance(c) {
            return 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2]);
        }

        // An empty value takes the property off, so the stylesheet's own value shows.
        function setFocusVar(name, value) {
            if (root.style.getPropertyValue(name) === value) {
                return;
            }
            if (value) {
                root.style.setProperty(name, value);
            } else {
                root.style.removeProperty(name);
            }
        }

        function apply() {
            timer = 0;
            var probe = document.createElement('i');
            probe.style.cssText = 'display:none;color:var(--jf-accent, #6b6ede);background-color:var(--jf-background, #000)';
            root.appendChild(probe);
            var look = getComputedStyle(probe);
            var rgb = (look.color.match(/[\d.]+/g) || [107, 110, 222]).slice(0, 3).map(Number);
            var page = (look.backgroundColor.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);
            root.removeChild(probe);
            var lum = luminance(rgb);
            // On a light page the accent's dark shade is the alternate fill; on a dark one it is white.
            var light = luminance(page) > 0.5;
            setFocusVar('--wiiu-focus-alt-fill', light ? 'rgb(var(--jf-accent-dark-rgb, 17, 18, 34))' : '');
            setFocusVar('--wiiu-focus-alt-ink', light ? '#fff' : '');
            setFocusVar('--wiiu-focus-alt-icon', light ? 'none' : '');
            // The lockup's wordmark is white, so a light page gives it a dark backing.
            if (root.classList.contains('wiiu-light-page') !== light) root.classList.toggle('wiiu-light-page', light);
            // Black and white reach equal contrast at a luminance of 0.179.
            var ink = lum > 0.179 ? '#000' : '#fff';
            setFocusVar('--wiiu-focus-ink', ink);
            state.focusInk = ink;
        }

        function later() {
            if (!timer) {
                timer = setTimeout(apply, 100);
            }
        }

        apply();
        if (window.MutationObserver) {
            var watch = new MutationObserver(later);
            watch.observe(root, { attributes: true, attributeFilter: ['data-theme-mode', 'data-theme', 'class', 'style'] });
            document.addEventListener('DOMContentLoaded', function () {
                apply();
                if (document.head) {
                    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
                }
            });
        }
    }

    function installNearby() {
        if (!discovery) {
            // Litefin's wake calls go to the same Luna service, so with wake and no discovery the
            // service takes 'wol' alone. A scan gets the service's failure, which Litefin's
            // automatic scan takes as no servers, with no subnet probe.
            if (wakeOn) {
                window.webOS = {
                    service: {
                        request: function (url, opts) {
                            if (opts && opts.method === 'wol' && String(url).indexOf('org.litefin.app.service') >= 0) {
                                lunaWol(opts);
                            } else if (opts && opts.onFailure) {
                                opts.onFailure({ returnValue: false, errorText: 'no discovery' });
                            }
                            return { cancel: function () {} };
                        }
                    }
                };
            }
            return;
        }
        var known = {};
        var current = null;
        var starts = 0;
        var lastStart = 0;
        var visitAuto = 0;
        var wasOpen = false;
        var autoClick = false;
        var root = document.documentElement;

        function now() {
            return new Date().getTime();
        }

        // What answered lately, as the service's results map. Drops the rest.
        function live() {
            var out = {};
            var n = 0;
            Object.keys(known).forEach(function (id) {
                if (now() - known[id].seen > NEARBY_TTL) {
                    delete known[id];
                    return;
                }
                out[id] = { Id: id, Name: known[id].Name, Address: known[id].Address };
                n++;
            });
            root.classList.toggle('wiiu-nearby-known', n > 0);
            return out;
        }

        // The engine refused a start, so the screen's empty line says when it will look again
        // (nextStartSeconds, -1 when starts only come back with a page load) instead of to type
        // an address. The list writes that line after the scan ends, so a watcher swaps it.
        var spent = false;
        var spentWatch = null;
        // The engine's error for the last accepted start, 'network' or 'socket', or '' when it got
        // through or only heard nothing ('timeout'). The empty line says which until the next start.
        var failure = '';
        function failureText() {
            if (failure === 'network') {
                return 'No servers found. The Wii U isn\'t connected to a network. Check its connection, then Refresh, or type an address.';
            }
            return 'No servers found. The search couldn\'t start. Refresh to try again, or type an address.';
        }
        function spentText() {
            var secs = discovery.nextStartSeconds;
            if (typeof secs === 'number' && secs > 0) {
                return 'No servers found. I can look again in ' + secs + (secs === 1 ? ' second' : ' seconds') + ', or type an address.';
            }
            if (secs === 0) {
                return 'No servers found. Refresh to look again, or type an address.';
            }
            return 'No servers found. Restart LitefinU to look again, or type an address.';
        }
        function swapEmpty() {
            var text = spent ? spentText() : failureText();
            var lines = document.querySelectorAll('li.server-item.empty');
            for (var i = 0; i < lines.length; i++) {
                if (lines[i].textContent !== text) {
                    lines[i].textContent = text;
                }
            }
        }
        function setSpent(on) {
            if (on === spent) {
                return;
            }
            spent = on;
            if (on) {
                watchEmpty();
                note('nearby: starts used, next in ' + discovery.nextStartSeconds + ' s');
                swapEmpty();
            }
        }

        function watchEmpty() {
            if (!spentWatch && window.MutationObserver) {
                spentWatch = new MutationObserver(function () {
                    if (spent || failure) {
                        swapEmpty();
                    }
                });
                spentWatch.observe(document.documentElement, { childList: true, subtree: true });
            }
        }
        function setFailure(why) {
            failure = why;
            if (why) {
                note('nearby: scan failed, ' + why);
                watchEmpty();
                swapEmpty();
            }
        }

        function finish(req) {
            if (req.done) {
                return;
            }
            req.done = true;
            clearTimeout(req.timer);
            if (current === req) {
                current = null;
                try {
                    discovery.stop();
                } catch (e) {}
            }
        }

        discovery.onevent = function (type, detail) {
            if (type !== 'answer') {
                note('nearby: ' + type + (detail ? ' ' + JSON.stringify(detail) : ''));
                trace('discovery: ' + type + (type === 'error' && detail && detail.error ? ' ' + detail.error : ''));
                if (type === 'error' && detail && (detail.error === 'network' || detail.error === 'socket')) {
                    setFailure(detail.error);
                }
                return;
            }
            var srv;
            try {
                srv = JSON.parse(detail.data);
            } catch (e) {
                trace('discovery: answer discarded, not JSON');
                return;
            }
            if (!srv || typeof srv.Id !== 'string' || typeof srv.Address !== 'string' || !srv.Address) {
                var missing = !srv || typeof srv !== 'object' ? 'not an object' : typeof srv.Id !== 'string' ? 'no Id' : 'no Address';
                trace('discovery: answer discarded, ' + missing);
                return;
            }
            trace('discovery: answer accepted, ' + describeAddress(srv.Address));
            known[srv.Id] = { Name: typeof srv.Name === 'string' && srv.Name ? srv.Name : srv.Address, Address: srv.Address, seen: now() };
            live();
            if (current && !current.done) {
                var one = {};
                one[srv.Id] = { Id: srv.Id, Name: known[srv.Id].Name, Address: srv.Address };
                current.onSuccess({ returnValue: true, results: one });
            }
        };

        function request(url, opts) {
            var req = { done: false, onSuccess: (opts && opts.onSuccess) || function () {}, cancel: function () { finish(req); } };
            var fail = opts && opts.onFailure;
            if (opts && opts.method === 'wol' && String(url).indexOf('org.litefin.app.service') >= 0) {
                lunaWol(opts);
                req.done = true;
                return req;
            }
            if (!opts || opts.method !== 'discover' || String(url).indexOf('org.litefin.app.service') < 0) {
                if (fail) {
                    fail({ errorText: 'no such service' });
                }
                return req;
            }
            if (opts.parameters && opts.parameters.subscribe === false) {
                // The app's wake-up call at start, which wants no scan.
                req.onSuccess({ returnValue: true });
                req.done = true;
                return req;
            }
            if (current) {
                finish(current);
            }
            current = req;
            lastStart = now();
            // The answers go to the app in this call and as they come, so the first reply it
            // times its 3 s from carries what's still known.
            req.onSuccess({ returnValue: true, results: live() });
            var ok = false;
            try {
                ok = discovery.start(NEARBY_PROBE) === true;
            } catch (e) {}
            starts++;
            setSpent(!ok);
            if (ok) {
                setFailure('');
            }
            var auto = autoClick;
            autoClick = false;
            if (auto) {
                visitAuto++;
            }
            trace('discovery: scan ' + starts + (ok ? ' start accepted, UDP ' + NEARBY_PROBE.port : ' refused, the screen says to restart') + (auto ? ' (rescan ' + visitAuto + ')' : ''));
            req.timer = setTimeout(function () {
                finish(req);
            }, NEARBY_PROBE.timeoutMs + 500);
            return req;
        }

        window.webOS = { service: { request: request } };

        // The screen is open when its server section is showing.
        function screenOpen() {
            var list = document.getElementById('server-list');
            var section = list && list.closest ? list.closest('.login-section') : null;
            return !!section && !section.classList.contains('hidden') && !document.hidden;
        }

        // The app marks its focus with a .focused class and leaves document.activeElement alone,
        // and a render that replaces the cards (each scan does it, at its start and at its end,
        // LoginPage.js) keeps a focus only when activeElement is in the list.
        // So the card that had the focus is found again by its address and focused natively,
        // which the app's focusin listener takes up (FocusManager.js), and its own render
        // keeps it from then on.
        var wanted = null;

        function cards() {
            return Array.prototype.slice.call(
                document.querySelectorAll('#saved-server-list .server-item:not(.empty), #server-list .server-item:not(.empty)')
            );
        }

        function addressOf(card) {
            var a = card.querySelector('.server-address');
            return a ? a.textContent : '';
        }

        function keepCardFocus() {
            if (!document.getElementById('server-list')) {
                return;
            }
            var f = document.querySelector('.focused');
            var all = cards();
            if (f) {
                wanted = all.indexOf(f) >= 0 ? { address: addressOf(f), index: all.indexOf(f) } : null;
                return;
            }
            if (!wanted || !all.length) {
                return;
            }
            var card = null;
            all.forEach(function (c) {
                if (!card && addressOf(c) === wanted.address) {
                    card = c;
                }
            });
            card = card || all[Math.min(wanted.index, all.length - 1)];
            wanted = null;
            try {
                card.focus({ preventScroll: true });
            } catch (e) {}
        }

        new MutationObserver(keepCardFocus).observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class']
        });

        setInterval(function () {
            var open = screenOpen();
            if (open && !wasOpen) {
                visitAuto = 0;
            }
            wasOpen = open;
            if (current || visitAuto >= NEARBY_VISIT_STARTS || discovery.nextStartSeconds > 0 || discovery.nextStartSeconds === -1 || now() - lastStart < NEARBY_RESCAN || !open) {
                return;
            }
            var button = document.getElementById('refresh-discovery');
            if (button) {
                // The app may start the scan a tick after the click; the flag lasts until it asks.
                autoClick = true;
                setTimeout(function () {
                    autoClick = false;
                }, 1500);
                button.click();
            }
        }, 1000);
        state.nearby = known;
    }

    /*
     * WAKE. A server that sleeps can be woken from the server screen with Wake-on-LAN, when the
     * engine gives the page window.wiiu.wake (the app's call, LITEFINU_WOL=0 leaves it out).
     * While signed in, the first call the app makes to a server (and one a day after) also asks it
     * for GET /System/WakeOnLanInfo, a list of {MacAddress, Port}, and keeps the MACs and the
     * broadcast address in localStorage under litefinu:wake, one small entry for each of up to
     * WAKE_SERVERS servers. The token the app sent is used for that one call and not kept.
     *
     * When the server screen opens, each server with a MAC on file gets one probe, GET
     * /System/Info/Public, and again every WAKE_REPROBE ms while the screen is open. A server that
     * doesn't answer (and isn't in what the LAN scan heard) makes the Wake server buttons show,
     * one beside Connect and one beside the scan's refresh button, and the status line under the
     * address. Pressing one sends the magic packet to port 9 and then 7, WAKE_ROUNDS times
     * WAKE_GAP ms apart, probes the server every WAKE_POLL ms for up to WAKE_TIMEOUT ms, and
     * presses Connect once it answers. Pressing it again while it waits stops. The engine allows
     * 10 sends a minute, so a second wake inside a minute may get only some of its packets out.
     * ?wakePoll, ?wakeTimeout and ?wakeGap on the test server shorten the times.
     */
    var WAKE_KEY = 'litefinu:wake';
    var WAKE_SERVERS = 8;
    var WAKE_MACS = 4;
    var WAKE_DAY = 86400000;
    var WAKE_REPROBE = 15000;
    var WAKE_ROUNDS = 3;
    var WAKE_PORTS = [9, 7];
    var WAKE_POLL = cfg.wakePoll || 3000;
    var WAKE_TIMEOUT = cfg.wakeTimeout || 90000;
    var WAKE_GAP = cfg.wakeGap || 1000;
    var WAKE_PROBE_TIMEOUT = 2500;

    // "a0:b1:c2:d3:e4:f5" from six hex bytes with ":", "-" or nothing between them, else "".
    function wakeMac(text) {
        var m = /^([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})[:-]?([0-9a-f]{2})$/i.exec(String(text || '').replace(/^\s+|\s+$/g, ''));
        return m ? m.slice(1).join(':').toLowerCase() : '';
    }

    // The magic packet for a MAC as 204 hex digits: six FF bytes, then the MAC sixteen times.
    function wakePacket(mac) {
        var hex = wakeMac(mac).replace(/:/g, '');
        var out = 'ffffffffffff';
        if (!hex) {
            return '';
        }
        for (var i = 0; i < 16; i++) {
            out += hex;
        }
        return out;
    }

    // The /24 broadcast address of a dotted quad, else "".
    function wakeBroadcast(address) {
        var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address || '');
        return m && m[1] < 256 && m[2] < 256 && m[3] < 256 && m[4] < 256 ? m[1] + '.' + m[2] + '.' + m[3] + '.255' : '';
    }

    // The host of a server address as the app writes it, "http://192.168.1.20:8096".
    function wakeHost(url) {
        var m = /^https?:\/\/([^\/:?#]+)/i.exec(url || '');
        return m ? m[1] : '';
    }

    // What the server screen's address field means as the app's saved address.
    function wakeUrl(text) {
        var page = currentPage();
        if (page && page._normalizeServerUrl) return page._normalizeServerUrl(String(text || ''));
        var v = String(text || '').replace(/^\s+|\s+$/g, '');
        if (!v) {
            return '';
        }
        if (v.indexOf('://') >= 0) {
            return v.replace(/\/$/, '');
        }
        v = 'http://' + v;
        try { new URL(v); } catch (err) { return v; }
        var rest = v.slice(v.indexOf('//') + 2);
        var slash = rest.indexOf('/');
        var authority = slash < 0 ? rest : rest.slice(0, slash);
        if (!/:\d+$/.test(authority)) {
            v = v.slice(0, v.indexOf('//') + 2) + authority + ':8096' + (slash < 0 ? '' : rest.slice(slash));
        }
        return v.replace(/\/$/, '');
    }

    function wakeLoad() {
        try {
            var data = JSON.parse(localStorage.getItem(WAKE_KEY) || '{}');
            return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
        } catch (e) {
            return {};
        }
    }

    function wakeStore(data) {
        // The newest few stay.
        var urls = Object.keys(data).sort(function (a, b) {
            return (data[b].seen || 0) - (data[a].seen || 0);
        });
        var kept = {};
        urls.slice(0, WAKE_SERVERS).forEach(function (u) {
            kept[u] = data[u];
        });
        try {
            localStorage.setItem(WAKE_KEY, JSON.stringify(kept));
        } catch (e) {}
    }

    // One GET that answers true when the server says it's up, false when it doesn't in
    // WAKE_PROBE_TIMEOUT ms.
    function wakeProbe(url) {
        return new Promise(function (resolve) {
            var done = false;
            function finish(ok) {
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    resolve(ok);
                }
            }
            var ctl = typeof AbortController === 'function' ? new AbortController() : null;
            var timer = setTimeout(function () {
                finish(false);
                if (ctl) {
                    try {
                        ctl.abort();
                    } catch (e) {}
                }
            }, WAKE_PROBE_TIMEOUT);
            try {
                window.fetch(url + '/System/Info/Public', { method: 'GET', cache: 'no-store', signal: ctl ? ctl.signal : undefined }).then(
                    function (r) {
                        finish(!!r && r.ok);
                    },
                    function () {
                        finish(false);
                    }
                );
            } catch (e) {
                finish(false);
            }
        });
    }

    /*
     * Litefin's own wake call, ApiClient.js: webOS.service.request on the app's Luna service
     * with method 'wol' and parameters {mac}, sent by Wake on startup, on timeout, on scan and the
     * X/Y action. It answers success when at least one packet went out and failure when none did,
     * which Litefin shows as "Failed to send Wake-on-LAN packet". Each call sends one round, to
     * port 9 and then 7, on the network's broadcast address (else the one learned with this MAC,
     * else the saved server's /24), through the engine's send, which keeps to 10 a minute for the
     * page. A call over that gets the failure "rate". Log lines say the count and never the MAC.
     */
    function lunaWol(opts) {
        function fail(why) {
            trace('wake: refused, ' + why);
            if (opts.onFailure) {
                opts.onFailure({ returnValue: false, errorText: why });
            }
        }
        var mac = wakeMac(opts.parameters && opts.parameters.mac);
        if (!wakeOn) {
            return fail('no wake send');
        }
        if (!mac) {
            return fail('bad MAC');
        }
        var net = null;
        try {
            net = window.wiiu.wake.network();
        } catch (e) {}
        var saved = '';
        try {
            saved = localStorage.getItem('litefin:serverUrl') || '';
        } catch (e) {}
        var known = wakeLoad();
        var broadcast = (net && net.broadcast) || '';
        Object.keys(known).forEach(function (u) {
            var e = known[u];
            if (!broadcast && e && e.broadcast && e.macs && e.macs.indexOf(mac) >= 0) {
                broadcast = e.broadcast;
            }
        });
        broadcast = broadcast || wakeBroadcast(wakeHost(saved));
        if (!broadcast) {
            return fail('no broadcast');
        }
        var sent = 0;
        var refusal = '';
        WAKE_PORTS.forEach(function (port) {
            var got;
            try {
                got = window.wiiu.wake.send({ address: broadcast, port: port, packet: wakePacket(mac) });
            } catch (e) {
                got = { ok: false, reason: 'socket' };
            }
            if (got && got.ok) {
                sent++;
            } else {
                refusal = (got && got.reason) || 'socket';
            }
        });
        if (!sent) {
            return fail(refusal);
        }
        trace('wake: sent, ' + sent + ' packet' + (sent > 1 ? 's' : '') + (refusal ? ', then refused: ' + refusal : ''));
        if (opts.onSuccess) {
            opts.onSuccess({ returnValue: true, sent: sent });
        }
    }

    /*
     * The wake, as a machine of its own with everything it touches handed in: the bridge, a probe,
     * the saved MACs, the clock and the timers. phase is idle, waking, awake or failed. text is the
     * line the screen shows. onchange runs after each change.
     */
    function createWaker(env) {
        var self = { phase: 'idle', url: '', text: '', reason: '', elapsed: 0, sends: 0, polls: 0, onchange: null };
        var timers = [];
        var run = 0;

        function change(phase, text, reason) {
            self.phase = phase;
            self.text = text;
            self.reason = reason || '';
            if (self.onchange) {
                self.onchange(self);
            }
        }

        function clear() {
            timers.forEach(function (t) {
                clearTimeout(t);
            });
            timers = [];
            run++;
        }

        function later(fn, ms) {
            timers.push(env.setTimeout(fn, ms));
        }

        function fail(text, reason) {
            clear();
            env.log('wake: ' + reason);
            change('failed', text, reason);
        }

        self.cancel = function () {
            if (self.phase === 'waking') {
                clear();
                env.log('wake: stopped');
                change('idle', '', '');
            }
        };

        self.start = function (url) {
            if (self.phase === 'waking') {
                return self.cancel();
            }
            clear();
            var me = run;
            self.url = url;
            self.elapsed = 0;
            self.sends = 0;
            self.polls = 0;
            var entry = env.entry(url);
            var macs = entry && entry.macs ? entry.macs.filter(function (m) { return wakePacket(m); }) : [];
            if (!macs.length) {
                return fail("I don't have this server's MAC address. Connect to it once while it's on, and I'll keep it.", 'no MAC');
            }
            var net = null;
            try {
                net = env.bridge.network();
            } catch (e) {}
            var broadcast = (net && net.broadcast) || entry.broadcast || wakeBroadcast(wakeHost(url));
            if (!broadcast) {
                return fail("I can't tell which network to wake it on.", 'no broadcast');
            }
            var started = env.now();
            env.log('wake: start, ' + macs.length + ' MAC' + (macs.length > 1 ? 's' : ''));
            change('waking', 'Waking... 0 s', '');

            var refusal = '';
            function round(n) {
                if (me !== run) {
                    return;
                }
                WAKE_PORTS.forEach(function (port) {
                    macs.forEach(function (mac) {
                        var got;
                        try {
                            got = env.bridge.send({ address: broadcast, port: port, packet: wakePacket(mac) });
                        } catch (e) {
                            got = { ok: false, reason: 'socket' };
                        }
                        if (got && got.ok) {
                            self.sends++;
                        } else {
                            refusal = (got && got.reason) || 'socket';
                        }
                    });
                });
                env.log('wake: round ' + (n + 1) + ' of ' + WAKE_ROUNDS + ', ' + self.sends + ' sent' + (refusal ? ', refused: ' + refusal : ''));
                if (!self.sends && refusal) {
                    return fail(
                        refusal === 'rate'
                            ? 'I sent too many wake packets just now. Try again in a minute.'
                            : refusal === 'network'
                              ? "This console isn't on a network."
                              : "I couldn't send the wake packet (" + refusal + ').',
                        refusal
                    );
                }
                if (n + 1 < WAKE_ROUNDS) {
                    later(function () {
                        round(n + 1);
                    }, WAKE_GAP);
                }
            }
            round(0);
            if (me !== run) {
                return;
            }

            function tick() {
                if (me !== run) {
                    return;
                }
                self.elapsed = Math.floor((env.now() - started) / 1000);
                change('waking', 'Waking... ' + self.elapsed + ' s', '');
                later(tick, 1000);
            }
            later(tick, 1000);

            function poll() {
                if (me !== run) {
                    return;
                }
                if (env.now() - started >= WAKE_TIMEOUT) {
                    return fail(
                        'It did not wake after ' + Math.round(WAKE_TIMEOUT / 1000) + " s. Check that Wake-on-LAN is on in the server's BIOS and its network card, and that it's on the same network as this console.",
                        'timeout'
                    );
                }
                self.polls++;
                env.probe(url).then(function (ok) {
                    if (me !== run) {
                        return;
                    }
                    if (ok) {
                        clear();
                        env.log('wake: awake after ' + Math.floor((env.now() - started) / 1000) + ' s');
                        change('awake', 'The server is awake. Connecting...', '');
                        env.connect(url);
                        return;
                    }
                    later(poll, WAKE_POLL);
                });
            }
            later(poll, WAKE_POLL);
        };
        return self;
    }

    function installWake() {
        if (!wakeBridge) {
            return;
        }
        var alive = {};
        var seen = {};
        var learning = {};
        var root = document.documentElement;
        var lastProbe = 0;
        var wasOpen = false;
        var shown = '';

        function now() {
            return new Date().getTime();
        }

        // The MAC in Litefin's own field first, then the ones learned for the server, no repeats.
        function entry(url) {
            var found = wakeLoad()[url] || null;
            var macs = [];
            try {
                var typed = wakeMac(localStorage.getItem('pref:wolMacAddress'));
                if (typed) {
                    macs.push(typed);
                }
            } catch (e) {}
            if (found && found.macs) {
                found.macs.forEach(function (m) {
                    var mac = wakeMac(m);
                    if (mac && macs.indexOf(mac) < 0) {
                        macs.push(mac);
                    }
                });
            }
            if (!macs.length) {
                return found;
            }
            return { macs: macs, broadcast: (found && found.broadcast) || '', seen: (found && found.seen) || 0 };
        }

        var waker = createWaker({
            bridge: wakeBridge,
            now: now,
            setTimeout: function (fn, ms) {
                return setTimeout(fn, ms);
            },
            probe: function (url) {
                return wakeProbe(url).then(function (ok) {
                    alive[url] = ok;
                    return ok;
                });
            },
            entry: entry,
            // Only on the screen the wake started from, and not over another address typed since.
            connect: function (url) {
                var input = document.getElementById('server-url');
                var button = document.querySelector('.connect-btn');
                var retry = document.querySelector('.offline-page .retry-btn');
                var open = screenOpen();
                if (!open && !offlineOpen()) return;
                if (open && input && input.value && wakeUrl(input.value) !== url) return;
                if (open && input && button) {
                    input.value = url;
                    button.click();
                } else if (retry) {
                    retry.click();
                }
            },
            log: trace
        });

        // Servers with a MAC on file, newest first.
        function wakeable() {
            var data = wakeLoad();
            return Object.keys(data)
                .filter(function (u) {
                    return data[u] && data[u].macs && data[u].macs.length;
                })
                .sort(function (a, b) {
                    return (data[b].seen || 0) - (data[a].seen || 0);
                });
        }

        // What the LAN scan has heard lately, by address.
        function heard(url) {
            var known = state.nearby || {};
            return Object.keys(known).some(function (id) {
                return now() - known[id].seen <= NEARBY_TTL && wakeUrl(known[id].Address) === url;
            });
        }

        // The server the buttons would wake: the one in the address field if it's down and has a MAC
        // on file. An empty field selects the newest sleeping server and names it on the button.
        function target() {
            if (offlineOpen()) {
                var saved = '';
                try {
                    saved = localStorage.getItem('litefin:serverUrl') || '';
                } catch (e) {}
                var mine = entry(saved);
                return mine && mine.macs && mine.macs.length ? saved : '';
            }
            var typed = document.getElementById('server-url');
            var want = typed ? wakeUrl(typed.value) : '';
            var down = wakeable().filter(function (u) {
                return alive[u] === false && !heard(u);
            });
            return waker.phase === 'waking' && waker.url ? waker.url : want ? (down.indexOf(want) >= 0 ? want : '') : down[0] || '';
        }

        // Litefin's offline page, where a saved server that didn't answer at start lands.
        function offlineOpen() {
            return !!document.querySelector('.offline-page #offline-actions') && !document.hidden;
        }

        function screenOpen() {
            var input = document.getElementById('server-url');
            var section = input && input.closest ? input.closest('.login-section') : null;
            return !!section && !section.classList.contains('hidden') && !document.hidden;
        }

        function ensureUi() {
            var container = document.querySelector('.server-input-container');
            if (container && !container.querySelector('.wiiu-wake-btn')) {
                var connect = container.querySelector('.connect-btn');
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'btn btn-secondary wiiu-wake-btn';
                btn.tabIndex = 0;
                btn.textContent = 'Wake server';
                btn.addEventListener('click', press);
                (connect ? connect.parentNode : container).insertBefore(btn, connect ? connect.nextSibling : null);
                var line = document.createElement('p');
                line.className = 'wiiu-wake-status';
                line.id = 'wiiu-wake-status';
                var error = document.getElementById('server-error');
                if (error && error.parentNode) {
                    error.parentNode.insertBefore(line, error.nextSibling);
                }
            }
            var actions = document.querySelector('.offline-page #offline-actions');
            if (actions && !actions.querySelector('.wiiu-wake-btn')) {
                var wake = document.createElement('button');
                wake.type = 'button';
                wake.className = 'btn btn-secondary wiiu-wake-btn focusable';
                wake.tabIndex = 0;
                wake.textContent = 'Wake server';
                wake.addEventListener('click', press);
                actions.insertBefore(wake, actions.querySelector('.change-server-btn'));
                if (window.__litefinuFocus) {
                    window.__litefinuFocus.invalidateCache();
                }
                if (!document.getElementById('wiiu-wake-status')) {
                    var status = document.createElement('p');
                    status.className = 'wiiu-wake-status';
                    status.id = 'wiiu-wake-status';
                    actions.parentNode.insertBefore(status, actions.nextSibling);
                }
            }
            var head = document.querySelector('.discovered-header');
            if (head && !head.querySelector('.wiiu-wake-btn')) {
                var refresh = head.querySelector('#refresh-discovery');
                var small = document.createElement('button');
                small.type = 'button';
                small.className = 'btn-icon-small wiiu-wake-btn wiiu-wake-small';
                small.tabIndex = 0;
                small.textContent = 'Wake server';
                small.addEventListener('click', press);
                (refresh ? refresh.parentNode : head).insertBefore(small, refresh || null);
            }
        }

        function render() {
            if (!screenOpen() && !offlineOpen()) {
                return;
            }
            ensureUi();
            var t = target();
            if (root.classList.contains('wiiu-wake-can') !== !!t) {
                root.classList.toggle('wiiu-wake-can', !!t);
            }
            var busy = waker.phase === 'waking';
            var changed = false;
            Array.prototype.forEach.call(document.querySelectorAll('.wiiu-wake-btn'), function (b) {
                var label = busy ? 'Stop waking' : 'Wake server' + (t ? ': ' + t : '');
                if (b.textContent !== label) {
                    b.textContent = label;
                }
                if (b.dataset.wakeTarget !== t) b.dataset.wakeTarget = t;
                // Inline, so the app's focus walk skips a hidden button too (FocusManager.js).
                var want = t ? '' : 'none';
                if (b.style.display !== want) {
                    b.style.display = want;
                    changed = true;
                }
            });
            if (changed && window.__litefinuFocus) {
                // The app caches each section's focusable list (FocusManager.js).
                window.__litefinuFocus.invalidateCache();
            }
            var line = document.getElementById('wiiu-wake-status');
            if (line) {
                var text = waker.phase === 'idle' ? '' : waker.text;
                if (line.textContent !== text) line.textContent = text;
                var klass = 'wiiu-wake-status' + (waker.phase === 'failed' ? ' login-error' : '');
                if (line.className !== klass) line.className = klass;
                var display = text ? 'block' : 'none';
                if (line.style.display !== display) line.style.display = display;
            }
        }

        function press(e) {
            if (e) {
                e.preventDefault();
            }
            var t = waker.phase === 'waking' ? waker.url : e && e.currentTarget ? e.currentTarget.dataset.wakeTarget : target();
            if (!t) {
                return;
            }
            if (waker.phase !== 'waking' && t !== target()) {
                render();
                return;
            }
            waker.start(t);
        }

        waker.onchange = render;

        // Probes each server with a MAC on file, and then tells the buttons.
        function probeAll() {
            lastProbe = now();
            var urls = wakeable();
            Promise.all(
                urls.map(function (u) {
                    return heard(u)
                        ? Promise.resolve((alive[u] = true))
                        : wakeProbe(u).then(function (ok) {
                              alive[u] = ok;
                          });
                })
            ).then(render);
        }

        // The app's first call to a server with a token in it learns the server's MACs, once a page
        // and once a day. The token goes into that one request and nowhere else.
        function learn(input, headers) {
            var url = typeof input === 'string' ? input : input && input.url;
            var server = null;
            try {
                server = localStorage.getItem('litefin:serverUrl');
            } catch (e) {}
            if (!url || !server || url.indexOf(server) !== 0 || seen[server] || learning[server]) {
                return;
            }
            var plain = {};
            if (headers && typeof headers.forEach === 'function') {
                headers.forEach(function (v, k) {
                    plain[k] = v;
                });
            } else {
                Object.keys(headers || {}).forEach(function (k) {
                    plain[k] = headers[k];
                });
            }
            var auth = Object.keys(plain).some(function (h) {
                return /^(x-emby-)?authorization$/i.test(h) && /Token="/.test(plain[h]);
            })
                ? plain
                : null;
            var mine = wakeLoad()[server];
            if (!auth) {
                return;
            }
            seen[server] = true;
            if (mine && now() - (mine.seen || 0) < WAKE_DAY) {
                return;
            }
            learning[server] = true;
            var copy = {};
            Object.keys(auth).forEach(function (h) {
                copy[h] = auth[h];
            });
            copy.Accept = 'application/json';
            window
                .fetch(server + '/System/WakeOnLanInfo', { method: 'GET', headers: copy })
                .then(function (r) {
                    if (!r.ok) {
                        throw new Error('WakeOnLanInfo ' + r.status);
                    }
                    return r.json();
                })
                .then(function (list) {
                    var macs = [];
                    (Array.isArray(list) ? list : []).forEach(function (item) {
                        var mac = wakeMac(item && item.MacAddress);
                        if (mac && macs.indexOf(mac) < 0 && macs.length < WAKE_MACS) {
                            macs.push(mac);
                        }
                    });
                    var net = null;
                    try {
                        net = wakeBridge.network();
                    } catch (e) {}
                    var data = wakeLoad();
                    data[server] = { macs: macs, broadcast: (net && net.broadcast) || wakeBroadcast(wakeHost(server)), seen: now() };
                    wakeStore(data);
                    trace('wake: ' + macs.length + ' MAC' + (macs.length === 1 ? '' : 's') + ' kept');
                })
                .then(
                    function () {
                        learning[server] = false;
                    },
                    function () {
                        learning[server] = false;
                    }
                );
        }

        // installRequestRewrite calls this with each fetch's address and headers.
        state.learnWake = learn;

        var screenWatch = new MutationObserver(function () {
            render();
        });
        var watched = null;
        function watchScreen() {
            var open = screenOpen();
            var host = open ? document.getElementById('server-url').closest('.login-section') : document.querySelector('.offline-page');
            if (host !== watched) {
                screenWatch.disconnect();
                watched = host;
                if (host) screenWatch.observe(host, { childList: true, subtree: true });
            }
            if (!host) {
                // HOME hides the page; a wake in progress keeps going until the viewer is back.
                if (document.hidden) return;
                if (root.classList.contains('wiiu-wake-can')) root.classList.remove('wiiu-wake-can');
                waker.cancel();
                return;
            }
            var key = open + ':' + offlineOpen() + ':' + (document.querySelector('#server-error') || {}).textContent;
            if (key !== shown) {
                shown = key;
                render();
            }
        }
        window.addEventListener('hashchange', function () { setTimeout(watchScreen, 0); });

        setInterval(function () {
            watchScreen();
            var open = screenOpen();
            if (open && (!wasOpen || now() - lastProbe >= WAKE_REPROBE) && waker.phase !== 'waking') {
                probeAll();
            }
            wasOpen = open;
            if (open || offlineOpen()) {
                render();
            }
        }, 1000);

        state.wake = { waker: waker, alive: alive, packet: wakePacket, mac: wakeMac, broadcast: wakeBroadcast, url: wakeUrl, target: target, press: press };
    }

    /*
     * The app's own logo and name where the page draws Litefin's. The sign-in screen's left panel
     * (LoginPage.js) holds a mark picture and an h1 that says Litefin: both go for the
     * lockup, mark and wordmark in one picture. The sidebar header (Sidebar.js) holds the mark
     * picture, an inline SVG of Litefin's fin that the logo color setting shows in its place, and
     * a span with the name: the SVG goes, so the mark picture (icon-130.png, ours) is the only
     * logo, and the span says LitefinU. The favicon and the touch icon are icon-80.png, ours.
     */
    var LOCKUP = 'assets/litefinu-lockup.png';

    function brandIn(root) {
        if (!root || root.nodeType !== 1) {
            return;
        }
        Array.prototype.forEach.call(root.querySelectorAll('.login-logo-container'), function (box) {
            if (box.getAttribute('data-litefinu')) {
                return;
            }
            var img = document.createElement('img');
            img.className = 'litefinu-lockup';
            img.alt = 'LitefinU';
            img.src = LOCKUP;
            box.textContent = '';
            box.appendChild(img);
            box.setAttribute('data-litefinu', '1');
        });
        Array.prototype.forEach.call(root.querySelectorAll('.sidebar-logo-svg'), function (svg) {
            svg.parentNode.removeChild(svg);
        });
        Array.prototype.forEach.call(root.querySelectorAll('.sidebar-header .logo-text'), function (t) {
            t.textContent = nameIt(t.textContent);
        });
        Array.prototype.forEach.call(root.querySelectorAll('img[alt="Litefin Logo"]'), function (i) {
            i.alt = 'LitefinU Logo';
        });
    }

    function brandTitle() {
        var fix = function () {
            var t = nameIt(document.title);
            if (t !== document.title) {
                document.title = t;
            }
        };
        fix();
        var desc = document.querySelector('meta[name="description"]');
        if (desc) {
            desc.setAttribute('content', 'LitefinU - Jellyfin client for the Wii U, built on Litefin');
        }
        new MutationObserver(fix).observe(document.head, { childList: true, characterData: true, subtree: true });
    }

    /*
     * The library page (#library-scroll-container) scrolls as a whole when focus moves down into
     * the grid, which takes the tab row off the top. Focus moving up into the header (tabs,
     * toolbar, letters) puts the header back in view. The app's focus is a class, not DOM focus.
     */
    function keepTabsInView() {
        function show() {
            var f = document.querySelector('#library-header .focused');
            var box = document.getElementById('library-scroll-container');
            if (f && box && box.scrollTop > 0) {
                box.scrollTop = 0;
            }
        }
        window.addEventListener(
            'keydown',
            function (e) {
                if (e.keyCode === 38) {
                    setTimeout(show, 80);
                    setTimeout(show, 400);
                }
            },
            true
        );
    }

    /*
     * Focus, the sticks and the page keys inside a box that scrolls on its own (overflow auto or
     * scroll), which the app's focus walk doesn't scroll, like the server screen with saved servers.
     * After an arrow, the focused control is brought into view, and the first or last control in
     * the box takes it all the way to its top or bottom, so a heading above the first one shows.
     * Outside the player, where the app has no use for them, ZL and ZR (channel down and up) and
     * Home and End go to the first and last control, and L and R (rewind and fast forward) and
     * PageUp and PageDown move focus a box height. Those moves are arrow keydowns sent to document,
     * where the app's handler is, so its own focus walk does them.
     */
    var FOCUSABLE = 'button, input, select, textarea, a[href], [tabindex], .focusable, .server-item, .user-item';
    var JUMP_TOP = { 428: 1, 36: 1 };
    var JUMP_BOTTOM = { 427: 1, 35: 1 };
    var PAGE_UP = { 412: 1, 227: 1, 33: 1 };
    var PAGE_DOWN = { 417: 1, 228: 1, 34: 1 };
    var walking = false;

    function focusedControl() {
        return document.querySelector('.focused') || (document.activeElement !== document.body ? document.activeElement : null);
    }

    function scrollBoxOf(el) {
        for (var p = el && el.parentElement; p && p !== document.body; p = p.parentElement) {
            var oy = getComputedStyle(p).overflowY;
            if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) {
                return p;
            }
        }
        return null;
    }

    function controlsIn(box) {
        return Array.prototype.filter.call(box.querySelectorAll(FOCUSABLE), function (c) {
            return c.getClientRects().length > 0 && !c.disabled && getComputedStyle(c).visibility !== 'hidden';
        });
    }

    function showFocused() {
        var f = focusedControl();
        var box = scrollBoxOf(f);
        if (!box) {
            return;
        }
        var all = controlsIn(box);
        var max = box.scrollHeight - box.clientHeight;
        if (all[0] === f || (all.length && all[0].contains(f))) {
            box.scrollTop = 0;
            return;
        }
        if (all[all.length - 1] === f) {
            box.scrollTop = max;
            return;
        }
        var b = box.getBoundingClientRect();
        var r = f.getBoundingClientRect();
        if (r.top < b.top) {
            box.scrollTop += r.top - b.top - 16;
        } else if (r.bottom > b.bottom) {
            box.scrollTop += r.bottom - b.bottom + 16;
        }
    }

    function arrow(code) {
        var name = code === 38 ? 'ArrowUp' : 'ArrowDown';
        document.dispatchEvent(new KeyboardEvent('keydown', { key: name, keyCode: code, which: code, bubbles: true, cancelable: true }));
        document.dispatchEvent(new KeyboardEvent('keyup', { key: name, keyCode: code, which: code, bubbles: true, cancelable: true }));
    }

    // Arrows until focus stops moving, or until it has gone past a box height when page is set. The
    // app drops a move within 125 ms of the last (FocusManager.js), so they go 140 ms apart.
    // A jump puts the box at its edge first, so the view moves at once and focus follows. Any real
    // key stops a walk.
    var WALK_STEPS = 60;
    var WALK_MS = 140;
    var walkId = 0;
    function walk(code, page) {
        var id = ++walkId;
        var start = focusedControl();
        var box = scrollBoxOf(start);
        var from = start ? start.getBoundingClientRect().top : 0;
        var height = box ? box.clientHeight : window.innerHeight;
        var steps = 0;
        if (!page && box) {
            box.scrollTop = code === 38 ? 0 : box.scrollHeight;
        }
        function done() {
            showFocused();
            if (!page && box) {
                box.scrollTop = code === 38 ? 0 : box.scrollHeight;
            }
        }
        function step() {
            if (id !== walkId) {
                return;
            }
            var before = focusedControl();
            walking = true;
            try {
                arrow(code);
            } finally {
                walking = false;
            }
            var now = focusedControl();
            if (!now || now === before || ++steps >= WALK_STEPS || (page && Math.abs(now.getBoundingClientRect().top - from) >= height * 0.8)) {
                done();
                return;
            }
            setTimeout(step, WALK_MS);
        }
        setTimeout(step, WALK_MS);
    }

    function keepFocusInView() {
        window.addEventListener(
            'keydown',
            function (e) {
                if (walking) {
                    return;
                }
                walkId++;
                var code = e.keyCode;
                if (code >= 37 && code <= 40) {
                    setTimeout(showFocused, 0);
                    setTimeout(showFocused, 120);
                    return;
                }
                var jump = JUMP_TOP[code] ? 38 : JUMP_BOTTOM[code] ? 40 : 0;
                var page = PAGE_UP[code] ? 38 : PAGE_DOWN[code] ? 40 : 0;
                if ((!jump && !page) || /^#\/(player|slideshow|emulator)/.test(location.hash)) {
                    return;
                }
                var t = e.target;
                if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !t.readOnly))) {
                    return;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                walk(jump || page, !jump);
            },
            true
        );
    }

    /*
     * PLAYBACK_RATE: the engine plays a video at the page's playbackRate, 0.5 to 2, and lowers a
     * rate the media can't play at to the most it can, then reads that back as playbackRate with
     * a ratechange. window.wiiu.has("playbackRate") says whether the build's players play a rate
     * (bridge 1.22). The page counts as rate-capable when it's the engine's (has("video")) and
     * that's true; a bridge older than 1.22 has no playbackRate name and counts on has("video")
     * alone. A rate change that shows no effect still turns the pin on: a rate above or below 1
     * that the playhead doesn't follow within RATE_CHECK_MS means a build that plays at 1, whatever
     * it reports. The pin makes playbackRate read 1 and drops writes, and the
     * speed row stays out of Litefin's player menu while it's on. The sound is resampled, so
     * the pitch moves with the rate. SyncPlay's SpeedToSync writes 0.9 to 1.1 the same way. While the pin is on the
     * player has no setPlaybackRate (state.ratePinned tells the patch), so SyncPlay seeks instead.
     */
    var RATE_CHECK_MS = 2500;
    var rateIgnored = false;

    function rateCapable() {
        var w = bridgeWith('video');
        if (!w) {
            return false;
        }
        try {
            var caps = w.capabilities;
            return !(caps && Object.prototype.hasOwnProperty.call(caps, 'playbackRate')) || !!bridgeWith('playbackRate');
        } catch (e) {
            return false;
        }
    }

    function ratePinned() {
        return rateIgnored || !rateCapable();
    }

    function dropSpeedRow() {
        new MutationObserver(function (records) {
            if (!ratePinned()) {
                return;
            }
            records.forEach(function (r) {
                Array.prototype.forEach.call(r.addedNodes, function (n) {
                    if (n.nodeType !== 1 || !n.classList || !n.classList.contains('track-menu')) {
                        return;
                    }
                    var row = n.querySelector('.track-option[data-id="playbackSpeed"]');
                    if (!row) {
                        return;
                    }
                    var list = row.parentNode;
                    list.removeChild(row);
                    Array.prototype.forEach.call(list.querySelectorAll('.track-option'), function (el, i) {
                        el.setAttribute('data-menu-index', String(i));
                    });
                });
            });
        }).observe(document.documentElement, { childList: true, subtree: true });
    }

    function pinPlaybackRate() {
        state.ratePinned = ratePinned;
        var native = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
        if (!native || !native.get || !native.set) {
            return;
        }
        var asked = new WeakMap();
        Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
            configurable: true,
            get: function () {
                return ratePinned() ? 1 : native.get.call(this);
            },
            set: function (v) {
                if (ratePinned()) {
                    return;
                }
                asked.set(this, v);
                native.set.call(this, v);
            }
        });
        document.addEventListener(
            'ratechange',
            function (e) {
                var el = e.target;
                if (!el || ratePinned() || !asked.has(el)) {
                    return;
                }
                var want = asked.get(el);
                var plays = native.get.call(el);
                if (plays !== want) {
                    warn('[wiiu-rate] asked ' + want + ', plays ' + plays);
                }
                if (Math.abs(plays - 1) < 0.2) {
                    return;
                }
                var t0 = el.currentTime;
                var w0 = performance.now();
                setTimeout(function () {
                    if (ratePinned() || native.get.call(el) !== plays || el.paused || el.seeking) {
                        return;
                    }
                    var ratio = (el.currentTime - t0) / ((performance.now() - w0) / 1000);
                    if (ratio >= 0.8 && ratio <= 1.2) {
                        rateIgnored = true;
                        native.set.call(el, 1);
                        warn('[wiiu-rate] rate ' + plays + ' plays at ' + ratio.toFixed(2) + ', pinned to 1');
                    }
                }, RATE_CHECK_MS);
            },
            true
        );
    }

    /*
     * Desktop test only (WIIU_OVERRIDES.emulate). Makes a desktop WebKit answer media probes the
     * way the engine does, so WebProfile's own probes (WebProfile.js) and hls.js
     * (HtmlVideoPlayer.js) see the same engine: no WebAssembly, and MSE for fragmented MP4
     * with H.264 and AAC only.
     */
    function emulateEngine() {
        Object.defineProperty(window, 'WebAssembly', { configurable: true, value: undefined });
        var h264 = /avc[13]\.(42|4d|64)[0-9a-f]{2}([0-9a-f]{2})?/i;
        function mseOk(type) {
            var m = /^(video|audio)\/mp4\s*;\s*codecs="?([^"]*)"?/i.exec(type || '');
            if (!m) {
                return false;
            }
            return m[2].split(',').every(function (c) {
                c = c.trim();
                return h264.test(c) || /^mp4a\.40\.(2|5|29)$/.test(c);
            });
        }
        if (window.MediaSource) {
            window.MediaSource.isTypeSupported = mseOk;
        }
        var canPlay = HTMLMediaElement.prototype.canPlayType;
        HTMLMediaElement.prototype.canPlayType = function (type) {
            if (/mpegurl/i.test(type)) {
                return 'maybe';
            }
            if (/^video\/mp4|^audio\/mp4/i.test(type) && /codecs/i.test(type)) {
                return mseOk(type) || /ac-3|ec-3/.test(type) ? 'probably' : '';
            }
            if (/^video\/(webm|x-matroska)|hev1|hvc1|av01|vp0?[89]/i.test(type)) {
                return '';
            }
            return canPlay.call(this, type);
        };
    }

    /*
     * Which player takes an HLS stream: the engine's own, which fetches and demuxes the segments
     * in C++, or hls.js over MSE. patches/native-hls.patch asks useNative before each HLS load in
     * HtmlVideoPlayer (_shouldUseHlsJs), with whether canPlayType says yes to an HLS type, and
     * reports a native load that played or failed. An item whose native load failed plays through
     * hls.js until the page loads again. The log lines carry the URL's path only, never its query,
     * which holds the access token.
     */
    function installHlsChoice() {
        var failedItems = {};
        var hls = (state.hls = { native: 0, hlsjs: 0, fallbacks: 0, lines: [] });
        function itemOf(url) {
            var m = /\/videos\/([0-9a-f-]+)\//i.exec(url || '');
            return m ? m[1].replace(/-/g, '').toLowerCase() : '';
        }
        function pathOf(url) {
            return String(url || '').split('?')[0].replace(/^[a-z]+:\/\/[^/]*/i, '');
        }
        function line(text) {
            keep(hls.lines, text);
            note(text);
            try {
                warn('litefinu: playback: ' + text);
            } catch (e) {}
        }
        hls.useNative = function (url, engineSaysYes, needsHeaders) {
            var why = !nativeHls
                ? 'LITEFINU_NATIVE_HLS is off'
                : !engineSaysYes
                  ? 'canPlayType has no HLS'
                  : needsHeaders
                    ? 'proxy headers require hls.js'
                    : failedItems[itemOf(url)]
                      ? 'native HLS failed for this item'
                      : '';
            if (why) {
                hls.hlsjs++;
                line('hls.js for ' + pathOf(url) + ' (' + why + ')');
                return false;
            }
            hls.native++;
            return true;
        };
        var slowTimer = 0;
        hls.slowMs = 8000;
        hls.starting = function (url) {
            hls.settled();
            slowTimer = setTimeout(function () {
                slowTimer = 0;
                var loader = document.querySelector('.page-loading');
                if (!loader || loader.querySelector('.wiiu-still-starting')) {
                    return;
                }
                var msg = document.createElement('div');
                msg.className = 'wiiu-still-starting';
                msg.textContent = 'Still starting';
                loader.appendChild(msg);
                line('native HLS still starting after ' + hls.slowMs + ' ms for ' + pathOf(url));
            }, hls.slowMs);
        };
        hls.settled = function () {
            if (slowTimer) {
                clearTimeout(slowTimer);
                slowTimer = 0;
            }
            var msg = document.querySelector('.wiiu-still-starting');
            if (msg && msg.parentNode) {
                msg.parentNode.removeChild(msg);
            }
        };
        hls.played = function (url) {
            line('native HLS for ' + pathOf(url));
        };
        hls.failed = function (url, err) {
            hls.fallbacks++;
            var id = itemOf(url);
            if (id) failedItems[id] = true;
            var code = err && (err.code || err.name || err.message);
            line('native HLS failed' + (code ? ' (' + code + ')' : '') + ', hls.js for ' + pathOf(url));
        };
    }

    /*
     * The detail page's action row (DetailsPage.js) is one line for any title. The row is
     * a wrapping flex box, and a title with subtitles, a resume point or an episode's neighbors
     * has more buttons than the info column holds. After every change to the row this picks the
     * largest button size, from 66 css px down to the 60 px on screen that the GamePad shows at 40
     * (the --wiiu-btn and --wiiu-gap variables wiiu-layout.css reads), at which the last button
     * ends inside the row. If the smallest size still overflows, the least used actions are marked
     * data-wiiu-more and hidden, one at a time in MOVE_ORDER, until the row fits. The patched More
     * menu (patches/details-more.patch) lists the marked ones. Hiding is inline, which the app's
     * focus walk skips (FocusManager.js), and it is redone after each change the app makes to
     * its own buttons (it clears the focus cache itself when it does, DetailsPage.js).
     */
    var MOVE_ORDER = ['ghost-btn', 'reset-btn', 'shuffle-btn', 'wiiu-share-btn', 'prev-episode-btn', 'next-episode-btn', 'audio-btn', 'subtitle-btn', 'watched-btn', 'favorite-btn'];

    function uiScale() {
        var v = Number(document.documentElement.style.getPropertyValue('--wiiu-scale'));
        return v >= 1 && v <= 1.25 ? v : 1;
    }

    function rowButtons(row) {
        return Array.prototype.filter.call(row.children, function (el) {
            return !el.classList.contains('action-btn-tooltip-bar') && !el.classList.contains('mobile-action-break');
        });
    }

    function isShown(el) {
        return !el.classList.contains('hidden') && el.style.display !== 'none';
    }

    function endsInside(row, last) {
        return last.getBoundingClientRect().right <= row.getBoundingClientRect().right - 1;
    }

    // Sets the largest size at which the buttons fit, true if one does.
    function sizeRow(row, last, scale) {
        var floor = Math.ceil(60 / scale);
        for (var size = 66; ; size -= 3) {
            size = Math.max(size, floor);
            row.style.setProperty('--wiiu-btn', size + 'px');
            row.style.setProperty('--wiiu-gap', (size >= 64 ? 10 : size >= 58 ? 8 : 6) + 'px');
            if (endsInside(row, last)) {
                return true;
            }
            if (size === floor) {
                return false;
            }
        }
    }

    function hasClass(el, name) {
        return el.classList.contains(name);
    }

    function fitRow(row) {
        if (!row.clientWidth) {
            return false;
        }
        var kids = rowButtons(row);
        kids.forEach(function (el) {
            if (el.hasAttribute('data-wiiu-more')) {
                el.removeAttribute('data-wiiu-more');
                el.style.removeProperty('display');
            }
        });
        var shown = kids.filter(isShown);
        var last = shown[shown.length - 1];
        if (!last) {
            return true;
        }
        var scale = uiScale();
        while (!sizeRow(row, last, scale)) {
            var next = null;
            for (var i = 0; i < MOVE_ORDER.length && !next; i++) {
                next = shown.filter(function (el) {
                    return hasClass(el, MOVE_ORDER[i]);
                })[0];
            }
            if (!next) {
                break;
            }
            next.setAttribute('data-wiiu-more', '');
            hideElement(next);
            shown.splice(shown.indexOf(next), 1);
        }
        placeTip(row);
        return true;
    }

    // The focus label sits under the focused button (DetailsPage.js), so it moves with it, and
    // stays inside the row, so a long one clears the poster.
    function placeTip(row) {
        var bar = row.querySelector('.action-btn-tooltip-bar');
        var f = row.querySelector('.focused') || (row.contains(document.activeElement) ? document.activeElement : null);
        if (bar && f && f.offsetWidth) {
            var half = bar.offsetWidth / 2;
            bar.style.left = Math.max(half, Math.min(f.offsetLeft + f.offsetWidth / 2, row.clientWidth - half)) + 'px';
            bar.style.top = f.offsetTop + f.offsetHeight + 'px';
        }
    }

    function signature(row) {
        return rowButtons(row)
            .map(function (el) {
                return (el.hasAttribute('data-wiiu-more') ? 'm' : isShown(el) ? 's' : 'h') + el.textContent.length;
            })
            .join(',');
    }

    function watchRows(root) {
        if (!root || root.nodeType !== 1) {
            return;
        }
        var rows = Array.prototype.slice.call(root.querySelectorAll('.details-actions'));
        if (root.matches && root.matches('.details-actions')) {
            rows.push(root);
        }
        rows.forEach(function (row) {
            if (row.__wiiuWatched) {
                return;
            }
            row.__wiiuWatched = true;
            var seen = '';
            function refit() {
                var sig = signature(row).replace(/m/g, 's');
                if (sig !== seen && fitRow(row)) {
                    seen = signature(row).replace(/m/g, 's');
                }
            }
            new MutationObserver(refit).observe(row, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class'] });
            refit();
            setTimeout(refit, 300);
            if (document.fonts && document.fonts.ready) {
                document.fonts.ready.then(function () {
                    fitRow(row);
                });
            }
        });
    }

    /*
     * The Library flyout (Sidebar.js:_toggleFloatingLibraries) puts itself beside the Library button
     * from the difference of two getBoundingClientRect tops, and clamps it to the window with its
     * height before its rows are drawn. Under the picture size zoom that top is scaled a second
     * time. When the flyout opens, its top is set again from the button's, in the units the top
     * is written in (found by moving it 10 px and measuring), clamped inside the safe area with
     * the height of its rows.
     */
    function placeFlyout(box) {
        var lib = document.getElementById('sidebar-libraries');
        var parent = box.offsetParent || box.parentElement;
        if (!lib || !parent || !box.classList.contains('open')) {
            return;
        }
        var scale = uiScale();
        var t0 = parseFloat(box.style.top) || 0;
        var before = box.getBoundingClientRect().top;
        box.style.top = t0 + 10 + 'px';
        var k = (box.getBoundingClientRect().top - before) / 10;
        if (!(k > 0.2)) {
            box.style.top = t0 + 'px';
            return;
        }
        var view = window.innerHeight / scale;
        var parentTop = parent.getBoundingClientRect().top / k;
        var top = (lib.getBoundingClientRect().top - parent.getBoundingClientRect().top) / k - 6;
        var low = view * 0.05 - parentTop;
        var high = view * 0.95 - box.offsetHeight - parentTop;
        box.style.top = Math.max(low, Math.min(top, high)) + 'px';
    }

    function watchFlyout(root) {
        if (!root || root.nodeType !== 1) {
            return;
        }
        var box = root.id === 'sidebar-sub-libraries' ? root : root.querySelector('#sidebar-sub-libraries');
        if (!box || box.__wiiuWatched) {
            return;
        }
        box.__wiiuWatched = true;
        new MutationObserver(function () {
            placeFlyout(box);
        }).observe(box, { attributes: true, attributeFilter: ['class'] });
    }

    function fitDetails() {
        function scan(root) {
            watchRows(root);
            watchFlyout(root);
        }
        scan(document.body);
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                Array.prototype.forEach.call(r.addedNodes, scan);
            });
        }).observe(document.documentElement, { childList: true, subtree: true });
    }

    /*
     * Logs where the visible page content ends against the picture, once a screen settles, so a
     * card that runs past the GamePad's edge shows up in the engine's log with the screen's name.
     * clips= names up to three boxes whose right side an ancestor's overflow cuts off, as
     * <box>><ancestor>: rows that scroll sideways show there too. A line with margin below 0 goes out
     * as a warning, which log.txt keeps. Reads layout only.
     */
    function classOf(el) {
        return el.className && typeof el.className === 'string' ? el.className.split(' ')[0] : el.tagName;
    }

    var FIT_CHILDREN = 200;

    function reportFit() {
        var timer = 0;
        function measure() {
            var host = document.getElementById('page-container');
            if (!host) {
                return;
            }
            var right = 0;
            var widest = '';
            var clips = [];
            var clipsX = new Map();
            function clipRight(box) {
                if (!clipsX.has(box)) {
                    clipsX.set(box, getComputedStyle(box).overflowX !== 'visible' ? box.getBoundingClientRect().right : null);
                }
                return clipsX.get(box);
            }
            // Document order. An element that starts below or right of the picture takes its
            // subtree with it. A scroll container with more than FIT_CHILDREN children gives its
            // first FIT_CHILDREN and its last, the box that decides whether the row runs on.
            var seen = 0;
            var stack = [host];
            while (stack.length) {
                var el = stack.pop();
                var r = el.getBoundingClientRect();
                seen++;
                var boxed = r.width > 0 && r.height > 0;
                if (boxed && (r.left >= window.innerWidth || r.top >= window.innerHeight)) {
                    continue;
                }
                if (el !== host && boxed) {
                    if (r.right > right) {
                        right = r.right;
                        widest = classOf(el);
                    }
                    // Only its own box can clip a fixed element, and what's inside it stops there too.
                    var inner = el;
                    for (var box = el.parentElement; clips.length < 3 && box && getComputedStyle(inner).position !== 'fixed'; box = box === host ? null : box.parentElement) {
                        inner = box;
                        var edge = clipRight(box);
                        if (edge !== null) {
                            var text = classOf(el) + '>' + classOf(box);
                            if (r.right > edge + 1 && r.left < edge && clips.indexOf(text) < 0) {
                                clips.push(text);
                            }
                            break;
                        }
                    }
                }
                var kids = el.children;
                var last = kids.length;
                if (last > FIT_CHILDREN && getComputedStyle(el).overflowX !== 'visible') {
                    stack.push(kids[last - 1]);
                    last = FIT_CHILDREN;
                }
                for (var k = last - 1; k >= 0; k--) {
                    stack.push(kids[k]);
                }
            }
            var margin = Math.round(window.innerWidth - right);
            (margin < 0 ? warn : say)('[wiiu-fit] ' + (location.hash || '#').split('?')[0] + ' picture=' + window.innerWidth +
                ' right=' + Math.round(right) + ' margin=' + margin + ' by=' + widest + (clips.length ? ' clips=' + clips.join(',') : '') + ' seen=' + seen);
        }
        function later() {
            clearTimeout(timer);
            timer = setTimeout(measure, 1500);
        }
        window.addEventListener('hashchange', later);
        window.addEventListener('load', later);
    }

    /*
     * Marks the root element for wiiu-layout.css, which every rule of is under html.wiiu, and hands
     * it the picture size factor as the --wiiu-scale variable.
     */
    function markLayout() {
        var root = document.documentElement;
        var scale = Number(cfg.uiScale);
        root.classList.add('wiiu');
        root.style.setProperty('--wiiu-scale', String(scale >= 1 && scale <= 1.25 ? scale : 1));
    }

    /*
     * TRAILER: a window.YT.Player for TrailerPlayer.js's internal_iframe path (_createYTPlayer,
     * TrailerPlayer.js), over a <video> and window.wiiu.trailer. The app resolves the video id
     * and answers with a "wiiutrailer" event: a src to play, or the words to show. A source that
     * fails, or doesn't start in START_MS, is reported with step(), and the app answers with the
     * next one down, which picks up where the last one was. MOST_STEPS caps the steps a trailer
     * takes, though the app runs out of sources first. A video that won't play here shows the
     * app's message and asks nothing again.
     *
     * TrailerPlayer reads the YouTube state numbers: 1 playing, 2 paused, 0 ended.
     */
    var TRAILER_START_MS = 20000;
    var TRAILER_MOST_STEPS = 8;

    function TrailerVideo(hostId, options) {
        var self = this;
        var events = (options && options.events) || {};
        var host = document.getElementById(hostId);
        var video = document.createElement('video');
        var ready = false;
        var steps = 0;
        var resumeAt = 0;
        var startTimer = null;
        self._title = '';
        self._video = video;
        video.setAttribute('playsinline', '');
        video.style.cssText = 'width:100%;height:100%;background:#000;display:block';
        if (host) {
            host.style.width = '100%';
            host.style.height = '100%';
            host.appendChild(video);
        }

        function tell(name, data) {
            if (typeof events[name] === 'function') {
                try {
                    events[name]({ target: self, data: data });
                } catch (e) {
                    warn('[wiiu-trailer] ' + name + ' threw: ' + e);
                }
            }
        }
        function readyOnce() {
            if (!ready) {
                ready = true;
                tell('onReady');
            }
        }
        function clearStart() {
            if (startTimer !== null) {
                clearTimeout(startTimer);
                startTimer = null;
            }
        }
        function show(message) {
            clearStart();
            video.removeAttribute('src');
            if (host) {
                var box = document.createElement('div');
                box.className = 'wiiu-trailer-message';
                box.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:1.5rem;text-align:center;padding:0 2rem';
                box.textContent = message;
                host.style.position = 'relative';
                host.appendChild(box);
            }
            readyOnce();
        }
        function step(why) {
            clearStart();
            if (!self._request) {
                return;
            }
            if (steps >= TRAILER_MOST_STEPS || !trailers.step(self._request, why)) {
                say('[wiiu-trailer] no more sources after ' + steps + ' steps');
                show(self._message || "This trailer can't be played here");
                self._request = 0;
                return;
            }
            steps++;
            resumeAt = video.currentTime || resumeAt;
            say('[wiiu-trailer] step ' + steps + ': ' + why);
        }
        self._onAnswer = function (e) {
            var d = e && e.detail;
            if (!d || d.request !== self._request) {
                return;
            }
            if (d.type === 'error') {
                say('[wiiu-trailer] ' + (d.refused ? 'refused' : 'failed') + ': ' + d.message);
                self._request = 0;
                show(d.message);
                return;
            }
            if (d.type !== 'play' || typeof d.src !== 'string') {
                return;
            }
            say('[wiiu-trailer] play ' + d.kind + ' itag ' + d.itag + ' from ' + d.client + ', steps ' + d.steps);
            self._title = d.title || self._title;
            clearStart();
            startTimer = setTimeout(function () {
                startTimer = null;
                step('no start in ' + TRAILER_START_MS + ' ms');
            }, TRAILER_START_MS);
            video.src = d.src;
            video.load();
            if (ready) {
                video.play();
            }
            readyOnce();
        };
        video.addEventListener('loadedmetadata', function () {
            if (resumeAt > 0 && resumeAt < (video.duration || 0)) {
                video.currentTime = resumeAt;
            }
        });
        video.addEventListener('playing', function () {
            clearStart();
            tell('onStateChange', 1);
        });
        video.addEventListener('pause', function () {
            tell('onStateChange', 2);
        });
        video.addEventListener('ended', function () {
            tell('onStateChange', 0);
        });
        video.addEventListener('error', function () {
            if (video.getAttribute('src')) {
                step('media error ' + (video.error ? video.error.code : '?'));
            }
        });
        window.addEventListener('wiiutrailer', self._onAnswer);
        self._clearStart = clearStart;
        self._request = trailers.resolve(String((options && options.videoId) || ''));
        if (!self._request) {
            show("This trailer can't be played here");
        } else {
            say('[wiiu-trailer] resolve ' + options.videoId + ' as request ' + self._request);
        }
    }
    TrailerVideo.prototype.playVideo = function () {
        if (this._video.getAttribute('src')) {
            var p = this._video.play();
            if (p && p.catch) {
                p.catch(function () { });
            }
        }
    };
    TrailerVideo.prototype.pauseVideo = function () {
        this._video.pause();
    };
    TrailerVideo.prototype.seekTo = function (seconds) {
        if (isFinite(seconds)) {
            this._video.currentTime = Math.max(0, seconds);
        }
    };
    TrailerVideo.prototype.getCurrentTime = function () {
        return this._video.currentTime || 0;
    };
    TrailerVideo.prototype.getDuration = function () {
        var d = this._video.duration;
        return isFinite(d) ? d : 0;
    };
    TrailerVideo.prototype.getPlayerState = function () {
        var v = this._video;
        return v.ended ? 0 : v.paused ? 2 : 1;
    };
    TrailerVideo.prototype.getVideoData = function () {
        return { title: this._title };
    };
    TrailerVideo.prototype.destroy = function () {
        this._clearStart();
        window.removeEventListener('wiiutrailer', this._onAnswer);
        if (this._request) {
            trailers.cancel(this._request);
            this._request = 0;
        }
        this._video.pause();
        this._video.removeAttribute('src');
        this._video.load();
        if (this._video.parentNode) {
            this._video.parentNode.removeChild(this._video);
        }
    };

    function installTrailer() {
        if (!trailers || (window.YT && window.YT.Player)) {
            return;
        }
        window.YT = { Player: TrailerVideo, PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 } };
        note('trailer: window.YT.Player is the wiiu.trailer stand-in');
    }

    /*
     * The console browser's UI sounds. The app holds them until this switch is on (UI_SOUNDS=1
     * in env.txt plays them whatever it says, cfg.soundsForced), and both stay muted while a video
     * or audio element plays. The switch is a row in the App Behavior section of Settings, kept
     * as pref:wiiuSounds like Litefin's own toggles. Without window.wiiu.sound (UI_SOUNDS=0, no
     * bridge) there is no row. The page's mute ends with the page, so each load sets it again.
     */
    var SOUNDS_KEY = 'pref:wiiuSounds';
    var soundsApi = function () {
        var s = window.wiiu && window.wiiu.sound;
        return s && typeof s.mute === 'function' ? s : null;
    };
    var soundsOn = function () {
        try {
            return !!cfg.soundsForced || window.localStorage.getItem(SOUNDS_KEY) === 'true';
        } catch (e) {
            return !!cfg.soundsForced;
        }
    };
    var mediaPlaying = function () {
        return Array.prototype.some.call(document.querySelectorAll('video, audio'), function (m) {
            return !m.paused && !m.ended;
        });
    };
    function applySounds() {
        var s = soundsApi();
        if (s) {
            s.mute(!(soundsOn() && !mediaPlaying()));
        }
    }

    function addSoundsRow(root) {
        if (!soundsApi() || document.getElementById('wiiu-sounds-row')) {
            return;
        }
        var title = root.querySelector && root.querySelector('.setting-section-title[data-i18n="HeaderRemoteButtons"]');
        if (!title) return;
        var row = document.createElement('div');
        row.className = 'setting-item';
        row.id = 'wiiu-sounds-row';
        var forced = !!cfg.soundsForced;
        row.innerHTML =
            '<div class="setting-label"><span class="setting-name" data-i18n="WiiUSounds">' + SOUNDS_TEXT.WiiUSounds + '</span>' +
            '<span class="setting-description" data-i18n="' + (forced ? 'WiiUSoundsForced' : 'WiiUSoundsDescription') + '">' +
            (forced ? SOUNDS_TEXT.WiiUSoundsForced : SOUNDS_TEXT.WiiUSoundsDescription) +
            '</span></div><div class="setting-control"><button class="toggle-switch" id="toggle-wiiu-sounds" tabindex="0"></button></div>';
        var toggle = row.querySelector('button');
        var show = function () {
            toggle.classList.toggle('active', soundsOn());
        };
        show();
        toggle.addEventListener('click', function () {
            if (forced) {
                return;
            }
            try {
                window.localStorage.setItem(SOUNDS_KEY, soundsOn() ? 'false' : 'true');
            } catch (e) {}
            show();
            applySounds();
            note('sounds: switch ' + (soundsOn() ? 'on' : 'off'));
        });
        title.parentNode.insertBefore(row, title);
    }

    function installSounds() {
        if (!soundsApi()) {
            return;
        }
        applySounds();
        ['play', 'playing', 'pause', 'ended', 'emptied'].forEach(function (type) {
            document.addEventListener(type, applySounds, true);
        });
        new MutationObserver(function (records) {
            records.forEach(function (r) {
                Array.prototype.forEach.call(r.addedNodes, function (n) {
                    if (n.nodeType === 1) {
                        addSoundsRow(n);
                    }
                });
            });
        }).observe(document.documentElement, { childList: true, subtree: true });
        addSoundsRow(document);
    }

    /*
     * Live TV. A live stream has no run time (JellyfinPlayer.js getDurationTicks gives 0 and the
     * element's duration is Infinity), so the OSD's times and seekbar read 00:00 of 00:00. While a
     * TvChannel plays, the seekbar row is hidden (no seekbar to focus either: OSDController.js
     * _cacheFocusableElements only takes a slider that has a parent) and a LIVE badge sits in the right
     * controls. The badge dims when the playhead is behind the live edge, and a press on it goes back
     * to live. A seek on a live element (any path: the skip buttons, key seeks, the badge) is clamped
     * to the seekable window: not before its start, not past LIVE_MARGIN seconds short of its end.
     */
    var LIVE_MARGIN = 2;
    var LIVE_BEHIND = 10;

    function liveWindow(el) {
        var seekable = el && el.seekable;
        if (!seekable || !seekable.length || el.duration !== Infinity) {
            return null;
        }
        return { start: seekable.start(0), end: seekable.end(0) };
    }

    function clampLiveSeek(el, v) {
        var w = typeof v === 'number' && isFinite(v) ? liveWindow(el) : null;
        if (!w) {
            return v;
        }
        return Math.max(w.start, Math.min(v, Math.max(w.start, w.end - LIVE_MARGIN)));
    }

    function installLive() {
        var proto = window.HTMLMediaElement && window.HTMLMediaElement.prototype;
        var desc = proto && Object.getOwnPropertyDescriptor(proto, 'currentTime');
        if (!desc || !desc.set || !desc.configurable) {
            note('live: no currentTime setter to clamp');
        } else {
            Object.defineProperty(proto, 'currentTime', {
                configurable: true,
                enumerable: desc.enumerable,
                get: desc.get,
                set: function (v) {
                    var c = clampLiveSeek(this, v);
                    if (c !== v) {
                        note('live: seek ' + v + ' clamped to ' + c);
                    }
                    desc.set.call(this, c);
                }
            });
        }

        var badge = null;
        var root = document.documentElement;

        function isLiveItem() {
            try {
                var page = currentPage();
                var item = page && page._item;
                var player = page && page._player;
                return !!(item && item.Type === 'TvChannel' && player && player.getDurationTicks() === 0);
            } catch (e) {
                return false;
            }
        }

        function goLive() {
            var el = document.querySelector('video');
            var w = liveWindow(el);
            if (w) {
                el.currentTime = w.end;
            }
        }

        function ensureBadge() {
            var right = document.querySelector('.osd-controls-right');
            if (!right || (badge && badge.parentNode === right)) {
                return;
            }
            badge = document.createElement('button');
            badge.className = 'osd-btn wiiu-live-badge';
            badge.setAttribute('tabindex', '0');
            badge.textContent = 'LIVE';
            badge.addEventListener('click', function (e) {
                e.stopPropagation();
                goLive();
                refresh();
            });
            right.insertBefore(badge, right.firstChild);
        }

        function refresh() {
            var live = isLiveItem();
            if (live) {
                ensureBadge();
            }
            var el = live ? document.querySelector('video') : null;
            var w = liveWindow(el);
            var behind = !!(w && w.end - el.currentTime > LIVE_BEHIND);
            root.classList.toggle('wiiu-live', live);
            root.classList.toggle('wiiu-live-behind', live && behind);
            if (badge) {
                badge.setAttribute('aria-label', behind ? 'Go to live' : 'Live');
            }
        }

        ['timeupdate', 'durationchange', 'loadedmetadata', 'seeked', 'emptied'].forEach(function (type) {
            document.addEventListener(type, refresh, true);
        });
        window.addEventListener('hashchange', refresh);
        // OK on the focused badge: OSDController.js only acts on a control with a data-action.
        window.addEventListener(
            'keydown',
            function (e) {
                if ((e.key === 'Enter' || e.keyCode === 13) && badge && badge.classList.contains('focused')) {
                    e.stopImmediatePropagation();
                    e.preventDefault();
                    badge.click();
                }
            },
            true
        );
        setInterval(refresh, 1000);
    }

    /*
     * MIIVERSE: a Share to Miiverse button in a movie's, show's or episode's action row, when the
     * page has window.wiiu.community with post() as the row is drawn. A press asks first in a
     * dialog, Cancel then Yes, with Yes focused. Yes turns the dialog into a status box with the
     * spinner and SHARE_READY_WORDS until the post screen has the foreground (community.pending
     * going false), the post answers, the page is hidden or SHARE_READY_MS pass. A refusal or
     * failure then shows its words in #wiiu-share-note. A press while there's no revival, or
     * inside the gap the bridge answered, shows its words and asks nothing.
     *
     * The post is one line about the title, at most SHARE_MAX UTF-16 units, the post screen's
     * limit, with the card cardImage draws as its picture. Neither carries the server's address, an
     * item id or the user's name.
     *
     * Keys go to the dialog from a capture listener on window, ahead of the app's own on
     * document, and none reaches the app while it's up, B included. The button goes in before
     * _setupFavoriteButton runs (DetailsPage.js), which clears the row's focus cache after.
     */
    var SHARE_TYPES = { Movie: 1, Series: 1, Episode: 1 };
    var SHARE_MAX = 200;
    var SHARE_CUT = '...';
    var SHARE_READY_MS = cfg.shareReadyMs || 20000;
    var DROPPED = {};
    var SHARE_ASK_WORDS = 'Do you want to share this to Miiverse?';
    var SHARE_READY_WORDS = 'Getting Miiverse ready...';
    var SHARE_NOTE_MS = 5000;
    // The Miiverse figure, one even-odd path in a 24 unit box.
    var SHARE_FIGURE = 'M10.39 21.44C9.99 21.38 9.46 21.23 9.35 21.15C9.3 21.11 9.17 21 9.06 20.9L8.86 20.72L7.39 20.69C5.94 20.67 5.4 20.61 5.07 20.45C4.99 20.4 4.88 20.37 4.83 20.37C4.79 20.37 4.62 20.23 4.45 20.07C4.22 19.83 4.13 19.7 4.05 19.42C3.95 19.08 3.95 19.06 4.04 18.65C4.17 18.12 4.14 18.02 3.83 17.97C3.51 17.91 3.23 17.76 2.95 17.48C2.22 16.77 2.26 15.8 3.05 15.03C3.21 14.88 3.4 14.64 3.47 14.5C3.55 14.35 3.66 14.15 3.72 14.04C4.06 13.46 4.13 13.28 4.1 13.13C4.08 13.04 4.05 12.97 4.03 12.97C3.99 12.97 3.82 12.62 3.66 12.21C3.61 12.08 3.53 11.73 3.47 11.43C3.38 10.91 3.38 10.86 3.47 10.3C3.57 9.73 3.63 9.56 3.86 9.1C4.02 8.78 4.39 8.3 4.63 8.12C5.17 7.69 6.02 7.38 6.62 7.38C6.95 7.38 7.72 7.56 7.85 7.66C7.98 7.78 8.15 7.67 8.18 7.44C8.22 7.23 8.25 7.14 8.49 6.61C8.64 6.3 9.11 5.67 9.36 5.46C9.45 5.38 9.56 5.29 9.59 5.26C9.87 5.01 10.52 4.69 10.99 4.57C11.16 4.53 11.39 4.47 11.5 4.44C12.21 4.32 13.01 4.51 13.66 4.8C14.12 5.02 14.7 5.47 15 5.86C15.39 6.36 15.65 6.88 15.84 7.52C15.86 7.66 15.9 7.79 15.94 7.8C15.97 7.82 16.2 7.76 16.45 7.69C17.93 7.22 19.57 7.92 20.29 9.33C20.41 9.57 20.51 9.81 20.51 9.86C20.51 9.91 20.55 10.05 20.59 10.17C20.82 10.8 20.58 12.08 20.1 12.78C19.91 13.07 19.91 13.11 20.08 13.43C20.15 13.56 20.35 13.93 20.51 14.25C20.67 14.57 20.92 14.95 21.06 15.09C21.45 15.51 21.59 15.83 21.59 16.36C21.59 16.72 21.56 16.85 21.44 17.08C21.31 17.35 20.93 17.77 20.83 17.77C20.8 17.77 20.73 17.8 20.68 17.84C20.63 17.88 20.47 17.95 20.31 17.99C19.89 18.09 19.88 18.13 20 18.59C20.12 19.02 20.11 19.28 19.94 19.66C19.77 20.06 19.17 20.48 18.67 20.56C18.54 20.58 18.31 20.62 18.16 20.65C18 20.68 17.3 20.7 16.6 20.7C15.9 20.7 15.28 20.7 15.22 20.71C15.17 20.71 15.08 20.76 15.03 20.83C14.79 21.11 14.25 21.34 13.54 21.44C13.14 21.5 10.77 21.5 10.39 21.44L10.39 21.44ZM11.56 20.23C11.7 20.15 11.72 20.11 11.72 19.93C11.72 19.81 11.69 19.66 11.64 19.6C11.57 19.52 11.56 19.27 11.56 18.35C11.56 17.73 11.58 17.2 11.6 17.18C11.63 17.17 11.81 17.15 12 17.14C12.26 17.13 12.37 17.15 12.41 17.21C12.44 17.25 12.46 17.76 12.46 18.34C12.46 19.15 12.44 19.42 12.38 19.54C12.24 19.8 12.26 20.12 12.43 20.23C12.64 20.37 13.48 20.33 13.65 20.18C13.84 20 13.8 19.8 13.5 19.49C13.21 19.18 13.22 19.33 13.39 18.08C13.44 17.74 13.5 17.23 13.53 16.95C13.57 16.67 13.62 16.2 13.66 15.91C13.72 15.41 13.7 14.79 13.62 14.05C13.57 13.67 13.66 13.55 13.79 13.82C13.89 14.04 14.1 14.43 14.38 14.91C14.56 15.23 14.57 15.26 14.53 15.66C14.49 16.02 14.5 16.09 14.61 16.27C14.91 16.75 15.62 16.8 15.98 16.37C16.31 15.96 16.24 15.58 15.74 15.16C15.5 14.96 15.4 14.81 15.01 14.02C14.46 12.9 14.4 12.79 13.85 11.98L13.41 11.33L13.81 10.91C14.03 10.68 14.3 10.33 14.41 10.13C14.62 9.75 14.84 8.97 14.84 8.58C14.84 8.17 14.67 7.47 14.46 7.09C13.58 5.4 11.36 5.05 10.05 6.38C8.85 7.61 8.89 9.61 10.15 10.87C10.62 11.34 10.64 11.22 9.97 12.23C9.72 12.62 9.28 13.4 9 13.97C8.67 14.63 8.43 15.04 8.33 15.11C7.98 15.38 7.92 15.44 7.87 15.64C7.78 15.94 7.85 16.2 8.07 16.42C8.7 17.02 9.73 16.41 9.46 15.59C9.39 15.39 9.4 15.36 9.74 14.68C10.18 13.8 10.35 13.54 10.4 13.67C10.42 13.72 10.42 13.86 10.4 13.97C10.3 14.58 10.26 15.12 10.28 15.4C10.34 15.99 10.48 17.24 10.56 17.8C10.61 18.11 10.66 18.51 10.68 18.7C10.7 18.88 10.73 19.06 10.74 19.1C10.76 19.14 10.65 19.3 10.51 19.46C10.19 19.82 10.15 20.09 10.41 20.22C10.62 20.34 11.34 20.34 11.56 20.23L11.56 20.23ZM6.29 19.42C6.41 19.32 6.41 19.29 6.35 19.08C6.26 18.78 6.26 17.31 6.35 17.22C6.44 17.13 6.88 17.13 6.95 17.22C7.05 17.34 7.07 18.74 6.98 18.95C6.88 19.21 6.89 19.33 7.03 19.43C7.2 19.55 7.66 19.55 7.88 19.43C8.08 19.33 8.06 19.19 7.81 18.93C7.62 18.73 7.61 18.63 7.72 18.04C7.89 17.2 7.9 17.28 7.62 17.03C7.23 16.67 7.07 16.33 7.07 15.83C7.07 15.52 7.1 15.35 7.18 15.19C7.32 14.92 7.72 14.54 8.03 14.39C8.15 14.32 8.27 14.24 8.28 14.2C8.29 14.16 8.17 13.91 8 13.64C7.84 13.37 7.7 13.12 7.7 13.09C7.7 13.05 7.83 12.88 7.99 12.71C8.33 12.33 8.52 11.93 8.63 11.33C8.71 10.93 8.71 10.83 8.63 10.43C8.51 9.81 8.36 9.5 7.99 9.13C7.61 8.74 7.18 8.55 6.65 8.55C5.46 8.54 4.59 9.52 4.58 10.87C4.58 11.63 4.79 12.19 5.26 12.71C5.46 12.93 5.53 13.05 5.51 13.12C5.49 13.18 5.3 13.51 5.09 13.87C4.89 14.23 4.59 14.75 4.44 15.03C4.27 15.35 4.06 15.63 3.88 15.8C3.63 16.03 3.6 16.08 3.6 16.29C3.6 16.83 4.26 17.08 4.67 16.69C4.83 16.55 4.86 16.4 4.79 16.14C4.75 15.99 4.78 15.89 4.93 15.58C5.13 15.16 5.35 14.89 5.39 15.01C5.41 15.05 5.41 15.25 5.39 15.45C5.36 15.9 5.47 17.47 5.58 18.04C5.69 18.63 5.68 18.69 5.46 18.96C5.35 19.09 5.26 19.23 5.26 19.27C5.26 19.51 6.03 19.62 6.29 19.42ZM17 19.42C17.12 19.32 17.13 19.3 17.06 19.09C17.02 18.97 16.97 18.56 16.95 18.17C16.92 17.37 16.94 17.32 17.36 17.32C17.78 17.32 17.8 17.36 17.77 18.2C17.76 18.6 17.73 19.03 17.7 19.15C17.65 19.44 17.76 19.52 18.17 19.52C18.75 19.52 18.91 19.3 18.58 18.95C18.38 18.73 18.37 18.54 18.49 17.95C18.59 17.48 18.72 16.43 18.72 16.02C18.72 15.85 18.7 15.52 18.68 15.29L18.63 14.86L18.78 15.03C18.86 15.12 19.01 15.38 19.13 15.6C19.29 15.93 19.32 16.03 19.27 16.12C19.15 16.33 19.2 16.52 19.41 16.72C19.56 16.88 19.65 16.92 19.82 16.92C20.19 16.92 20.45 16.68 20.45 16.34C20.45 16.15 20.42 16.08 20.2 15.88C20.02 15.72 19.85 15.43 19.55 14.86C19.33 14.43 19.01 13.82 18.84 13.52C18.66 13.21 18.53 12.94 18.54 12.92C18.55 12.89 18.69 12.73 18.85 12.55C19.01 12.38 19.22 12.07 19.32 11.86C19.49 11.5 19.51 11.43 19.51 10.88C19.51 10.33 19.49 10.26 19.33 9.91C19.11 9.46 18.71 9.07 18.25 8.86C17.98 8.73 17.85 8.71 17.39 8.71C16.89 8.71 16.83 8.72 16.47 8.9C15.1 9.58 14.84 11.42 15.96 12.57C16.12 12.74 16.26 12.91 16.26 12.96C16.26 13 16.12 13.27 15.95 13.56C15.78 13.85 15.64 14.12 15.64 14.15C15.64 14.18 15.76 14.27 15.92 14.35C16.59 14.69 16.94 15.2 16.94 15.84C16.94 16.3 16.81 16.59 16.43 16.95L16.14 17.23L16.18 17.63C16.2 17.85 16.25 18.14 16.29 18.28C16.4 18.62 16.39 18.71 16.26 18.84C16.08 19.03 15.96 19.23 16 19.33C16.08 19.54 16.77 19.6 17 19.42ZM12.82 8.31C12.6 8.13 12.54 7.9 12.66 7.66C12.77 7.45 12.9 7.38 13.17 7.38C13.63 7.38 13.83 7.94 13.49 8.28C13.28 8.49 13.06 8.5 12.82 8.31ZM10.67 8.42C10.28 8.26 10.19 7.83 10.47 7.54C10.7 7.31 10.99 7.31 11.22 7.54C11.5 7.82 11.42 8.23 11.04 8.42C10.85 8.52 10.89 8.52 10.67 8.42ZM11.32 10.4C11.17 10.32 11 10.18 10.93 10.09C10.81 9.92 10.81 9.91 10.9 9.78C11.03 9.57 11.25 9.54 11.51 9.68C11.78 9.84 12.19 9.84 12.48 9.69C12.75 9.54 12.98 9.56 13.06 9.74C13.19 9.99 13.05 10.2 12.62 10.43C12.31 10.59 11.67 10.58 11.32 10.4Z';
    var share = { box: null, step: '', from: null, api: null, text: '', item: null, posting: false, sent: false, timer: 0, at: 1, eat: {}, gapFrom: null, gapUntil: 0 };
    var shareKeysDown = {};

    function shareApi() {
        try {
            var c = window.wiiu && window.wiiu.community;
            return c && typeof c.post === 'function' ? c : null;
        } catch (e) {
            return null;
        }
    }

    function shareFigure(viewBox, fill, size) {
        return '<svg width="' + size[0] + '" height="' + size[1] + '" viewBox="' + viewBox + '" aria-hidden="true"><path fill="' + fill +
            '" fill-rule="evenodd" d="' + SHARE_FIGURE + '"/></svg>';
    }

    function oneLine(value) {
        return noEmoji(String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ')).trim();
    }

    // text cut to at most units UTF-16 units, never between the halves of a surrogate pair.
    function cutUnits(text, units) {
        if (text.length <= units) {
            return text;
        }
        var end = Math.max(0, units);
        var last = text.charCodeAt(end - 1);
        if (end > 0 && last >= 0xd800 && last <= 0xdbff) {
            end--;
        }
        return text.slice(0, end);
    }

    // The post's text for a details page item, '' for an item with no name.
    function shareText(item) {
        var name = oneLine(item.Type === 'Episode' ? item.SeriesName || item.Name : item.Name);
        if (!name) {
            return '';
        }
        var year = /^\d{4}$/.test(String(item.ProductionYear)) ? ' (' + item.ProductionYear + ')' : '';
        var head = item.Type === 'Series' ? 'I\'m into ' : 'I\'m watching ';
        var tail = item.Type === 'Series' ? year + ', watching it on Litefin.' : year + ' on Litefin right now.';
        if (item.Type === 'Episode' && item.ParentIndexNumber >= 0 && item.IndexNumber >= 0) {
            tail = ' S' + item.ParentIndexNumber + 'E' + item.IndexNumber + tail;
        }
        var room = SHARE_MAX - head.length - tail.length;
        if (name.length > room) {
            name = cutUnits(name, room - SHARE_CUT.length).replace(/\s+$/, '') + SHARE_CUT;
        }
        return head + name + tail;
    }

    /*
     * The post's picture: an 800x450 card of the title. The art fills the card under a dark
     * gradient, CARD_LABEL top left, the title and an info line bottom left, and the LitefinU
     * lockup right in the black band. A movie's art is its backdrop, else its poster scaled to fill;
     * a show's is its poster and an episode's is the series poster, with no other art tried. It loads with crossOrigin, so a
     * server without CORS headers, a failed load or CARD_ART_MS without one leaves the plain tile
     * with the title's initial. The canvas is asked for a JPEG, the quality stepping down until it
     * fits CARD_MAX; an engine that only encodes PNG gives a PNG, which the bridge turns into a
     * JPEG. Null when nothing exports, and the post goes as text.
     */
    // serve.py and content.cmake put the lockup's data URI in place of this string. A file: page
    // taints the canvas with any image that isn't a data URI.
    var CARD_LOGO = '@LITEFINU_LOCKUP@';
    var CARD_LABEL = 'NOW WATCHING';
    var CARD_ACCENT = '#9d86f2';
    var CARD_ART_MS = 4000;
    // The bridge's own target when it converts a PNG; it takes a JPEG up to 512 KiB.
    var CARD_MAX = 200 * 1024;
    var CARD_JPEG_MAX = 512 * 1024;
    var CARD_PNG_MAX = 2 * 1024 * 1024;
    var CARD_QUALITY = [0.85, 0.75, 0.65, 0.5];

    // An image, or null on an error, no size or ms without an answer.
    function cardLoad(src, cors, ms) {
        return new Promise(function (resolve) {
            var img = new Image();
            var done = false;
            var timer = 0;
            function end(ok) {
                if (!done) {
                    done = true;
                    clearTimeout(timer);
                    resolve(ok ? img : null);
                }
            }
            img.onload = function () {
                end(img.naturalWidth > 0);
            };
            img.onerror = function () {
                end(false);
            };
            if (cors) {
                img.crossOrigin = 'anonymous';
            }
            timer = setTimeout(function () {
                end(false);
            }, Math.max(0, ms));
            img.src = src;
        });
    }

    function cardFit(ctx, text, maxw) {
        if (ctx.measureText(text).width <= maxw) {
            return text;
        }
        while (text.length > 1 && ctx.measureText(text + '…').width > maxw) {
            text = text.slice(0, -1);
        }
        return text.replace(/\s+$/, '') + '…';
    }

    // text in at most lines lines of maxw, the last one cut with an ellipsis.
    function cardWrap(ctx, text, maxw, lines) {
        var words = text.split(/\s+/);
        var out = [];
        var line = '';
        for (var i = 0; i < words.length; i++) {
            var next = line ? line + ' ' + words[i] : words[i];
            if (line && ctx.measureText(next).width > maxw) {
                out.push(line);
                line = words[i];
                if (out.length === lines - 1) {
                    return out.concat(cardFit(ctx, words.slice(i).join(' '), maxw));
                }
            } else {
                line = next;
            }
            if (line.indexOf(' ') < 0 && ctx.measureText(line).width > maxw) {
                line = cardFit(ctx, line, maxw);
            }
        }
        return out.concat(cardFit(ctx, line, maxw));
    }

    function cardRound(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    // "1h 52m", "2h" or "42m", '' for no run time.
    function cardRuntime(ticks) {
        var m = Math.round((+ticks || 0) / 600000000);
        if (m <= 0) {
            return '';
        }
        return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    }

    // [title, info line, third line or ''].
    function cardLines(item) {
        var year = /^\d{4}$/.test(String(item.ProductionYear)) ? String(item.ProductionYear) : '';
        var parts = [year];
        if (item.Type === 'Episode') {
            var se = item.ParentIndexNumber >= 0 && item.IndexNumber >= 0 ? 'S' + item.ParentIndexNumber + ' E' + item.IndexNumber : '';
            return [oneLine(item.Name), oneLine(item.SeriesName), se];
        }
        if (item.Type === 'Series') {
            var n = +item.ChildCount;
            parts.push(n > 0 ? n + (n === 1 ? ' season' : ' seasons') : '');
        } else {
            parts.push(cardRuntime(item.RunTimeTicks));
        }
        return [oneLine(item.Name), parts.filter(Boolean).join(' \u00b7 '), ''];
    }

    // The art's addresses in the order they're tried. Item images need no token.
    function cardArt(item) {
        var server = '';
        try {
            server = (localStorage.getItem('litefin:serverUrl') || '').replace(/\/+$/, '');
        } catch (e) {}
        if (!/^https?:\/\//i.test(server)) {
            return [];
        }
        function url(id, type, tag) {
            return id && tag ? server + '/Items/' + encodeURIComponent(id) + '/Images/' + type + '?maxWidth=800&quality=85&tag=' + encodeURIComponent(tag) : '';
        }
        if (item.Type === 'Series') {
            return [url(item.Id, 'Primary', item.ImageTags && item.ImageTags.Primary)].filter(Boolean);
        }
        if (item.Type === 'Episode') {
            return [url(item.SeriesId, 'Primary', item.SeriesPrimaryImageTag)].filter(Boolean);
        }
        var primary = url(item.Id, 'Primary', item.ImageTags && item.ImageTags.Primary);
        var own = url(item.Id, 'Backdrop', item.BackdropImageTags && item.BackdropImageTags[0]);
        var parent = url(item.ParentBackdropItemId, 'Backdrop', item.ParentBackdropImageTags && item.ParentBackdropImageTags[0]);
        return [own, parent, primary].filter(Boolean);
    }

    // The first of urls that loads, in ms in all, or null.
    function cardFirst(urls, ms) {
        var until = Date.now() + ms;
        function next(i) {
            if (i >= urls.length || Date.now() >= until) {
                return Promise.resolve(null);
            }
            return cardLoad(urls[i], true, until - Date.now()).then(function (img) {
                return img || next(i + 1);
            });
        }
        return next(0);
    }

    function cardDraw(ctx, item, font, logo, art) {
        var lines = cardLines(item);
        var g = ctx.createLinearGradient(0, 0, 0, 360);
        g.addColorStop(0, '#3a2f78');
        g.addColorStop(1, '#0d0b14');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 800, 450);
        ctx.save();
        cardRound(ctx, 28, 28, 744, 324, 22);
        ctx.clip();
        ctx.fillStyle = '#3a3a46';
        ctx.fillRect(28, 28, 744, 324);
        if (art) {
            // object-fit: cover, a little above center
            var s = Math.max(744 / art.naturalWidth, 324 / art.naturalHeight);
            var sw = 744 / s;
            var sh = 324 / s;
            ctx.drawImage(art, (art.naturalWidth - sw) / 2, (art.naturalHeight - sh) * 0.3, sw, sh, 28, 28, 744, 324);
        } else {
            ctx.fillStyle = '#5a5a6a';
            ctx.font = '800 162px ' + font;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText((lines[0] || '?').charAt(0), 400, 190);
            ctx.textAlign = 'left';
        }
        g = ctx.createLinearGradient(0, 28, 0, 352);
        g.addColorStop(0, 'rgba(10,8,18,0.92)');
        g.addColorStop(0.2, 'rgba(10,8,18,0.7)');
        g.addColorStop(0.32, 'rgba(10,8,18,0.2)');
        g.addColorStop(0.42, 'rgba(10,8,18,0.35)');
        g.addColorStop(1, 'rgba(10,8,18,0.94)');
        ctx.fillStyle = g;
        ctx.fillRect(28, 28, 744, 324);
        ctx.restore();
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillStyle = CARD_ACCENT;
        ctx.font = '800 38px ' + font;
        ctx.fillText(CARD_LABEL, 52, 52);
        // The text's bottom sits at y 332.
        var title = cardWrap(ctx, lines[0], 696, 2);
        var y = 332 - (lines[2] ? 32 : 0) - (lines[1] ? 44 : 0) - title.length * 46;
        ctx.fillStyle = '#fbffff';
        for (var i = 0; i < title.length; i++, y += 46) {
            ctx.fillText(title[i], 52, y);
        }
        ctx.fillStyle = '#d6d5e2';
        if (lines[1]) {
            y += 8;
            ctx.font = '600 30px ' + font;
            ctx.fillText(cardFit(ctx, lines[1], 696), 52, y);
            y += 36;
        }
        if (lines[2]) {
            ctx.font = '500 26px ' + font;
            ctx.fillText(cardFit(ctx, lines[2], 696), 52, y);
        }
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 372, 800, 78);
        if (logo) {
            var w = Math.round(48 * logo.naturalWidth / logo.naturalHeight);
            ctx.drawImage(logo, 772 - w, 387, w, 48);
        } else {
            ctx.fillStyle = '#fbffff';
            ctx.font = '800 30px ' + font;
            ctx.textAlign = 'right';
            ctx.fillText('LitefinU', 772, 392);
            ctx.textAlign = 'left';
        }
    }

    function cardDecode(url) {
        var bin = atob(url.slice(url.indexOf(',') + 1));
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    }

    // The canvas as JPEG or PNG bytes the bridge takes, or null. Throws on a tainted canvas.
    function cardBytes(cv) {
        var jpeg = null;
        for (var i = 0; i < CARD_QUALITY.length; i++) {
            var url = cv.toDataURL('image/jpeg', CARD_QUALITY[i]);
            if (url.indexOf('data:image/jpeg') !== 0) {
                var png = url.indexOf('data:image/png') === 0 ? cardDecode(url) : null;
                return png && png.length > 8 && png.length <= CARD_PNG_MAX ? png : null;
            }
            jpeg = cardDecode(url);
            if (jpeg.length <= CARD_MAX) {
                break;
            }
        }
        return jpeg && jpeg.length > 2 && jpeg.length <= CARD_JPEG_MAX ? jpeg : null;
    }

    function cardImage(item) {
        try {
            var cv = document.createElement('canvas');
            var ctx = cv.getContext && cv.getContext('2d');
            if (!ctx) {
                return Promise.resolve(null);
            }
            cv.width = 800;
            cv.height = 450;
            var family = '';
            try {
                family = getComputedStyle(document.body).fontFamily;
            } catch (e) {}
            var font = family ? family + ', sans-serif' : 'sans-serif';
            var fonts = document.fonts && document.fonts.load ? document.fonts.load('800 38px ' + font).catch(function () {}) : null;
            var logo = CARD_LOGO.indexOf('data:image/') === 0 ? cardLoad(CARD_LOGO, false, CARD_ART_MS) : null;
            var drawn = Promise.all([logo, cardFirst(cardArt(item), CARD_ART_MS), fonts]).then(function (r) {
                cardDraw(ctx, item, font, r[0], r[1]);
                try {
                    return cardBytes(cv);
                } catch (e) {
                    trace('share: card art taints the canvas, the plain tile instead');
                    cardDraw(ctx, item, font, r[0], null);
                    return cardBytes(cv);
                }
            }).catch(function () {
                return null;
            });
            // A font or logo load that never answers can't hold the post.
            return Promise.race([drawn, new Promise(function (resolve) {
                setTimeout(resolve, CARD_ART_MS + 4000, null);
            })]);
        } catch (e) {
            return Promise.resolve(null);
        }
    }

    // The words for a post() answer, '' for none. The post screen shows a post's outcome itself, so
    // posted, cancelled and a failure once it was asked to open get no words here.
    function shareWords(a) {
        if (a && (a.result === 'posted' || a.result === 'cancelled' || (a.result === 'failed' && a.reason === 'screen'))) {
            return '';
        }
        if (a && a.reason === 'gap') {
            var s = Math.max(1, Math.ceil((+a.retryMs || 0) / 1000));
            var m = Math.ceil(s / 60);
            return 'Miiverse needs a moment. Try again in ' + (s < 60 ? s + (s === 1 ? ' second.' : ' seconds.') : m + (m === 1 ? ' minute.' : ' minutes.'));
        }
        if (a && a.result === 'refused' && a.reason === 'community') {
            return 'This revival\'s homebrew community id is not known yet.';
        }
        if (a && a.result === 'refused' && a.reason === 'revival') {
            return 'No Miiverse revival found on this console.';
        }
        if (a && a.result === 'refused' && a.reason === 'busy') {
            return 'A Miiverse request is already pending.';
        }
        return 'Miiverse didn\'t open. Try again.';
    }

    function shareNote(words) {
        var el = document.getElementById('wiiu-share-note');
        if (!el) {
            el = document.createElement('div');
            el.id = 'wiiu-share-note';
            el.setAttribute('role', 'status');
            (document.body || document.documentElement).appendChild(el);
        }
        el.textContent = words;
        el.hidden = false;
        clearTimeout(el.__wiiuTimer);
        el.__wiiuTimer = setTimeout(function () {
            el.hidden = true;
        }, SHARE_NOTE_MS);
        trace('share: ' + words);
    }

    // The app's focus look through its own focus manager (patches/focus-hook.patch), native focus without it.
    function shareFocus(el, still) {
        var m = window.__litefinuFocus;
        if (m && typeof m.focusElement === 'function') {
            m.focusElement(el, still ? { skipScroll: true } : {});
        } else {
            el.focus();
        }
    }

    function nextFrame(fn) {
        if (window.requestAnimationFrame) {
            requestAnimationFrame(function () {
                setTimeout(fn, 0);
            });
        } else {
            setTimeout(fn, 0);
        }
    }

    // Puts the button in the page's row, or takes it out when the item or the bridge has none.
    function placeShare(page) {
        var row = page.$ ? page.$('#actions') : null;
        if (!row) {
            return;
        }
        var btn = row.querySelector('.wiiu-share-btn');
        var item = page._item;
        if (!shareApi() || !item || !SHARE_TYPES[item.Type]) {
            if (btn) {
                btn.parentNode.removeChild(btn);
            }
            return;
        }
        if (!btn) {
            btn = document.createElement('button');
            btn.className = 'btn btn-icon wiiu-share-btn';
            btn.setAttribute('tabindex', '0');
            btn.setAttribute('aria-label', 'Share to Miiverse');
            btn.setAttribute('data-tooltip', 'Share to Miiverse');
            btn.innerHTML = shareFigure('2.5 3 20 20', 'currentColor', [32, 32]);
            btn.addEventListener('click', function (e) {
                e.preventDefault();
                e.stopPropagation();
                askShare(btn);
            });
            row.insertBefore(btn, row.querySelector('.more-btn') || row.querySelector('.action-btn-tooltip-bar'));
        }
        btn.__wiiuPage = page;
    }

    function askShare(btn) {
        var c = shareApi();
        var page = btn.__wiiuPage;
        var item = page && page._item;
        if (!c || !item || share.box) {
            return;
        }
        if (share.posting) {
            shareNote(shareWords({ result: 'refused', reason: 'busy' }));
            return;
        }
        if (c.revival === '') {
            shareNote(shareWords({ result: 'refused', reason: 'revival' }));
            return;
        }
        var wait = share.gapFrom === c ? share.gapUntil - Date.now() : 0;
        if (wait > 0) {
            shareNote(shareWords({ result: 'refused', reason: 'gap', retryMs: wait }));
            return;
        }
        var text = shareText(item);
        if (!text) {
            return;
        }
        var box = document.createElement('div');
        box.id = 'wiiu-share';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.innerHTML =
            '<div class="wiiu-share-card"><div class="wiiu-share-band">' + shareFigure('3 4 19 17.8', '#fff', [54, 52]) +
            '<span>Miiverse</span></div><div class="wiiu-share-body"><p class="wiiu-share-ask">' + SHARE_ASK_WORDS +
            '</p><div class="wiiu-share-row"><button type="button" class="wiiu-share-cancel" tabindex="0">Cancel</button>' +
            '<button type="button" class="wiiu-share-yes" tabindex="0">Yes</button></div></div></div>';
        box.addEventListener('click', function (e) {
            e.stopPropagation();
            if (share.step !== 'ask') {
                return;
            }
            if (e.target.closest('.wiiu-share-cancel')) {
                endShare();
            } else if (e.target.closest('.wiiu-share-yes')) {
                startShare();
            }
        });
        share.box = box;
        share.step = 'ask';
        share.from = btn;
        share.api = c;
        share.text = text;
        share.item = item;
        (document.body || document.documentElement).appendChild(box);
        shareAt(1);
        trace('share: asked');
    }

    // Focuses Cancel (0) or Yes (1).
    function shareAt(at) {
        var el = share.box && share.box.querySelector(at ? '.wiiu-share-yes' : '.wiiu-share-cancel');
        if (el) {
            share.at = at;
            shareFocus(el, true);
        }
    }

    // Takes the box down and gives the focus back to the button, or to More when the row moved it there.
    function endShare() {
        var box = share.box;
        var from = share.from;
        clearTimeout(share.timer);
        share.box = null;
        share.step = '';
        share.from = null;
        if (box && box.parentNode) {
            box.parentNode.removeChild(box);
        }
        if (from && document.contains(from)) {
            var row = from.parentNode;
            var to = isShown(from) ? from : row && row.querySelector('.more-btn');
            if (to) {
                shareFocus(to);
            }
        }
    }

    // The status box, then the post a frame later, so the box is on screen before the library's work.
    function startShare() {
        var c = share.api;
        var text = share.text;
        var item = share.item;
        var box = share.box;
        share.step = 'wait';
        share.posting = true;
        share.sent = false;
        share.box.classList.add('wiiu-share-working');
        share.box.querySelector('.wiiu-share-body').innerHTML =
            '<div class="wiiu-share-wait"><span class="wiiu-share-spin"></span><span>' + SHARE_READY_WORDS + '</span></div>';
        share.timer = setTimeout(readyOff, SHARE_READY_MS);
        trace('share: posting');
        nextFrame(function () {
            cardImage(item).then(function (image) {
                // HOME or the time limit took the box down, so nothing posts.
                if (share.box !== box) {
                    share.posting = false;
                    trace('share: dropped before the post');
                    return DROPPED;
                }
                var body = { text: text };
                if (image) {
                    body.externalImage = image;
                    body.unproven = { externalImage: true };
                }
                trace('share: card ' + (image ? image.length + ' bytes' : 'none'));
                var answer;
                try {
                    answer = c.post(body);
                } catch (e) {
                    answer = Promise.reject(e);
                }
                share.sent = true;
                if ('pending' in c && !c.pending) {
                    readyOff();
                }
                return answer;
            }).then(function (a) {
                if (a !== DROPPED) {
                    shareAnswered(c, a);
                }
            }, function () {
                shareAnswered(c, null);
            });
        });
    }

    function readyOff() {
        share.sent = false;
        if (share.step === 'wait') {
            endShare();
        }
    }

    function shareAnswered(c, a) {
        share.posting = false;
        readyOff();
        if (a && a.reason === 'gap') {
            share.gapFrom = c;
            share.gapUntil = Date.now() + (+a.retryMs || 0);
        }
        trace('share: answer ' + (a ? a.result + (a.reason ? ' ' + a.reason : '') : 'none'));
        var words = shareWords(a);
        if (words) {
            shareNote(words);
        }
    }

    // Every key while the box is up, and the release of each key it took.
    function shareKey(e) {
        var code = e.keyCode;
        var down = e.type === 'keydown';
        var held = shareKeysDown[code];
        if (down) {
            shareKeysDown[code] = true;
        } else {
            delete shareKeysDown[code];
        }
        if (!share.box) {
            if (!down && share.eat[code]) {
                delete share.eat[code];
                e.stopImmediatePropagation();
                e.preventDefault();
            }
            return;
        }
        e.stopImmediatePropagation();
        e.preventDefault();
        if (!down) {
            delete share.eat[code];
            return;
        }
        share.eat[code] = true;
        if (share.step !== 'ask') {
            return;
        }
        if (code === 37 || code === 39) {
            shareAt(code === 39 ? 1 : 0);
        } else if (code === 13) {
            // A held key's repeats, or the press that opened the box, don't answer it.
            if (!held && !e.repeat) {
                if (share.at) {
                    startShare();
                } else {
                    endShare();
                }
            }
        } else if (isBack(e) || code === 8) {
            endShare();
        }
    }

    // DetailsPage's row, through the method that adds the Favorite button.
    function patchShare(proto) {
        var setup = proto._setupFavoriteButton;
        proto._setupFavoriteButton = function () {
            try {
                placeShare(this);
            } catch (e) {
                note('share: ' + (e && e.message));
            }
            return setup.apply(this, arguments);
        };
    }

    function installShare() {
        // The text a share button would post, for the tests.
        state.shareTextFor = function (btn) {
            var page = btn && btn.__wiiuPage;
            return page && page._item ? shareText(page._item) : null;
        };
        // The card a share button would post, or one for item, as bytes, for the tests.
        state.shareCardFor = function (btn, item) {
            var page = btn && btn.__wiiuPage;
            item = item || (page && page._item);
            return item ? cardImage(item) : Promise.resolve(null);
        };
        window.addEventListener('keydown', shareKey, true);
        window.addEventListener('keyup', shareKey, true);
        window.addEventListener('wiiucommunitypending', function (e) {
            if (share.sent && e.detail && e.detail.pending === false) {
                readyOff();
            }
        });
        document.addEventListener('visibilitychange', function () {
            if (document.hidden && share.step === 'wait') {
                readyOff();
            }
        });
    }

    /*
     * The server screen puts the focus on #server-url by itself when it opens: its section is
     * activated with no origin element, which focuses the first control, and a timer in
     * LoginPage.js calls focusElement() on the field. That draws the focus before anyone touched
     * anything, and a first D-pad down lands on Connect. The activation is undone by clearing the
     * focus after it. Outside a key press, focusElement() and focus() skip the field while it is
     * read-only. The click handler clears readOnly before it calls focus(), so a tap or Enter still
     * focuses the field, and the first D-pad move picks a control through the app's own focus walk.
     */
    function holdServerFocus() {
        var native = HTMLInputElement.prototype.focus;
        HTMLInputElement.prototype.focus = function () {
            if (this.id === 'server-url' && this.readOnly) {
                return;
            }
            return native.apply(this, arguments);
        };
        // window.__litefinuFocus is set by the app after this script runs (patches/focus-hook.patch).
        var manager;
        Object.defineProperty(window, '__litefinuFocus', {
            configurable: true,
            get: function () {
                return manager;
            },
            set: function (m) {
                manager = m;
                var handleKey = m._handleKey;
                var inKey = false;
                m._handleKey = function () {
                    inKey = true;
                    try {
                        return handleKey.apply(this, arguments);
                    } finally {
                        inKey = false;
                    }
                };
                var focusElement = m.focusElement;
                m.focusElement = function (element) {
                    if (!inKey && element && element.id === 'server-url' && element.readOnly) {
                        return;
                    }
                    return focusElement.apply(this, arguments);
                };
                var set = m.setActiveSection;
                m.setActiveSection = function (name, restore, from) {
                    var out = set.apply(this, arguments);
                    if (name === 'login-server' && !from) {
                        this.clearFocus();
                    }
                    return out;
                };
            }
        });
    }

    guarded('markLayout', markLayout);
    guarded('seedSettings', seedSettings);
    if (cfg.emulate) {
        guarded('emulateEngine', emulateEngine);
    }
    guarded('forceWebPlatform', forceWebPlatform);
    guarded('installKeyShim', installKeyShim);
    guarded('installRequestRewrite', installRequestRewrite);
    guarded('installPageGuards', installPageGuards);
    guarded('installStorageRetry', installStorageRetry);
    state.patchLocale = patchLocale;
    guarded('holdServerFocus', holdServerFocus);
    guarded('installFocusInk', installFocusInk);
    guarded('installNearby', installNearby);
    guarded('installWake', installWake);
    guarded('keepTabsInView', keepTabsInView);
    guarded('keepFocusInView', keepFocusInView);
    guarded('reportFit', reportFit);
    guarded('pinPlaybackRate', pinPlaybackRate);
    guarded('dropSpeedRow', dropSpeedRow);
    guarded('installHlsChoice', installHlsChoice);
    guarded('installTrailer', installTrailer);
    guarded('installSounds', installSounds);
    guarded('installLive', installLive);
    guarded('installShare', installShare);
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            guarded('hideUnsupported', hideUnsupported);
            guarded('fitDetails', fitDetails);
            guarded('brandTitle', brandTitle);
        });
    } else {
        guarded('hideUnsupported', hideUnsupported);
        guarded('fitDetails', fitDetails);
        guarded('brandTitle', brandTitle);
    }
})();

// The pressed state for touch buttons. While a finger is down on an element that matches the selector,
// the element has the class "pressed"; a release, a finger that leaves it or a touch that turns into a
// scroll takes it off and puts "press-out" on for the way back. The engine sends the GamePad's touch as
// mouse events, so touch events and mouse events both feed it. Only the one element's classes change.
(function (root) {
    "use strict";
    var OUT_MS = 140, SLOP = 10;
    // install(selector, gate, host): gate() says whether presses count right now (a layout check), and host(el)
    // may name the element that shows the press when it isn't the matched one (a row around its button). Both may be omitted.
    function install(selector, gate, host, doc) {
        doc = doc || root.document;
        var cur = null, startX = 0, startY = 0, lastTouchAt = -1e9;
        function now() { return +new Date(); }
        function match(el) {
            for (; el && el.nodeType === 1; el = el.parentNode)
                if ((el.matches || el.webkitMatchesSelector).call(el, selector))
                    return el;
            return null;
        }
        function off(el) {
            el.classList.remove("pressed");
            el.classList.add("press-out");
            setTimeout(function () { el.classList.remove("press-out"); }, OUT_MS);
        }
        function release() {
            if (cur) {
                off(cur);
                cur = null;
            }
        }
        function press(el) {
            if (el === cur)
                return;
            release();
            if (!el)
                return;
            el.classList.remove("press-out");
            el.classList.add("pressed");
            cur = el;
        }
        function down(target, x, y) {
            if (gate && !gate())
                return;
            startX = x;
            startY = y;
            var el = match(target);
            press(el && host ? host(el) : el);
        }
        function within(el) {
            return !!el && (host ? host(el) : el) === cur;
        }
        function moved(x, y, fallback) {
            if (!cur)
                return;
            var at = doc.elementFromPoint ? doc.elementFromPoint(x, y) : fallback;
            // A drag past the slop is a scroll, not a press.
            if (Math.abs(x - startX) > SLOP || Math.abs(y - startY) > SLOP || !at || !within(match(at)))
                release();
        }
        doc.addEventListener("touchstart", function (e) {
            lastTouchAt = now();
            if (e.touches && e.touches.length > 1)
                release();
            else if (e.touches && e.touches[0])
                down(e.target, e.touches[0].clientX, e.touches[0].clientY);
        }, true);
        doc.addEventListener("touchmove", function (e) {
            var t = e.touches && e.touches[0];
            if (t)
                moved(t.clientX, t.clientY, e.target);
        }, true);
        doc.addEventListener("touchend", release, true);
        doc.addEventListener("touchcancel", release, true);
        doc.addEventListener("mousedown", function (e) {
            if (e.button === 0 && now() - lastTouchAt > 600)
                down(e.target, e.clientX, e.clientY);
        }, true);
        doc.addEventListener("mousemove", function (e) {
            if (!cur)
                return;
            // A move with no button down means the up never came.
            if (e.buttons === 0)
                release();
            else
                moved(e.clientX, e.clientY, e.target);
        }, true);
        doc.addEventListener("mouseup", release, true);
        doc.addEventListener("mouseout", function (e) { if (!e.relatedTarget) release(); }, true);
        doc.addEventListener("wheel", release, true);
        doc.addEventListener("scroll", release, true);
        root.addEventListener("blur", release);
    }
    root.Pressed = { install: install };
})(window);
// A finger down on a button, tab, card or row dims and shrinks it. The page is the same one on the TV and the
// GamePad, and both send mouse events, so a click with the pointer shows it too.
window.Pressed.install('.focusable:not(input):not(textarea):not(select):not(.osd-slider):not(.osd-offset-slider):not(.media-info-focusable), .sidebar-item');
