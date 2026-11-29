# LitefinU

LitefinU is the Litefin client for the Wii U. Litefin is a Jellyfin client made for TVs, and LitefinU runs it as an app on the
console, so you can browse and play what's on your Jellyfin server from the couch. The GamePad shows what
the TV shows.

It runs on the Biscotti engine: WebKit by way of webkitty, JavaScriptCore with the asm LLInt and the baseline and DFG JITs, Cairo
painting on the CPU, and the engine's GX2 screen, system keyboard and video players.

## What it does

- The Litefin web app on the TV at 1280x720, and the same picture on the GamePad.
- The Wii U keyboard on the GamePad for the server address, your user name and password, and search.
- When the page doesn't load, a screen says why with Try again and Leave buttons: tap one, or press A to try again. B does nothing there.
- Video through `<video>`. Streams Jellyfin transcodes play through the engine's own HLS player,
  and through hls.js when that can't play one.
- After the HOME button a video comes back paused where you left it, and Jellyfin keeps that spot
  for Continue Watching. `PLAYER_HOME_REWIND=1` in env.txt starts it over at 0:00 instead.
- Playback speed from 0.5x to 2x in the player's settings menu, in quarter steps. A video that's too
  big or too fast for the console to play quicker (1080p30 plays at 1x, 720p60 up to 1.25x) plays at
  the most it can when you pick a higher step, and the menu shows that step as the one in use. The
  sound is resampled, so the pitch moves with the speed, like a tape played fast or slow. Live TV
  plays at 1x. SyncPlay nudges the speed by up to 10% to catch up with the group. A build of the
  app that can't change the speed leaves the row out of the menu, and SyncPlay seeks instead.
- Live TV channels show a LIVE badge in the player's controls in place of the seekbar and its 00:00 times. The badge
  is dimmer while you're behind the live edge, and pressing it goes back to live. A seek never goes before the start of
  the stream's window or past the live edge, so skipping forward from behind lands on live.
- A 5 s boot sound at start, played once. `LITEFINU_BOOT_SOUND=0` in env.txt leaves it out.

- Servers on your network show up on the server screen, in a list that sits higher on the screen, and titles keep room for letters that hang below the line. Refresh scans again.
- The first picture on both screens is the app's boot picture, drawn as soon as the screen starts.
- Films with 5.1 audio play directly, folded to stereo. MP4, MOV, TS and MKV files with H.264 play
  as they are, with no remux on the server. Interlaced video is deinterlaced by the server.

- A server that's asleep can be woken from the server screen. Connect to it once while it's on, so I have its MAC address, and a Wake server button shows when it stops answering. If you typed a MAC in Litefin's own MAC field, it goes first, then the ones I learned. It sends the magic packet to each, on UDP ports 9 and 7 on your network and connects when the server comes up. `LITEFINU_WOL=0` in env.txt leaves it out.
- A title's YouTube trailer plays from its page's trailer button, and from the trailer button on a Seerr page, in the same player as everything
  else, up to 720p. A trailer YouTube keeps to its own site, or to signed-in adults, says it can't
  be played here.
- A movie's, show's or episode's page has a Share to Miiverse button when the console has a Miiverse
  revival. It asks first, then opens the post screen with one line about the title. `HOMEBREW_COMMUNITY=0`
  in env.txt leaves it out.

Type your server's address in if it doesn't show up.

| Button | What it does |
|---|---|
| D-pad, left stick | Moves around |
| A | Selects |
| B | Goes back one level. HOME leaves the app |
| + | Plays or pauses |
| - | Playback info |
| L / R | Rewinds / fast-forwards in the player, a screen up / down everywhere else |
| ZL / ZR | Previous / next item in the player, the top / bottom of the screen everywhere else |
| X / Y | The actions under Controls in the settings, Return to Home and Open Settings Menu to begin with |
| Left stick / right stick press | The same, for the stick presses, set to None to begin with |
| Right stick up / down | A screen up / down |

