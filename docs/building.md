# Building LitefinU

You'll need:

- devkitPPC and wut, at the versions pinned in the Dockerfile
- what the Biscotti engine needs, as listed in its README
- git, plus Node 22 with npm for Litefin's web app

The engine lives in the `biscotti/` git submodule. Fetch it and build:

    git submodule update --init
    make

This builds Litefin's web app, the engine, and `LitefinU.wuhb`. Expect the first engine build to
take a long time.

| Command | What it does |
|---|---|
| `make web` | Builds Litefin's web app alone |
| `make app` | Builds the wuhb alone, using the engine and web app as they stand |
| `make JSC_DFG=0 JSC_JIT=1` | Builds with the baseline JIT only, in `build-jit/` |
| `make JSC_DFG=0` | Builds with no JIT, in `build-nojit/` |

## Litefin

None of [Litefin](https://github.com/MoazSalem/litefin)'s files are in this repo. `fetch.sh` gets
release v2.13.0 at 7b02141, applies `patches/`, copies `assets/` over its icons and pictures, and
builds the modern web app in `web/src/dist/modern`. The wuhb includes Litefin's license and package
notices in `litefinu/licenses/`. Without a web build, the app shows a placeholder page listing which
key each button sends.

When the app loads the page, it puts `overrides/` in front of Litefin's scripts.
[HOOKS.md](../overrides/HOOKS.md) lists every part of Litefin that those rely on, so go through it
whenever the pinned commit moves.

## Tests

These run on a computer, without a console or an engine build:

| Command | What it checks |
|---|---|
| `make syntax` | Checks the sources that call the console or engine against devkitPPC and wut |
| `make touch-test` | Tests GamePad touches |
| `make trailer-test` | Tests trailer lookups against saved answers |
| `make reload-test` | Checks which page loads the app retries |
| `make serve-test` | Tests `overrides/serve.py` |
| `make label-test` | Checks the More menu's label |
| `sh overrides/test/run.sh` | Runs the page in a headless WebKit against a mock Jellyfin server |
| `python3 branding/boot-sound-test.py` | Checks the boot sound |

`run.sh` needs a Litefin build and Playwright; see the top of the script for how to get it.

## Icon, boot screens and boot sound

`python3 branding/make_branding.py` makes the Menu icon and boot screens from `assets/`, and
`python3 branding/check-content.py` checks that the committed files match and that the web app built
by `make web` carries LitefinU's pictures. Both need Pillow.
`branding/convert-boot-sound.py <source.mp3>` creates `boot.wav` from the source track, and needs
macOS and numpy.

## What's here

```
src/main.cpp          the main thread: ProcUI, and a frame on both screens every vsync
src/EngineThread.cpp  the engine thread: the page, the players, the GamePad and the keyboard
src/Keys.h            the buttons, and the keys Litefin reads for them
src/BootSound.cpp     the boot sound
src/OwnLoads.h        tells the page's own loads from the app's
src/Touch.h           what a touch does on the page
src/Trailer.cpp       finds a YouTube trailer's streams
src/TrailerService.cpp  runs that on its own thread, for the page
overrides/            the script and stylesheet that go in front of Litefin's, and their tests
patches/              changes to Litefin's source
assets/               LitefinU's pictures, copied over Litefin's
branding/             the Menu icon, boot screens and boot sound, and what makes and checks them
placeholder/          the page a build without Litefin shows
test/                 the tests make runs
fetch.sh              gets and builds Litefin
DESIGN.md             how the parts fit together, and why
app.cmake             what LitefinU adds to the web app build
content.cmake         what goes in the wuhb's content
```

The app is GPL-3.0 because its video player uses decoder code from moonlight-wiiu by GaryOderNichts,
a port of Moonlight Embedded, and both are GPL-3.0.
