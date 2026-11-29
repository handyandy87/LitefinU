# LitefinU on the console: what's built, and what comes next

The app is a Biscotti web view host. It starts the engine, loads Litefin's modern web app from
`/vol/content/litefinu/` over `file://` (or the address in `start.txt`), and hands the page the
GamePad. Litefin runs as it is, as a plain web browser: its platform check finds no Tizen or webOS,
so it takes the `modern` layout, the `WebProfile` device profile, `HtmlVideoPlayer` with hls.js,
and its Tizen key handler, which every non-webOS browser gets.

This file covers the parts the app has no code for yet, and how the parts it has fit together:
suspend, resume and exit, the page's `window.wiiu`, and the user agent. The rest has no code behind
it.

## The app's name

`TARGET` and `TITLE` in the `Makefile` name the target, the rpx and wuhb, the name on the menu, the SD
card folder (`sd:/wiiu/<name in lowercase>`) and the log prefix. A rename changes those lines, plus
the text that says the name to a person: the README, the NOTICE's first line, the folder named in
the placeholder page and the error page's title, which comes from `APP_NAME` too. The folder, the
`/vol/content/` folder and the `LITEFINU_` switches follow the name as well. `fetch.sh` and the
text that describes what the web client does stay Litefin, which is its own project's name.

## The GamePad

The TV shows the page at 1280x720 and the GamePad shows the same picture scaled to 854x480, two
thirds of the size. Litefin sizes almost everything in px and rem. It has six small-screen media
queries, all in the player, the up-next card and the home page's hero carousel, and none for the
browse pages, so there's no second layout in its own CSS to switch the GamePad to. A GamePad that
shows its own 854x480 layout would need a second View at that size, which doubles the engine's
paint and memory, or Litefin's CSS growing a small-screen variant. `LITEFINU_GAMEPAD=off` in
`env.txt` leaves the GamePad dark, with touch off, for anyone who only looks at the TV.

Biscotti has one View and one page buffer, and both screens show it, so the app can't give the
GamePad a page of its own, and a separate 854x480 stylesheet has nothing to apply to. That is a gap
in Biscotti, closed only by a second View. What the app does instead is `LITEFINU_UI_SCALE` in
`env.txt`, 1.00 to 1.25: pages lay out as if the picture were that much smaller, so text and buttons
come out that much bigger on both screens. At 854x480 the default's small text is about 9 px tall
and 1.25 makes it about 11 px. Past 1.25 Litefin's player and settings break, since the page is then
narrower than the widths its rules assume. The sign-in screens stay at 1, because their form doesn't
fit the first screen scaled up. At 1.25 a long title takes fewer words, the details page's sixth
button drops under the Play label, and the settings page's description column gets narrow.

The overrides log `[wiiu-fit]` 1.5 s after each screen settles: the screen's hash up to its `?`, the
picture's width and how far the page's rightmost box is from the picture's right edge, with its class
name, and `clips=` with up to three boxes whose right side an ancestor's overflow cuts off, as
`<box>><ancestor>`. A row that scrolls sideways lists there too. The line goes to the system log, and
to `log.txt` as a warning when the margin is below 0 (`CONSOLE_LOG=2` keeps every one).

## Trailers

Litefin's `TrailerPlayer` plays a YouTube trailer through the YouTube iframe API, falls back to a
plain embed `<iframe>`, and on a browser that isn't Tizen or webOS its quick path calls
`window.open` on the watch page. None of those work here: the app gives a page no new windows, and
YouTube's own web player is far more script than the console can run, through MSE with codecs and
ciphers the engine doesn't have.

So the app resolves the trailer itself. `src/Trailer.cpp` makes the player call as a device client,
VISIONOS 1.02 with a visitor id from an anonymous TVHTML5 guide call, then ANDROID 20.10.38, which
answer with plain URLs, no cipher and no token. It picks from a ladder of what the console plays:
22 (720p muxed), the H.264 and AAC pairs 136+140, 135+140 and 134+140, then 18 (360p muxed).
Nothing over 1280x720 or 30 fps, no VP9, AV1 or Opus. ANDROID's pairs only go on the ladder when a
4 KB read at the end of the video stream answers, since its adaptive URLs mostly stop serving about
a minute in. Every call goes through the engine's curl with the engine's user agent.

