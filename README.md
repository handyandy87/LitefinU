# LitefinU

LitefinU is a Jellyfin app for the Wii U. It runs Litefin, MoazSalem's Jellyfin client for TVs, on
the console.

![A mockup of the movie library, filled with test cards](docs/screenshots/library.jpg)

## What it does

- Plays your movies, shows, and Live TV on the TV, with the same picture on the GamePad.
- Finds Jellyfin servers on your network and wakes one that's asleep.
- Picks up where you left off on any device.
- Works with buttons, touch, a Wii Remote, or a Pro Controller.
- Plays YouTube trailers and lets you watch along with other people through SyncPlay.
- Shares what you're watching to Miiverse if your console has a Miiverse revival set up.

## What you need

- A Wii U with Aroma and a network connection
- A Jellyfin server and an account on it

## Install

1. Download `LitefinU.wuhb` from this repo's Releases.
2. Copy it to `sd:/wiiu/apps/`.
3. Open LitefinU from the Wii U Menu. The first start takes longer than later ones.

## Controls

| Button | What it does |
|---|---|
| D-pad, left stick | Move |
| A | Select |
| B | Back |
| + | Play or pause |
| L / R | Rewind or fast-forward in the player, or scroll a screen up or down outside it |
| ZL / ZR | Previous or next video, or jump to the top or bottom of the screen outside the player |
| HOME | Open the HOME Menu, where you close the app |

## If something goes wrong

- The log is at `sd:/wiiu/litefinu/log.txt`, or `log.prev.txt` if you've started the app once since
  then. Send it with a bug report, but read through it first.
- To reset the app, close it and delete `sd:/wiiu/litefinu/data/`. That signs you out and forgets
  the server.
- Never share `data/` or the whole `litefinu` folder. Your Jellyfin sign-in is stored in there.

## More

- [Using LitefinU](docs/using.md): every button, playback, the Wii Remote, and the screensaver
- [Settings](docs/settings.md): what you can change with `env.txt` and `start.txt`
- [The log](docs/log.md): what's in it and what to send
- [Building](docs/building.md): how to build it yourself and what's in this repo

## Credits

| Project | By | What it's used for |
|---|---|---|
| [Litefin](https://github.com/MoazSalem/litefin) | MoazSalem | The Jellyfin client this app runs |
| [Jellyfin](https://github.com/jellyfin/jellyfin) | The Jellyfin project | The media server it connects to |
| [libjass](https://github.com/Arnavion/libjass) | Arnavion | ASS subtitles |
| [webkitty](https://github.com/jacadcaps/webkitty) | jacadcaps | The WebKit port the engine is built from |
| [WebKit](https://github.com/WebKit/WebKit) | The WebKit project | The web engine under webkitty |
| [moonlight-wiiu](https://github.com/GaryOderNichts/moonlight-wiiu) | GaryOderNichts | The H.264 video decoding code |
| [Moonlight Embedded](https://github.com/moonlight-stream/moonlight-embedded) | Iwan Timmer and the Moonlight project | What moonlight-wiiu is a port of |
| [FFmpeg](https://github.com/FFmpeg/FFmpeg) | The FFmpeg project | Reading media files and decoding sound |
| [curl](https://github.com/curl/curl) | Daniel Stenberg and contributors | Network requests |
| [OpenSSL](https://github.com/openssl/openssl) | The OpenSSL Project | Secure connections |
| [wut](https://github.com/devkitPro/wut) | devkitPro and the wut authors | The Wii U toolkit the app is built with |
| [CafeGLSL](https://github.com/Exzap/CafeGLSL) | Exzap | Compiling the shaders when the app is built |
| [Aroma](https://github.com/wiiu-env/Aroma) | wiiu-env | The homebrew environment the app runs in |

`NOTICE` has the rest, with versions and licenses.

## Built with AI assistance

Written with Claude, and reviewed and tested before anything shipped.

## License

LitefinU is GPL-3.0, in `LICENSE`. [Litefin](https://github.com/MoazSalem/litefin) is its own
project and keeps its own license. `NOTICE` lists it and everything else in the app.
