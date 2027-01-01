# Using LitefinU

## Signing in

Servers on your network show up on the first screen. The app looks again on its own while you're
there, and Refresh searches right away. After a few searches in a row, it needs a moment before
searching again, and the empty list tells you how long. If your server isn't in the list, type its
address. The Wii U keyboard comes up on the GamePad for any text field.

The trash button on that screen clears every saved server and sign-in, after asking you to confirm.

If a server stops answering, a Wake server button appears once the app knows its MAC address. Sign
in once while the server is on so the app can learn it. If you typed a MAC address in Litefin's own
MAC field, the app tries that one first. Pressing Wake server again while it waits stops it.

## Buttons

| Button | In the player | Everywhere else |
|---|---|---|
| D-pad, left stick | Moves around | Moves around |
| A | Selects | Selects |
| B | Goes back one level | Goes back one level, and does nothing on the home screen |
| + | Plays or pauses | |
| - | Shows playback info | |
| L / R | Rewinds or fast-forwards | Scrolls a screen up or down |
| ZL / ZR | Previous or next item | Jumps to the top or bottom of the screen |
| Right stick up / down | | Scrolls a screen up or down |
| X | Goes home | Goes home |
| Y | Opens the settings menu | |
| Stick presses | Nothing until you set them | Nothing until you set them |

X, Y, and the stick presses map to Litefin's red, green, yellow, and blue buttons. You can change
what they do under Controls in the settings.

Tapping the GamePad presses what's under your finger, and dragging scrolls. HOME opens the HOME
Menu, which is how you close the app.

## Wii Remote and Pro Controller

Point a Wii Remote at the TV, and a hand appears to show where it points. Pressing A selects what's
under the hand, holding A while you move the remote scrolls, and B goes back. The D-pad hides the
hand and moves around like the GamePad's D-pad; point at the TV again to bring the hand back. The
remote buzzes softly over things you can press, except while a video is up.

Hold 1 and 2 for half a second to scroll by tilting the remote, and hold them again to stop.

If the hand points off to one side, hold - and + for 3 seconds. A cross appears near each corner of
the picture in turn: point at its center and press A, or press B to cancel. A green frame means it
saved, while a red one means the points were too close or in the wrong order. Calibration is saved
in `sd:/wiiu/litefinu/wiimote-calibration.txt`.

The Pro Controller and Classic Controller work the same way as the GamePad's buttons.

## Playing

- H.264 video in MP4, MOV, TS, and MKV files plays directly, up to 1080p30 or 720p60 and a bitrate
  the console can handle. The server converts anything else and deinterlaces interlaced video. 5.1
  sound is folded down to stereo.
- When you return from the HOME Menu, your video stays paused where you left it, and Jellyfin keeps
  the spot for Continue Watching.
- The player's settings menu has speeds from 0.5x to 2x, and the pitch shifts with the speed. If a
  video is too much for the console to play faster, it caps out at what the console can do: 1080p30
  plays at 1x, and 720p60 plays up to 1.25x. Live TV plays at 1x.
- Live TV has a LIVE badge in place of the seekbar. It dims while you're behind, and pressing it
  jumps back to live.
- SyncPlay adjusts the speed by up to 10% to catch up with the group.
- Trailers play at up to 720p from the trailer button on a title's page or a Seerr page. If YouTube
  restricts a trailer to its own site or to signed-in adults, the app says it can't be played here.

## Share to Miiverse

Movie, show, and episode pages have a Share to Miiverse button. It needs a Miiverse revival on the
console and says so if there isn't one. The app asks first, then opens the post screen with a line
about the title and a picture of it when one can be made. Posts go to the homebrew community.

## Sounds

The Wii U browser's button and tap sounds are off until you turn on Sounds under App Behavior in the
settings. They stay quiet while a video plays. The keyboard's key sounds come from the console
itself and always play.

## Screensaver

After 15 minutes with no input, both screens go black and the LitefinU logo moves to a new spot
about every 30 seconds. Anything you press, touch, or move wakes it, and that first input does
nothing else. A playing video holds the screensaver off, while a paused or stuck one doesn't.

## When it doesn't load

When a page doesn't load, a screen says why and shows Try again and Leave buttons. Tap either one,
or press A to try again. If the network dropped, the console reconnects on its own, so wait until
it's back and press A. A video can ride out a short drop when it has a few seconds loaded.