`src/TrailerService.cpp` runs that on a thread of its own behind `window.wiiu.trailer`. A muxed rung
plays as its googlevideo URL. A pair plays as HLS: the app reads both streams' sidx boxes and writes
a master playlist with the audio as an `EXT-X-MEDIA` rendition and an fMP4 byte range playlist for
each, under `wiiu/litefinu/trailer/` on the SD card, and the page gets that master as a file:// URL.
They go down in place by open and write through `present/CardFile.h`, not stdio, so a slow card
close on another thread doesn't hold up a play.
The engine's HLS player takes the rendition as separate audio. The answer's `expiresInSeconds` is
kept on a steady clock, since the console's clock may not be UTC, and a replay or step inside the
last five minutes gets fresh URLs from the same client.

On the page, the overrides set Litefin's trailer mode to `internal_iframe` and put a stand-in
`window.YT.Player` there, a `<video>` driven by `wiiu.trailer`, so `TrailerPlayer`'s own controls,
progress and auto chain work as they are. A source that errors, or doesn't start in 20 s, is
reported with `step()` and the app answers with the next rung down, which picks up where the last
one was. A video that's age restricted, private, removed or refuses device clients shows "This
trailer can't be played here" and nothing asks again. `LITEFINU_TRAILERS=0` leaves
`window.wiiu.trailer` out, and the trailer button stays hidden as before.

## Finding servers

Jellyfin answers a UDP broadcast of `who is JellyfinServer?` on port 7359 with a JSON object per
server: `Address`, `Id`, `Name` and `EndpointAddress`. A page can't send UDP. On a plain browser
Litefin falls back to probing three or four /24 subnets over XHR, up to 254 addresses each, which on
the console runs into the per-process socket limit of about 32 and the engine's 8 connections a
host. So the app needs one native call that does the broadcast and posts what answers to the page.

What the engine gives the page is `window.wiiu.discovery.start(options)`: the app names the port
(7359), the page gives the probe, and the answers come back as `"answer"` events with the sender and
the JSON Jellyfin sent (`Address`, `Id`, `Name`). The page never sends bytes anywhere else.

Litefin's server screen already has a place for a native scan. On a webOS TV, `discoverServers`
asks `luna://org.litefin.app.service` for `discover`, takes `{results: {id: {Id, Name, Address}}}` from
each `onSuccess`, waits 3 s from the first reply and cancels. Each result goes into the same list the
screen draws for everything else: cards the D-pad walks, de-duplicated by address, a tap filling in
the address and connecting, "No servers found" after a scan that finds none. The override
(`installNearby`) is that service: it defines `window.webOS.service.request`, answers `discover` from
`window.wiiu.discovery`, and the screen does the rest. Nothing else in Litefin reads `window.webOS`
(the platform check reads the user agent, and Litefin's own copy of the webOS script loads only on a
webOS user agent), so the page stays the `web` platform. Without `has("discovery")` the override does
nothing: no `window.webOS`, the refresh button stays hidden and the screen takes a typed address, a
saved server or Quick Connect.

The screen scans when it opens. Each scan empties its list and refills it, so the override keeps
what answered in the last 25 s and hands it back as the next scan starts, which keeps the list from
blinking and lets a server that stops answering fall off after a few scans. While the screen is open
it clicks the screen's own refresh button every 10 s for the next scan, with no scan running, the
focus off the cards (a scan drops the focus) and the page visible. The engine allows 16 starts for a
page load and this page never reloads, so the rescans take 6 for each time the screen opens and stop
for good once 12 starts are used. The refresh button still works for the rest. The status
line says "Looking for servers", and an empty list says "No servers found. Type an address instead."

