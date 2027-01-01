# The log

`sd:/wiiu/litefinu/log.txt` holds the log for the current run, and `log.prev.txt` holds the run
before it.

## What to send

- `log.txt` from the run that went wrong, or `log.prev.txt` if you've started the app again since
  then.
- `env.txt`, if you made one.
- What you did before it went wrong, and which version you have (it's listed near the top of the
  log).

Read through the log before you post it. If your server isn't public, remove its address and your
user name first.

Never share `data/`, which holds your Jellyfin sign-in, or a zip of the whole folder.

## Reading it

Each line starts like `[12.345] I load: ...`: the seconds since the app started, followed by I for a
note, W for a warning, or E for an error. The first lines record the console's local time and uptime
at zero, and whether the SD card accepted a write.

- **`env:`** counts the lines in `env.txt` and any names the app didn't recognize. If nothing reads
  a name, it gets a warning with the nearest name that is read. Any line over 1023 bytes is skipped.
- **`litefinu: playback:`** shows which player handled a stream the server converted, and why.
- **`[wiiu-rate]`** means a video played at a lower speed than you picked.
- **`[wiiu-fit]`** shows how far a screen's right side is from the picture's edge. A `margin` below
  0 means it ran past that edge.
- **`watchdog`** records every thread's state from when a loop got stuck.

Failed writes to the card are counted with the error number, and any save that fails is tried once
more. A crash writes its call stack at the end of the log, and the screen shows where the log is. If
the page runs out of memory, an error page says so, and pressing A loads the app's first page again.

Warnings and errors from the page go in the log too. Its other lines only go to the system log
unless `CONSOLE_LOG=2` is in `env.txt`.
