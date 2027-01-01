# What the overrides rely on in Litefin

These paths start at `src/` in Litefin v2.13.0, commit `7b02141`. Line numbers refer to the
unpatched source. Check every row when the pin moves.

## How the overrides get in

Litefin's `index.html` has no hook that loads a script of ours. The engine runs nothing before a
page's own scripts either, so the app reads `index.html` from its content and gives it to
`View::loadHTML` at the page's own address, with this in front of the first thing in `<head>`:

    <style id="wiiu-layout">wiiu-layout.css</style>
    <script>window.WIIU_OVERRIDES={"uiScale":1.000};</script>
    <script>wiiu-overrides.js</script>

Litefin's file on disk is not touched. `serve.py` does the same to a copy served from a computer.

The app repeats this for a main-frame load it did not start (`src/OwnLoads.h` in the port).
This covers Try again and reloads from `pages/settings/SettingsPage.js:1354`,
`pages/settings/controllers/SettingsResetController.js:36-69`, `pages/settings/tabs/BackupTab.js:276`,
`pages/ProfilesPage.js:372-380` and `pages/PlayerPage.js:6043`.

Injection comes before the first inline script in `index.html:4-5` and `js/logger.js` at 121.
It has to precede platform detection and the storage snapshot.

## wiiu-overrides.js