The server screen is spaced tight in `wiiu-layout.css`: a smaller title, label and field gaps, a
short error line and a short gap above the list heading. With a failed-connect line showing, the
first card is whole and the top of the second shows on the first screen, at 1280x720 and on the
GamePad's 854x480 copy of it. Five or more cards still scroll.

## Suspend, resume and exit

ProcUI's release and acquire for the HOME menu reach the page as `visibilitychange`. The main thread's
ProcUI callbacks queue each one (`webkit/present/Foreground.h`), the engine thread takes them in
order and calls `Tab::setVisible`, and the page's `document.hidden` follows. Litefin pauses
playback, closes its Jellyfin WebSocket and flushes its storage on hidden, and opens the socket again
on visible. A page with `window.wiiu` also gets `window.wiiu.foreground` and a `wiiuforeground`
event on `window`, with `detail.foreground`. `LITEFINU_FOREGROUND=off` leaves the page alone.

The players have their own ProcUI callbacks, and they stop their decoder and audio without waiting
for the page. An on-demand video comes back paused where it was (the router's `PLAYER_HOME_PAUSE`, on by
default), whatever the page did on hidden, and a press on play goes on from there. The router doesn't seek,
so Litefin's progress reports carry the real position and Jellyfin's resume point stays where the movie
was. `PLAYER_HOME_REWIND=1` puts back the stock browser's restart at 0:00.

Exit is `window.wiiu.exit()`, not `window.close()`: WebKit lets a script close only a window it
opened or one with a single history entry, and Litefin's router adds entries. The app answers
`ViewClient::exitRequested` by noting it, and the main thread's frame hook calls
`Biscotti::App::requestExit()`, which has the loop call `SYSLaunchMenu()`. ProcUI then releases the
foreground and ends the loop, and the app's exit hook stops the engine thread (Biscotti's shutdown
writes storage out) before `Biscotti::App` calls `WHBProcShutdown()`. Nothing aborts.

Litefin's exit paths all end in `tizenAdapter.exit()`, which on a plain browser only logs, and the
server screen's Back has its own copy. `patches/exit.patch`, which `fetch.sh` applies to Litefin's
source before the build, makes both flush storage and call `window.wiiu.exit()` when
`window.wiiu.has("exit")`. The page's `WIIU_OVERRIDES.hideExit`, the overrides' switch for taking
the exit paths out, is set to the opposite of that test before the overrides run, so the exit
prompt stays in when the page has an exit and comes out when it hasn't (a build with
`LITEFINU_BRIDGE=off`, or an engine without the call). The Server Unreachable dialog's Exit
Application button and its footer are hidden either way, so the dialog has Try Again and Change
Server and the HOME menu is how the app is left. B on Home is swallowed in both cases, since B
never leaves the app. The patch is two small
hunks. When the pin moves, `git apply --check` tells whether they still land.

## The detail row and the Library flyout

The detail page's action buttons stay on one line for any title. `fitDetails` in the overrides
measures the row and takes the largest size that fits: 66px buttons with a 10px gap, then down in
3px steps to a floor of 60 screen px (40 on the GamePad, which shows the page at 2/3), with the gap
going 10, 8, 6. If the row still doesn't fit, it hides buttons one at a time in this order: ghost,
reset, shuffle, share to Miiverse, previous and next episode, audio, subtitles, watched, favorite.
`More` stays last, and each hidden action is an entry in its menu (`patches/details-more.patch` adds
them, and choosing one clicks the hidden button). The focus label sits in a 64px margin under the row.

The Library flyout's labels are hidden by Litefin's collapsed sidebar rule, which only a mouse hover
undoes. The layout sheet shows them again at 66px rows, and the overrides place the flyout so it
stays inside the safe area at every UI scale.

## What the page gets as window.wiiu