Touching the GamePad's screen taps what's under your finger. HOME leaves the app from anywhere. B goes back one level and never leaves,
so on the home screen it does nothing.

When the network drops, the error page says "No network connection." and the console starts
connecting again, and a video waits out a short drop when it has a few seconds buffered. Press A
on the error page once the network is back.

## Where Litefin comes from

The About screen credits Litefin, developed by MoazSalem, and under it the Wii U port by HandyAndy87 on GitHub.

Litefin is its own project, at https://github.com/MoazSalem/litefin, and none of its files are in
this repo. `fetch.sh` gets its source at one pinned commit, checks that it got that commit, and
builds its modern web app with npm. The build puts that web app into the app's content as it is,
file by file, with Litefin's license next to it. Before the build, `fetch.sh` copies the images in
`assets/` over Litefin's icon, splash, banner and tiles of the same names, so the app's icon is
LitefinU's. The page's own logos (the sign-in lockup, the sidebar mark, the favicon) are the same art, and the overlay swaps Litefin's logo and name for it. Without it, the app shows a page that says so and
shows the key each button sends.

## Building and installing

devkitPPC, wut and the engine's own needs, which its README lists. The engine is the folder
`BISCOTTI` in the Makefile names, which is `biscotti/`, a git submodule, in a clone of this repo.
Building Litefin's web app needs git and Node 22 with npm. Fetch the engine, then build:

    git submodule update --init
    make

That builds Litefin's web app, then the engine with JavaScript's JIT in, then
`LitefinU.wuhb`. `make web` builds only the web app, and `make app` only the app, against
the engine and web app as they stand. `make JSC_DFG=0 JSC_JIT=1` builds with the baseline JIT only,
into `build-jit/`, and `make JSC_DFG=0` with no JIT, into `build-nojit/`. Copy `LitefinU.wuhb` to
`sd:/wiiu/apps/`, and it shows up on the menu as LitefinU.

## Screensaver

After 15 minutes with no input, both screens go black with the Litefin lockup on them, moving to a new place about every 30 seconds with a short fade. Any button, touch, stick, GamePad motion or Wii Remote press or move wakes it, and the press or touch that woke it goes no further. A video that plays holds it off. One that is paused, stopped, ended, failed or stuck with no progress for 30 s doesn't. The screens dim and power down on the system's own timers. `IDLE=0` in `env.txt` turns it off, `IDLE_SCREENSAVER_SECONDS` sets the wait (5 to 86400) and `IDLE_SCREENSAVER_MOVE_SECONDS` the time between moves.

## Wii Remote and Pro Controller

Point a Wii Remote at the TV and a hand shows where it points, with its shadow on the GamePad. A
clicks what's under the hand, and holding A while you move the remote scrolls. Holding 1 and 2
together for half a second turns tilt scrolling on: tip the remote to scroll, and hold 1 and 2 again
for off. The remote buzzes softly when the hand goes over something you can press, but not while a
video is up.

Press the D-pad and the hand goes away and the D-pad moves Litefin's focus, the same as the
GamePad's. Point again to get the hand back. B goes back. The Pro Controller and the Classic
Controller work like the GamePad's buttons.

To line the pointer up with your TV, hold - and + together on a Wii Remote for 3 seconds. A cross
shows near each corner of the picture in turn: point at its middle and press A. B cancels. A green
frame means it took, a red one that two points were too close. It's saved as
`wiimote-calibration.txt` in the app's folder on the SD and used from then on.

In `env.txt`, `WIIMOTE=0` leaves the remotes alone, `WIIMOTE_CALIBRATION=0` ignores the saved
calibration and turns the combo off, and `WIIMOTE_RUMBLE=0` stops the buzz. The remote's speaker
stays off.

## Settings

LitefinU keeps its log, its settings and caches in `sd:/wiiu/litefinu/`. Nothing has run on a console under the old name, so there's nothing to move over.