| Source | Contract and use |
|---|---|
| `core/App.js:1103`, `utils/StorageService.js:75-96,143,201-204` | seedSettings writes before init copies localStorage. Each saved user has one JSON object under `litefin:user_settings_<id>`. |
| `utils/StorageService.js:480-535` | flush clears pending writes and removals after errors. installStorageRetry saves refused changes at the Storage prototype and shows the unsaved notice until they succeed. |
| `utils/PlayerSettings.js:221,298,430,596,614-615,661,714,988-1007` | get reads the player: prefix for bitrate, ASS renderer, PGS mode, HLS container and buffers, background service and queue length. |
| `utils/PlatformInfo.js:78-137,183-218,261-350`, `core/App.js:1126-1140` | Safari with the Wii U suffix has no Chrome version or TV or desktop bridge. It gets web, modern, version fallback 999 and WebAdapter. forceWebPlatform guards against other user agents. |
| `ui/LayoutManager.js:394,1909,2060-2084` | An explicit display scale of 1 leaves the 1280 by 720 view at full size. The port applies uiScale to the page. |
| `core/Router.js:86-118`, `pages/HomePage.js:465` | disableKeepAlive wins over the content-visibility test. Release pages on navigation. |
| `ui/LayoutManager.js:366,441,486,2425`, `styles/home.css:282`, `styles/library.css:631`, `styles/base.css:1996` | Only TVs request card layers. Low VRAM mode also resets will-change. |
| `core/App.js:1235-1248`, `ui/CompositorKeepAwake.js:62` | Keep CSS pruning on for the modern tier. Disable the TV compositor animation. |
| `ui/LayoutManager.js:576`, `ui/HeroCarousel.js:192-195,2023` | Keep the carousel available. Low VRAM mode blocks baked slides even in the default immersive performance style without zoom. |
| `pages/LibraryPage.js:1091,4974-4990,6463` | Open at the top. Disable full-page poster retention, loading all posters and prefetch. |
| `core/PlayQueue.js:760-843,888-966`, `pages/DetailsPage.js:1181,7306-7410`, `api/ApiClient.js:2287` | Fetch details for ten episodes on either side. The queue can expand. adjacent.patch reads a cached season or requests basic fields for the two navigation buttons without filling the season cache. |
| `player/core/JellyfinPlayer.js:502,591`, `api/ApiClient.js:4258,4373,4519` | Select html5 and disable the localhost background service. |
| `utils/VersionChecker.js:19,96`, `core/App.js:1531,2061-2071`, `web/WebAdapter.js:540-548` | Disable the startup GitHub check. The exit preference controls confirmation. exit.patch calls the bridge after flush. |
| `core/RemoteButtonManager.js:69`, `web/WebAdapter.js:37-62,175-179,352-439` | The window shim translates key codes before document keydown. gamepad.patch adds remote actions including the four colors. Seed red and green actions. |
| `pages/PlayerPage.js:947-950,1174-1206`, `player/osd/OSDController.js:2592` | Player and OSD listeners handle channel, rewind and fast forward on the player route. |
| `api/DeviceProfile.js:20-24`, `api/profiles/WebProfile.js:199,269-273,342-396,526-581,619,666,765-771` | patchProfile narrows WebProfile bitrate, direct containers, H.264 level and codec conditions. Video transcodes default to TS then fMP4. Native HLS puts TS first. |
| `api/profiles/WebProfile.js:362,379`, `player/core/JellyfinPlayer.js:5035-5183,5202-5244` | Keep direct HLS. Add MKV only if the incoming list allows it after forced mode and remux choices. |
| `api/profiles/BaseProfile.js:174-250` | Offer external text and server burn-in for bitmap subtitles. |
| `api/ApiClient.js:2900,2991`, `api/AuthManager.js:709,1036,1148,1277,1665` | Rewrite DeviceProfile in PlaybackInfo and capabilities posts. |
| `api/ApiClient.js:688-703,745-753,813-850`, `web/WebAdapter.js:519-531` | Rewrite JSON and the device name on fetch and XHR. The API timer covers fetch. guardedRequest also waits for the body and returns the same bytes. |
| `api/ApiClient.js:1547`, `components/Sidebar.js:1238-1256`, `pages/DetailsPage.js:3684,3973,5723`, `core/App.js:2507` | Filter game libraries in Views and JellyEmu tags in mixed results. Hide Play Game and skip the emulator route. |
| `core/Router.js:176,392,583,737`, `core/App.js:329-364,592-616,773-808,931,1023,2485-2507` | window.router receives constructors. installPageGuards watches _realInstance on the lazy proxies before init. Unwrap getCurrentPage for work on the mounted instance. |
| `pages/LoginPage.js:2104-2197`, `api/ApiClient.js:1424-1447`, `api/AuthManager.js:1145` | Quick Connect initiates, polls and exchanges through fetch. Cancel clears the interval. patchLogin isolates requests and restores login on failure. Back lets a successful exchange finish. |
| `pages/SearchPage.js:355-553`, `pages/Page.js:176-228` | patchSearch isolates query, provider, results and rendering per request. Use the page loading and focus methods for Retry. |
| `pages/PlayerPage.js:82,1320`, `player/core/JellyfinPlayer.js:356,502,5550` | Observe _player, _backend and _subtitleManager assignments before use. |
| `player/core/JellyfinPlayer.js:1766,2915,3362-3482` | A bitmap change restarts at the saved position with both stream indexes. Use the restart owner and guarded play helper so a replacement wins. |
| `player/core/JellyfinPlayer.js:2013,2571,2674-2705` | Preserve cancellation. Clear restart flags for current failures so PlaybackInfo and backend errors reach the caller. |
| `player/core/SubtitleManager.js:354-437,1423,1802`, `player/core/SubtitleParser.js:35`, `player/osd/SyncPlayNotification.js:75` | Report failed text downloads, HTML and empty parses. Reselecting the track fetches cues again. |
| `pages/LoginPage.js:128-183,333-388,655,1616-1678,1931,2017` | Both server forms have #server-list, #saved-server-list, #discovery-status and #refresh-discovery. Each scan clears the list. Preserve recent answers and replace li.server-item.empty text. Hide manual scan without discovery. clear-servers.patch has #clear-saved-servers ask first. |
| `api/ApiClient.js:4043-4108,4353-4367,4393,4475-4482`, `index.js:101-109` | nearby.patch removes the SDK import in `webos/WebOSAdapter.js:13` so it cannot replace the bridge. It admits the Wii U service for auto-scan and refresh. installNearby answers discover with results indexed by id, each with Id, Name and Address. Cancel follows the first answer by 3 s. Startup warmup is webOS only. |
| `api/ApiClient.js:4208-4219,4412`, `api/AuthManager.js:353-356,431,774-833` | Gate wake on startup, timeout, extended wait and scan. installWake learns /System/WakeOnLanInfo on the first authorized request and supplies the service call. |
| `pages/LoginPage.js:128-173,333-378`, `styles/modern/server.css:54-125` | Add Wake beside Connect in its button wrapper and beside Refresh in the discovery header. Display status near #server-error. |
| `pages/LoginPage.js:609-614,733-742,848-883,1009-1028,1481-1538`, `ui/FocusManager.js:473,509,1115` | holdServerFocus clears automatic first focus and skips focusElement calls on the read-only address, unless a key is being handled. Clicking clears readOnly. Consume root Back in _goBack and allow add-user navigation. |
| `api/AuthManager.js:794-798`, `core/App.js:1748-1830` | A failed public info request emits api:offline and App goes to /offline. connect.patch suppresses it in connectToServer so the address form shows the error. |
| `components/EpgGrid.js:508-557` | A row pans by drawing its programs again. guide.patch puts the focused program element back into the new row. |
| `api/ApiClient.js:1341,1376`, `api/AuthManager.js:751,798`, `pages/LoginPage.js:1145` | watchProbe checks the public system info response for Id, Version and StartupWizardCompleted. Show errors in #server-error. |
| `pages/DetailsPage.js:273,693,4000,7283`, `pages/SeerrDetailsPage.js:137,622,781`, `components/TrailerPlayer.js:622,754` | Hide both trailer controls without the resolver. Otherwise use internal_iframe and the YT.Player stand-in. |
| `player/osd/SettingsMenu.js:79,99-101,139,171,221`, `player/osd/PlaybackSpeedMenu.js:28-47` | Remove the speed row while pinned so .track-option navigation has no dead step. Offer 0.5 through 2 otherwise. |
| `player/core/HtmlVideoPlayer.js:1712`, `player/core/JellyfinPlayer.js:4042`, `core/syncplay/SyncPlayPlaybackCore.js:275` | Read the applied rate without counting SyncPlay nudges. Pin to 1 without rate support or after an ineffective change. Hiding setPlaybackRate lets SyncPlay seek. |
| `utils/i18n.js:35-63,124-181,201-230`, `locales/en-us.json` | locale.patch passes the hydrated dictionary for each language and fallback to patchLocale. Replace TV labels, color actions, remote descriptions, tagline, discovery, sounds and app name strings. |
| `pages/settings/SettingsPage.js:396-416,1081-1098`, `pages/settings/tabs/ControlsTab.js:38,114-184` | Find .setting-item by control ID, section titles by data-i18n and dropdown options in data-options. Filter sendWol and anchor Sounds at HeaderRemoteButtons. |
| `pages/settings/tabs/DisplayTab.js:158-183,355-383,655-668`, `SidebarTab.js:109,150-152`, `PerformanceTab.js:214-306` in the same folder | Hide scale, clock format, logo color and forced memory preferences. Keep browser and server time, with the server offset. Only TV platforms have OS drivers (`utils/TimeManager.js:454-530`). |
| `pages/settings/tabs/PlayerTab.js:106-159,252-290,357-391,424-521`, `SubtitlesTab.js:248-314`, `OsdTab.js:190-231` in the same folder | Hide backend, codec, renderer, HDR, service and trailer controls. Limit resolution and audio channel choices. |
| `pages/settings/tabs/DebugTab.js:107-116`, `AboutTab.js:202-224`, `PluginsTab.js:56-91`, `pages/settings/modals/AboutModals.js:37,64,181` | Hide ExoPlayer and Movi logs, updates and external browser buttons. Keep local QR codes and compatible server plugins. |
| `pages/OfflinePage.js:58-59,165`, `pages/HomePage.js:5576-5581`, `core/syncplay/SyncPlayGroupMenu.js:186` | Hide .exit-btn and .offline-footer. Consume Home Back only when Home is on top so SyncPlay can close. |
| `player/core/JellyfinPlayer.js:4482`, `player/core/HtmlVideoPlayer.js:415`, `player/osd/OSDController.js:642-702,3637,3835-3844` | Live TvChannel has zero ticks and infinite duration. Remove the slider from navigation and put the badge among right controls. OK needs data-action. Hide fullscreen and keep volume. |
| `ui/FocusManager.js:41,314,464,614-619,961,1042`, `ui/LayoutManager.js:1061-1077,1239`, `themes/classic-light.css:9` | Focus uses .focused and native :focus. Read accent and background colors for focus ink and light pages. Space moves past the 125 ms debounce. |
| `pages/LibraryPage.js:158`, `components/Sidebar.js:166,1306-1406` | Keep tabs in view above #library-scroll-container. Place #sidebar-sub-libraries after _toggleFloatingLibraries sets top. |
| `pages/LoginPage.js:119,318`, `components/Sidebar.js:73`, `utils/Icons.js:23`, `index.html:118`, `pages/Page.js:108` | Replace the login picture and heading, sidebar SVG, image and name. Update the initial and per-page titles. |
| `pages/DetailsPage.js:250-293,1276,6372,6971,7292,7398`, `ui/FocusManager.js:614-619` | fitDetails hides actions inline and invalidates focus. details-more.patch adds wiiu-more-N choices and handles them by id. The row filter and wiiu-layout.css skip .mobile-action-break. |
| `pages/DetailsPage.js:974,1174,3705`, `ui/FocusManager.js:961` | patchShare inserts Share before _setupFavoriteButton updates the row. focus-hook.patch exposes focusElement for the dialog. Capture its keys before WebAdapter. |