`window.wiiu` goes to pages whose origin is `file://`, which is the app's own packed page and the
error page. Litefin's page is loaded from the content, not from the Jellyfin server, so the server
never serves a page that gets it, and a page from `start.txt` is another origin and gets none. The
trade-off is that `file://` names every local page rather than one address: the app loads nothing
else from files, and the content is read-only, but a script that gets into Litefin's own page (the
server sends item text that Litefin puts in the page) has the bridge too. That is why the bridge
today holds version, capabilities, `foreground`, `exit()` and discovery for one UDP port, and why the
player, which can reach the network, would need the question asked again before it goes to this
origin. A script in that page can ask the LAN who answers Jellyfin's probe, and nothing more.
`LITEFINU_BRIDGE=off` gives no page a `window.wiiu`.

Discovery (`window.wiiu.discovery`) goes to the same `file://` origin, for UDP port 7359 only
(`View::setDiscovery({7359})`), unless `LITEFINU_DISCOVERY=0`. The page can ask the LAN who answers
Jellyfin's probe and nothing else, and the engine's own limits hold: 16 starts for a page load, one
run at a time, 32 answers, no sending to a single host. The bridge's other members are as before.
`WEBKIT_DISCOVERY=0` in the environment turns it off in the engine whatever the app says. The page
reads `window.wiiu.has("discovery")` to know, the way it reads `has("exit")`.

Wake (`window.wiiu.wake`) is on the same origin, unless `LITEFINU_WOL=0`. The page hands it a
prepared magic packet and the engine sends it as a UDP broadcast to port 7 or 9 on the console's own
network, never to a single host, 10 a minute. The page keeps each server's MACs in localStorage,
learned from `/System/WakeOnLanInfo` on the first call the app makes with a token. `WEBKIT_WAKE=0`
turns it off in the engine whatever the app says.

## Sharing to Miiverse

A movie's, show's or episode's row gets a Share to Miiverse button when the page has
`window.wiiu.community` with `post()`. It asks first, then posts one line of text about the title
through the console's own post screen, with an 800x450 card of the title as its picture, and no
server address and no ids. The page side is in the overrides and is tested against a stand-in for
the engine's community.

The card is the title's art filling a rounded panel under a dark gradient: NOW WATCHING top left in
the mark's purple, the title in up to two lines and an info line bottom left, and the LitefinU
lockup right in a black band at the bottom, with no other text. A movie's art is its backdrop, else
its poster scaled to fill; a show's is its poster and an episode's is the series poster, with no
other art tried for either. With no art, art
that fails to load in 4 seconds, or a server that sends no CORS headers, it's a plain tile with the
title's initial. The info line is the year and the run time ("1h 52m", "42m", none when the item has
none) for a movie, the year and the season count for a show, and the series name over "S1 E2" for an
episode. A middle dot with a space either side separates the year from the rest ("2020 · 1h 52m"). The card goes as a JPEG from the canvas, stepped down from quality 0.85 until it's under
200 KiB; an engine that only encodes PNG sends a PNG, which the bridge turns into a JPEG. A card
that fails for any reason leaves the post as text.

The lockup the card draws is `overrides/card-lockup.png`, which `branding/make_branding.py` makes
from the banner at twice the size the card draws. It goes into the overrides as a data URI, since
a picture from a file: page taints the canvas: `serve.py` puts it in the script's slot as it serves
the page, and `content.cmake` writes the app's copy with `serve.py --write-overrides`.

The app gives the page a community the way RedditU and ConnectU do. `app.cmake` calls
`biscotti_olv_import(${APP_NAME})` from the engine's `olv-import/olv-import.cmake`, so nn_olv is a
launch import a revival's patch covers (`-DBISCOTTI_OLV_IMPORT=OFF` builds without it), and
`src/EngineThread.cpp` puts `View::setCommunity(Present::homebrewCommunityConfig(own.titleId,
own.accessKey, &ids, Present::homebrewEnv, "litefinu"))` with `Present::ownTitle()` on the bridge's view. It's on unless
`HOMEBREW_COMMUNITY=0` is in env.txt. The community id is the generic homebrew row's (LitefinU has no row of its own), and the
title id and access key are the running title's own: the key is the `olv_accesskey` in the
installed title's meta.xml, which the app reads back and doesn't ship, or `WEBKIT_COMMUNITY_ACCESS_KEY`
in env.txt. With no key, `community` isn't there and neither is the button. Exit stops the post
threads before the engine thread goes.

