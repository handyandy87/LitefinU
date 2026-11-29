# What the overrides rely on in Litefin

Everything here is checked against Litefin at the commit `fetch.sh` pins, b281d88. Paths are in
Litefin's source tree and line numbers are at that commit. When the pin moves, go down every row
and check it still holds.

## How the overrides get in

Litefin's `index.html` has no hook that loads a script of ours. The engine runs nothing before a
page's own scripts either, so the app reads `index.html` from its content and gives it to
`View::loadHTML` at the page's own address, with this in front of the first thing in `<head>`:

    <style id="wiiu-layout">wiiu-layout.css</style>
    <script>window.WIIU_OVERRIDES={"uiScale":1.000};</script>
    <script>wiiu-overrides.js</script>

Litefin's file on disk is not touched. `serve.py` does the same to a copy served from a computer.

Litefin's hard reloads go to `index.html` itself (`pages/SettingsPage.js:11303, 12184`,
`pages/ProfilesPage.js:352`, `pages/PlayerPage.js:4680`), and so does the error page's Try again.
The app takes a main-frame load it didn't start as one of those and loads the start page again the
same way (`src/OwnLoads.h`).

Needs from `index.html`: a `<head>` tag, and Litefin's first script (`js/logger.js`, line 1 of its
script tags) after it. `localStorage` is copied into memory when `StorageService` loads, and the
user agent is read when `PlatformInfo` loads, so the overrides have to run before them.

## wiiu-overrides.js