## Native HLS

| Source | Contract and use |
|---|---|
| `player/core/MediaHelper.js:161-239`, `player/core/HtmlVideoPlayer.js:387,439-481,645` | Use isHls as well as the manifest extension. native-hls.patch marks static HLS direct play and consults installHlsChoice and canPlayType before hls.js. |
| `player/core/HtmlVideoPlayer.js:262-272,1177-1219,1523,1866-1915,2943-2959` | patchNative owns video.src, canplay, error and deadline handling. Litefin checks the resume seek. _endPlaybackSession cancels the pending load on replacement, stop or destruction. |
| `player/core/HtmlVideoPlayer.js:667-719,968-991,1070,2670-2718` | Use hls.js for custom proxy headers. A native failure hands the position in ticks to _playWithHlsJs. Leave its start watchdog, retries and decoder recovery intact. Suppress duplicate element errors during native startup. |
| `player/core/HtmlVideoPlayer.js:2141,2231`, `player/core/JellyfinPlayer.js:3130-3308,3362-3482`, `player/core/SubtitleManager.js:1423` | Ignore initial native audio selection. A server track change restarts the stream. Draw text cues separately and restart for burn-in. |

## wiiu-layout.css

The script marks the root with `html.wiiu`. The layout checks cover classic pages and modern login.

