# Settings

LitefinU keeps its files in `sd:/wiiu/litefinu/`. You can add two files of your own there, `env.txt`
and `start.txt`, and the app reads them at startup.

## env.txt

Put one `NAME=value` per line, using `0` to turn a switch off. The log shows every line the app read
and warns about any name it doesn't recognize.

### The app

| Setting | Default | What it does |
|---|---|---|
| `LITEFINU_UI_SCALE` | 1 | Makes everything bigger, up to `LITEFINU_UI_SCALE=1.25`. The sign-in screens stay at 1 |
| `LITEFINU_GAMEPAD` | on | `LITEFINU_GAMEPAD=off` turns off the GamePad's screen and touch input |
| `LITEFINU_BOOT_SOUND` | on | `LITEFINU_BOOT_SOUND=0` skips the boot sound on startup |
| `LITEFINU_DISCOVERY` | on | `LITEFINU_DISCOVERY=0` stops searching for servers on your network |
| `LITEFINU_WOL` | on | `LITEFINU_WOL=0` removes the Wake server button |
| `LITEFINU_TRAILERS` | on | `LITEFINU_TRAILERS=0` removes the trailer button and keeps the app from contacting YouTube |
| `HOMEBREW_COMMUNITY` | on | `HOMEBREW_COMMUNITY=0` removes the Share to Miiverse button |
| `UI_SOUNDS` | the Sounds setting | `UI_SOUNDS=1` forces button sounds on regardless of Sounds; `UI_SOUNDS=0` removes that setting |
| `UI_SOUNDS_VOLUME` | 100 | Sets how loud button sounds are, from 0 to 100 |
| `IDLE` | on | `IDLE=0` turns the screensaver off |
| `IDLE_SCREENSAVER_SECONDS` | 900 | Seconds before the screensaver starts, 5 to 86400 |
| `IDLE_SCREENSAVER_MOVE_SECONDS` | 30 | Seconds between logo moves, 2 to 3600 |

### Video