| What it relies on | Where | Used by |
|---|---|---|
| localStorage copied into memory at import | `utils/StorageService.js:77` | seedSettings |
| with settings per user, a user's settings are one JSON object under `litefin:user_settings_<id>` | `utils/StorageService.js:169` | seedSettings writes the forced keys into each |
| `player:` key prefix, `get` reads it | `utils/PlayerSettings.js:717, 735` | seedSettings |
| defaults: bitrate 134, assRenderer 206, pgsPlaybackMode 307, background service 467 | `utils/PlayerSettings.js` | seedSettings |
| player backend `html5` | `player/core/JellyfinPlayer.js:630, 661` | seedSettings |
| background service gate | `api/ApiClient.js:3130` | seedSettings |
| Wake-on-LAN on scan, `pref:enableWolOnServerScan` | `api/ApiClient.js:3234` | seedSettings |
| PGS burn mode | `api/profiles/BaseProfile.js:63` | seedSettings |
| color key action setting | `core/RemoteButtonManager.js:68` | seedSettings |
| user agent checks (Chrome 51, Tizen and webOS 75 and 109), tizen globals 102, tier 142 | `utils/PlatformInfo.js` | forceWebPlatform |
| `getActiveProfileModule` picks `WebProfile` | `api/DeviceProfile.js:21` | installRequestRewrite |
| transcoding rows: fMP4 HLS first, then TS, which go first with native HLS on | `api/profiles/WebProfile.js:480, 497` | installRequestRewrite |
| profile built from probes: direct play 335-377, transcode 475, level 51 at 539, codec profiles 586, return 681, bitrate 211 and 274 | `api/profiles/WebProfile.js` | installRequestRewrite |
| subtitle list | `api/profiles/BaseProfile.js:18` | installRequestRewrite |
| profile sent in PlaybackInfo | `api/ApiClient.js:2064` | installRequestRewrite |
| profile sent in capabilities | `api/AuthManager.js:384, 626, 738, 849, 1188` | installRequestRewrite |
| fetch call sites, JSON body, Authorization header | `api/ApiClient.js:407, 433, 456, 473` | installRequestRewrite |
| the API abort timer remains active until fetch resolves; JSON and text bodies are consumed afterward | `api/ApiClient.js:448, 478, 511` | guardedRequest reads the body once before returning a response over the same bytes |
| `window.router` is assigned before routes are registered, and registration receives page constructors | `core/Router.js:68, 411`, `core/App.js:904` | installPageGuards patches prototypes before pages mount |
| Quick Connect uses fetch for initiation, polling and token exchange; cancellation clears the interval; the authorized secret is captured before cancellation | `pages/LoginPage.js:1856-1975`, `api/ApiClient.js:773-815` | patchLogin invalidates receivers and requests; guardedRequest rejects overlapping polls and restores login after exchange failure; after a good exchange Back leaves the sign-in to finish (`api/AuthManager.js:723-748`, `pages/LoginPage.js:1922`) |
| search methods use the receiver's query/provider, results, render methods and `$`; the page has loading and focus-section methods | `pages/SearchPage.js:350-551`, `pages/Page.js:176-228` | patchSearch isolates each request, searches again once the text changes and exposes Retry for failed queries |
| `_initPlayer` assigns `_player`; backend and subtitle-manager replacements assign instance members | `pages/PlayerPage.js:985`, `player/core/JellyfinPlayer.js:627, 1678` | patchPlayer observes assignments before playback starts |
| bitmap subtitle switches use `_currentPlayOptions`, audio/subtitle indexes, position ticks and restart events | `player/core/JellyfinPlayer.js:2454-2577` | patchPlayer restarts bitmap enable/disable independently of the general burn-in setting |
| playback catches errors from `_getPlaybackInfo` and backend `play`; restart flags suppress the catch | `player/core/JellyfinPlayer.js:1523, 2046, 3596` | patchPlayer clears flags for current failures and once the current PlaybackInfo is in, and preserves marked cancellations |
| `_endNativeLoad` runs on replacement and stop; destruction calls stop; native fallback uses `_fallBackToHlsJs` | `patches/native-hls.patch`, `player/core/HtmlVideoPlayer.js:1812` | patchNative owns the load generation, abort signal, startup deadline, listeners and resume timers |
| subtitle text fetches run inside `_fetchAndParseCues`; reselection clears the track and fetches again; the OSD notification accepts text | `player/core/SubtitleManager.js:232, 1301`, `player/osd/SyncPlayNotification.js:75` | patchPlayer reports current subtitle failures, a 200 web page and text that parses to no cues (`player/core/SubtitleParser.js:35`), with reselection instructions |
| device name | `tizen/TizenAdapter.js:462` | installRequestRewrite |
| keydown handler on `e.keyCode`, and the codes | `tizen/TizenAdapter.js:198, 200, 22-63` | installKeyShim |
| other keydown and keyup capture listeners | `pages/PlayerPage.js:942`, `player/osd/OSDController.js:1997` | installKeyShim |
| server scan only on the refresh button | `pages/LoginPage.js:570`, `api/ApiClient.js:3216, 3219` | hideUnsupported |
| a `window.webOS.service` makes `discoverServers` ask `luna://org.litefin.app.service` for `discover` and take `{results: {id: {Id, Name, Address}}}` from `onSuccess`, 3 s after the first reply, then `cancel()` | `api/ApiClient.js:3007-3050, 3256-3270`, `LoginPage.js:1544-1560` | installNearby |
| `hasBackgroundDiscoveryService` is true with a `window.webOS.service`, so the screen scans when it opens | `api/ApiClient.js:3187-3192`, `LoginPage.js:1490` | installNearby |
| each scan empties `_discoveredServers` and the list, then refills it | `LoginPage.js:1517-1530` | installNearby |
| `#server-list`, `#saved-server-list`, `#discovery-status`, `#refresh-discovery`, the `.login-section` that holds them; `ScanningNetwork` and `NoServersFound` | `LoginPage.js:130-145`, `locales/en-us.json` | installNearby |
| the wake-up request at start with `subscribe: false` | `index.js:101` | installNearby |
| `setActiveSection(name)` with no origin element focuses the section's first control; `#server-url` is also focused by timers on opening the screen, in `_goToServerSelection` and in the back handler; the click handler sets `readOnly = false` then `focus()`; `clearFocus()` | `ui/FocusManager.js:452, 488, 1074`, `pages/LoginPage.js:549, 647-650, 795, 914, 932, 1407` | holdServerFocus |
| `#server-url`, `.connect-btn`, `.server-input-container`, `#server-error` and `.discovered-header` get a Wake server button and a status line; the first call with `Authorization` to a server reads `/System/WakeOnLanInfo` | `LoginPage.js:130-145`, `api/ApiClient.js` | installWake |
| trailer button | `pages/DetailsPage.js:216, 541` | hideUnsupported |
| speed row, menu navigation over `.track-option`; dropped only while the rate is pinned | `player/osd/SettingsMenu.js:79, 129, 161, 203` | dropSpeedRow |
| rate write and read-back, pinned to 1 without the engine's video, when `has("playbackRate")` is false (an older bridge without the name counts on `has("video")`), or after a rate that has no effect; steps, setPlaybackRate (absent while pinned, so SpeedToSync seeks) and the rate that plays, with a SyncPlay nudge not counted as the chosen speed, are in patches/playback-speed.patch | `player/core/HtmlVideoPlayer.js:1009`, `player/osd/PlaybackSpeedMenu.js:20`, `core/syncplay/SyncPlayPlaybackCore.js:275` | pinPlaybackRate |
| hls.js config and `isSupported` | `player/core/HtmlVideoPlayer.js:256, 371-379` | seedSettings |
| Wake-on-LAN startup, timeout, extended wait | `api/AuthManager.js:286, 311, 442, 453`, `api/ApiClient.js:549, 560` | seedSettings |
| update check preference | `utils/VersionChecker.js:92` | seedSettings |
| exit confirmation preference, exit request | `core/App.js:600-618` | seedSettings |
| locale files read by XHR, `responseText` parsed | `utils/i18n.js:34-60, 119` | installLocalePatch |
| string keys: `WiiUSounds`, `WiiUSoundsDescription`, `LitefinTagline`, `AppDescription`, `DefaultTizenSans`, `LabelRemote*`, `Remote*ActionDescription`, `HeaderRemoteButtons`, `OsdColorButtonsReveal*`, `ControlsTabDescription`, `EnablePlayerCursor*` | `locales/en-us.json` | installLocalePatch |
| settings rows found by their control ids (list in ROW_CONTROLS) and `.setting-item`, section titles by `data-i18n` | `pages/SettingsPage.js` (rows at 1401-1470, 3893-4057, 4384-4440, 4553-4638, 5555-5660, 5880-5905) | hideUnsupported |
| color action options carried as `data-options` JSON, `sendWol` entry | `pages/SettingsPage.js:5498-5540`, `_renderDropdown` 8760 | hideUnsupported |
| `.exit-btn` and `.offline-footer` on the offline page, hidden in every configuration | `pages/OfflinePage.js:56-58, 147` | hideUnsupported |
| `.seerr-trailer-btn` (hidden only without the trailer resolver) | `pages/SeerrDetailsPage.js:93, 685` | hideUnsupported |
| the live item is `TvChannel` with `getDurationTicks()` 0 and the element's duration Infinity; the OSD's `.osd-controls-right`, `.osd-btn` and `.osd-slider-row`; the seekbar is only focusable when `#osdPositionSlider` has a parent; OK on a control acts only through its `data-action` | `player/core/JellyfinPlayer.js:3435`, `player/core/HtmlVideoPlayer.js:224`, `player/osd/OSDController.js:2400, 2790` | installLive |
| `Users/<id>/Views` answers, game libraries dropped | `components/Sidebar.js:1016, 1076`, `pages/HomePage.js:988` | installRequestRewrite |
| `li.server-item.empty` written by the server list | `pages/LoginPage.js:1686, 1769` | installNearby |
| the probe: `GET /System/Info/Public` through `fetch`, the same call the app makes on connect; its answer is public info with a string `Id` and `Version` and a `StartupWizardCompleted` boolean; the screen shows a failed probe in `#server-error` | `api/ApiClient.js:729`, `api/AuthManager.js:433, 468`, `pages/LoginPage.js:1037` | watchProbe |
| the app marks focus with a `.focused` class (and `:focus` on native fields), and its theme sets `--jf-accent`, `--jf-accent-rgb`, `--jf-accent-dark-rgb` and `--jf-background` on `:root`; the focus look reads those | `ui/FocusManager.js:1001, 1009`, `ui/LayoutManager.js:575-610` | installFocusInk |
| B on Home emits the exit request | `pages/HomePage.js:3237` | hideUnsupported |
| storage writes and removals go through `Storage.prototype.setItem` and `removeItem`; `StorageService.flush` clears its pending sets after a failed call | `utils/StorageService.js:451-497` | installStorageRetry keeps refused entries, retries them until they go through and after any good write, and shows `#wiiu-unsaved` while they wait |
| the SyncPlay group overlay exists while its menu is open | `core/syncplay/SyncPlayGroupMenu.js:186` | homeIsOnTop lets Back reach the menu |
| root login Back passes through `_goBack`, with add-user navigation controlled separately | `pages/LoginPage.js:1360-1407` | patchLogin consumes root Back |
| the profile includes MKV before the remux preference removes it; forced modes rebuild their own lists | `api/profiles/WebProfile.js:345`, `player/core/JellyfinPlayer.js:3746-3775` | patchDirectPlay adds MKV only when it remains in the incoming list |
| the app's focus is a `.focused` class; the library header and `#library-scroll-container` | `pages/LibraryPage.js:129-131` | keepTabsInView |
| focus moves drop a move within 125 ms of the last (`KEY_DEBOUNCE_MS`); keys reach the app from `document` keydown; `.login-section` is a centered column flex; channel and rewind keys only matter on `/player` | `ui/FocusManager.js:40, 311`, `tizen/TizenAdapter.js:198`, `pages/LoginPage.js:293`, `pages/PlayerPage.js:781-888` | keepFocusInView, wiiu-layout.css |
| `.login-logo-container` holds the mark picture and the `h1.login-logo` name, in both sign-in modes | `pages/LoginPage.js:110, 283` | brandIn |
| a light theme's `--jf-background` | `themes/classic-light.css:9` | the focus ink pass marks `html.wiiu-light-page`, which gives the lockup a dark backing |
| `.sidebar-logo-svg` is Litefin's fin, `.sidebar-logo-img` the mark picture, `.logo-text` the name | `utils/Icons.js:23`, `components/Sidebar.js:61` | brandIn |
| the keys `AboutLitefin`, `AppIsUpToDate`, `ConfirmAppExitMessage`, `ExitGame`, `LabelLogoSettings`, `SidebarLogoColor*`, `SidebarLogoSettingsDescription`, `WakeOnLanStartupDescription` say Litefin for the app | `locales/*.json` | patchLocale |
| `<title>` and `Page.js` set the title to `<page> - Litefin` | `index.html`, `utils/Page.js:89` | brandTitle |
| the details row hides a button with inline `display: none` or `.hidden`, and the focus manager skips those; the section is registered once and its cache is cleared when the row changes | `core/FocusManager.js`, `pages/DetailsPage.js` | fitDetails |
| the More menu is built from an `options` list and chosen by `id` in one click chain (`wiiu-more-N` ids come from `patches/details-more.patch`) | `pages/DetailsPage.js` | fitDetails |
| `_setupFavoriteButton` runs on each load and refresh of an item (`this._item`, the row is `this.$('#actions')`) and clears the `details-actions` focus cache once it has mounted the Favorite button | `pages/DetailsPage.js:749, 880, 3108, 6392, 6434` | patchShare puts the Share to Miiverse button in the row before it runs |
| `focusElement(el)` on the manager `patches/focus-hook.patch` hands out sets the `.focused` look on any element, in a section or not; keys reach the app from `document` keydown | `ui/FocusManager.js:932`, `tizen/TizenAdapter.js:198` | the share dialog's focus, and its keys from a capture listener on `window` |
| `.sidebar:not(.expanded):not(:hover) .item-text` is `display: none !important` | `styles/sidebar.css:730` | the Library flyout's labels |
| the Library flyout is `#sidebar-sub-libraries`, opened by `_toggleFloatingLibraries`, which sets `top` from its parent's rect | `components/Sidebar.js` | placeFlyout |