- `start.txt` there, if it has a first line, is the address the app opens in place of the web app it
  carries. Serve a build of Litefin's web app from a computer with `python3 -m http.server 8080` in its
  `dist/modern` folder, and put `http://<computer's address>:8080/` in `start.txt`. That
  serves Litefin's web app without the app's changes. `python3 overrides/serve.py --port 8080` in this
  folder serves it with them. `--scale 1.25` sets the picture size. A query that isn't a number in
  `?scale=` or a millisecond setting gets a 400.
- `env.txt` there, one name=value to a line, sets environment variables for the app and the engine.
  `LITEFINU_GAMEPAD=off` leaves the GamePad's screen dark, and touch with it. It mirrors the TV
  otherwise. `WEBKIT_CURL_VERBOSE=1` sends curl's account of each request to the system log.
  `WEBKIT_LINK_CHECK=0` stops the engine reconnecting when a load or a video finds the network
  gone. The GamePad is read on a thread of its own every 8 ms in VPAD's tight mode, which keeps quick
  presses and every touch sample, and touch points go through a filter that takes out the stylus's
  shake. `GAMEPAD_TIGHT=0` reads it once a frame instead (`VPAD_TIGHT` is the old name and still
  works), `GAMEPAD_SETTLE=0` keeps the first touch sample after the stylus lands even when it's far
  off the next two, `GAMEPAD_FILTER=0` leaves touch points unfiltered, `GAMEPAD_MEDIAN=0` takes out spikes with a gate