| Source | Contract and use |
|---|---|
| `index.html:2`, `styles/layout.css:276,494,512,526,540` | Inset the fixed sidebar and absolute page container. Pages fill it. Reset the left inset without the sidebar and hide the fixed clock. |
| `core/App.js:1658-1669`, `pages/PlayerPage.js:372-373,6315`, `styles/base.css:901` | no-sidebar and player-active distinguish sign-in from full-screen playback. |
| `styles/modern/core.css:31,81`, `styles/login.css:197,281`, `styles/modern/server.css:54-125` | Divide the brand and form columns. Fit login actions and the Connect, Wake and Proxy Headers row. |
| `styles/player-osd.css:167,357,562,1746` | Inset header and bottom controls. Size OSD buttons and the playback info close button. |
| `styles/details.css:180,349-372,604,614` | Allow for split padding, portrait, landscape and square posters, long titles and original titles. |
| `pages/DetailsPage.js:250-293`, `styles/details.css:820,851,863,941` | Size the action row with --wiiu-btn and --wiiu-gap. Move the tooltip bar with its button. |
| `styles/library.css:249,615`, `styles/settings.css:238,309`, `styles/home.css:435`, `pages/LoginPage.js:1931,2017`, `pages/SearchPage.js:355-553` | Keep counts, subtitles, descriptions and empty messages at least 16.5 px. |
| `styles/library.css:104,198,1234`, `styles/settings.css:74`, `styles/player-osd.css:562,1746` | Keep tab, control, alphabet, settings, icon and player targets at least 66 px. |
| `styles/components.css:2070-2079`, `styles/home.css:422`, `styles/library.css:608`, `components/VirtualCardRow.js:542` | Allow two title lines instead of a marquee. Leave room for focused cards around .row-items-track. |
| `styles/sidebar.css:956-968`, `components/Sidebar.js:166` | The collapsed label rule excludes the library flyout. Keep its labels visible. |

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
`canPlayType`. It reaches the player through `window.router.getCurrentPage()._realInstance._player`
(`core/Router.js:392,737`, `pages/PlayerPage.js:1320`) and hls.js through its `_backend._hlsPlayer`.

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