## The user agent

The engine's user agent is macOS Safari 26's. The app sends it with ` (Nintendo WiiU; LitefinU)`
added, to the requests and to `navigator.userAgent`, from `Tab::view().setUserAgent()`. Litefin's
platform check reads a Chrome version, a `like Gecko) N.N.N.N` version and Tizen, webOS, NetCast and
LG tokens out of it, and none of them match either way, so the platform is `web` and the layout
`modern` regardless of the token. The token is for the server's logs and for the day the engine's
default changes to something that does match: the overrides' own swap (`forceWebPlatform`) replaces
a user agent that would trip a check, and fires then. The server sees the same user agent in a
different shape, with the same Safari prefix, so a proxy that filters on browsers still lets it
through. Jellyfin picks a device profile from the one the client posts, not from the user agent, and
names a session from the `Client` and `Device` in the authorization header, so the suffix changes
neither. `LITEFINU_USER_AGENT=off` sends Safari's string alone.

## The GamePad's touch

A touch is a mouse that only exists while the finger is down: `Pointer::Down`, `Move` and `Up`, and
on `TouchUp` a `Pointer::Leave` (a mouse move to a point outside the view) after the `Up`. Without it
Litefin's sidebar, which opens on `mouseenter` and closes on `mouseleave`, would stay open after a
tap.

A finger down on a button, tab, card or sidebar row darkens it and shrinks it to 0.97 within 60 ms, and it takes 120 ms
to come back on a lift, a slide off or a scroll. `wiiu-overrides.js` carries `pressed.js` for it and `wiiu-layout.css` the
two rules. The TV and the GamePad show the same page and both send mouse events, so a click with the pointer shows it too.

A drag goes through the shared gesture layer (`webkit/present/PageGestures.h`): past 13 px on either
axis it's a drag, and each step after that reaches the page as a wheel event at the finger. Litefin's
lists are boxes with `overflow-y: auto` (the library grids, the detail and person pages, the settings
panels), so the engine scrolls whichever one is under the finger and chains to its parent at an end.
Litefin's wheel handlers are passive, except the Live TV guide's, which takes its own. There is no
axis pick like ConnectU's page.js, and a step a box can't take is reported as moving nothing without
help from the page, so a glide stops at an end. A step that lands on the header or on a box with
nothing to scroll is also reported as moving nothing, and that is correct.

The one setting that applied was the first move. The move that takes a drag past the slop scrolls by
what it went past the slop, so a first move that comes in one lump from a slow loop pass isn't lost
(`LITEFINU_FLING=0` drops it as the other apps do). Each drag gets a `gestures: drag of` line with
its distance, time, lift speed, glide, how many scrolls moved something, the biggest step, and the
loop passes' longest and mean gap while it ran.

Auto power down stays the console's own. Litefin's screensaver runs off its own idle time and
needs nothing from the app.

## HLS playback

Jellyfin sends the console's transcodes as HLS: one variant, video and audio muxed together, in
fragmented MP4 segments (`EXT-X-MAP`, version 7) for the profile's first transcoding row and in
MPEG-TS for its second, a VOD playlist that lists every segment from the start, no keys, and the
access token in the query of every URL. Text subtitles stay out of the playlist: the profile
offers them External ahead of the `Hls` row, so SubtitleManager fetches and draws them itself.

Litefin plays that through hls.js, which is JavaScript fetching playlists and segments and
appending them to a MediaSource. The engine has an HLS player of its own, in C++, so
`patches/native-hls.patch` hands it the master in `video.src` when `canPlayType` says yes to
`application/vnd.apple.mpegurl` (the engine says "maybe" whenever the app gave it players) and
`LITEFINU_NATIVE_HLS` isn't off. The engine's Router sends it to `FfmpegBackend` as a VOD, which
seeks by segment time, so Litefin's resume seek at `canplay` and the OSD's seeks ask for the
segment at that time, and Jellyfin starts its transcode there.