If Litefin changes the shape of the device profile, `patchProfile` is the one place to fix.

## patches/native-hls.patch

`fetch.sh` applies it to Litefin's source with the other patches, so it has to apply cleanly at the
pin. It asks `installHlsChoice` in the overrides which player takes each HLS stream.

| What it relies on | Where | Used for |
|---|---|---|
| `play` picks `_playWithHlsJs` or `_playNative` from `_shouldUseHlsJs` | `player/core/HtmlVideoPlayer.js:235-239, 251` | the choice |
| `_checkNativeHlsSupport` asks `canPlayType` for both HLS types | `player/core/HtmlVideoPlayer.js:355` | the engine says it plays HLS |
| `_playNative` sets `video.src` to the master, seeks to the resume point at `canplay`, rejects on `error` | `player/core/HtmlVideoPlayer.js:564, 603, 714, 732` | native HLS and its resume |
| `hls.js` `startPosition` from `playerStartPositionTicks` | `player/core/HtmlVideoPlayer.js:372` | the fallback starts where native got to |
| backend `setAudioStreamIndex` fires `audiotrackswitchfailed` with no `audioTracks` | `player/core/HtmlVideoPlayer.js:1313, 1346` | no restart for the track the server already chose |
| `_onError` forwards the element's errors | `player/core/HtmlVideoPlayer.js:1595` | errors that go to hls.js instead |
| an audio change in Transcode, DirectStream or Remux restarts at the current position with the new `AudioStreamIndex` | `player/core/JellyfinPlayer.js:2337-2396` | track changes on native HLS |
| text subtitles fetched and drawn by SubtitleManager, burned-in ones by a restart | `player/core/SubtitleManager.js:740`, `player/core/JellyfinPlayer.js:2577` | subtitles on native HLS |