(`GAMEPAD_GATE_PX`, 40) instead of the 3-sample median, `GAMEPAD_FILTER_MINCUTOFF`
  (1.5 Hz) lower holds a still stylus steadier, `GAMEPAD_FILTER_BETA` (0.04) higher keeps a fast one
  from trailing, `GAMEPAD_SAMPLE_MS` (5.56) is the time between two touch samples of one read, and
  `GAMEPAD_VELOCITY_MS` (30) is how far back a lift's speed is worked out over.
  `GAMEPAD_STICKS=0` turns the sticks off and `GAMEPAD_KEYS=0` the buttons' keys, and
  `GAMEPAD_STICK_DEADZONE`, `GAMEPAD_STICK_CURVE` and `GAMEPAD_STICK_SCROLL_MAX` tune the stick scroll.
  A drag scrolls the page and a tap clicks it, with the stock browser's 13 px before a touch drags
  (`GAMEPAD_TAP_SLOP`, 20 for a stylus tap that keeps turning into a drag).
  `GAMEPAD_DRAG_SCROLL=0` hands every touch to the page as the mouse instead, `GAMEPAD_AXIS_LOCK=0`
  lets a drag go any way rather than staying on the axis it started along,
  `GAMEPAD_WHEEL_AT_TOUCH=0` scrolls the page itself rather than whatever scrolls under the finger,
  `GAMEPAD_BUSY_LOOP_MS` (16) is the engine loop's floor while a finger is down or a glide runs, 0
  for 33 throughout, and `GAMEPAD_SCROLL_INDICATORS` does nothing here.
  `LITEFINU_UI_SCALE=1.25` makes everything on the pages 25 percent bigger, which suits the
  GamePad's small screen. Any value from 1.00 to 1.25 works, and the default is 1. The other apps read the same range from
  their own `<APP>_UI_SCALE`. The sign-in
  screens stay at 1. `LITEFINU_OVERRIDES=off` loads Litefin's own page with none of the app's
  changes, for finding out whether a problem is Litefin's.
  `LITEFINU_BRIDGE=off` keeps `window.wiiu` off the page, which leaves Litefin's exit paths doing
  nothing, as the app's overrides then take them out. `LITEFINU_FOREGROUND=off` stops the HOME menu
  from marking the page hidden, so Litefin keeps playing and keeps its socket under the menu.
  `BISCOTTI_IDLE_SKIP=1` lets a still page with nothing going on skip the paint and sleep up to 100 ms between passes; any GamePad press or touch ends the sleep within 8 ms. It's off by default.
  `LITEFINU_DISCOVERY=0` keeps the Connect to Server screen from listing servers on the network, which
  it does by broadcasting Jellyfin's discovery probe on UDP port 7359 and nothing else. Without it the
  screen takes a typed address, a saved server or Quick Connect, and Litefin's own Wake-on-LAN
  settings still wake a server.
  `LITEFINU_WOL=0` keeps the Wake server button off the server screen and `window.wiiu.wake` off the
  page. The wake sends a magic packet as a UDP broadcast to port 9 and port 7 on the console's own
  network, 10 packets a minute at most.
  `HOMEBREW_COMMUNITY=0` keeps `window.wiiu.community` off the page, and with it the Share to
  Miiverse button. With it on, posts go to the generic homebrew community on the console's revival.
  `LITEFINU_TRAILERS=0` hides the trailer button and makes no calls to YouTube. With it on, the app
  asks YouTube for a trailer's streams itself when the button is pressed, and plays them.
  `LITEFINU_TRAILER_ABORT=0` lets a trailer lookup finish before the next one starts. By default
  closing a trailer, or opening another, stops the lookup in progress.
  `LITEFINU_USER_AGENT=off` sends the engine's own user agent, without the `(Nintendo WiiU; LitefinU)`
  the app adds to it. `LITEFINU_NATIVE_HLS=off` (or `0`) plays every HLS stream through hls.js
  over MSE, the way Litefin does in a browser. It's on by default: the engine's own HLS player
  takes them, and hls.js only takes an item the engine failed to play.
  A video starts when Litefin calls `play()` within 10 s of an A press or a tap, which covers the
  file opening between the press and the call. `LITEFINU_PLAY_WINDOW` sets those seconds, 0 to 60,
  and 0 leaves the engine's usual rule, where `play()` has to come within a second of the press.
  `LITEFINU_FLING=0` drops the move that takes a drag past the slop, as the other apps do. By default
  the part of it past the slop scrolls, so a quick drag doesn't lose its start.
  `LITEFINU_BOOT_SOUND=0` starts the app without its boot sound. The Wii U browser's
  soft sounds for a tap's lift (a finger landing is silent), the D-pad, A, B and page up and down are off until Sounds in Settings (App Behavior)
  is on, and they stay quiet while a video plays. `UI_SOUNDS=1` turns them on whatever the switch says, `UI_SOUNDS=0`
  takes the switch out (the boot sound isn't one of them), and `UI_SOUNDS_VOLUME` sets them from 0 to 100. The keyboard's key taps are the console's own and
  stay audible whatever the switch says and while a video plays.

## The log

`sd:/wiiu/litefinu/log.txt` has a stamp and a level letter in front of every line, like `[12.345] I
load: ...`. The number is seconds and milliseconds since the app started, and the letter is I for a
note, W for a warning and E for an error. The first lines say what the console's uptime and local time
were at zero, so a line can be matched to the system log, and whether the card took a write and how
much room it has left. Writes to the card that fail are counted with the error number, and a save that
fails is tried once more. The run before this one is kept as `log.prev.txt`. If the app aborts or
crashes, the call stack goes at the end of `log.txt`, and the screen says the app crashed and where
the log is (`CRASH_CONTEXT=0` leaves a crash to the system). If the main loop stops for 3 s or the
engine's for 10 s, a `watchdog` record with every thread's state goes in `log.txt`
(`HEARTBEAT_MAIN_STALL_MS` and `HEARTBEAT_ENGINE_STALL_MS` change those, `HEARTBEAT=0` turns it off).
If the page runs out of memory, the error page comes up, and A loads the start page again. The
`env.txt` lines are logged one by one, then `env: N lines, M unknown, K equal to the default`. A name
nothing reads shows up as a warning with the nearest name that is read, so a typo is easy to see. A
line over 1023 bytes is skipped. Lines the page prints that matter for a bug report reach `log.txt`
as warnings: which player took each video (`litefinu: playback: ...`), a `[wiiu-rate]` line when a speed plays lower than you picked or the console turned out to play at 1x, and a `[wiiu-fit]` line when a
screen's content runs past the picture's right edge (`seen=` is how many elements it looked at). When Nearby
has used its starts, the server screen says how long until it can look again. The page's other console lines stay in the
system log unless `CONSOLE_LOG=2` is in `env.txt`.

## If something is wrong

LitefinU needs Aroma, the app copied to `sd:/wiiu/apps/`, and a network connection and a Jellyfin server to talk to. The first start writes
about 25 MB of fonts into `sd:/wiiu/litefinu/data/`, so it takes longer than the ones after it.

- **Reset.** Close the app, then delete `sd:/wiiu/litefinu/data/`. It holds caches, cookies and fonts, and
  the app makes it again on the next start. Deleting `data/` signs you out of the server and forgets its address, so you type them in again.
- **What to send.** `sd:/wiiu/litefinu/log.txt` from the run that went wrong, `log.prev.txt` next to it
  if you started the app again since (it keeps only the run before the current one), and `env.txt`
  if you made one. Say what you did before it went wrong and which build you have. Read
  through `log.txt` before you post it.
- **Never share.**
  - `data/`: it holds what the page saved, which includes your Jellyfin sign-in.
  - Your server's address and your user name, if the server isn't public.
  - The whole folder, zipped. Send the two logs and `env.txt` instead.

## Menu icon and boot screens

`branding/icon.png` (128x128), `boot-tv.png` (1280x720) and `boot-drc.png` (854x480) are `assets/icon.png`
and `assets/splash.png` resized, and the wuhb carries them. After changing either source:

    python3 branding/make_branding.py

`python3 branding/check-content.py` checks that the committed pictures match, and that the built web
app has `assets/icon.png`. Both need Pillow.

## License

The video player takes moonlight-wiiu's decoder code, by GaryOderNichts, a port of Moonlight
Embedded, both under GPL-3.0. So the app is GPL-3.0 too. The full text is in `LICENSE`, and `NOTICE`
lists the third-party components, FFmpeg and the Litefin web app among them, with their licenses and where their
source is. Litefin's files keep their own license, which ships next to them in the app.

## What is here

```
src/main.cpp          the main thread: ProcUI and a frame on both screens every vsync
src/EngineThread.cpp  the engine thread: the page, the players, the GamePad and the keyboard
src/Keys.h            the buttons and the key codes the Litefin web app reads for them
src/BootSound.cpp     the boot sound, played once from /vol/content/boot.wav
branding/             boot.wav, and convert-boot-sound.py, which makes it from the source track
                      (macOS and numpy; `--gain-db` and `--lufs` make louder renders), and its test
overrides/            the script and stylesheet loaded ahead of Litefin's own, serve.py, HOOKS.md, which lists
                      every part of Litefin they rely on, and test/, their test (`sh test/run.sh`)
patches/              the app's changes to Litefin's source, which fetch.sh applies before the build
assets/               LitefinU's own icon, splash, banner and tiles, copied over Litefin's by fetch.sh
branding/             the Menu icon and the boot screens, make_branding.py, which builds them from assets/,
                      and check-content.py, which checks them and the icon in the built web app
placeholder/          the page a build without Litefin's web app shows
fetch.sh              Litefin's source at its pinned commit, and its web app built from it
DESIGN.md             trailers, finding servers, and the app's suspend and exit for the Litefin web app
test/                 the touch test, `make touch-test`
Makefile              the web app, the engine, then the app, with the web app template's build rules
app.cmake             what LitefinU adds to those rules: the WAV reader, the code area budget, its pictures
content.cmake         what goes in the wuhb's content: Litefin's web app, the overrides, the boot sound
```

## Built with AI assistance

Written with Claude, and reviewed and tested before anything shipped.