With native HLS on, the overrides put the TS row first, so Jellyfin sends TS. When it copies the
video, its fMP4 fragments start at the source's keyframes rather than at the playlist's times, and
a transcode restarted for a seek cuts them again from its own start, so a fragment's timestamps
can be seconds away from its place in the playlist. hls.js places media by those timestamps; the
engine's player goes by the playlist, and on those fragments it seeks to no pictures. TS segments
from the same copy line up.

- A native load that fails before it plays goes to hls.js on the same element, from the same
  start position, and so does one that fails later, from where it got to. That item stays on
  hls.js until the page loads again.
- The stream carries the one audio track the server was asked for. Changing it restarts the
  stream at the current position with the new `AudioStreamIndex`, which Litefin already does for
  every transcode, and the patch keeps the player's own track switch from asking for a second
  restart.
- A burned-in subtitle change restarts the same way. Text subtitles don't touch the stream.

The log says which one played, as `litefinu: playback: native HLS for <path>`, `litefinu: playback:
hls.js for <path> (<why>)` or `litefinu: playback: native HLS failed (<code>), hls.js for <path>`,
with the URL's path only. They go out as warnings, which `log.txt` keeps; a page's console lines
otherwise reach it only with `CONSOLE_LOG=2`.

## Direct play of files

An item Jellyfin sends as it is, `stream.mp4`, `stream.mov`, `stream.ts` or `stream.mkv` with
`Static=true`, goes to `FfmpegBackend` as a file and plays from range reads. `mkv` is in the direct
play profile only when `window.wiiu.has("matroska")` says the engine's set has the Matroska
demuxer; without it the server remuxes the file to HLS. The reads go through the player's own socket
setup, with a 128 KB receive buffer instead of the system's 8 KB, which held a LAN read to about
0.7 MB/s. The first read is 256 KB and later ones are 3 s of the file at its bitrate, 1 MB to
3 MB. The first picture waits for 2 s read ahead, and after a stall for that much again per stall,
up to 8 s, so a link a little short of the bitrate stalls once and then plays.

A file with more than one audio track plays one: the one the container marks the default, else
the one in `HLS_AUDIO_LANGUAGE`'s language, else the first. The others' packets never reach a
decoder. The player lists the tracks the same way it lists an HLS stream's audio renditions, and
choosing another restarts the file at the same spot. The `vod` FFmpeg set adds the MPEG-TS demuxer to the usual
ones, so `.ts` recordings with H.264 and AAC, MP2, MP3, AC-3 or E-AC-3 play too. The profile
offers `mp2` for `ts` only, since MPEG Layer II comes from broadcast recordings.

Litefin opens the player page on the press and calls `play()` once the file has opened, a second
or two later. That's past WebKit's own gesture window, so LitefinU counts an A press or a tap in
the last 10 s as the gesture. `LITEFINU_PLAY_WINDOW` changes that.

## Device profile

The profile Litefin posts is reshaped to what the engine plays. H.264 Baseline, Main and High, 8-bit,
level 4.2 at most, progressive only (`IsInterlaced NotEquals true`, so the server deinterlaces when
it transcodes). AAC, AC-3 and E-AC-3 up to 6 channels in files played directly, since the engine
folds them to stereo; MP3 stays at 2. Transcodes ask for stereo AAC. `MaxStaticBitrate` is the
smaller of the app's own bitrate setting and what the app sent, so the forced play modes' 120 Mbps
doesn't reach the server. The page's debug log says "profile: bitrate clamped to N" when it does.

## Emoji

The fonts have no emoji glyphs, so the overrides take them out of every JSON answer from the server before the app reads it, with `emoji.js` (`webkit/webshared/emoji.js`, pasted whole into `wiiu-overrides.js` and checked by `scripts/check-shared-web`). Values under keys ending in Path or Url stay as they came. The share text and the card strip them again.