## wiiu-layout.css

Every rule is under `html.wiiu`, a class the script puts on the root element, so it outranks
Litefin's own rules.

| What it relies on | Where | Used for |
|---|---|---|
| `#sidebar-container` fixed, `left`, `width: var(--sidebar-width-collapsed, 100px)` | `styles/layout.css:305` | sidebar sits in from the edge |
| `#page-container` absolute, `left: var(--sidebar-width-collapsed, 100px)`, flex column | `styles/layout.css:323` | the safe area |
| `#page-container .page` is 100% wide and high | `styles/layout.css:337` | pages follow the container, not `100vh` |
| `body.no-sidebar #page-container { left: 0 }` | `styles/layout.css:351` | sign-in and server screens |
| `body.player-active #page-container` | `styles/base.css:846` | the player stays full-bleed |
| `html.player-active`, `body.no-sidebar` classes | set by the app's page code | player and sign-in screens |
| `.global-clock` fixed top right | `styles/layout.css:161` | hidden |
| `.login-header` (30vw, 80px padding) under `html[data-layout-login="modern"]` | `styles/modern/core.css:31` | brand column |
| `.login-section` (flex 1, 40px 80px padding) under the same attribute | `styles/modern/core.css:81` | form column |
| `.login-actions .btn` (min-width 250px, margin 0 12px, height 70px) | `styles/login.css:161` | three buttons in a row |
| `.osd-header` and `.osd-bottom` padding in em | `styles/player-osd.css:156, 334` | player bars in the safe area |
| `.details-title` (3.5rem, max-width 60%) and `.details-original-title` | `styles/details.css:498, 508` | long titles |
| `.details-actions` buttons (`.play-btn`, `.resume-btn`, `.btn-icon` with `.reset-btn`, `.shuffle-btn`, `.prev-episode-btn`, `.next-episode-btn`, `.audio-btn`, `.subtitle-btn`, `.watched-btn`, `.favorite-btn`, `.more-btn`) and the `.action-btn-tooltip-bar` under the focused one | `pages/DetailsPage.js:193-238`, `styles/details.css:732, 838, 880` | one row, sized by `--wiiu-btn` and `--wiiu-gap` |
| `.details-main-split` side padding | `styles/details.css` | the row's width |
| `.hero-poster` (420px wide, padding-bottom 630px), `.landscape` (236px), `.square` (420px) | `styles/details.css:251, 266, 270` | the poster fits the first screen |
| `.count-indicator`, `.content-subtitle`, `.setting-description`, `.search-empty p`, `.server-item.empty`, `.card-subtitle` | `pages/LibraryPage.js`, `pages/SettingsPage.js`, `pages/SearchPage.js`, `styles/home.css:317`, `styles/library.css:553` | the 16.5 px text floor |
| `.tab-btn`, `.control-btn`, `.settings-menu-btn`, `.btn-icon`, `.osd-btn`, `.alpha-btn`, `.setting-action-btn`, `.playback-info-close` | `styles/library.css:80, 174, 1131`, `styles/settings.css:52`, `styles/player-osd.css:417, 1414` | the 66 px control floor |
| `.card-title` nowrap and the focused card's `marquee-active` span animation | `styles/components.css:1899-1930`, `styles/home.css:302`, `styles/library.css:547` | two-line titles |
| `.row-items` (overflow hidden, holds `.row-items-track`) | `components/VirtualCardRow.js` | room for the focused card |
| `data-layout="classic"` on `<html>` in `index.html`, and `data-layout-login="modern"` from Litefin's layout settings | `index.html`, `styles/modern/core.css` | only these layouts are checked |