| Setting | Default | What it does |
|---|---|---|
| `PLAYER_HOME_REWIND` | 0 | `PLAYER_HOME_REWIND=1` rewinds a video to the start and pauses it after the HOME Menu |
| `LITEFINU_NATIVE_HLS` | on | `LITEFINU_NATIVE_HLS=off` plays streams through Litefin's hls.js instead of the engine's player |
| `LITEFINU_PLAY_WINDOW` | 10 | Seconds after a press during which a video can still start, 0 to 60 (0 uses the engine's own rule, about 1) |
| `LITEFINU_TRAILER_ABORT` | on | `LITEFINU_TRAILER_ABORT=0` lets a trailer lookup finish even after you close it |

### Wii Remote

| Setting | Default | What it does |
|---|---|---|
| `WIIMOTE` | on | `WIIMOTE=0` ignores Wii Remotes and Pro Controllers |
| `WIIMOTE_RUMBLE` | on | `WIIMOTE_RUMBLE=0` turns off the buzz |
| `WIIMOTE_CALIBRATION` | on | `WIIMOTE_CALIBRATION=0` ignores the saved calibration and disables the - and + combo |

### GamePad touch and sticks

| Setting | Default | What it does |
|---|---|---|
| `GAMEPAD_TAP_SLOP` | 13 | Pixels a touch can move before counting as a drag. Try 20 if stylus taps turn into drags |
| `GAMEPAD_DRAG_SCROLL` | on | `GAMEPAD_DRAG_SCROLL=0` sends every touch to the page as a mouse instead of scrolling |
| `GAMEPAD_AXIS_LOCK` | on | `GAMEPAD_AXIS_LOCK=0` lets a drag scroll both ways at once |
| `GAMEPAD_WHEEL_AT_TOUCH` | on | `GAMEPAD_WHEEL_AT_TOUCH=0` scrolls the page instead of what's under your finger |
| `LITEFINU_FLING` | on | `LITEFINU_FLING=0` drops the first bit of a drag, matching my other apps |
| `GAMEPAD_STICKS` | on | `GAMEPAD_STICKS=0` turns the sticks off |
| `GAMEPAD_KEYS` | on | `GAMEPAD_KEYS=0` turns the buttons off |
| `GAMEPAD_TIGHT` | on | `GAMEPAD_TIGHT=0` reads the GamePad once a frame instead of every 8 ms (`VPAD_TIGHT` is its old name) |
| `GAMEPAD_SETTLE` | on | `GAMEPAD_SETTLE=0` keeps the first touch point even when it's far from the next two |
| `GAMEPAD_FILTER` | on | `GAMEPAD_FILTER=0` turns off stylus shake filtering |
| `GAMEPAD_FILTER_MINCUTOFF` | 1.5 | Lower values hold a still stylus steadier, in Hz |
| `GAMEPAD_FILTER_BETA` | 0.04 | Higher values keep a fast stylus from trailing |
| `GAMEPAD_MEDIAN` | on | `GAMEPAD_MEDIAN=0` removes spikes by distance instead of a 3-sample median |
| `GAMEPAD_GATE_PX` | 40 | That spike distance, in pixels |
| `GAMEPAD_SAMPLE_MS` | 5.56 | Time between two touch samples in one read |
| `GAMEPAD_VELOCITY_MS` | 30 | How far back the app looks to calculate a lift's speed |
| `GAMEPAD_BUSY_LOOP_MS` | 16 | Engine loop interval while a finger is down or a scroll glides (0 leaves it at 33) |

Because the sticks move Litefin's focus here, the engine's stick scroll settings and
`GAMEPAD_SCROLL_INDICATORS` do nothing.

### Finding a problem

| Setting | Default | What it does |
|---|---|---|
| `LITEFINU_OVERRIDES` | on | `LITEFINU_OVERRIDES=off` leaves out the script and stylesheet the app adds to Litefin, helping tell where a bug comes from. Patches built into Litefin stay |
| `LITEFINU_BRIDGE` | on | `LITEFINU_BRIDGE=off` keeps `window.wiiu` off the page, disabling server search, waking, trailers, sharing, the Sounds setting, and Leave |
| `LITEFINU_FOREGROUND` | on | `LITEFINU_FOREGROUND=off` stops telling Litefin when the HOME Menu is up |
| `LITEFINU_USER_AGENT` | on | `LITEFINU_USER_AGENT=off` leaves `(Nintendo WiiU; LitefinU)` out of the user agent |
| `BISCOTTI_IDLE_SKIP` | 0 | `BISCOTTI_IDLE_SKIP=1` lets a still page skip drawing and sleep up to 100 ms |
| `WEBKIT_LINK_CHECK` | on | `WEBKIT_LINK_CHECK=0` stops the engine from reconnecting when the network drops |
| `WEBKIT_CURL_VERBOSE` | off | `WEBKIT_CURL_VERBOSE=1` sends each request's details to the system log. Any value turns it on, even 0, so remove the line to turn it off |
| `CONSOLE_LOG` | 1 | `CONSOLE_LOG=2` also writes the page's plain lines to `log.txt`, not only warnings and errors, up to 200 in a run |
| `CRASH_CONTEXT` | on | `CRASH_CONTEXT=0` leaves crash handling to the system |
| `HEARTBEAT` | on | `HEARTBEAT=0` disables recording when a loop gets stuck |
| `HEARTBEAT_MAIN_STALL_MS` | 3000 | How long the main loop has to be stuck before that record |
| `HEARTBEAT_ENGINE_STALL_MS` | 10000 | Same, for the engine's loop |

## start.txt

An address on the first line opens instead of the web app carried in the wuhb. It's handy for
trying a Litefin build from your computer without making a new wuhb, though pages loaded this way
don't get `window.wiiu`.

To serve it with the app's changes from this repo:

    python3 overrides/serve.py --port 8080

To serve it without the script and stylesheet, run this from Litefin's `dist/modern`:

    python3 -m http.server 8080

Then put `http://<computer's address>:8080/` in `start.txt`. `serve.py --scale 1.25` sets the size.