Layout settings in Litefin's own settings that change `data-layout` or the other layout
attributes are not checked.

## test/

`sh test/run.sh` loads the built page with the overrides against `test/mock-jellyfin.mjs` in a headless
WebKit and checks every row above that it can by computed style. It needs Playwright's WebKit; the
header of `run.sh` says how to get it. When the pin moves, a row of the settings list that has gone
makes it fail with "missing", which is the cue to go down this file. `run.sh` runs the override
test as three processes (`SHARDS=3 SHARD=0..2`, each its own servers and browser) and the playback
test beside them; `OVERRIDE_SHARDS=1 sh test/run.sh` runs them one after the other in the terminal.
`OVERRIDE_LANES=N` runs the browser processes in N lanes, at most N at a time, for a machine with few cores (the CI runner
uses 2); the default, `all`, starts them all at once.
A new section of `overrides.test.mjs` goes inside `if (mine('name'))` and takes a place in `plan3`.

`test/playback.test.mjs`, which `run.sh` runs beside it, plays the mock's HLS item with a stand-in
for the engine's native HLS in place of the `<video>` element, and checks the rows of
native-hls.patch: native HLS takes the master, the resume seek, an audio change, and hls.js after a
native load fails, after native fails while playing, with the switch off and with no HLS in
`canPlayType`. It reaches the player through `window.router.getCurrentPage()._player`
(`core/Router.js:206, 411`, `pages/PlayerPage.js:985`) and hls.js through its `_backend._hlsPlayer`.

`test/share.test.mjs` puts a stand-in for the engine's `window.wiiu.community` (`fakeCommunity` in
`native-stand-in.mjs`) in front of the page and checks the Share to Miiverse button and its dialog:
the D-pad, touch and B, the status box and each way it ends, the words for each answer, the post's
text, the GamePad's picture and another theme. The stand-in keeps each post's picture as a data:
URL in `__community.images`. The card checks draw it for a movie, a show and an episode through
`__wiiuOverrides.shareCardFor` and read its pixels: the label's purple, nothing in the band but the
logo, the art across the card. A show asks the server for its own poster and an episode for the
series poster, and for nothing else; with no poster they give the plain tile. They check a long title wraps to two lines inside the text column,
that failed art, art without CORS headers (the mock's `setImageCors(false)`) and a tainted canvas
give the plain tile, and that a card that throws still leaves the post with its text.

`assessment-unit.test.mjs` runs the override hooks on Node with controlled media events, timers,
storage rejection and request ordering. It runs before the browser tests and needs no dist.
`recovery.test.mjs` checks Quick Connect cancellation and retry, reversed search responses,
search Retry and the Close hit area against the built page. Playback tests also withhold
manifest responses and resume seek events, switch bitmap subtitles, fail subtitle downloads
and reject replacement PlaybackInfo. The mock's `setFaults` controls delays, HTTP errors and
stalled bodies. `fakeStorage` enables write/removal rejection after page startup, which the storage retry check uses.
